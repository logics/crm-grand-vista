import type { FarmPhoto, FarmPhotoList } from '@crm/shared';
import type { QueryClient } from '@tanstack/react-query';
import { MEDIA_URL_STALE_TIME_MS } from '../../lib/media-url-recovery.js';
import { tenantQueryKey, useTenantQuery } from '../../shell/tenant-query.js';
import { fetchGalleryPhotos } from './farms-api.js';

// A lista de fotos de uma galeria, com as URLs assinadas de `thumb` e `display`. A grade e o
// visualizador leem a mesma consulta (mesma chave, mesmo `staleTime`): abrir a foto não pede a
// lista de novo, e a recuperação de URL vencida de uma atualiza a outra.

/** Chave da lista de fotos, sem o prefixo do slug (o de `useTenantQuery`). */
const galleryPhotosKeyParts = (farmId: string, galleryId: string | null) =>
  ['farms', farmId, 'galleries', galleryId, 'photos'] as const;

export const galleryPhotosKey = (slug: string, farmId: string, galleryId: string | null) =>
  tenantQueryKey(slug, ...galleryPhotosKeyParts(farmId, galleryId));

/** Fotos da galeria; sem galeria (`null`), nada a pedir. */
export const useGalleryPhotos = (farmId: string, galleryId: string | null) =>
  useTenantQuery(galleryPhotosKeyParts(farmId, galleryId), (slug) => fetchGalleryPhotos(slug, farmId, galleryId!), {
    enabled: galleryId !== null,
    staleTime: MEDIA_URL_STALE_TIME_MS,
  });

/** A lista de outra galeria, pelo mesmo cache: o que já está fresco não vai à rede. */
export const fetchGalleryPhotosCached = (
  queryClient: QueryClient,
  slug: string,
  farmId: string,
  galleryId: string,
): Promise<FarmPhotoList> =>
  queryClient.fetchQuery({
    queryKey: galleryPhotosKey(slug, farmId, galleryId),
    queryFn: () => fetchGalleryPhotos(slug, farmId, galleryId),
    staleTime: MEDIA_URL_STALE_TIME_MS,
  });

/**
 * Como a foto é chamada na tela (texto alternativo, título do visualizador, rótulos e confirmações): a legenda,
 * ou a galeria e a posição ("Sede, foto 3"). O nome do arquivo não é rótulo: é metadado, no subtítulo do
 * visualizador.
 */
export const photoLabel = (photo: Pick<FarmPhoto, 'caption'>, galleryName: string, index: number) =>
  photo.caption ?? `${galleryName}, foto ${index + 1}`;
