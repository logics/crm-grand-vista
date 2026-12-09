import {
  FARM_DOCUMENT_ACCEPT,
  FARM_DOCUMENT_MAX_BYTES,
  farmDocumentTypeOf,
  isBrowserViewable,
  type FarmDocument,
  type UpdateFarmDocumentInput,
} from '@crm/shared';
import {
  DocumentManager,
  type DocumentCategory,
  type DocumentChanges,
  type DocumentItem,
  type DocumentUploadOptions,
} from '@crm/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router';
import { LoadFailedState, LoadingState } from '../../shell/page-state.js';
import { useCan } from '../../shell/tenant-access.js';
import { tenantQueryKey, useTenantQuery, useTenantSlug } from '../../shell/tenant-query.js';
import { uploadFile } from '../../storage/upload-file.js';
import {
  attachFarmDocument,
  deleteFarmDocument,
  fetchDocumentCategories,
  fetchDocumentUrl,
  fetchFarmDocuments,
  updateFarmDocument,
} from './farms-api.js';

// Seção "Documentos" da ficha da fazenda (`docs/specs/fase-1-fazendas-documentos.md`):
// os documentos agrupados pelas categorias da empresa. O envio sobe direto ao R2 e
// só depois o documento é anexado; abrir e baixar pedem a URL assinada no clique.

const useFarmDocuments = (farmId: string) =>
  useTenantQuery(['farms', farmId, 'documents'], (slug) => fetchFarmDocuments(slug, farmId));

/** Título da seção, com a contagem: "Documentos · 12" ("1.000+" quando a lista foi cortada no teto). */
export function FarmDocumentsTitle() {
  const farmId = useParams().id ?? '';
  const { data } = useFarmDocuments(farmId);
  if (!data) return 'Documentos';
  const count = data.truncated ? `${data.items.length.toLocaleString('pt-BR')}+` : String(data.items.length);
  return `Documentos · ${count}`;
}

/** Categorias ativas da empresa mais as que ainda têm documento, com o `active` que a API trouxe (o documento nunca some da tela). */
function categoriesOf(active: { id: string; name: string }[], documents: readonly FarmDocument[]): DocumentCategory[] {
  const known = new Set(active.map(({ id }) => id));
  const extra = new Map<string, DocumentCategory>();
  for (const { category } of documents) {
    if (!known.has(category.id) && !extra.has(category.id)) extra.set(category.id, category);
  }
  return [...active.map((category) => ({ ...category, active: true })), ...extra.values()];
}

const toItem = (document: FarmDocument): DocumentItem => ({
  id: document.id,
  categoryId: document.category.id,
  name: document.filename,
  size: document.sizeBytes,
  contentType: document.contentType,
  uploadedAt: document.uploadedAt,
  ...(document.notes ? { notes: document.notes } : {}),
});

