import {
  FARM_PHOTO_ACCEPT,
  FARM_PHOTO_HEIC_MESSAGE,
  FARM_PHOTO_ORIGINAL_MAX_BYTES,
  FARM_GALLERY_NAME_MAX_LENGTH,
  FARM_PHOTOS_PER_GALLERY_LIMIT,
  isHeicFilename,
  type FarmGallery,
  type FarmPhoto,
} from '@crm/shared';
import {
  Button,
  ConfirmDialog,
  Dialog,
  Field,
  Input,
  MediaUploader,
  SelectionBar,
  removalNotice,
  type MediaItem,
  type MediaTileAction,
} from '@crm/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useParams } from 'react-router';
import { messageOf } from '../../lib/error-message.js';
import { mediaId, mediaLoaded, recoverMediaUrl } from '../../lib/media-url-recovery.js';
import { ErrorMessage } from '../../shell/error-message.js';
import { LoadFailedState } from '../../shell/page-state.js';
import { tenantQueryKey, useTenantSlug } from '../../shell/tenant-query.js';
import { moveFarmPhotos, removeFarmPhotos, reorderFarmPhotos, setFarmCover, updateFarmPhoto } from './farms-api.js';
import { FarmPhotoCaptionDialog } from './farm-photo-caption-dialog.js';
import { FarmPhotoMoveDialog } from './farm-photo-move-dialog.js';
import { galleryPhotosKey, useGalleryPhotos } from './gallery-photos.js';
import { NEW_GALLERY, galleryUploads, useGalleryUploadStatus, useGalleryUploadsState } from './gallery-uploads.js';

// A grade de uma galeria (`docs/specs/fase-1-fazendas-galerias.md`): as fotos da galeria no
// `MediaUploader`, ligado à fila de envio da galeria (`gallery-uploads.ts`), que gera as variantes,
// envia as três ao R2 e grava cada foto assim que sobe, mesmo com esta grade fora da tela.
// Sem galeria (`gallery` nulo), é o "vazio num gesto": o campo "Nome da galeria" acima da área de
// envio, e a primeira foto cria a galeria.

/** "Sede · 23": o nome da galeria e a contagem de fotos, no cartão do índice e no cabeçalho da grade. */
export function GalleryTitle({ gallery }: { gallery: Pick<FarmGallery, 'name' | 'photoCount'> }) {
  return (
    <>
      <span className="font-semibold">{gallery.name}</span>
      <span className="text-text-muted"> · {gallery.photoCount}</span>
    </>
  );
}

/**
 * "Enviando 12 de 40", enquanto a fila da galeria tem fotos subindo, e "2 fotos com falha no envio" ao lado,
 * se houver: no cartão do índice e no cabeçalho da grade. `uploadsKey` é a chave da fila (o id da galeria,
 * ou `NEW_GALLERY` no vazio).
 */
export function GalleryUploadProgress({ uploadsKey }: { uploadsKey: string }) {
  const slug = useTenantSlug();
  const farmId = useParams().id ?? '';
  const { done, total, failed } = useGalleryUploadStatus(slug, farmId, uploadsKey);
  const sending = total - done - failed;
  if (sending <= 0 && failed === 0) return null;
  return (
    <span className="flex flex-wrap gap-x-3 text-xs" role="status">
      {sending > 0 && (
        <span className="text-text-muted">
          Enviando {done} de {total}
        </span>
      )}
      {failed > 0 && (
        <span className="text-status-danger-fg">
          {failed === 1 ? '1 foto com falha no envio' : `${failed} fotos com falha no envio`}
        </span>
      )}
    </span>
  );
}

/** Sem legenda, a foto é chamada pela galeria e pela posição ("Sede, foto 3"). */
export const photoAlt = (galleryName: string, index: number) => `${galleryName}, foto ${index + 1}`;

/**
 * Como a foto é chamada na tela (texto alternativo, título do visualizador, rótulos e confirmações): a legenda,
 * ou "Sede, foto 3". O nome do arquivo não é rótulo: é metadado, no subtítulo do visualizador.
 */
