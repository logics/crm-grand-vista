import type { FarmDocument } from '@crm/shared';
import { FileViewer, type FileViewerItem } from '@crm/ui';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { messageOf } from '../../lib/error-message.js';
import { MEDIA_URL_STALE_TIME_MS, mediaId, mediaLoaded, recoverMediaUrl } from '../../lib/media-url-recovery.js';
import { tenantQueryKey, useTenantQuery, useTenantSlug } from '../../shell/tenant-query.js';
import { fetchDocumentUrl } from './farms-api.js';

// O visualizador do documento (`docs/specs/fase-1-fazendas-galerias.md`, seção "Documentos"): o
// `FileViewer` do DS com os documentos que a seção manda, na ordem em que ela os mostra. A URL
// (`?document=`) é da seção; aqui só se lê o que ela diz e se avisa o que a pessoa fez.

/** Tipos que o modal mostra: PDF e as imagens raster que a tabela de documentos aceita abrir no navegador. */
const VIEWER_CONTENT_TYPES: Readonly<Record<string, FileViewerItem['kind']>> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
};

/** `pdf` ou `image` quando o modal mostra o documento; nulo nos demais (que só baixam). */
export const viewerKindOf = (contentType: string): FileViewerItem['kind'] | null =>
  VIEWER_CONTENT_TYPES[contentType.split(';', 1)[0]!.trim().toLowerCase()] ?? null;

const documentUrlKeyParts = (farmId: string, uploadId: string) => ['farms', farmId, 'document-url', uploadId] as const;
const documentUrlKey = (slug: string, farmId: string, uploadId: string) =>
  tenantQueryKey(slug, ...documentUrlKeyParts(farmId, uploadId));

/** A URL `inline` do documento pelo cache: o que já está fresco não vai à rede; o modal só abre com ela em mãos. */
export const fetchDocumentViewUrl = (queryClient: QueryClient, slug: string, farmId: string, uploadId: string): Promise<string> =>
  queryClient.fetchQuery({
    queryKey: documentUrlKey(slug, farmId, uploadId),
    queryFn: () => fetchDocumentUrl(slug, uploadId, 'inline'),
    staleTime: MEDIA_URL_STALE_TIME_MS,
  });

interface FarmDocumentViewerProps {
  farmId: string;
  /** Os documentos que se folheiam, na ordem exibida. */
  documents: readonly FarmDocument[];
  /** O documento da URL (`?document=`); nulo, o visualizador está fechado. */
  documentId: string | null;
  /** Folheou: a URL troca o documento, sem empilhar entrada. */
  onMove: (documentId: string) => void;
  /** Fechar: a seção volta ao que a URL era antes de abrir. */
  onClose: () => void;
  /** A URL pede um documento que não se abre aqui: a seção tira o parâmetro. */
  onDismiss: () => void;
  onDownload: (document: FarmDocument) => void;
  /** Falha de uma ação do visualizador; nulo limpa. */
  onFailure: (message: string | null) => void;
  error: string | null;
}

export function FarmDocumentViewer({
  farmId,
  documents,
  documentId,
  onMove,
  onClose,
  onDismiss,
  onDownload,
  onFailure,
  error,
}: FarmDocumentViewerProps) {
  const slug = useTenantSlug();
  const queryClient = useQueryClient();
  const found = documentId ? documents.findIndex(({ id }) => id === documentId) : -1;
  const current = found >= 0 ? documents[found] : undefined;
  const url = useTenantQuery(
    documentUrlKeyParts(farmId, current?.uploadId ?? ''),
    (tenant) => fetchDocumentUrl(tenant, current!.uploadId, 'inline'),
    { enabled: current !== undefined, staleTime: MEDIA_URL_STALE_TIME_MS },
  );

  // Os vizinhos já vêm pedidos: folhear não espera a rede, e a tecla segurada não perde passos.
  const before = documents[found - 1];
  const after = documents[found + 1];
  useEffect(() => {
    for (const neighbor of [before, after]) {
      if (neighbor) void fetchDocumentViewUrl(queryClient, slug, farmId, neighbor.uploadId).catch(() => undefined);
    }
  }, [before, after, queryClient, slug, farmId]);

  const lost = documentId !== null && found < 0;
  const failed = url.isError;
  useEffect(() => {
    if (lost) onDismiss();
  }, [lost, onDismiss]);
  useEffect(() => {
    if (!failed) return;
    onFailure(messageOf(url.error, 'Não foi possível abrir o arquivo.'));
    onDismiss();
  }, [failed, url.error, onFailure, onDismiss]);

  const items: FileViewerItem[] = documents.map((document) => ({
    id: document.id,
    kind: viewerKindOf(document.contentType) ?? 'image',
    src: document.id === current?.id ? (url.data ?? '') : '',
    title: document.filename,
    subtitle: document.category.name,
  }));
  const documentOf = (item: FileViewerItem) => documents.find(({ id }) => id === item.id);

  /** A URL do destino chega antes de a URL da página mudar: o modal nunca fica com a tela vazia. */
  const move = async (index: number) => {
    const target = documents[index];
    if (!target) return;
    try {
      await fetchDocumentViewUrl(queryClient, slug, farmId, target.uploadId);
      onFailure(null);
      onMove(target.id);
    } catch (cause) {
      onFailure(messageOf(cause, 'Não foi possível abrir o arquivo.'));
    }
  };

  return (
    <FileViewer
      items={items}
      index={current && url.data ? found : null}
      onIndexChange={(index) => void move(index)}
      onClose={onClose}
      onDownload={(item) => {
        const document = documentOf(item);
        if (document) onDownload(document);
      }}
      onOpenInNewTab={(item) => {
        if (item.src) window.open(item.src, '_blank', 'noopener');
      }}
      onImageError={(item) => {
        const document = documentOf(item);
        if (document && item.src) {
          recoverMediaUrl(queryClient, {
            queryKey: documentUrlKey(slug, farmId, document.uploadId),
            media: mediaId(document.uploadId, 'inline'),
          });
        }
      }}
      onImageLoad={(item) => {
        const document = documentOf(item);
        if (document) mediaLoaded(queryClient, mediaId(document.uploadId, 'inline'));
      }}
      // Ao fechar, o foco vai à linha do documento que estava na tela, não à da primeira abertura.
      focusAfterClose={(item) => document.querySelector<HTMLElement>(`button[aria-label="Abrir ${CSS.escape(item.title)}"]`)}
      error={error}
    />
  );
}
