// Teste de fumaça contra o R2 real. Uso:
//   pnpm test:r2-smoke --origin <WEB_URL da homologação> [--slow]
// Fora do CI (ele não guarda credencial de R2). Lê as `R2_*` só do ambiente,
// sem o `.env` da raiz (que aponta para o emulador), e só escreve e apaga sob
// `smoke/`. Os casos 3, 5 e 7 sustentam regras da spec (disposition na URL de
// leitura, validade do PUT, `If-None-Match` + `immutable`).
import { parseArgs } from 'node:util';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { loadR2SmokeEnv } from '@crm/shared/env';
import { createS3Client, presignPutUrl } from '../storage/s3-client.js';
import { CliError, runCli } from './run.js';

const PREFIX = 'smoke/';
const CACHE_CONTROL = 'private, max-age=21600, immutable';
const MIB = 1024 * 1024;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Outcome {
  ok: boolean;
  detail: string;
}

interface Context {
  client: S3Client;
  bucket: string;
  origin: string;
  /** Prefixo desta execução, sob `smoke/`. */
  prefix: string;
}

interface SignedPut {
  name: string;
  size: number;
  contentType?: string;
  expiresInSeconds?: number;
  cacheControl?: string;
  ifNoneMatch?: string;
}

const bytes = (size: number): Buffer => Buffer.alloc(size, 'a');

/** URL PUT assinada e os headers que o navegador mandaria com ela. */
async function signPut(ctx: Context, options: SignedPut) {
  const { name, size, contentType = 'text/plain', expiresInSeconds = 60, cacheControl, ifNoneMatch } = options;
  const key = `${ctx.prefix}${name}`;
  const url = await presignPutUrl(ctx.client, {
    bucket: ctx.bucket,
    key,
    contentType,
    contentLength: size,
    expiresInSeconds,
    cacheControl,
    ifNoneMatch,
  });
  const headers: Record<string, string> = { 'Content-Type': contentType };
  if (cacheControl) headers['Cache-Control'] = cacheControl;
  if (ifNoneMatch) headers['If-None-Match'] = ifNoneMatch;
  return { key, url, headers };
}

function signGet(ctx: Context, key: string, expiresInSeconds = 60, disposition?: string) {
  const command = new GetObjectCommand({ Bucket: ctx.bucket, Key: key, ResponseContentDisposition: disposition });
  return getSignedUrl(ctx.client, command, { expiresIn: expiresInSeconds });
}

function put(url: string, headers: Record<string, string>, body: Buffer | ReadableStream<Uint8Array>) {
  return fetch(url, { method: 'PUT', headers, body, duplex: 'half' });
}

/** Corpo em stream, em pedaços, com pausa opcional entre eles. */
function chunkedBody(totalBytes: number, chunkBytes: number, pauseMs = 0): ReadableStream<Uint8Array> {
  const chunk = new Uint8Array(chunkBytes).fill(97);
  let sent = 0;
  return new ReadableStream({
    async pull(controller) {
      if (sent > 0 && pauseMs > 0) await sleep(pauseMs);
      const next = chunk.subarray(0, Math.min(chunkBytes, totalBytes - sent));
      controller.enqueue(next);
      sent += next.length;
      if (sent >= totalBytes) controller.close();
    },
  });
}

/** PUT em stream com o tamanho declarado, devolvendo também quanto durou. */
async function timedPut(url: string, headers: Record<string, string>, size: number, body: ReadableStream<Uint8Array>) {
  const started = Date.now();
  const response = await put(url, { ...headers, 'Content-Length': String(size) }, body);
  return { response, seconds: (Date.now() - started) / 1000 };
}

async function seed(ctx: Context, name: string, contentType: string): Promise<string> {
  const key = `${ctx.prefix}${name}`;
  await ctx.client.send(new PutObjectCommand({ Bucket: ctx.bucket, Key: key, Body: bytes(16), ContentType: contentType }));
  return key;
}

/**
 * Recusa só prova algo se o PUT correto na mesma URL for aceito: sem o controle,
 * token somente leitura ou URL mal assinada também passariam.
 */
async function rejectsThenAccepts(
  url: string,
  divergent: { headers: Record<string, string>; body: Buffer },
  correct: { headers: Record<string, string>; body: Buffer },
  label: string,
): Promise<Outcome> {
  const rejected = await put(url, divergent.headers, divergent.body);
  const control = await put(url, correct.headers, correct.body);
  return {
    ok: [400, 403].includes(rejected.status) && control.ok,
    detail: `${label} → ${rejected.status}; PUT correto na mesma URL → ${control.status}`,
  };
}

