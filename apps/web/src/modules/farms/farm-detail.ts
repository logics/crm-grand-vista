import type { QueryClient } from '@tanstack/react-query';
import { tenantQueryKey, useTenantQuery } from '../../shell/tenant-query.js';
import { fetchFarm } from './farms-api.js';

// A consulta da ficha (`GET /farms/:id`): o cabeçalho, o resumo com a capa e as seções. Galerias e fotos
// moram em consultas próprias, mas mexer nelas pode trocar a capa (a escolhida ou a derivada) e a contagem
// de fotos que a ficha mostra: quem grava foto ou galeria relê a ficha por `refreshFarmDetail`.

export const farmDetailKey = (slug: string, farmId: string) => tenantQueryKey(slug, 'farms', farmId);

export const useFarmDetail = (farmId: string) => useTenantQuery(['farms', farmId], (slug) => fetchFarm(slug, farmId));

/** Relê só a ficha (`exact`): as consultas penduradas sob a mesma chave (galerias, fotos, histórico) ficam como estão. */
export const refreshFarmDetail = (queryClient: QueryClient, slug: string, farmId: string) =>
  queryClient.invalidateQueries({ queryKey: farmDetailKey(slug, farmId), exact: true });
