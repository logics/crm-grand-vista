import { afterEach, describe, expect, it, vi } from 'vitest';
import { putToSignedUrl } from '../../src/storage/put-to-signed-url.js';

// XHR mínimo: guarda o que o transporte configura e deixa o teste disparar os eventos.
class FakeXhr {
  static instances: FakeXhr[] = [];
  method = '';
  url = '';
  headers: Record<string, string> = {};
  body: unknown = null;
  status = 0;
  aborted = false;
  upload: { onprogress: ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = {
    onprogress: null,
  };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  onabort: (() => void) | null = null;
  constructor() {
    FakeXhr.instances.push(this);
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: unknown) {
    this.body = body;
  }
  abort() {
    this.aborted = true;
    this.onabort?.();
  }
}

const body = new Blob([new Uint8Array(200)], { type: 'image/jpeg' });
const headers = { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=21600, immutable', 'If-None-Match': '*' };
const xhr = () => FakeXhr.instances.at(-1)!;

function start(signal = new AbortController().signal) {
  const onProgress = vi.fn();
  const promise = putToSignedUrl('https://bucket.test/k', headers, body, { onProgress, signal });
  return { promise, onProgress };
}

afterEach(() => {
  FakeXhr.instances = [];
  vi.unstubAllGlobals();
});

describe('putToSignedUrl', () => {
  it('envia PUT com os headers exatos e nunca o Content-Length', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    const { promise } = start();

    expect(xhr().method).toBe('PUT');
    expect(xhr().url).toBe('https://bucket.test/k');
    expect(xhr().headers).toEqual(headers);
    expect(xhr().body).toBe(body);
    xhr().status = 200;
    xhr().onload?.();
    await expect(promise).resolves.toBeUndefined();
  });

  it('repassa o progresso e termina em 100', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    const { promise, onProgress } = start();

    xhr().upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 200 });
    xhr().upload.onprogress?.({ lengthComputable: false, loaded: 0, total: 0 });
    xhr().status = 200;
    xhr().onload?.();
    await promise;

    expect(onProgress.mock.calls.map(([percent]) => percent)).toEqual([25, 100]);
  });

  it.each([412, 403])('rejeita com status %i', async (status) => {
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    const { promise } = start();
    xhr().status = status;
    xhr().onload?.();
    await expect(promise).rejects.toThrow(`HTTP ${status}`);
  });

  it('rejeita em erro de rede', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    const { promise } = start();
    xhr().onerror?.();
    await expect(promise).rejects.toThrow('Falha de rede');
  });

  it('o signal aborta o pedido e rejeita com AbortError', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    const controller = new AbortController();
    const { promise } = start(controller.signal);
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(xhr().aborted).toBe(true);
  });

  it('signal já abortado não abre o pedido', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    const controller = new AbortController();
    controller.abort();
    const { promise } = start(controller.signal);
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(FakeXhr.instances).toHaveLength(0);
  });
});
