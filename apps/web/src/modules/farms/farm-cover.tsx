import type { FarmListItem } from '@crm/shared';

/**
 * A capa da fazenda na primeira coluna da lista: a miniatura em 4:3 de 48 px de largura, ou o espaço em
 * areia quando a fazenda não tem foto (nunca imagem inventada). Decorativa: o nome da fazenda já está na linha.
 */
export function FarmCover({ cover }: { cover: FarmListItem['cover'] }) {
  return (
    // 48 × 36 px: 32 + 16 de largura e 32 + 4 de altura, na escala de espaços
    <span
      data-testid={cover ? undefined : 'farm-cover-placeholder'}
      className="relative block h-[calc(var(--space-9)+var(--space-2))] w-[calc(var(--space-9)+var(--space-6))] overflow-hidden rounded-media bg-surface-muted"
    >
      {cover && <img src={cover.thumbUrl} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" />}
    </span>
  );
}
