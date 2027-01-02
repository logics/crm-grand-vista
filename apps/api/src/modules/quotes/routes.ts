// Rotas de cotações, montadas sob `/e/:tenant/quotes`. Todo usuário com vínculo
// lê; lançar exige `configuracoes.gerenciar`.
import {
  businessDateOf,
  createQuoteSchema,
  QUOTE_CROP_UNKNOWN_MESSAGE,
  QUOTE_TAKEN_MESSAGE,
  QUOTE_TRADING_POST_UNKNOWN_MESSAGE,
  quoteListQuerySchema,
  type ExistingQuote,
} from '@crm/shared';
import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { noPermissionRequired, requirePermission } from '../../authorization/route-access.js';
import { databaseError, SQLSTATE } from '../../database-error.js';
import type { TenantEnv } from '../../tenant-context.js';
import { createQuote, findQuoteByKey, listQuotes, QuoteTakenError, type QuoteRejection } from './service.js';

const taken = (existing: ExistingQuote) => ({ error: { code: 'conflict', message: QUOTE_TAKEN_MESSAGE, existing } }) as const;

/** Índice único de cultura, praça e data, que o driver aponta quando dois lançamentos empatam. */
const QUOTE_UNIQUE_CONSTRAINT = 'crop_quotes_tenant_id_crop_post_date_unique';

function violatesQuoteUniqueness(error: unknown): boolean {
  const { code, constraint } = databaseError(error);
  return code === SQLSTATE.uniqueViolation && constraint === QUOTE_UNIQUE_CONSTRAINT;
}

/**
 * FKs da cotação que a gravação pode violar: a entrada é excluída entre a
 * conferência, que não a trava, e o `insert`. Vale a recusa da entrada inexistente.
 */
const MISSING_REFERENCES: Record<string, QuoteRejection> = {
  crop_quotes_crop_id_crops_id_fk: { rejected: QUOTE_CROP_UNKNOWN_MESSAGE, field: 'cropId' },
  crop_quotes_trading_post_id_trading_posts_id_fk: { rejected: QUOTE_TRADING_POST_UNKNOWN_MESSAGE, field: 'tradingPostId' },
};

function missingReference(error: unknown): QuoteRejection | undefined {
  const { code, constraint = '' } = databaseError(error);
  return code === SQLSTATE.foreignKeyViolation ? MISSING_REFERENCES[constraint] : undefined;
}

const refused = ({ rejected, field }: QuoteRejection) =>
  ({ error: { code: 'validation_error', message: rejected, field } }) as const;

export function createQuotesRoutes() {
  return new Hono<TenantEnv>()
    .get('/', noPermissionRequired, zValidator('query', quoteListQuerySchema), async (c) => {
      const query = c.req.valid('query');
      return c.json(await c.var.withTenant((tx) => listQuotes(tx, query)), 200);
    })
    .post('/', requirePermission('configuracoes.gerenciar'), zValidator('json', createQuoteSchema), async (c) => {
      const { tenant, userId, withTenant } = c.var;
      const input = c.req.valid('json');
      const today = businessDateOf(new Date());
      try {
        const result = await withTenant((tx) => createQuote(tx, { tenantId: tenant.id, userId }, input, today));
        if (!('rejected' in result)) return c.json(result, 201);
        return c.json(refused(result), 400);
      } catch (error) {
        if (error instanceof QuoteTakenError) return c.json(taken(error.existing), 409);
        // Dois lançamentos simultâneos passam pela pré-checagem; o índice único pega o segundo.
        if (violatesQuoteUniqueness(error)) {
          const existing = await withTenant((tx) => findQuoteByKey(tx, input));
          if (existing) return c.json(taken(existing), 409);
        }
        const missing = missingReference(error);
        if (missing) return c.json(refused(missing), 400);
        throw error;
      }
    });
}
