// A semente de toda empresa: os cadastros auxiliares que já nascem preenchidos.
// Fonte única de duas aplicações — a migration que semeia as empresas que já
// existiam e o `tenant:provision` das novas. Os demais cadastros nascem vazios,
// e os parâmetros da empresa nascem com os defaults de `tenant_settings`.
import type { COMMERCIAL_STATUS_MEANINGS } from './vocabulary.js';

export interface SeedCommercialStatus {
  name: string;
  systemMeaning: keyof typeof COMMERCIAL_STATUS_MEANINGS;
}

export interface SeedCrop {
  name: string;
  /** Só a negociada em saca serve de cultura de referência; o peso da saca é o default da coluna. */
  tradedInBags: boolean;
}

export interface TenantSeed {
  /** Na ordem de exibição: o cadastro é de ordem manual. */
  commercialStatuses: readonly SeedCommercialStatus[];
  documentCategories: readonly string[];
  crops: readonly SeedCrop[];
  leadSources: readonly string[];
  contactClassifications: readonly string[];
  purchaseProfiles: readonly string[];
  paymentMethods: readonly string[];
}

export const TENANT_SEED: TenantSeed = {
  commercialStatuses: [
    { name: 'Disponível', systemMeaning: 'available' },
    { name: 'Em negociação', systemMeaning: 'negotiating' },
    { name: 'Vendida', systemMeaning: 'sold' },
    { name: 'Suspensa', systemMeaning: 'suspended' },
    { name: 'Desativada', systemMeaning: 'inactive' },
  ],
  documentCategories: ['CAR', 'CCIR', 'Contratos', 'Georreferenciamento', 'Laudos', 'Licenças', 'Mapas', 'Matrículas'],
  crops: [
    { name: 'Algodão', tradedInBags: false },
    { name: 'Café', tradedInBags: true },
    { name: 'Cana-de-açúcar', tradedInBags: false },
    { name: 'Milho', tradedInBags: true },
    { name: 'Pecuária', tradedInBags: false },
    { name: 'Soja', tradedInBags: true },
  ],
  leadSources: ['Evento', 'Indicação', 'Instagram', 'Placa na fazenda', 'Site', 'WhatsApp'],
  contactClassifications: ['A', 'B', 'C'],
  purchaseProfiles: ['Especulador', 'Investidor', 'Produtor'],
  paymentMethods: ['À vista', 'Financiamento', 'Parcelado', 'Permuta'],
};
