import type { UploadOptions } from '@crm/ui';
import { api } from '../lib/api.js';
import { putToSignedUrl, type PutToSignedUrl } from './put-to-signed-url.js';

export type UploadFileRequest = {
  purpose: string;
  /** `original` é obrigatória; as demais variantes seguem a finalidade e `undefined` é ignorada (ex.: `thumb` opcional). */
  variants: { original: Blob } & Record<string, Blob | undefined>;
};

export type UploadFileResult = { uploadId: string };

async function failureMessage(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  const error = typeof body === 'object' && body !== null && 'error' in body ? body.error : null;
  const message = typeof error === 'object' && error !== null && 'message' in error ? error.message : null;
  return typeof message === 'string' ? message : 'Não foi possível iniciar o envio. Tente de novo.';
}

/**
 * Cria a função de envio de arquivos com um transporte dado. Pede as URLs à
 * API e envia as variantes, uma de cada vez e a `original` primeiro, com um
 * progresso só, calculado por bytes. Cancelada, não faz nenhuma chamada nova: o
 * envio fica `pending` para a limpeza. Falha num PUT rejeita a promessa.
 */
export function createUploadFile(put: PutToSignedUrl) {
  return async (slug: string, request: UploadFileRequest, { onProgress, signal }: UploadOptions): Promise<UploadFileResult> => {
    signal.throwIfAborted();

    const { original, ...others } = request.variants;
    const optional = Object.entries(others).filter((entry): entry is [string, Blob] => entry[1] !== undefined);
    const blobs = new Map<string, Blob>([['original', original], ...optional]);

    const response = await api.e[':tenant'].uploads.$post(
      {
        param: { tenant: slug },
        json: {
          purpose: request.purpose,
          variants: [...blobs].map(([name, blob]) => ({ name, contentType: blob.type, size: blob.size })),
        },
      },
      { init: { signal } },
    );
    if (response.status !== 201) throw new Error(await failureMessage(response));
    const { uploadId, variants } = await response.json();

    const totalBytes = [...blobs.values()].reduce((sum, blob) => sum + blob.size, 0);
    let doneBytes = 0;
    let lastPercent = 0;
    // Não decrescente, sem repetição, e 100 só depois do último PUT.
    const report = (percent: number) => {
      const capped = Math.min(percent, 99);
      if (capped > lastPercent) {
        lastPercent = capped;
        onProgress(capped);
      }
    };

    for (const [name, blob] of blobs) {
      signal.throwIfAborted();
      const signed = variants.find((variant) => variant.name === name);
      if (!signed) throw new Error(`A API não devolveu a URL da variante "${name}".`);
      const { url, headers } = signed;
      await put(url, headers, blob, {
        signal,
        onProgress: (percent) =>
          report(totalBytes > 0 ? Math.floor(((doneBytes + (blob.size * percent) / 100) / totalBytes) * 100) : 0),
      });
      doneBytes += blob.size;
      if (doneBytes < totalBytes) report(Math.floor((doneBytes / totalBytes) * 100));
    }

    onProgress(100);
    return { uploadId };
  };
}

export const uploadFile = createUploadFile(putToSignedUrl);
