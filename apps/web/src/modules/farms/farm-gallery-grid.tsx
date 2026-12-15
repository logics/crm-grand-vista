import {
  FARM_PHOTO_ACCEPT,
  FARM_PHOTO_HEIC_MESSAGE,
  FARM_PHOTO_ORIGINAL_MAX_BYTES,
  FARM_GALLERY_NAME_MAX_LENGTH,
  farmGalleryNameSchema,
  farmPhotoTypeOf,
  isHeicFilename,
  type FarmGallery,
} from '@crm/shared';
import { Button, Field, Input, MediaUploader, type MediaItem, type MediaUploadOptions, type UploadedMedia } from '@crm/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { messageOf } from '../../lib/error-message.js';
import { MEDIA_URL_STALE_TIME_MS, mediaId, mediaLoaded, recoverMediaUrl } from '../../lib/media-url-recovery.js';
import { ErrorMessage } from '../../shell/error-message.js';
import { LoadFailedState } from '../../shell/page-state.js';
import { tenantQueryKey, useTenantQuery, useTenantSlug } from '../../shell/tenant-query.js';
import { uploadFile } from '../../storage/upload-file.js';
import { attachFarmPhoto, createFarmGallery, fetchGalleryPhotos } from './farms-api.js';
import { generatePhotoVariants } from './photo-variants.js';

// A grade de uma galeria (`docs/specs/fase-1-fazendas-galerias.md`): as fotos da galeria no
// `MediaUploader`, que gera as variantes, envia as três ao R2 e grava cada foto assim que sobe.
// Sem galeria (`gallery` nulo), é o "vazio num gesto": o campo "Nome da galeria" acima da área de
// envio, e a primeira foto cria a galeria. É o mesmo elemento nos dois casos, para a fila de envio
// não ser desmontada quando a galeria recém-criada aparece na lista.

const DEFAULT_GALLERY_NAME = 'Geral';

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

interface UploadResult {
  uploadId: string;
  galleryId: string;
}

interface FarmGalleryGridProps {
  farmId: string;
  gallery: FarmGallery | null;
  canEdit: boolean;
  /** Volta ao índice de galerias; sem ele (galeria única recém-aberta), não há "← Todas as galerias". */
  onBack?: () => void;
  /** O menu "⋯" da galeria (Renomear, Apagar galeria), montado pela seção. */
  actions?: ReactNode;
  /** Releitura da lista de galerias e do histórico depois de uma escrita. */
  onChanged: () => Promise<void>;
  /** A galeria acabou de ser criada pelo primeiro envio: a seção a põe na URL, antes de a lista a trazer, para a grade não sair da tela. */
  onCreated?: (id: string) => void;
}

export function FarmGalleryGrid({ farmId, gallery, canEdit, onBack, actions, onChanged, onCreated }: FarmGalleryGridProps) {
  const slug = useTenantSlug();
  const queryClient = useQueryClient();
  const [name, setName] = useState(DEFAULT_GALLERY_NAME);
  const [nameError, setNameError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // A galeria criada pelo primeiro envio: uma promessa só, para as fotos seguintes a reaproveitarem.
  const creation = useRef<Promise<string> | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const galleryId = gallery?.id ?? createdId;
  // A galeria que a grade mostrava sumiu (apagada): o vazio recomeça, com outro nome e outra criação.
  const hadGallery = useRef(false);
  useEffect(() => {
    if (gallery) hadGallery.current = true;
    else if (hadGallery.current) {
      hadGallery.current = false;
      creation.current = null;
      setCreatedId(null);
      setName(DEFAULT_GALLERY_NAME);
    }
  }, [gallery]);

  const photos = useTenantQuery(
    ['farms', farmId, 'galleries', galleryId, 'photos'],
    (tenant) => fetchGalleryPhotos(tenant, farmId, galleryId!),
    { enabled: galleryId !== null, staleTime: MEDIA_URL_STALE_TIME_MS },
  );
  const photosKey = tenantQueryKey(slug, 'farms', farmId, 'galleries', galleryId, 'photos');

  /** O id da galeria onde as fotos entram; a primeira chamada sem galeria a cria com o nome do campo. */
  const ensureGallery = (): Promise<string> => {
    if (gallery) return Promise.resolve(gallery.id);
    if (!creation.current) {
      const parsed = farmGalleryNameSchema.safeParse(name);
      if (!parsed.success) {
        const message = parsed.error.issues[0]?.message ?? 'Nome inválido.';
        setNameError(message);
        return Promise.reject(new Error(message));
      }
      creation.current = createFarmGallery(slug, farmId, { name: parsed.data }).then(
        async ({ id }) => {
          setCreatedId(id);
          setNameError(null);
          onCreated?.(id);
          await onChanged();
          return id;
        },
        (error: unknown) => {
          // Nome repetido ou fora da regra: a fila mostra a recusa, e o próximo envio tenta de novo.
          creation.current = null;
          setNameError(messageOf(error, 'Não foi possível criar a galeria.'));
          throw error;
        },
      );
    }
    return creation.current;
  };

  const upload = async (file: File, options: MediaUploadOptions): Promise<UploadResult> => {
    options.signal.throwIfAborted();
    // Uma foto por vez: o gerador enfileira, e a variante só existe depois de decodificar o original.
    const variants = await generatePhotoVariants(file);
    const target = await ensureGallery();
    // O tipo do original sai da extensão, nunca de `file.type`.
    const original = new File([file], file.name, { type: farmPhotoTypeOf(file.name) ?? file.type });
    const { uploadId } = await uploadFile(
      slug,
      { purpose: 'farm_photo', variants: { original, display: variants.display.blob, thumb: variants.thumb.blob } },
      options,
    );
    return { uploadId, galleryId: target };
  };

  /** Cada foto é gravada na hora em que o envio dela termina. */
  const attach = async ({ uploadId, galleryId: target }: UploadResult, media: UploadedMedia) => {
    try {
      await attachFarmPhoto(slug, farmId, target, {
        uploadId,
        filename: media.file.name,
        // A prévia que não leu o tamanho devolve 0 ou nada: sem dimensão, em vez de um valor inválido.
        width: media.width || null,
        height: media.height || null,
      });
      setFailure(null);
    } catch (error) {
      setFailure(`“${media.file.name}”: ${messageOf(error, 'Não foi possível gravar a foto.')}`);
    } finally {
      // A lista de galerias (contagem e `preview`), as fotos de cada galeria e o histórico.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: tenantQueryKey(slug, 'farms', farmId, 'galleries') }),
        queryClient.invalidateQueries({ queryKey: tenantQueryKey(slug, 'farms', farmId, 'history') }),
      ]);
    }
  };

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
            onChange={(event) => {
              setName(event.target.value);
              setNameError(null);
            }}
          />
        </Field>
      )}
      <MediaUploader
        aria-label={gallery ? `Fotos de ${gallery.name}` : 'Fotos da nova galeria'}
        upload={upload}
        onUploaded={(result, media) => void attach(result, media)}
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
