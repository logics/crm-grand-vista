import { FIELD_REGISTRY, farmPriceSummary, municipalityLabel, type FarmCover, type FarmDetail } from '@crm/shared';
import { Button, Card, SpecList, cn, focusRing, mediaFill, mediaFrame } from '@crm/ui';
import { useQueryClient } from '@tanstack/react-query';
import { mediaId, mediaLoaded, recoverMediaUrl } from '../../lib/media-url-recovery.js';
import { useCan } from '../../shell/tenant-access.js';
import { useTenantSlug } from '../../shell/tenant-query.js';
import { useAreaFormatter } from '../settings/display-context.js';
import { farmDetailKey } from './farm-detail.js';
import { FARM_COVER_TRIGGER, useOpenFarmPhoto } from './farm-galleries-section.js';

// O topo da ficha: a capa grande ao lado do que decide a leitura (preço, área, município e corretor). A
// capa é a mesma da lista (a escolhida, senão a primeira foto da primeira galeria) e abre o visualizador
// da galeria dela. Sem foto, o resumo ocupa a largura toda, sem moldura vazia; quem edita ganha o atalho
// para as Galerias, onde o envio acontece. Os mesmos quatro dados seguem completos em Dados.

const fields = FIELD_REGISTRY.farms.fields;

/** Leva a ficha até a seção Galerias e põe o foco no título dela, para o leitor de tela seguir junto. */
function goToGalleries() {
  const heading = document.querySelector<HTMLElement>('[data-section="galleries"] h3');
  if (!heading) return;
  heading.tabIndex = -1;
  heading.scrollIntoView({ block: 'start', behavior: 'smooth' });
  heading.focus({ preventScroll: true });
}

function CoverPhoto({ farm, cover }: { farm: FarmDetail; cover: FarmCover }) {
  const slug = useTenantSlug();
  const queryClient = useQueryClient();
  const openPhoto = useOpenFarmPhoto();
  const media = mediaId(cover.photoId, 'cover');
  return (
    <div className="relative">
      {/* O botão é a própria moldura (3:2; 4:3 no celular, como a foto sai da câmera), que reserva o espaço antes
          da carga: o anel de foco é dele, e o `overflow-hidden` da moldura não o corta. */}
      <button
        type="button"
        {...{ [FARM_COVER_TRIGGER]: '' }}
        aria-label={cover.caption ? `Abrir a foto de capa: ${cover.caption}` : 'Abrir a foto de capa'}
        className={cn(mediaFrame, focusRing, 'aspect-[3/2] w-full cursor-zoom-in max-mobile:aspect-[4/3]')}
        onClick={() => openPhoto(cover.galleryId, cover.photoId)}
      >
        <img
          // a `display`, a mesma que o visualizador abre: a `thumb` (640) fica borrada nesta largura
          src={cover.displayUrl}
          alt={cover.caption ?? `Foto de capa: ${farm.name}`}
          className={mediaFill}
          onError={() => recoverMediaUrl(queryClient, { queryKey: farmDetailKey(slug, farm.id), media })}
          onLoad={() => mediaLoaded(queryClient, media)}
        />
      </button>
      {farm.photoCount > 1 && (
        <Button variant="secondary" size="sm" className="absolute right-5 bottom-5" onClick={goToGalleries}>
          {`Ver as ${farm.photoCount} fotos`}
        </Button>
      )}
    </div>
  );
}

export function FarmSummary({ farm }: { farm: FarmDetail }) {
  const formatArea = useAreaFormatter();
  const canEdit = useCan('fazendas.editar');
  const cover = farm.cover ?? null;
  const items = [
    // o rótulo da coluna da lista, que mostra o mesmo resumo (reais ou sacas)
    { label: fields.asking_price.label, value: farmPriceSummary(farm, { withAreaBasis: true }), emphasis: true },
    { label: fields.total_area_ha.label, value: formatArea(farm.totalAreaHa), emphasis: true },
    { label: fields.municipality_ibge_code.label, value: municipalityLabel(farm.municipality) },
    { label: fields.responsible_user_id.label, value: farm.responsible.name },
  ];
  return (
    <Card aria-label="Resumo da fazenda" data-farm-summary="">
      {cover ? (
        <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-center gap-9 max-mobile:grid-cols-1 max-mobile:gap-6">
          <CoverPhoto farm={farm} cover={cover} />
          <SpecList columns={1} items={items} />
        </div>
      ) : (
        <div className="flex flex-col items-start gap-6">
          <SpecList columns={4} items={items} className="w-full" />
          {canEdit && (
            // Leva ao envio, não envia: o rótulo diz o destino, e não repete o "Adicionar fotos" da seção.
            <Button variant="secondary" size="sm" icon="arrow-down" onClick={goToGalleries}>
              Ir para Galerias
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
