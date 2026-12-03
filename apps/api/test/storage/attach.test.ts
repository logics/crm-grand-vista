import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { UploadRejectedError, uploadErrorResponse } from '../../src/storage/attach.js';

describe('uploadErrorResponse', () => {
  const respond = (error: UploadRejectedError) => new Hono().get('/', (c) => uploadErrorResponse(c, error)).request('/');

  it.each([
    { status: 422, code: 'upload_mismatch', message: 'O arquivo enviado não confere com o que foi informado.' },
    { status: 422, code: 'upload_expired', message: 'O envio expirou; envie o arquivo de novo.' },
    { status: 503, code: 'storage_unavailable', message: 'O armazenamento de arquivos não respondeu; tente de novo.' },
  ] as const)('devolve $status com { error: { code, message } } para $code', async ({ status, code, message }) => {
    const response = await respond(new UploadRejectedError(status, code, message));

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: { code, message } });
  });
});