export function FarmDocumentsSection() {
  const slug = useTenantSlug();
  const farmId = useParams().id ?? '';
  const canEdit = useCan('fazendas.editar');
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<string | null>(null);
  const documents = useFarmDocuments(farmId);
  const categories = useTenantQuery(['document-categories', 'active'], fetchDocumentCategories);

  if (documents.isPending || categories.isPending) return <LoadingState />;
  if (!documents.data || !categories.data) {
    return (
      <LoadFailedState
        inline
        title="Não foi possível carregar os documentos"
        onRetry={() => {
          void documents.refetch();
          void categories.refetch();
        }}
      />
    );
  }
  const { items, truncated } = documents.data;

  /** O arquivo sobe com o tipo da tabela pela extensão (o `file.type` vem vazio para `.kml` e `.dwg`) e, concluído, é anexado. */
  const upload = async (file: File, { categoryId, onProgress, signal }: DocumentUploadOptions) => {
    const contentType = farmDocumentTypeOf(file.name);
    if (!contentType) throw new Error('Este tipo de arquivo não é aceito como documento da fazenda.');
    try {
      const { uploadId } = await uploadFile(
        slug,
        { purpose: 'farm_document', variants: { original: new File([file], file.name, { type: contentType }) } },
        { onProgress, signal },
      );
      const created = await attachFarmDocument(slug, farmId, { uploadId, categoryId, filename: file.name });
      setFailure(null);
      return created;
    } catch (error) {
      if (!signal.aborted) setFailure(error instanceof Error ? error.message : 'Não foi possível enviar o arquivo.');
      throw error;
    }
  };

  const download = async (item: DocumentItem) => {
    const document = items.find(({ id }) => id === item.id);
    if (!document) return;
    try {
      const url = await fetchDocumentUrl(slug, document.uploadId, 'attachment');
      const link = window.document.createElement('a');
      link.href = url;
      link.rel = 'noopener';
      link.click();
      setFailure(null);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Não foi possível baixar o arquivo.');
    }
  };

  /** Só o que mudou vai ao `PATCH`; a nota vazia e a ausente são a mesma coisa. */
  const edit = async (item: DocumentItem, changes: DocumentChanges) => {
    const document = items.find(({ id }) => id === item.id);
    if (!document) return;
    const body: UpdateFarmDocumentInput = {
      ...(changes.name !== document.filename ? { filename: changes.name } : {}),
      ...(changes.notes !== (document.notes ?? '') ? { notes: changes.notes } : {}),
      ...(changes.categoryId !== document.category.id ? { categoryId: changes.categoryId } : {}),
    };
    if (Object.keys(body).length === 0) return;
    try {
      await updateFarmDocument(slug, farmId, document.id, body);
      setFailure(null);
      void queryClient.invalidateQueries({ queryKey: tenantQueryKey(slug, 'farms', farmId, 'documents') });
      void queryClient.invalidateQueries({ queryKey: tenantQueryKey(slug, 'farms', farmId, 'history') });
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Não foi possível salvar o documento.');
    }
  };

  /**
   * A aba abre já no clique, antes do pedido da URL: aberta depois do `await`, o
   * navegador a trataria como pop-up e a barraria. Pedida a URL, a aba segue para
   * ela; se o pedido falha, a aba em branco fecha.
   */
  const open = async (item: DocumentItem) => {
    const document = items.find(({ id }) => id === item.id);
    if (!document) return;
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    try {
      const url = await fetchDocumentUrl(slug, document.uploadId, 'inline');
      if (tab) tab.location.href = url;
      else window.open(url, '_blank', 'noopener');
      setFailure(null);
    } catch (error) {
      tab?.close();
      setFailure(error instanceof Error ? error.message : 'Não foi possível abrir o arquivo.');
    }
  };

  const refresh = () => queryClient.invalidateQueries({ queryKey: tenantQueryKey(slug, 'farms', farmId, 'documents') });

  /** Confirmada no diálogo do `DocumentManager`. A lista recarrega também na recusa (documento já removido em outra aba). */
  const remove = async (item: DocumentItem) => {
    try {
      await deleteFarmDocument(slug, farmId, item.id);
      setFailure(null);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Não foi possível remover o documento.');
    } finally {
      await refresh();
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {failure && (
        <p role="alert" className="m-0 text-sm text-status-danger-fg">
          {failure}
        </p>
      )}
      <DocumentManager
        categories={categoriesOf(categories.data, items)}
        documents={items.map(toItem)}
        truncated={truncated}
        accept={FARM_DOCUMENT_ACCEPT}
        maxSize={FARM_DOCUMENT_MAX_BYTES}
        upload={canEdit ? upload : undefined}
        onUploaded={() => void refresh()}
        onDownload={(item) => void download(item)}
        onOpen={(item) => void open(item)}
        canOpen={({ contentType }) => !!contentType && isBrowserViewable(contentType)}
        onEdit={canEdit ? (item, changes) => void edit(item, changes) : undefined}
        onRemove={canEdit ? (item) => void remove(item) : undefined}
      />
    </div>
  );
}
