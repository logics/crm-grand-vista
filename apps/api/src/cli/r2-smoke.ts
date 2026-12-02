// Teste de fumaça contra o R2 real. Uso:
//   pnpm test:r2-smoke [--slow] [--origin <WEB_URL da homologação>]
// Fora do CI (ele não guarda credencial de R2). Lê as `R2_*` do ambiente e só
// escreve e apaga sob `smoke/`. Os casos 3, 5 e 7 não são só pass/fail: o
// resultado decide o caminho A/B da leitura, a validade do PUT e o `immutable`.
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
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Outcome {
  ok: boolean;
  detail: string;
}

interface Context {
  client: S3Client;
  bucket: string;
  origin: string;
  runId: string;
  keys: string[];
}

const newKey = (ctx: Context, name: string): string => {
  const key = `${PREFIX}${ctx.runId}/${name}`;
  ctx.keys.push(key);
  return key;
};

const bytes = (size: number): Buffer => Buffer.alloc(size, 'a');

/** PUT com os headers assinados, como o navegador faria. */
function put(url: string, headers: Record<string, string>, body: Buffer | ReadableStream<Uint8Array>) {
  return fetch(url, {
    method: 'PUT',
    headers,
    body,
    duplex: 'half',
  });
}

async function seed(ctx: Context, key: string, contentType: string, extra: { cacheControl?: string } = {}) {
  await ctx.client.send(
    new PutObjectCommand({
      Bucket: ctx.bucket,
      Key: key,
      Body: bytes(16),
      ContentType: contentType,
      CacheControl: extra.cacheControl,
    }),
  );
}

async function case1(ctx: Context): Promise<Outcome> {
  const url = await presignPutUrl(ctx.client, {
    bucket: ctx.bucket,
    key: newKey(ctx, 'c1'),
    contentType: 'text/plain',
    contentLength: 100,
    expiresInSeconds: 60,
  });
  const response = await put(url, { 'Content-Type': 'text/plain' }, bytes(110));
  return { ok: !response.ok, detail: `PUT com 110 bytes (assinado 100) → ${response.status}` };
}

async function case2(ctx: Context): Promise<Outcome> {
  const url = await presignPutUrl(ctx.client, {
    bucket: ctx.bucket,
    key: newKey(ctx, 'c2'),
    contentType: 'image/png',
    contentLength: 100,
    expiresInSeconds: 60,
  });
  const response = await put(url, { 'Content-Type': 'text/plain' }, bytes(100));
  return { ok: !response.ok, detail: `PUT com text/plain (assinado image/png) → ${response.status}` };
}

async function case3(ctx: Context): Promise<Outcome> {
  const key = newKey(ctx, 'c3');
  await seed(ctx, key, 'application/pdf');
  const disposition = `attachment; filename="Matricula 123.pdf"; filename*=UTF-8''Matr%C3%ADcula%20123.pdf`;
  const url = await getSignedUrl(
    ctx.client,
    new GetObjectCommand({ Bucket: ctx.bucket, Key: key, ResponseContentDisposition: disposition }),
    { expiresIn: 60 },
  );
  const response = await fetch(url);
  const received = response.headers.get('content-disposition');
  return {
    ok: received === disposition,
    detail: `${response.status}, content-disposition=${received ?? '(ausente)'} → caminho ${received === disposition ? 'A' : 'B'} da leitura`,
  };
}

async function case4(ctx: Context): Promise<Outcome> {
  const key = newKey(ctx, 'c4');
  await seed(ctx, key, 'text/plain');
  const url = await getSignedUrl(ctx.client, new GetObjectCommand({ Bucket: ctx.bucket, Key: key }), {
    expiresIn: 1,
  });
  await sleep(2500);
  const response = await fetch(url, { headers: { Origin: ctx.origin } });
  const cors = response.headers.get('access-control-allow-origin');
  return {
    ok: response.status === 403 && cors === null,
    detail: `${response.status}, access-control-allow-origin=${cors ?? '(ausente)'}`,
  };
}

/** Corpo que entrega o envio em pedaços ao longo de `durationMs`. */
function slowBody(totalBytes: number, durationMs: number, chunks: number): ReadableStream<Uint8Array> {
  const chunkSize = totalBytes / chunks;
  let sent = 0;
  return new ReadableStream({
    async pull(controller) {
      if (sent > 0) await sleep(durationMs / chunks);
      controller.enqueue(new Uint8Array(chunkSize).fill(97));
      sent += 1;
      if (sent === chunks) controller.close();
    },
  });
}

async function case5(ctx: Context): Promise<Outcome> {
  const size = 4096;
  const url = await presignPutUrl(ctx.client, {
    bucket: ctx.bucket,
    key: newKey(ctx, 'c5'),
    contentType: 'text/plain',
    contentLength: size,
    expiresInSeconds: 5,
  });
  const started = Date.now();
  const response = await put(url, { 'Content-Type': 'text/plain', 'Content-Length': String(size) }, slowBody(size, 9000, 4));
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  return {
    ok: response.ok,
    detail: `URL de 5 s, envio de ${elapsed} s → ${response.status}${response.ok ? ' (a validade vale no início do PUT)' : ''}`,
  };
}

