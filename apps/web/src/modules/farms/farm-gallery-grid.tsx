import {
  FARM_PHOTO_ACCEPT,
  FARM_PHOTO_HEIC_MESSAGE,
  FARM_PHOTO_ORIGINAL_MAX_BYTES,
  FARM_GALLERY_NAME_MAX_LENGTH,
  isHeicFilename,
  type FarmGallery,
} from '@crm/shared';
import { Button, Field, Input, MediaUploader, type MediaItem } from '@crm/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { MEDIA_URL_STALE_TIME_MS, mediaId, mediaLoaded, recoverMediaUrl } from '../../lib/media-url-recovery.js';
import { ErrorMessage } from '../../shell/error-message.js';
import { LoadFailedState } from '../../shell/page-state.js';
import { tenantQueryKey, useTenantQuery, useTenantSlug } from '../../shell/tenant-query.js';
import { fetchGalleryPhotos } from './farms-api.js';
import { NEW_GALLERY, galleryUploads, useGalleryUploadsState } from './gallery-uploads.js';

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

/** Texto alternativo da miniatura: sem legenda, o nome da galeria e a posição ("Sede, foto 3"). */
export const photoAlt = (galleryName: string, index: number) => `${galleryName}, foto ${index + 1}`;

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
  /** A galeria acabou de ser criada pelo primeiro envio: a seção a põe na URL, antes de a lista a trazer, para a grade não sair da tela. */
  onCreated?: (id: string) => void;
}

export function FarmGalleryGrid({ farmId, gallery, canEdit, onBack, actions, onCreated }: FarmGalleryGridProps) {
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

  const photos = useTenantQuery(
    ['farms', farmId, 'galleries', galleryId, 'photos'],
    (tenant) => fetchGalleryPhotos(tenant, farmId, galleryId!),
    { enabled: galleryId !== null, staleTime: MEDIA_URL_STALE_TIME_MS },
  );
  const photosKey = tenantQueryKey(slug, 'farms', farmId, 'galleries', galleryId, 'photos');

  // A legenda (#235) vira o `alt` quando existir; até lá, o nome da galeria e a posição.
  const galleryName = gallery?.name ?? name;
  const items: MediaItem[] = (photos.data?.items ?? []).map((photo, index) => ({
    id: photo.id,
    kind: 'photo',
    name: photo.filename,
    alt: photo.caption ?? photoAlt(galleryName, index),
    thumbnail: photo.thumbUrl || undefined,
  }));

  return (
    <div className="flex flex-col gap-5">
      {(onBack || gallery) && (
        <div className="flex items-center gap-3">
          {onBack && (
            <Button variant="ghost" size="sm" icon="arrow-left" onClick={onBack}>
              Todas as galerias
            </Button>
          )}
          {gallery && (
            <h3 className="m-0 min-w-0 flex-1 truncate text-sm font-normal text-text-body">
              <GalleryTitle gallery={gallery} />
            </h3>
          )}
          {gallery && canEdit && actions}
        </div>
      )}
      {photos.isError && (
        <LoadFailedState inline title="Não foi possível carregar as fotos" onRetry={() => void photos.refetch()} />
      )}
      {failure && <ErrorMessage>{failure}</ErrorMessage>}
      {!gallery && !createdId && (
        <Field label="Nome da galeria" error={nameError} className="max-w-96">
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
        screen={screenPhoto}
        onThumbnailError={(item) => recoverMediaUrl(queryClient, { queryKey: photosKey, media: mediaId(item.id, 'thumb') })}
        onThumbnailLoad={(item) => mediaLoaded(queryClient, mediaId(item.id, 'thumb'))}
        uploadLabel="Adicionar fotos"
        dropLabel="Arraste fotos para cá"
        placeholder="Fotos da galeria"
        disabled={!canEdit}
      />
    </div>
  );
}
