// Documentos da fazenda: a tabela única de tipos por extensão, o schema do nome
// do arquivo e os contratos de anexar e listar (`docs/specs/fase-1-fazendas-documentos.md`).
// A tabela é usada pelo front (`accept` e o tipo declarado no envio), pela
// finalidade de envio da API e pela validação do nome: uma lista, três consumidores.
import { z } from 'zod';
import { optionalText } from './text.js';

/** Extensão (sem ponto, minúscula) → `content-type` exato do envio. */
export const FARM_DOCUMENT_TYPES: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  jxl: 'image/jxl',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  csv: 'text/csv',
  txt: 'text/plain',
  kml: 'application/vnd.google-earth.kml+xml',
  kmz: 'application/vnd.google-earth.kmz',
  zip: 'application/zip',
  dwg: 'image/vnd.dwg',
};

/** Os `content-type` distintos da tabela, para a finalidade de envio. */
export const FARM_DOCUMENT_CONTENT_TYPES: readonly string[] = [...new Set(Object.values(FARM_DOCUMENT_TYPES))];

/** O `accept` do seletor de arquivos: por extensão, porque o navegador manda tipo vazio para `.kml` e `.dwg`. */
export const FARM_DOCUMENT_ACCEPT = Object.keys(FARM_DOCUMENT_TYPES)
  .map((extension) => `.${extension}`)
  .join(',');

/** 200 MiB por arquivo (PUT único). */
export const FARM_DOCUMENT_MAX_BYTES = 200 * 1024 ** 2;

/** Teto da listagem, sem paginação: acima dele a resposta traz `truncated`. */
export const FARM_DOCUMENTS_LIMIT = 1000;

export const FARM_DOCUMENT_FILENAME_MAX_LENGTH = 255;

export const FARM_DOCUMENT_FILENAME_REQUIRED_MESSAGE = 'Informe o nome do arquivo.';
export const FARM_DOCUMENT_FILENAME_TOO_LONG_MESSAGE = `O nome do arquivo pode ter no máximo ${FARM_DOCUMENT_FILENAME_MAX_LENGTH} caracteres.`;
export const FARM_DOCUMENT_FILENAME_CHARACTERS_MESSAGE = 'O nome do arquivo não pode conter barras nem caracteres de controle.';
export const FARM_DOCUMENT_TYPE_NOT_ACCEPTED_MESSAGE = 'Este tipo de arquivo não é aceito como documento da fazenda.';
export const FARM_DOCUMENT_TYPE_MISMATCH_MESSAGE = 'A extensão do nome não corresponde ao tipo do arquivo enviado.';
export const FARM_DOCUMENT_CATEGORY_UNKNOWN_MESSAGE = 'Categoria de documento não encontrada.';
export const FARM_DOCUMENT_CATEGORY_INACTIVE_MESSAGE = 'Esta categoria está inativa.';
export const FARM_DOCUMENT_ALREADY_ATTACHED_MESSAGE = 'Este arquivo já foi anexado.';
export const FARM_DOCUMENT_EXTENSION_LOCKED_MESSAGE = 'A extensão do arquivo não pode mudar.';
export const FARM_DOCUMENT_NOTES_MAX_LENGTH = 2000;

/** A extensão do nome, sem ponto e em minúscula; nula sem extensão (`.gitignore` e `nome.` também). */
export function fileExtensionOf(filename: string): string | null {
  const dot = filename.lastIndexOf('.');
  if (dot <= 0 || dot === filename.length - 1) return null;
  return filename.slice(dot + 1).toLowerCase();
}

/** O `content-type` do nome pela extensão, sem distinguir caixa; nulo fora da tabela. Nunca `file.type`. */
export function farmDocumentTypeOf(filename: string): string | null {
  const extension = fileExtensionOf(filename);
  return extension !== null && Object.hasOwn(FARM_DOCUMENT_TYPES, extension) ? FARM_DOCUMENT_TYPES[extension]! : null;
}

/** Se a extensão do nome é a do tipo gravado no envio. */
export const farmDocumentMatchesType = (filename: string, contentType: string) => farmDocumentTypeOf(filename) === contentType;

// eslint-disable-next-line no-control-regex -- é exatamente o que se recusa
const FORBIDDEN_CHARACTERS = /[\u0000-\u001f\u007f-\u009f/\\]/;

/**
 * Nome de arquivo anexado à fazenda, igual no front e na API: sem espaços nas pontas, 1 a 255
 * caracteres, sem barras nem controle, e a extensão aceita pela tabela de tipos de quem o usa.
 */
export const attachedFilenameSchema = (typeOf: (filename: string) => string | null, notAcceptedMessage: string) =>
  z
    .string()
    .trim()
    .min(1, FARM_DOCUMENT_FILENAME_REQUIRED_MESSAGE)
    .max(FARM_DOCUMENT_FILENAME_MAX_LENGTH, FARM_DOCUMENT_FILENAME_TOO_LONG_MESSAGE)
    .refine((name) => !FORBIDDEN_CHARACTERS.test(name), FARM_DOCUMENT_FILENAME_CHARACTERS_MESSAGE)
    .refine((name) => typeOf(name) !== null, notAcceptedMessage);

/** Nome do documento: extensão da tabela de documentos. */
export const farmDocumentFilenameSchema = attachedFilenameSchema(farmDocumentTypeOf, FARM_DOCUMENT_TYPE_NOT_ACCEPTED_MESSAGE);

/** `POST /farms/:id/documents`. A nota não entra no envio: é opcional, pela edição. */
export const attachFarmDocumentSchema = z.object({
  uploadId: z.uuid(),
  categoryId: z.uuid('Informe a categoria do documento.'),
  filename: farmDocumentFilenameSchema,
});

export type AttachFarmDocumentInput = z.infer<typeof attachFarmDocumentSchema>;

/** Se o nome novo guarda a extensão do atual, sem distinguir caixa (a extensão do documento é travada). */
export const farmDocumentExtensionKept = (current: string, next: string) => fileExtensionOf(current) === fileExtensionOf(next);

/**
 * `PATCH /farms/:id/documents/:documentId`: qualquer subconjunto. A nota vazia vira nula e tem até
 * 2.000 caracteres; a extensão travada é conferida pelo serviço contra o nome gravado.
 */
export const updateFarmDocumentSchema = z.object({
  filename: farmDocumentFilenameSchema.optional(),
  notes: optionalText(FARM_DOCUMENT_NOTES_MAX_LENGTH, 'A nota').optional(),
  categoryId: z.uuid('Informe a categoria do documento.').optional(),
});

export type UpdateFarmDocumentInput = z.output<typeof updateFarmDocumentSchema>;

/** Documento anexado à fazenda; a categoria vem com o nome de hoje e se está ativa. */
export interface FarmDocument {
  id: string;
  uploadId: string;
  category: { id: string; name: string; active: boolean };
  filename: string;
  contentType: string;
  sizeBytes: number;
  notes: string | null;
  /** Data do envio, ISO 8601. */
  uploadedAt: string;
}

export interface FarmDocumentList {
  items: FarmDocument[];
  /** Há mais documentos que o teto da listagem. */
  truncated: boolean;
}
