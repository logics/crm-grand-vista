import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PutToSignedUrl } from '../../src/storage/put-to-signed-url.js';
import { createUploadFile } from '../../src/storage/upload-file.js';

const blob = (size: number, type: string) => new Blob([new Uint8Array(size)], { type });
const request = { purpose: 'farm_photo', variants: { original: blob(300, 'image/jpeg'), thumb: blob(100, 'image/webp') } };

const created = {
  uploadId: 'up-1',
  expiresAt: '2026-12-03T12:00:00.000Z',
  variants: [
    { name: 'original', url: 'https://bucket.test/original', headers: { 'Content-Type': 'image/jpeg' } },
    { name: 'thumb', url: 'https://bucket.test/thumb', headers: { 'Content-Type': 'image/webp' } },
  ],
};

// Troca só o `fetch`: o cliente RPC de produção monta a URL e o corpo.
function stubFetch(body: unknown = created, status = 201) {
  const fetchMock = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

type Call = {
  url: string;
  headers: Record<string, string>;
  body: Blob;
  signal: AbortSignal;
  progress: (percent: number) => void;
  resolve: () => void;
  reject: (reason: unknown) => void;
};

// Transporte falso: registra cada PUT e deixa o teste conduzi-lo à mão.
function fakeTransport() {
  const calls: Call[] = [];
  const put: PutToSignedUrl = (url, headers, body, { onProgress, signal }) =>
    new Promise<void>((resolve, reject) => {
      calls.push({ url, headers, body, signal, progress: onProgress, resolve, reject });
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  return { put, calls };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => vi.unstubAllGlobals());

describe('uploadFile', () => {
  it('agrega o progresso por bytes das duas variantes', async () => {
    const fetchMock = stubFetch();
    const { put, calls } = fakeTransport();
    const onProgress = vi.fn();

    const done = createUploadFile(put)('grand-vista', request, { onProgress, signal: new AbortController().signal });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.url).toBe('https://bucket.test/original');
    calls[0]!.progress(50);
    calls[0]!.resolve();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]!.url).toBe('https://bucket.test/thumb');
    calls[1]!.progress(50);
    calls[1]!.resolve();

    await expect(done).resolves.toEqual({ uploadId: 'up-1' });
    expect(onProgress.mock.calls.map(([percent]) => percent)).toEqual([37, 75, 87, 100]);

    const [input, init] = fetchMock.mock.calls[0]!;
    expect(new URL(input instanceof Request ? input.url : input).pathname).toBe('/e/grand-vista/uploads');
    const sent: unknown = JSON.parse(String(init?.body ?? (input instanceof Request ? await input.text() : '')));
    expect(sent).toEqual({
      purpose: 'farm_photo',
      variants: [
        { name: 'original', contentType: 'image/jpeg', size: 300 },
        { name: 'thumb', contentType: 'image/webp', size: 100 },
      ],
    });
  });

  it('só chega a 100 depois do último PUT, mesmo que o progresso da variante chegue a 100', async () => {
    stubFetch();
    const { put, calls } = fakeTransport();
    const onProgress = vi.fn();

    const done = createUploadFile(put)(
      'grand-vista',
      { ...request, variants: { original: request.variants.original } },
      {
        onProgress,
        signal: new AbortController().signal,
      },
    );
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]!.progress(100);
    expect(onProgress).toHaveBeenLastCalledWith(99);
    calls[0]!.resolve();
    await done;
    expect(onProgress).toHaveBeenLastCalledWith(100);
  });

  it('ignora variante opcional ausente: não vai ao pedido nem gera PUT', async () => {
    const fetchMock = stubFetch();
    const { put, calls } = fakeTransport();

    const done = createUploadFile(put)(
      'grand-vista',
      { purpose: 'farm_photo', variants: { original: blob(300, 'image/jpeg'), thumb: undefined } },
      { onProgress: vi.fn(), signal: new AbortController().signal },
    );
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]!.resolve();
    await done;

    const sent = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body)) as { variants: { name: string }[] };
    expect(sent.variants.map((variant) => variant.name)).toEqual(['original']);
    expect(calls).toHaveLength(1);
  });

  it('cancelar aborta o PUT em curso e não inicia o seguinte', async () => {
    const fetchMock = stubFetch();
    const { put, calls } = fakeTransport();
    const controller = new AbortController();

    const done = createUploadFile(put)('grand-vista', request, { onProgress: vi.fn(), signal: controller.signal });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    controller.abort();

    await expect(done).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls[0]!.signal.aborted).toBe(true);
    await tick();
    expect(calls).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('cancelar antes de a resposta do pedido chegar não faz PUT', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(async () => {
      controller.abort();
      return new Response(JSON.stringify(created), { status: 201, headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { put, calls } = fakeTransport();

    await expect(
      createUploadFile(put)('grand-vista', request, { onProgress: vi.fn(), signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toHaveLength(0);
  });

  it('já cancelada, não chama nem a API', async () => {
    const fetchMock = stubFetch();
    const { put } = fakeTransport();
    const controller = new AbortController();
    controller.abort();

    await expect(
      createUploadFile(put)('grand-vista', request, { onProgress: vi.fn(), signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falha num PUT rejeita a promessa e não envia o resto', async () => {
    stubFetch();
    const { put, calls } = fakeTransport();

    const done = createUploadFile(put)('grand-vista', request, { onProgress: vi.fn(), signal: new AbortController().signal });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]!.reject(new Error('O armazenamento recusou o arquivo (HTTP 403).'));

    await expect(done).rejects.toThrow('HTTP 403');
    await tick();
    expect(calls).toHaveLength(1);
  });

  it('pedido recusado pela API rejeita com a mensagem dela', async () => {
    stubFetch({ error: { code: 'validation_error', message: 'Finalidade de envio desconhecida.' } }, 400);
    const { put, calls } = fakeTransport();

    await expect(
      createUploadFile(put)('grand-vista', request, { onProgress: vi.fn(), signal: new AbortController().signal }),
    ).rejects.toThrow('Finalidade de envio desconhecida.');
    expect(calls).toHaveLength(0);
  });
});
