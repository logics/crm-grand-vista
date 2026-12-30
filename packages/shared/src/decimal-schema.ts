// Schema Zod do decimal que viaja como string canônica (`decimal.ts`), nos
// limites da coluna `numeric`. Fica fora de `farm.ts` porque o cadastro auxiliar
// (`vocabulary.ts`), que `farm.ts` importa, também o usa.
import { z } from 'zod';
import { compareDecimal } from './decimal.js';

/** Decimal canônico positivo, nos limites do `numeric(precision, scale)` da coluna. */
export const positiveDecimalSchema = (
  integerDigits: number,
  scale: number,
  requiredMessage: string,
  invalidMessage: string,
  notPositiveMessage = `${invalidMessage.replace(/\.$/, '')} deve ser maior que zero.`,
) => {
  const pattern = new RegExp(`^\\d{1,${integerDigits}}(\\.\\d{1,${scale}})?$`);
  return z
    .string({ error: requiredMessage })
    .trim()
    .min(1, requiredMessage)
    .regex(pattern, invalidMessage)
    .refine((value) => !pattern.test(value) || compareDecimal(value, '0') > 0, notPositiveMessage);
};