async function case6(ctx: Context): Promise<Outcome> {
  const key = newKey(ctx, 'c6');
  const url = await presignPutUrl(ctx.client, {
    bucket: ctx.bucket,
    key,
    contentType: 'text/plain',
    contentLength: 16,
    expiresInSeconds: 60,
    cacheControl: CACHE_CONTROL,
  });
  const put1 = await put(url, { 'Content-Type': 'text/plain', 'Cache-Control': CACHE_CONTROL }, bytes(16));
  if (!put1.ok) return { ok: false, detail: `PUT recusado → ${put1.status}` };
  const read = await fetch(
    await getSignedUrl(ctx.client, new GetObjectCommand({ Bucket: ctx.bucket, Key: key }), { expiresIn: 60 }),
  );
  const received = read.headers.get('cache-control');
  return { ok: received === CACHE_CONTROL, detail: `GET devolve cache-control=${received ?? '(ausente)'}` };
}

async function case7(ctx: Context): Promise<Outcome> {
  const url = await presignPutUrl(ctx.client, {
    bucket: ctx.bucket,
    key: newKey(ctx, 'c7'),
    contentType: 'text/plain',
    contentLength: 16,
    expiresInSeconds: 60,
    ifNoneMatch: '*',
  });
  const headers = { 'Content-Type': 'text/plain', 'If-None-Match': '*' };
  const first = await put(url, headers, bytes(16));
  const second = await put(url, headers, bytes(16));
  return {
    ok: first.ok && second.status === 412,
    detail: `1º PUT → ${first.status}, 2º PUT → ${second.status}${second.status === 412 ? ' (If-None-Match vale: manter immutable)' : ' (risco aceito de sobrescrita; tirar immutable)'}`,
  };
}

async function case8(ctx: Context): Promise<Outcome> {
  const size = 1024 ** 3;
  const url = await presignPutUrl(ctx.client, {
    bucket: ctx.bucket,
    key: newKey(ctx, 'c8'),
    contentType: 'application/octet-stream',
    contentLength: size,
    expiresInSeconds: 3600,
  });
  const chunk = new Uint8Array(8 * 1024 * 1024);
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(chunk);
      sent += chunk.length;
      if (sent >= size) controller.close();
    },
  });
  const started = Date.now();
  const response = await put(url, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(size) }, body);
  return { ok: response.ok, detail: `PUT de 1 GB em ${((Date.now() - started) / 1000).toFixed(0)} s → ${response.status}` };
}

/**
 * Credencial, endpoint ou bucket errados fazem todo PUT ser recusado, e os casos
 * 1 e 2, que esperam recusa, passariam sem provar nada: aborta antes deles.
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

/** Apaga o que o run criou e confere que o prefixo do run ficou vazio. */
async function cleanup(ctx: Context): Promise<string> {
  const prefix = `${PREFIX}${ctx.runId}/`;
  const listed = await ctx.client.send(new ListObjectsV2Command({ Bucket: ctx.bucket, Prefix: prefix }));
  const keys = (listed.Contents ?? []).flatMap((object) => (object.Key ? [{ Key: object.Key }] : []));
  if (keys.length > 0) {
    const result = await ctx.client.send(new DeleteObjectsCommand({ Bucket: ctx.bucket, Delete: { Objects: keys } }));
    if (result.Errors?.length) return `FALHA ao apagar ${result.Errors.length} objeto(s) sob ${prefix}`;
  }
  const after = await ctx.client.send(new ListObjectsV2Command({ Bucket: ctx.bucket, Prefix: prefix }));
  return (after.Contents?.length ?? 0) === 0 ? `limpo (${keys.length} objeto(s) apagados)` : `RESTOU objeto sob ${prefix}`;
}

await runCli(async () => {
  const { values } = parseArgs({ options: { slow: { type: 'boolean', default: false }, origin: { type: 'string' } } });
  const env = loadR2SmokeEnv();
  const ctx: Context = {
    client: createS3Client(env),
    bucket: env.R2_BUCKET,
    origin: values.origin ?? 'https://crm.example.invalid',
    runId: new Date().toISOString().replace(/[:.]/g, '-'),
    keys: [],
  };

  const cases: [string, () => Promise<Outcome>][] = [
    ['1 Content-Length divergente recusado', () => case1(ctx)],
    ['2 Content-Type divergente recusado', () => case2(ctx)],
    ['3 response-content-disposition respeitado', () => case3(ctx)],
    ['4 URL vencida: 403 sem CORS', () => case4(ctx)],
    ['5 PUT que termina após o vencimento aceito', () => case5(ctx)],
    ['6 Cache-Control assinado volta no GET', () => case6(ctx)],
    ['7 segundo PUT com If-None-Match: * → 412', () => case7(ctx)],
  ];
  if (values.slow) cases.push(['8 PUT de 1 GB', () => case8(ctx)]);

  await preflight(ctx);

  console.log(`R2 smoke — bucket ${env.R2_BUCKET}, prefixo ${PREFIX}${ctx.runId}/\n`);
  let failed = 0;
  try {
    for (const [name, run] of cases) {
      let outcome: Outcome;
      try {
        outcome = await run();
      } catch (error) {
        outcome = { ok: false, detail: `erro: ${(error as Error).message}` };
      }
      if (!outcome.ok) failed += 1;
      console.log(`${outcome.ok ? 'OK  ' : 'FAIL'} ${name}\n       ${outcome.detail}`);
    }
  } finally {
    console.log(`\nLimpeza: ${await cleanup(ctx)}`);
  }
  if (failed > 0) {
    console.log(`${failed} caso(s) fora do esperado.`);
    process.exitCode = 1;
  }
});