async function rejectsLengthMismatch(ctx: Context): Promise<Outcome> {
  const { url, headers } = await signPut(ctx, { name: 'length', size: 100 });
  return rejectsThenAccepts(
    url,
    { headers, body: bytes(110) },
    { headers, body: bytes(100) },
    'PUT com 110 bytes (assinado 100)',
  );
}

async function rejectsTypeMismatch(ctx: Context): Promise<Outcome> {
  const { url, headers } = await signPut(ctx, { name: 'type', size: 100, contentType: 'image/png' });
  return rejectsThenAccepts(
    url,
    { headers: { 'Content-Type': 'text/plain' }, body: bytes(100) },
    { headers, body: bytes(100) },
    'PUT com text/plain (assinado image/png)',
  );
}

async function honorsResponseDisposition(ctx: Context): Promise<Outcome> {
  const key = await seed(ctx, 'disposition', 'application/pdf');
  const disposition = `attachment; filename="Matricula 123.pdf"; filename*=UTF-8''Matr%C3%ADcula%20123.pdf`;
  const response = await fetch(await signGet(ctx, key, 60, disposition));
  const received = response.headers.get('content-disposition');
  return {
    ok: response.ok && received === disposition,
    detail: `${response.status}, content-disposition=${received ?? '(ausente)'}`,
  };
}

async function deniesExpiredUrlWithoutCors(ctx: Context): Promise<Outcome> {
  const key = await seed(ctx, 'expired', 'text/plain');
  const expiresInSeconds = 5;
  const url = await signGet(ctx, key, expiresInSeconds);
  const read = async () => {
    const response = await fetch(url, { headers: { Origin: ctx.origin } });
    await response.arrayBuffer();
    return { status: response.status, cors: response.headers.get('access-control-allow-origin') };
  };
  // Controle: sem o CORS presente antes do vencimento, a ausência depois não prova nada.
  const before = await read();
  await sleep((expiresInSeconds + 2) * 1000);
  const after = await read();
  const describe = ({ status, cors }: typeof before) => `${status}, access-control-allow-origin=${cors ?? '(ausente)'}`;
  return {
    ok: before.status === 200 && before.cors === ctx.origin && after.status === 403 && after.cors === null,
    detail: `antes do vencimento: ${describe(before)}; depois: ${describe(after)}`,
  };
}

async function acceptsPutEndingAfterExpiry(ctx: Context): Promise<Outcome> {
  const size = 4096;
  const expiresInSeconds = 5;
  const { url, headers } = await signPut(ctx, { name: 'slow', size, expiresInSeconds });
  const { response, seconds } = await timedPut(url, headers, size, chunkedBody(size, size / 4, 3000));
  return {
    ok: response.ok && seconds > expiresInSeconds,
    detail: `URL de ${expiresInSeconds} s, envio de ${seconds.toFixed(1)} s → ${response.status}`,
  };
}

async function returnsSignedCacheControl(ctx: Context): Promise<Outcome> {
  const { key, url, headers } = await signPut(ctx, { name: 'cache', size: 16, cacheControl: CACHE_CONTROL });
  const written = await put(url, headers, bytes(16));
  if (!written.ok) return { ok: false, detail: `PUT recusado → ${written.status}` };
  const received = (await fetch(await signGet(ctx, key))).headers.get('cache-control');
  return { ok: received === CACHE_CONTROL, detail: `GET devolve cache-control=${received ?? '(ausente)'}` };
}

async function refusesOverwrite(ctx: Context): Promise<Outcome> {
  const { url, headers } = await signPut(ctx, { name: 'overwrite', size: 16, ifNoneMatch: '*' });
  const first = await put(url, headers, bytes(16));
  const second = await put(url, headers, bytes(16));
  return { ok: first.ok && second.status === 412, detail: `1º PUT → ${first.status}, 2º PUT → ${second.status}` };
}

async function acceptsOneGigabyte(ctx: Context): Promise<Outcome> {
  const size = 1024 * MIB;
  const { url, headers } = await signPut(ctx, {
    name: 'large',
    size,
    contentType: 'application/octet-stream',
    expiresInSeconds: 3600,
  });
  const { response, seconds } = await timedPut(url, headers, size, chunkedBody(size, 8 * MIB));
  return { ok: response.ok, detail: `PUT de 1 GB em ${seconds.toFixed(0)} s → ${response.status}` };
}

