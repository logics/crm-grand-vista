import { describe, expect, it } from 'vitest';
import { createS3Client } from '../../src/storage/s3-client.js';
import { readUrl, READ_URL_VALIDITY_MS, READ_URL_WINDOW_MS, type ReadUrlOptions } from '../../src/storage/service.js';
import { FAKE_S3_CONFIG as config } from '../support/s3-config.js';

const storage = { client: createS3Client(config), bucket: config.R2_BUCKET };

type UploadRow = Parameters<typeof readUrl>[1];

const upload: UploadRow = {
  id: '0190a000-0000-7000-8000-000000000001',
  tenantId: '0190a000-0000-7000-8000-0000000000aa',
  purpose: 'test_photo',
  status: 'attached',
  variants: [
    { name: 'original', content_type: 'image/jpeg', size_bytes: 10, etag: '"abc"' },
    { name: 'thumb', content_type: 'image/webp', size_bytes: 5, etag: null },
  ],
};

const WINDOW_START = Date.UTC(2026, 11, 3, 12, 0, 0);
const read = (now: number, extra: Partial<ReadUrlOptions> = {}, row: UploadRow = upload) =>
  readUrl(storage, row, { variant: 'original', disposition: 'inline', filename: 'foto.jpg', now: new Date(now), ...extra });

describe('readUrl', () => {
  it('dentro da janela de 6 h a URL é a mesma, e a vida e o vencimento não mudam', async () => {
    const start = await read(WINDOW_START);
    const middle = await read(WINDOW_START + 3 * 60 * 60 * 1000);
    const end = await read(WINDOW_START + READ_URL_WINDOW_MS - 1);
    expect(middle).toEqual(start);
    expect(end).toEqual(start);
  });

  it('na janela seguinte a URL muda; vence 12 h depois do início da janela', async () => {
    const first = await read(WINDOW_START);
    const next = await read(WINDOW_START + READ_URL_WINDOW_MS);
    expect(next!.url).not.toBe(first!.url);
    expect(first!.expiresAt).toBe(new Date(WINDOW_START + READ_URL_VALIDITY_MS).toISOString());
    expect(next!.expiresAt).toBe(new Date(WINDOW_START + READ_URL_WINDOW_MS + READ_URL_VALIDITY_MS).toISOString());
    // Toda URL recebida vale ao menos 6 h, mesmo no último instante da janela.
    expect(new Date(first!.expiresAt).getTime() - (WINDOW_START + READ_URL_WINDOW_MS - 1)).toBeGreaterThanOrEqual(
      6 * 60 * 60 * 1000,
    );
  });

  it('a URL assina a validade de 12 h, o disposition com o nome e o tipo gravado', async () => {
    const { url } = (await read(WINDOW_START, { filename: 'Matrícula.jpg' }))!;
    const params = new URL(url).searchParams;
    expect(params.get('X-Amz-Expires')).toBe('43200');
    expect(params.get('X-Amz-Date')).toBe('20261203T120000Z');
    expect(params.get('response-content-type')).toBe('image/jpeg');
    expect(params.get('response-content-disposition')).toBe(
      `inline; filename="Matricula.jpg"; filename*=UTF-8''Matr%C3%ADcula.jpg`,
    );
    expect(new URL(url).pathname).toBe(`/${config.R2_BUCKET}/${upload.tenantId}/${upload.purpose}/${upload.id}/original`);
  });

  it('não carrega header assinado além do host: o navegador abre a URL como está', async () => {
    const { url } = (await read(WINDOW_START))!;
    expect(new URL(url).searchParams.get('X-Amz-SignedHeaders')).toBe('host');
  });

  it('attachment pedido vale para imagem', async () => {
    const { url } = (await read(WINDOW_START, { disposition: 'attachment' }))!;
    expect(new URL(url).searchParams.get('response-content-disposition')).toMatch(/^attachment; /);
  });

  it('inline de tipo que o navegador não abre sai attachment', async () => {
    const zip = { ...upload, variants: [{ ...upload.variants[0]!, content_type: 'application/zip' }] };
    const { url } = (await read(WINDOW_START, {}, zip))!;
    expect(new URL(url).searchParams.get('response-content-disposition')).toMatch(/^attachment; /);
  });

  it.each(['pending', 'deleting'] as const)('envio %s não tem URL', async (status) => {
    expect(await read(WINDOW_START, {}, { ...upload, status })).toBeNull();
  });

  it('variante inexistente e opcional nunca enviada (sem etag) não têm URL', async () => {
    expect(await read(WINDOW_START, { variant: 'inexistente' })).toBeNull();
    expect(await read(WINDOW_START, { variant: 'thumb' })).toBeNull();
  });
});

describe('readUrl — tipos visualizáveis (lista de isBrowserViewable)', () => {
  const variantOf = (contentType: string): UploadRow => ({
    ...upload,
    variants: [{ name: 'original', content_type: contentType, size_bytes: 10, etag: '"abc"' }],
  });
  const dispositionOf = async (contentType: string) =>
    new URL((await read(WINDOW_START, {}, variantOf(contentType)))!.url).searchParams.get('response-content-disposition');

  it.each(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'video/mp4'])('%s mantém o inline pedido', async (type) =>
    expect(await dispositionOf(type)).toMatch(/^inline;/),
  );
  it.each(['image/heic', 'image/jxl', 'image/svg+xml', 'application/zip'])('%s é rebaixado para attachment', async (type) =>
    expect(await dispositionOf(type)).toMatch(/^attachment;/),
  );
});
