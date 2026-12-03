// Finalidade de envio só dos testes, registrada pela mesma API pública que os
// módulos usam: nenhuma finalidade vive em `src/` antes do módulo que a consome.
import { sql } from 'drizzle-orm';
import type { UploadPurpose } from '../../src/storage/purposes.js';

/**
 * O nome atual do arquivo é o `label` da linha consumidora (`support/upload-consumer.ts`),
 * como o de um módulo real, que lê a própria tabela. Sem linha consumidora (o envio ainda
 * não foi adotado, ou foi desvinculado), não há o que ler: nulo.
 */
const authorizeRead: UploadPurpose['authorizeRead'] = async (tx, uploadId) => {
  const { rows } = await tx.execute<{ label: string }>(
    sql`select label from test_upload_consumers where upload_id = ${uploadId}`,
  );
  return rows[0]?.label ?? null;
};

export const TEST_PURPOSE: UploadPurpose = {
  name: 'test_photo',
  permission: 'fazendas.editar',
  variants: {
    original: { required: true, contentTypes: ['image/jpeg', 'image/webp'], maxBytes: 1024 },
    thumb: { required: false, contentTypes: ['image/webp'], maxBytes: 256 },
  },
  authorizeRead,
};

/** Segunda finalidade, para provar que o envio de uma não serve à outra. */
export const TEST_DOCUMENT_PURPOSE: UploadPurpose = {
  name: 'test_document',
  permission: 'fazendas.editar',
  variants: {
    original: { required: true, contentTypes: ['application/pdf'], maxBytes: 1024 },
  },
  authorizeRead,
};

/** Tipo que o navegador não abre: `inline` sai `attachment`. */
export const TEST_ARCHIVE_PURPOSE: UploadPurpose = {
  name: 'test_archive',
  permission: 'fazendas.editar',
  variants: {
    original: { required: true, contentTypes: ['application/zip'], maxBytes: 1024 },
  },
  authorizeRead,
};
