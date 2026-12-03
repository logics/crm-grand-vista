import type { UploadOptions } from '@crm/ui';

/** Envia um corpo à URL PUT assinada, direto ao bucket, com progresso de 0 a 100. */
export type PutToSignedUrl = (
  url: string,
  headers: Record<string, string>,
  body: Blob,
  options: UploadOptions,
) => Promise<void>;

// `XMLHttpRequest` porque o `fetch` não reporta o progresso do envio. Uma
// promessa, um pedido, sem nova tentativa: a fila de envio já oferece o "tentar de novo".
export const putToSignedUrl: PutToSignedUrl = (url, headers, body, { onProgress, signal }) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }

    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    const finish = (settle: () => void) => {
      signal.removeEventListener('abort', abort);
      settle();
    };

    xhr.open('PUT', url);
    // Exatamente os headers assinados. Nunca `Content-Length`: o navegador o
    // deriva do corpo e proíbe defini-lo à mão.
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      const total = event.total || body.size;
      if (total > 0) onProgress(Math.floor((event.loaded / total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        finish(resolve);
      } else {
        finish(() => reject(new Error(`O armazenamento recusou o arquivo (HTTP ${xhr.status}).`)));
      }
    };
    // CORS recusado também chega aqui.
    xhr.onerror = xhr.ontimeout = () => finish(() => reject(new Error('Falha de rede ao enviar o arquivo.')));
    xhr.onabort = () => finish(() => reject(signal.reason));

    signal.addEventListener('abort', abort, { once: true });
    xhr.send(body);
  });