export const photoLabel = (photo: Pick<FarmPhoto, 'caption'>, galleryName: string, index: number) =>
  photo.caption ?? photoAlt(galleryName, index);

/** O selo da capa sobre a miniatura. */
const COVER_BADGE = 'Capa';

/** HEIC é recusado antes da fila, com a mensagem própria. */
const screenPhoto = (file: File) => (isHeicFilename(file.name) ? FARM_PHOTO_HEIC_MESSAGE : null);

interface FarmGalleryGridProps {
  farmId: string;
  gallery: FarmGallery | null;
  canEdit: boolean;
  /** Volta ao índice de galerias; sem ele (galeria única recém-aberta), não há "← Todas as galerias". */
  onBack?: () => void;
  /** O menu "⋯" da galeria (Renomear, Apagar galeria), montado pela seção. */
  actions?: ReactNode;
  /** Clique na miniatura: a seção abre o visualizador nessa foto (`?media=`). */
  onOpenPhoto?: (photoId: string) => void;
  /** Todas as galerias da fazenda: o "Mover para…" lista as outras. */
  galleries?: readonly FarmGallery[];
  /** A galeria acabou de ser criada pelo primeiro envio: a seção a põe na URL, antes de a lista a trazer, para a grade não sair da tela. */
  onCreated?: (id: string) => void;
}

