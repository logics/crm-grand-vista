// Contrato do pedido de envio de arquivo. O que cada finalidade aceita
// (variantes, tipos, tamanhos) é regra da API, no registro de finalidades.
import { z } from 'zod';

export const createUploadSchema = z.object({
  purpose: z.string(),
  variants: z.array(
    z.object({
      name: z.string(),
      contentType: z.string(),
      /** Em bytes. */
      size: z.number().int('O tamanho deve ser um número inteiro de bytes.'),
    }),
  ),
});

export type CreateUploadInput = z.infer<typeof createUploadSchema>;
