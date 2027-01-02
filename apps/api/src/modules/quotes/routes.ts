// Rotas de cotações, montadas sob `/e/:tenant/quotes`. Todo usuário com vínculo
// lê; lançar exige `configuracoes.gerenciar`.
import { businessDateOf, createQuoteSchema, QUOTE_TAKEN_MESSAGE, quoteListQuerySchema, type ExistingQuote } from '@crm/shared';
import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { noPermissionRequired, requirePermission } from '../../authorization/route-access.js';
import { databaseError, SQLSTATE } from '../../database-error.js';
import type { TenantEnv } from '../../tenant-context.js';
import { createQuote, findQuoteByKey, listQuotes, QuoteTakenError } from './service.js';

const taken = (existing: ExistingQuote) => ({ error: { code: 'conflict', message: QUOTE_TAKEN_MESSAGE, existing } }) as const;

/** Índice único de cultura, praça e data, que o driver aponta quando dois lançamentos empatam. */
const QUOTE_UNIQUE_CONSTRAINT = 'crop_quotes_tenant_id_crop_post_date_unique';

function violatesQuoteUniqueness(error: unknown): boolean {
  const { code, constraint } = databaseError(error);
  return code === SQLSTATE.uniqueViolation && constraint === QUOTE_UNIQUE_CONSTRAINT;
}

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
        return c.json({ error: { code: 'validation_error', message: result.rejected, field: result.field } }, 400);
      } catch (error) {
        if (error instanceof QuoteTakenError) return c.json(taken(error.existing), 409);
        // Dois lançamentos simultâneos passam pela pré-checagem; o índice único pega o segundo.
        if (violatesQuoteUniqueness(error)) {
          const existing = await withTenant((tx) => findQuoteByKey(tx, input));
          if (existing) return c.json(taken(existing), 409);
        }
        throw error;
      }
    });
}