export function FarmGalleryGrid({
  farmId,
  gallery,
  canEdit,
  onBack,
  actions,
  onOpenPhoto,
  galleries = [],
  onCreated,
}: FarmGalleryGridProps) {
  const slug = useTenantSlug();
  const queryClient = useQueryClient();
  // A fila de envio não é desta grade: mora no store do módulo e segue enviando quando a grade sai da
  // tela. A grade é uma por galeria (a seção a remonta ao trocar), então a fila é a mesma a vida toda dela.
  const [uploads] = useState(() => galleryUploads({ slug, farmId, queryClient }, gallery?.id ?? NEW_GALLERY));
  const { name, nameError, failure, galleryId: createdId } = useGalleryUploadsState(uploads);
  useEffect(() => {
    uploads.setOnCreated(onCreated ?? null);
    return () => uploads.setOnCreated(null);
  }, [uploads, onCreated]);
  const galleryId = gallery?.id ?? createdId;

  const photos = useGalleryPhotos(farmId, galleryId);
  const photosKey = galleryPhotosKey(slug, farmId, galleryId);

  // A foto é chamada pela legenda ou por "Sede, foto 3"; embaixo da miniatura, só a legenda.
  const galleryName = gallery?.name ?? name;
  const items: MediaItem[] = (photos.data?.items ?? []).map((photo, index) => ({
    id: photo.id,
    kind: 'photo',
    name: photoLabel(photo, galleryName, index),
    caption: photo.caption,
    thumbnail: photo.thumbUrl || undefined,
    ...(photo.isCover ? { badge: COVER_BADGE } : {}),
  }));

  // Modo "Selecionar": a seleção é desta grade; some ao sair do modo ou ao trocar de galeria (a grade é uma por galeria).
  const [selecting, setSelecting] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const selectButton = useRef<HTMLButtonElement>(null);
  /** Os ids a mover (pelo "⋯": um; pela barra: os selecionados) e a pergunta de remover, enquanto abertos. */
  const [movingIds, setMovingIds] = useState<string[] | null>(null);
  const [removing, setRemoving] = useState<{ ids: string[]; open: boolean } | null>(null);

  const [captioning, setCaptioning] = useState<FarmPhoto | null>(null);
  const [actionFailure, setActionFailure] = useState<string | null>(null);
  const labelOf = (id: string) => items.find((item) => item.id === id)?.name;
  /** O "⋯" da foto na grade, para devolver o foco quando o diálogo da legenda fecha (a legenda nova muda o rótulo). */
  const tileMenuOf = (photo: FarmPhoto) =>
    document.querySelector<HTMLElement>(`li[data-media-id="${photo.id}"] button[aria-label^="Ações de "]`);
  const photoOf = (item: MediaItem) => photos.data?.items.find((photo) => photo.id === item.id);

  /** A legenda grava, e a grade, o visualizador (mesma consulta) e o histórico da ficha releem. */
  const saveCaption = async (photo: FarmPhoto, caption: string | null) => {
    await updateFarmPhoto(slug, farmId, photo.id, { caption });
    setCaptioning(null);
    setActionFailure(null);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: photosKey }),
      queryClient.invalidateQueries({ queryKey: tenantQueryKey(slug, 'farms', farmId, 'history') }),
    ]);
  };

  /** A capa é da fazenda: o selo muda de foto, mesmo se a anterior está em outra galeria, e a lista de fazendas muda de miniatura. */
  const chooseCover = async (photo: FarmPhoto) => {
    try {
      await setFarmCover(slug, farmId, photo.id);
      setActionFailure(null);
    } catch (error) {
      setActionFailure(messageOf(error, 'Não foi possível escolher a capa.'));
    } finally {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: tenantQueryKey(slug, 'farms', farmId, 'galleries') }),
        queryClient.invalidateQueries({ queryKey: tenantQueryKey(slug, 'farms') }),
      ]);
    }
  };

  /** A seleção só tem fotos que ainda estão na galeria (mover ou remover por outro caminho as tira). */
  const present = new Set(photos.data?.items.map((photo) => photo.id));
  const selectedIds = selection.filter((id) => present.has(id));

  /** Sai do modo; `refocus` (teclado) leva o foco ao "Selecionar", que só volta à tela depois desta renderização. */
  const refocusSelect = useRef(false);
  const leaveSelection = (refocus = false) => {
    refocusSelect.current = refocus;
    setSelecting(false);
    setSelection([]);
  };
  useEffect(() => {
    if (!selecting && refocusSelect.current) {
      refocusSelect.current = false;
      selectButton.current?.focus();
    }
  }, [selecting]);
  // `Esc` sai do modo, a não ser que haja um diálogo ou menu aberto: aí ele fecha só esse. O ouvinte
  // entra na captura, antes do Radix fechar a camada, para a decisão ver o que estava aberto no `Esc`.
  useEffect(() => {
    if (!selecting) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [data-radix-popper-content-wrapper]')) return;
      leaveSelection(true);
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [selecting]);

  const uploadButton = () =>
    Array.from(document.querySelectorAll<HTMLElement>('button')).find((button) => button.textContent === 'Adicionar fotos') ??
    null;

  /** Mover, remover e reordenar mudam as listas de fotos, os cartões das galerias, a capa da lista de fazendas e o histórico. */
  const refreshAfterChange = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: tenantQueryKey(slug, 'farms', farmId, 'galleries') }),
      queryClient.invalidateQueries({ queryKey: tenantQueryKey(slug, 'farms') }),
    ]);

  const moveTo = async (ids: string[], targetId: string) => {
    try {
      await moveFarmPhotos(slug, farmId, ids, targetId);
    } finally {
      // a margem recusada não muda nada, mas outro corretor pode ter mudado: relê de qualquer jeito
      await refreshAfterChange();
    }
    setMovingIds(null);
    setActionFailure(null);
    leaveSelection();
  };

  const removePhotos = async (ids: string[]) => {
    try {
      await removeFarmPhotos(slug, farmId, ids);
      setActionFailure(null);
      leaveSelection();
    } catch (error) {
      setActionFailure(messageOf(error, 'Não foi possível remover as fotos.'));
    } finally {
      await refreshAfterChange();
    }
  };

  /** A nova ordem aparece de imediato; se a API recusa (a lista mudou), a grade volta ao que o servidor tem. */
  const reorder = async (ids: string[]) => {
    const current = photos.data?.items;
    if (!current || galleryId === null) return;
    queryClient.setQueryData(photosKey, { items: ids.flatMap((id) => current.filter((photo) => photo.id === id)) });
    try {
      await reorderFarmPhotos(slug, farmId, galleryId, ids);
      setActionFailure(null);
    } catch (error) {
      setActionFailure(messageOf(error, 'Não foi possível salvar a nova ordem.'));
    } finally {
      await refreshAfterChange();
    }
  };

  const subjectOf = (ids: string[]) => (ids.length === 1 ? (labelOf(ids[0]!) ?? '1 foto') : `${ids.length} fotos`);

  const tileActions = canEdit
    ? (item: MediaItem): MediaTileAction[] => {
        const photo = photoOf(item);
        if (!photo) return [];
        return [
          { label: 'Editar legenda', icon: 'pencil', onSelect: () => setCaptioning(photo) },
          { label: 'Mover para…', icon: 'arrow-right', onSelect: () => setMovingIds([photo.id]) },
          // Não há "deixar de ser capa": a que já é a capa não oferece o item.
          ...(photo.isCover
            ? []
            : [{ label: 'Usar como capa', icon: 'image' as const, onSelect: () => void chooseCover(photo) }]),
          { label: 'Remover', icon: 'trash-2', tone: 'danger', onSelect: () => setRemoving({ ids: [photo.id], open: true }) },
        ];
      }
    : undefined;

  // O cabeçalho da grade é a linha do botão de envio do `MediaUploader`: com fotos, "Adicionar fotos" fica no
  // fim dela, depois do "Selecionar" e do "⋯"; sem fotos, ela fica acima da área de envio.
  const header = (onBack || gallery) && (
    <>
      {onBack && (
        // no celular, o voltar tem a linha dele: o título não é espremido pelas ações
        <div className="max-mobile:basis-full">
          <Button variant="ghost" size="sm" icon="arrow-left" onClick={onBack}>
            Todas as galerias
          </Button>
        </div>
      )}
      {gallery && (
        // 160 de mínimo no celular: antes de truncar o nome, o "Adicionar fotos" desce para a linha seguinte
        <h3 className="m-0 min-w-0 flex-1 truncate text-sm font-regular text-text-body max-mobile:min-w-[calc(4*var(--space-10))]">
          <GalleryTitle gallery={gallery} />
        </h3>
      )}
      <GalleryUploadProgress uploadsKey={gallery?.id ?? NEW_GALLERY} />
      {canEdit && items.length > 0 && !selecting && (
        <Button
          ref={selectButton}
          variant="ghost"
          size="sm"
          className="max-mobile:h-control-height-lg"
          onClick={() => setSelecting(true)}
        >
          Selecionar
        </Button>
      )}
      {gallery && canEdit && actions}
    </>
  );

  return (
    // com a barra de seleção fixa no rodapé, o fim da grade ganha folga para não ficar sob ela
    <div className={selecting ? 'flex flex-col gap-5 pb-[calc(3*var(--space-10))]' : 'flex flex-col gap-5'}>
      {photos.isError && (
        <LoadFailedState inline title="Não foi possível carregar as fotos" onRetry={() => void photos.refetch()} />
      )}
      {(failure ?? actionFailure) && <ErrorMessage>{failure ?? actionFailure}</ErrorMessage>}
      {!gallery && !createdId && (
        <Field label="Nome da galeria" error={nameError} className="max-w-[calc(4*var(--space-13))]">
          <Input
            value={name}
            maxLength={FARM_GALLERY_NAME_MAX_LENGTH}
            onChange={(event) => uploads.setName(event.target.value)}
          />
        </Field>
      )}
      <MediaUploader
        aria-label={gallery ? `Fotos de ${gallery.name}` : 'Fotos da nova galeria'}
        queue={uploads.queue}
        items={items}
        accept={FARM_PHOTO_ACCEPT}
        maxSize={FARM_PHOTO_ORIGINAL_MAX_BYTES}
        maxFiles={FARM_PHOTOS_PER_GALLERY_LIMIT}
        screen={screenPhoto}
        onOpen={onOpenPhoto && ((item) => onOpenPhoto(item.id))}
        onReorder={canEdit ? (ids) => void reorder(ids) : undefined}
        selectable={selecting}
        selectedIds={selectedIds}
        onSelectionChange={setSelection}
        tileActions={tileActions}
        onThumbnailError={(item) => recoverMediaUrl(queryClient, { queryKey: photosKey, media: mediaId(item.id, 'thumb') })}
        onThumbnailLoad={(item) => mediaLoaded(queryClient, mediaId(item.id, 'thumb'))}
        header={header}
        uploadLabel="Adicionar fotos"
        dropLabel={items.length > 0 ? 'Solte as fotos para enviar' : 'Arraste fotos para cá'}
        placeholder="Fotos da galeria"
        readOnly={!canEdit}
        // a contagem do índice já é conhecida: molduras no lugar do falso vazio até a lista chegar
        loading={gallery && photos.isPending ? gallery.photoCount : 0}
      />
      {selecting && (
        <SelectionBar
          summary={
            selectedIds.length === 0
              ? 'Nenhuma selecionada'
              : `${selectedIds.length} ${selectedIds.length === 1 ? 'selecionada' : 'selecionadas'}`
          }
          onSelectAll={selectedIds.length < present.size ? () => setSelection(items.map((item) => item.id)) : undefined}
          onClear={selectedIds.length > 0 ? () => setSelection([]) : undefined}
        >
          <Button
            variant="secondary"
            icon="arrow-right"
            disabled={selectedIds.length === 0}
            onClick={() => setMovingIds(selectedIds)}
          >
            Mover para…
          </Button>
          <Button
            variant="danger"
            icon="trash-2"
            disabled={selectedIds.length === 0}
            onClick={() => setRemoving({ ids: selectedIds, open: true })}
          >
            Remover
          </Button>
          <Button variant="ghost" onClick={() => leaveSelection(true)}>
            Cancelar
          </Button>
        </SelectionBar>
      )}
      <Dialog open={movingIds !== null} onOpenChange={(open) => !open && setMovingIds(null)}>
        {movingIds && (
          <FarmPhotoMoveDialog
            subject={subjectOf(movingIds)}
            targets={galleries.filter((other) => other.id !== galleryId)}
            onMove={(targetId) => moveTo(movingIds, targetId)}
            focusAfterClose={() =>
              // a barra só tem o botão se o modo seguiu (cancelou ou foi recusado); mover com sucesso a tirou da tela
              (Array.from(document.querySelectorAll<HTMLElement>('[data-slot="selection-bar"] button')).find(
                (button) => button.textContent === 'Mover para…',
              ) ??
                selectButton.current) ||
              uploadButton()
            }
          />
        )}
      </Dialog>
      <ConfirmDialog
        open={removing?.open ?? false}
        onOpenChange={(open) => setRemoving((current) => current && { ...current, open })}
        title={removing ? `Remover ${subjectOf(removing.ids)}?` : ''}
        description={
          removing &&
          `${removalNotice(removing.ids.length)}${
            removing.ids.some((id) => photos.data?.items.find((photo) => photo.id === id)?.isCover)
              ? ' A capa da fazenda passa a ser a primeira foto da primeira galeria.'
              : ''
          }`
        }
        confirmLabel="Remover"
        confirmIcon="trash-2"
        onConfirm={() => removing && void removePhotos(removing.ids)}
        focusAfterConfirm={uploadButton}
      />
      <Dialog open={captioning !== null} onOpenChange={(open) => !open && setCaptioning(null)}>
        {captioning && (
          <FarmPhotoCaptionDialog
            photo={captioning}
            onSave={(caption) => saveCaption(captioning, caption)}
            focusAfterClose={() => tileMenuOf(captioning)}
          />
        )}
      </Dialog>
    </div>
  );
}
