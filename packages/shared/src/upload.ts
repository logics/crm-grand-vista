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

/** Um só corpo para todo "não posso ler": arquivo inexistente, de outra empresa, ainda não confirmado, em exclusão ou sem acesso. */
export const UPLOAD_NOT_FOUND_MESSAGE = 'Arquivo não encontrado.';

/** `GET /e/:tenant/uploads/:id/url`: a variante (padrão `original`) e se abre ou baixa (padrão `inline`). */
export const readUploadQuerySchema = z.object({
  variant: z.string().min(1).default('original'),
  disposition: z.enum(['inline', 'attachment']).default('inline'),
});

export type ReadUploadQuery = z.infer<typeof readUploadQuerySchema>;
