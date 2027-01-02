// A trava do peso da saca: depois que a cultura entra em uso, o peso não muda,
// porque o que foi informado em sacas passaria a valer outra coisa.
import { cropQuotes, crops, farms, type Transaction } from '@crm/db';
import { compareDecimal, CROP_BAG_WEIGHT_LOCKED_MESSAGE } from '@crm/shared';
import { eq } from 'drizzle-orm';

/**
 * Se há valor em sacas desta cultura na empresa, em fazenda ou em cotação. Ponto
 * único do que trava o peso. Sem escopo de dados de propósito, conta também a
 * fazenda que o usuário não vê, em qualquer status; o RLS limita à empresa.
 */
async function isCropInUseInBags(tx: Transaction, cropId: string): Promise<boolean> {
  const [farm] = await tx.select({ id: farms.id }).from(farms).where(eq(farms.valuationCropId, cropId)).limit(1);
  if (farm) return true;
  const [quote] = await tx.select({ id: cropQuotes.id }).from(cropQuotes).where(eq(cropQuotes.cropId, cropId)).limit(1);
  return quote !== undefined;
}

/**
 * A mensagem da recusa, se a cultura não pode passar a ter este peso. Trava a
 * linha da cultura **antes** de conferir o uso: o `FOR UPDATE` conflita com o
 * `FOR KEY SHARE` que a FK toma ao gravar a fazenda ou a cotação (e com o `FOR SHARE` do
 * lançamento de cotação), então um save em curso é esperado (e contado), e o que chegar
 * depois espera esta transação terminar.
 */
export async function bagWeightRefusal(tx: Transaction, cropId: string, bagWeightKg: string): Promise<string | undefined> {
  const [crop] = await tx.select({ bagWeightKg: crops.bagWeightKg }).from(crops).where(eq(crops.id, cropId)).for('update');
  if (!crop || compareDecimal(crop.bagWeightKg, bagWeightKg) === 0) return undefined;
  return (await isCropInUseInBags(tx, cropId)) ? CROP_BAG_WEIGHT_LOCKED_MESSAGE : undefined;
}
