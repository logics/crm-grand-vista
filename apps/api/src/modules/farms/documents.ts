// Documentos da fazenda (`docs/specs/fase-1-fazendas-documentos.md`): a finalidade
// de envio `farm_document`, a listagem e o anexar. A leitura do arquivo é a rota
// de leitura do storage, que chama o `authorizeRead` daqui.
import { auditedWrites, documentCategories, farmDocuments, farms, type AuditActor, type Transaction } from '@crm/db';
import {
  FARM_DOCUMENTS_LIMIT,
  FARM_DOCUMENT_CATEGORY_INACTIVE_MESSAGE,
  FARM_DOCUMENT_CATEGORY_UNKNOWN_MESSAGE,
  FARM_DOCUMENT_CONTENT_TYPES,
  FARM_DOCUMENT_EXTENSION_LOCKED_MESSAGE,
  FARM_DOCUMENT_MAX_BYTES,
  FARM_DOCUMENT_TYPE_MISMATCH_MESSAGE,
  farmDocumentExtensionKept,
  farmDocumentMatchesType,
  type AttachFarmDocumentInput,
  type FarmDocument,
  type FarmDocumentList,
  type UpdateFarmDocumentInput,
} from '@crm/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { EffectiveAccess } from '../../authorization/effective-access.js';
import { attachUpload, type VerifiedUpload } from '../../storage/attach.js';
import type { UploadPurpose } from '../../storage/purposes.js';
import { farmScopeOf } from './scope.js';
import type { FarmRejection } from './service.js';

/** Quem pode ler vê a fazenda (`fazendas.ver` + escopo de dados); devolve o nome atual do arquivo, ou nulo (404). */
const authorizeRead: UploadPurpose['authorizeRead'] = async (tx, uploadId, access) => {
  if (!access.permissions.has('fazendas.ver')) return null;
  const [row] = await tx
    .select({ filename: farmDocuments.filename })
    .from(farmDocuments)
    .innerJoin(farms, eq(farms.id, farmDocuments.farmId))
    .where(and(eq(farmDocuments.uploadId, uploadId), farmScopeOf(access)));
  return row?.filename ?? null;
};

/** Só a variante `original`, até 200 MiB, nos tipos da tabela única do `shared`. */
export const FARM_DOCUMENT_PURPOSE: UploadPurpose = {
  name: 'farm_document',
  permission: 'fazendas.editar',
  variants: {
    original: { required: true, contentTypes: FARM_DOCUMENT_CONTENT_TYPES, maxBytes: FARM_DOCUMENT_MAX_BYTES },
  },
  authorizeRead,
};

const documentColumns = {
  id: farmDocuments.id,
  uploadId: farmDocuments.uploadId,
  filename: farmDocuments.filename,
  contentType: farmDocuments.contentType,
  sizeBytes: farmDocuments.sizeBytes,
  notes: farmDocuments.notes,
  createdAt: farmDocuments.createdAt,
  categoryId: documentCategories.id,
  categoryName: documentCategories.name,
  categoryActive: documentCategories.active,
};

interface DocumentRow {
  id: string;
  uploadId: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  notes: string | null;
  createdAt: Date;
  categoryId: string;
  categoryName: string;
  categoryActive: boolean;
}

function serialize(row: DocumentRow): FarmDocument {
  return {
    id: row.id,
    uploadId: row.uploadId,
    category: { id: row.categoryId, name: row.categoryName, active: row.categoryActive },
    filename: row.filename,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
    notes: row.notes,
    uploadedAt: row.createdAt.toISOString(),
  };
}

/**
 * A consulta da listagem: a ordem é a do índice `(farm_id, filename collate "pt-BR-x-icu",
 * created_at, id)`, e o `limit` é o teto mais um, para saber se há mais. Exportada para o teste
 * pedir o plano da consulta que a produção executa.
 */
export const farmDocumentsQuery = (tx: Transaction, farmId: string) =>
  tx
    .select(documentColumns)
    .from(farmDocuments)
    .innerJoin(documentCategories, eq(documentCategories.id, farmDocuments.documentCategoryId))
    .where(eq(farmDocuments.farmId, farmId))
    .orderBy(sql`${farmDocuments.filename} collate "pt-BR-x-icu"`, farmDocuments.createdAt, farmDocuments.id)
    .limit(FARM_DOCUMENTS_LIMIT + 1);

/** Os documentos da fazenda, até o teto. A fazenda já foi conferida no escopo por quem chama. */
export async function listFarmDocuments(tx: Transaction, farmId: string): Promise<FarmDocumentList> {
  const rows = await farmDocumentsQuery(tx, farmId);
  return { items: rows.slice(0, FARM_DOCUMENTS_LIMIT).map(serialize), truncated: rows.length > FARM_DOCUMENTS_LIMIT };
}

/** A categoria tem de existir na empresa (a FK não passa pelo RLS) e estar ativa. */
async function categoryRejection(tx: Transaction, categoryId: string): Promise<FarmRejection | null> {
  const [category] = await tx
    .select({ active: documentCategories.active })
    .from(documentCategories)
    .where(eq(documentCategories.id, categoryId));
  if (!category) return { rejected: FARM_DOCUMENT_CATEGORY_UNKNOWN_MESSAGE, field: 'categoryId' };
  return category.active ? null : { rejected: FARM_DOCUMENT_CATEGORY_INACTIVE_MESSAGE, field: 'categoryId' };
}