/**
 * Credencial, endpoint ou bucket errados fazem todos os casos falharem pelo mesmo
 * motivo: aborta antes, com uma mensagem só.
 */
async function preflight(ctx: Context): Promise<void> {
  try {
    await ctx.client.send(new ListObjectsV2Command({ Bucket: ctx.bucket, Prefix: PREFIX, MaxKeys: 1 }));
  } catch (error) {
    throw new CliError(
      `Sem acesso ao bucket ${ctx.bucket}: ${(error as Error).message}. Confira as R2_*; nenhum caso foi executado.`,
    );
  }
}

async function listKeys(ctx: Context): Promise<string[]> {
  const listed = await ctx.client.send(new ListObjectsV2Command({ Bucket: ctx.bucket, Prefix: ctx.prefix }));
  return (listed.Contents ?? []).flatMap((object) => (object.Key ? [object.Key] : []));
}

/** Apaga o que a execução criou; só vale como limpo se o prefixo listar vazio. */
async function cleanup(ctx: Context): Promise<Outcome> {
  const keys = await listKeys(ctx);
  if (keys.length > 0) {
    await ctx.client.send(new DeleteObjectsCommand({ Bucket: ctx.bucket, Delete: { Objects: keys.map((Key) => ({ Key })) } }));
  }
  const left = await listKeys(ctx);
  return left.length === 0
    ? { ok: true, detail: `${keys.length} objeto(s) apagados` }
    : { ok: false, detail: `restaram sob ${ctx.prefix}: ${left.join(', ')}` };
}

const CASES: [string, (ctx: Context) => Promise<Outcome>][] = [
  ['1 Content-Length divergente recusado', rejectsLengthMismatch],
  ['2 Content-Type divergente recusado', rejectsTypeMismatch],
  ['3 response-content-disposition respeitado', honorsResponseDisposition],
  ['4 URL vencida: 403 sem CORS', deniesExpiredUrlWithoutCors],
  ['5 PUT que termina após o vencimento aceito', acceptsPutEndingAfterExpiry],
  ['6 Cache-Control assinado volta no GET', returnsSignedCacheControl],
  ['7 segundo PUT com If-None-Match: * → 412', refusesOverwrite],
];

await runCli(async () => {
  const { values } = parseArgs({ options: { slow: { type: 'boolean', default: false }, origin: { type: 'string' } } });
  if (!values.origin) throw new CliError('Informe --origin <WEB_URL>: a origem liberada no CORS do bucket.');
  const env = loadR2SmokeEnv();
  const ctx: Context = {
    client: createS3Client(env),
    bucket: env.R2_BUCKET,
    origin: values.origin,
    prefix: `${PREFIX}${new Date().toISOString().replace(/[:.]/g, '-')}/`,
  };
  const cases = values.slow ? [...CASES, ['8 PUT de 1 GB', acceptsOneGigabyte] as const] : CASES;

  await preflight(ctx);
  console.log(`R2 smoke — ${env.R2_ENDPOINT}, bucket ${env.R2_BUCKET}, prefixo ${ctx.prefix}\n`);

  let failed = 0;
  const finish = async () => {
    const cleaned = await cleanup(ctx);
    console.log(`\nLimpeza ${cleaned.ok ? 'OK' : 'FALHOU'}: ${cleaned.detail}`);
    if (!cleaned.ok) process.exitCode = 1;
  };
  // Ctrl-C (o caso 8 é demorado) não pode deixar objeto no bucket.
  const interrupt = () => void finish().finally(() => process.exit(130));
  process.once('SIGINT', interrupt);
  try {
    for (const [name, run] of cases) {
      let outcome: Outcome;
      try {
        outcome = await run(ctx);
      } catch (error) {
        outcome = { ok: false, detail: `erro: ${(error as Error).message}` };
      }
      if (!outcome.ok) failed += 1;
      console.log(`${outcome.ok ? 'OK  ' : 'FAIL'} ${name}\n       ${outcome.detail}`);
    }
  } finally {
    process.removeListener('SIGINT', interrupt);
    await finish();
  }
  if (failed > 0) {
    console.log(`${failed} caso(s) fora do esperado.`);
    process.exitCode = 1;
  }
});
