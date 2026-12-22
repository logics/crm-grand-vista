import type { FarmGallery, FarmPhoto } from '@crm/shared';
import { Button, FileViewer, type FileViewerItem } from '@crm/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { messageOf } from '../../lib/error-message.js';
import { mediaId, mediaLoaded, recoverMediaUrl } from '../../lib/media-url-recovery.js';
import { useTenantSlug } from '../../shell/tenant-query.js';
import { fetchDocumentUrl } from './farms-api.js';
import { fetchGalleryPhotosCached, galleryPhotosKey, photoLabel, useGalleryPhotos } from './gallery-photos.js';

// O visualizador da galeria aberta (`docs/specs/fase-1-fazendas-galerias.md`): o `FileViewer` do DS
// com as fotos da galeria em `display`. Mora na seção, não na grade: a grade é remontada ao trocar
// de galeria, e o visualizador atravessa essa troca ("Próxima galeria") sem fechar e abrir de novo.
// A URL (`?media=`) é da seção; aqui só se lê o que ela diz e se avisa o que a pessoa fez.

interface FarmPhotoViewerProps {
  farmId: string;
  gallery: FarmGallery;
  /** A galeria depois desta, na ordem do índice; nula na última. */
  next: FarmGallery | null;
  /** A foto da URL (`?media=`); nula, o visualizador está fechado. */
  mediaId: string | null;
  /** Folheou: a URL troca a foto, sem empilhar entrada. */
  onMove: (photoId: string) => void;
  /** Fechar: a seção volta ao que a URL era antes de abrir. */
  onClose: () => void;
  /** A URL pede uma foto que a galeria não tem: a seção tira o parâmetro. */
  onDismiss: () => void;
  /** Cruzou para a seguinte: a lista dela já está no cache; sem foto nenhuma, `firstPhotoId` é nulo. */
  onCross: (next: FarmGallery, firstPhotoId: string | null) => void;
  /** Para onde o foco vai ao fechar, quando não é a miniatura da grade (aberto pela capa no topo da ficha). */
  returnFocus?: (() => HTMLElement | null) | undefined;
}

/** O título é como a foto é chamada (a legenda ou "Sede, foto 3"); o nome do arquivo fica no subtítulo, como metadado. */
const itemOf = (photo: FarmPhoto, index: number, gallery: FarmGallery): FileViewerItem => ({
  id: photo.id,
  kind: 'image',
  src: photo.displayUrl,
  title: photoLabel(photo, gallery.name, index),
  // com legenda, o título não diz a galeria: ela vai junto do arquivo
  subtitle: photo.caption ? `${gallery.name} · ${photo.filename}` : photo.filename,
  caption: photo.caption ?? undefined,
});

export function FarmPhotoViewer({
  farmId,
  gallery,
  next,
  mediaId: wanted,
  onMove,
  onClose,
  onDismiss,
  onCross,
  returnFocus,
}: FarmPhotoViewerProps) {
  const slug = useTenantSlug();
  const queryClient = useQueryClient();
  const photos = useGalleryPhotos(farmId, gallery.id);
  // A falha vale para a foto em que aconteceu: ao folhear, ela sai sozinha.
  const [failed, setFailed] = useState<{ photo: string | null; message: string } | null>(null);
  const failure = failed && failed.photo === wanted ? failed.message : null;
  const setFailure = (message: string | null) => setFailed(message ? { photo: wanted, message } : null);
  const [crossing, setCrossing] = useState(false);

  const list = photos.data?.items ?? [];
  const items = list.map((photo, index) => itemOf(photo, index, gallery));
  const found = wanted ? list.findIndex((photo) => photo.id === wanted) : -1;
  const lost = wanted !== null && photos.isSuccess && found < 0;
  useEffect(() => {
    if (lost) onDismiss();
  }, [lost, onDismiss]);

  const photoOf = (item: FileViewerItem) => list.find((photo) => photo.id === item.id);

  const download = async (item: FileViewerItem) => {
    const photo = photoOf(item);
    if (!photo) return;
    try {
      const url = await fetchDocumentUrl(slug, photo.uploadId, 'attachment');
      const link = window.document.createElement('a');
      link.href = url;
      link.rel = 'noopener';
      link.click();
      setFailure(null);
    } catch (error) {
      setFailure(messageOf(error, 'Não foi possível baixar o arquivo.'));
    }
  };

  const openInNewTab = (item: FileViewerItem) => {
    window.open(item.src, '_blank', 'noopener');
  };

  const cross = async () => {
    if (!next) return;
    setCrossing(true);
    try {
      const other = await fetchGalleryPhotosCached(queryClient, slug, farmId, next.id);
      setFailure(null);
      onCross(next, other.items[0]?.id ?? null);
    } catch (error) {
      setFailure(messageOf(error, 'Não foi possível abrir a próxima galeria.'));
    } finally {
      setCrossing(false);
    }
  };

  return (
    <FileViewer
      items={items}
      index={found >= 0 ? found : null}
      onIndexChange={(index) => {
        const photo = list[index];
        if (photo) onMove(photo.id);
      }}
      onClose={onClose}
      onDownload={(item) => void download(item)}
      onOpenInNewTab={openInNewTab}
      onImageError={(item) => {
        const photo = photoOf(item);
        if (photo) {
          recoverMediaUrl(queryClient, {
            queryKey: galleryPhotosKey(slug, farmId, gallery.id),
            media: mediaId(photo.uploadId, 'display'),
          });
        }
      }}
      onImageLoad={(item) => {
        const photo = photoOf(item);
        if (photo) mediaLoaded(queryClient, mediaId(photo.uploadId, 'display'));
      }}
      // Ao fechar, o foco vai à miniatura da foto que estava na tela: depois de cruzar de galeria, a grade de
      // onde o visualizador abriu já saiu da tela. Aberto pela capa, volta à capa.
      focusAfterClose={(item) =>
        returnFocus?.() ?? document.querySelector<HTMLElement>(`li[data-media-id="${CSS.escape(item.id)}"] button`)
      }
      error={failure}
      end={
        next && (
          // No lugar do "Próximo", um degrau acima de "Anterior" (branco): o dourado é o destaque do palco
          // escuro, onde o verde some. É a única peça dourada da vista.
          <Button
            variant="accent"
            size="lg"
            iconRight="arrow-right"
            className="max-w-full min-w-0"
            disabled={crossing}
            onClick={() => void cross()}
          >
            <span className="truncate">{crossing ? 'Carregando…' : `Próxima galeria: ${next.name}`}</span>
          </Button>
        )
      }
    />
  );
}
