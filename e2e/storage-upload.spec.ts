// Transporte de envio contra o emulador de R2 (Silo): exercita o CORS do
// bucket a partir da origem do app. Importa o módulo de produção pelo servidor
// do Vite, sem tela de demonstração nem código de teste em `src/`.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { deleteTestObjects, e2eKey, headTestObject, signTestPut } from '../apps/api/test/support/bucket.js';

const MODULE_PATH = '/src/storage/put-to-signed-url.ts';
const SIZE = 8 * 1024 * 1024;
const runId = randomUUID();

test.afterAll(() => deleteTestObjects(`e2e/${runId}/`));

/** Limita o envio para haver eventos de progresso intermediários mesmo em localhost. */
async function throttleUpload(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: 4 * 1024 * 1024,
  });
}

type PutToSignedUrl = (
  url: string,
  headers: Record<string, string>,
  body: Blob,
  options: { onProgress: (percent: number) => void; signal: AbortSignal },
) => Promise<void>;

type Sent = { progress: number[]; error: string | null };

/** Envia `size` bytes pelo transporte de produção; `abortAt` cancela no primeiro progresso dentro da faixa. */
function send(page: Page, target: { url: string; headers: Record<string, string> }, abortAtFirstProgress: boolean) {
  return page.evaluate(
    async ({ modulePath, url, headers, size, abortAtFirstProgress }): Promise<Sent> => {
      const { putToSignedUrl }: { putToSignedUrl: PutToSignedUrl } = await import(/* @vite-ignore */ modulePath);
      const body = new Blob([new Uint8Array(size)], { type: 'application/octet-stream' });
      const controller = new AbortController();
      const progress: number[] = [];
      try {
        await putToSignedUrl(url, headers, body, {
          signal: controller.signal,
          onProgress: (percent) => {
            progress.push(percent);
            if (abortAtFirstProgress && percent > 0 && percent < 100) controller.abort();
          },
        });
        return { progress, error: null };
      } catch (error) {
        return { progress, error: error instanceof Error ? error.name : String(error) };
      }
    },
    { modulePath: MODULE_PATH, ...target, size: SIZE, abortAtFirstProgress },
  );
}

test('envia alguns MB com progresso crescente até 100', async ({ page }) => {
  await page.goto('/login');
  await throttleUpload(page);
  const key = e2eKey(runId, 'completo');

  const { progress, error } = await send(page, await signTestPut(key, 'application/octet-stream', SIZE), false);

  expect(error).toBeNull();
  expect(progress).toEqual([...progress].sort((a, b) => a - b));
  expect(progress.some((percent) => percent > 0 && percent < 100)).toBe(true);
  expect(progress.at(-1)).toBe(100);
  expect(await headTestObject(key)).toBe(SIZE);
});

test('envio cancelado no meio rejeita com abort e não deixa objeto completo', async ({ page }) => {
  await page.goto('/login');
  await throttleUpload(page);
  const key = e2eKey(runId, 'cancelado');

  const { progress, error } = await send(page, await signTestPut(key, 'application/octet-stream', SIZE), true);

  expect(error).toBe('AbortError');
  expect(progress.at(-1)).toBeLessThan(100);
  // Dá tempo de o servidor descartar o corpo cortado, e confirma que segue ausente.
  await page.waitForTimeout(1500);
  expect(await headTestObject(key)).toBeNull();
});
