import { FIELD_REGISTRY, formatFieldValue } from '@crm/shared';

/** O peso da saca da cultura, como se lê: "saca de 60 kg". */
export const bagLabel = (bagWeightKg: string) =>
  `saca de ${formatFieldValue(FIELD_REGISTRY.crops.fields.bag_weight_kg, bagWeightKg)} kg`;