/** Antes de falar com o R2: a fazenda no escopo (nulo vira 404) e a categoria. */
export async function checkAttachable(
  tx: Transaction,
  access: EffectiveAccess,
  farmId: string,
  categoryId: string,
): Promise<null | 'not-found' | FarmRejection> {
  const [farm] = await tx
    .select({ id: farms.id })
    .from(farms)
    .where(and(eq(farms.id, farmId), farmScopeOf(access)));
  if (!farm) return 'not-found';
  return categoryRejection(tx, categoryId);
}

/** A extensão do nome tem de ser a do tipo que o envio confirmou. Conferida antes da transação. */
export const typeMismatch = (filename: string, verified: VerifiedUpload): FarmRejection | null =>
  farmDocumentMatchesType(filename, verified.original.contentType)
    ? null
    : { rejected: FARM_DOCUMENT_TYPE_MISMATCH_MESSAGE, field: 'filename' };

/**
 * Anexa o envio já conferido no R2. Tudo o que pode recusar vem **antes** do
 * `attachUpload`; depois dele só há o `insert`, e qualquer erro sobe e desfaz a
 * transação inteira (o envio não fica `attached` sem linha consumidora).
 * A fazenda é lida com `FOR KEY SHARE`: a exclusão concorrente não passa no meio.
 */
export async function attachFarmDocument(
  tx: Transaction,
  actor: AuditActor & { tenantId: string },
  access: EffectiveAccess,
  farmId: string,
  input: AttachFarmDocumentInput,
  verified: VerifiedUpload,
): Promise<FarmDocument | 'not-found' | FarmRejection> {
  const [farm] = await tx
    .select({ id: farms.id })
    .from(farms)
    .where(and(eq(farms.id, farmId), farmScopeOf(access)))
    .for('key share', { of: farms });
  if (!farm) return 'not-found';
  const rejection = await categoryRejection(tx, input.categoryId);
  if (rejection) return rejection;

  const { contentType, size } = await attachUpload(tx, verified);
  const created = await auditedWrites(tx, actor).insert(farmDocuments, {
    tenantId: actor.tenantId,
    farmId,
    documentCategoryId: input.categoryId,
    uploadId: input.uploadId,
    filename: input.filename,
    contentType,
    sizeBytes: size,
  });
  const [row] = await tx
    .select(documentColumns)
    .from(farmDocuments)
    .innerJoin(documentCategories, eq(documentCategories.id, farmDocuments.documentCategoryId))
    .where(eq(farmDocuments.id, created.id));
  return serialize(row!);
}

/**
 * Edita nome, nota e categoria; grava só o que mudou. A fazenda no escopo e o documento dela
 * (404 nos dois casos); a extensão do nome é travada; a categoria só é conferida quando troca
 * (a que já estava gravada e ficou inativa continua valendo). Sem mudança efetiva, nada é escrito.
 */
export async function updateFarmDocument(
  tx: Transaction,
  actor: AuditActor & { tenantId: string },
  access: EffectiveAccess,
  farmId: string,
  documentId: string,
  input: UpdateFarmDocumentInput,
): Promise<FarmDocument | 'not-found' | FarmRejection> {
  const [farm] = await tx
    .select({ id: farms.id })
    .from(farms)
    .where(and(eq(farms.id, farmId), farmScopeOf(access)))
    .for('key share', { of: farms });
  if (!farm) return 'not-found';
  const [current] = await tx
    .select()
    .from(farmDocuments)
    .where(and(eq(farmDocuments.id, documentId), eq(farmDocuments.farmId, farmId)))
    .for('update');
  if (!current) return 'not-found';

  const set: Partial<typeof farmDocuments.$inferInsert> = {};
  if (input.filename !== undefined && input.filename !== current.filename) {
    if (!farmDocumentExtensionKept(current.filename, input.filename)) {
      return { rejected: FARM_DOCUMENT_EXTENSION_LOCKED_MESSAGE, field: 'filename' };
    }
    set.filename = input.filename;
  }
  if (input.notes !== undefined && input.notes !== current.notes) set.notes = input.notes;
  if (input.categoryId !== undefined && input.categoryId !== current.documentCategoryId) {
    const rejection = await categoryRejection(tx, input.categoryId);
    if (rejection) return rejection;
    set.documentCategoryId = input.categoryId;
  }
  if (Object.keys(set).length > 0) await auditedWrites(tx, actor).update(farmDocuments, set, eq(farmDocuments.id, documentId));

  const [row] = await tx
    .select(documentColumns)
    .from(farmDocuments)
    .innerJoin(documentCategories, eq(documentCategories.id, farmDocuments.documentCategoryId))
    .where(eq(farmDocuments.id, documentId));
  return serialize(row!);
}

/**
 * Remove o documento por `auditedWrites`: a exclusão física dispara o gatilho
 * `release_storage_upload`, que passa o envio a `deleting` na mesma transação (a
 * `storage-cleanup` apaga o objeto depois). A fazenda é lida no escopo, com
 * `FOR KEY SHARE`, e o documento tem de ser dela; fora disso, 'not-found'.
 */
export async function removeFarmDocument(
  tx: Transaction,
  actor: AuditActor & { tenantId: string },
  access: EffectiveAccess,
  farmId: string,
  documentId: string,
): Promise<'deleted' | 'not-found'> {
  const [farm] = await tx
    .select({ id: farms.id })
    .from(farms)
    .where(and(eq(farms.id, farmId), farmScopeOf(access)))
    .for('key share', { of: farms });
  if (!farm) return 'not-found';
  const removed = await auditedWrites(tx, actor).delete(
    farmDocuments,
    and(eq(farmDocuments.id, documentId), eq(farmDocuments.farmId, farmId))!,
  );
  return removed.length > 0 ? 'deleted' : 'not-found';
}
