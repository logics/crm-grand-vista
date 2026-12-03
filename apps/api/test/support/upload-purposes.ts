// Finalidade de envio só dos testes, registrada pela mesma API pública que os
// módulos usam: nenhuma finalidade vive em `src/` antes do módulo que a consome.
import type { UploadPurpose } from '../../src/storage/purposes.js';

export const TEST_PURPOSE: UploadPurpose = {
  name: 'test_photo',
  permission: 'fazendas.editar',
  variants: {
    original: { required: true, contentTypes: ['image/jpeg', 'image/webp'], maxBytes: 1024 },
    thumb: { required: false, contentTypes: ['image/webp'], maxBytes: 256 },
  },
  authorizeRead: async () => 'foto.jpg',
};

/** Segunda finalidade, para provar que o envio de uma não serve à outra. */
export const TEST_DOCUMENT_PURPOSE: UploadPurpose = {
  name: 'test_document',
  permission: 'fazendas.editar',
  variants: {
    original: { required: true, contentTypes: ['application/pdf'], maxBytes: 1024 },
  },
  authorizeRead: async () => 'documento.pdf',
};
