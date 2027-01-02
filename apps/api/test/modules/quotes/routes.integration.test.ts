// Cotações por HTTP, contra o Postgres real: lançamento, recusas, acesso,
// isolamento, auditoria, corrida, filtros e o que a cotação trava nos cadastros.
import { auditLog, createDatabase, createPool, cropQuotes, crops, tradingPosts, type Transaction } from '@crm/db';
import {
  CROP_BAG_WEIGHT_LOCKED_MESSAGE,
  QUOTE_CROP_INACTIVE_MESSAGE,
  QUOTE_CROP_NOT_TRADED_IN_BAGS_MESSAGE,
  QUOTE_CROP_UNKNOWN_MESSAGE,
  QUOTE_TAKEN_MESSAGE,
  QUOTE_TRADING_POST_INACTIVE_MESSAGE,
  QUOTE_TRADING_POST_UNKNOWN_MESSAGE,
  type Quote,
} from '@crm/shared';
import { loadApiEnv } from '@crm/shared/env';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/app.js';
import { createAuth } from '../../../src/modules/auth/auth.js';
import { createLinkedAccessProfile, createMembership, createTenant, createUserWithPassword } from '../../support/fixtures.js';
import { jsonRequest, loginAs } from '../../support/http.js';

const env = loadApiEnv();

type Tenant = Awaited<ReturnType<typeof createTenant>>;
type User = Awaited<ReturnType<typeof createUserWithPassword>>;

describe('cotações', () => {
  const pool = createPool(env.DATABASE_URL);
  const db = createDatabase(pool);
  const app = createApp({ auth: createAuth({ db, env }), db, env });

  let tenant: Tenant;
  let otherTenant: Tenant;
  let manager: User;
  let reader: User;
  let outsider: User;
  let managerCookie: string;
  let readerCookie: string;
  let outsiderCookie: string;
  let sequence = 0;

  const newCrop = async (values: Partial<typeof crops.$inferInsert> = {}, tenantId = tenant.id): Promise<string> => {
    const [row] = await db.withTenant(tenantId, (tx) =>
      tx
        .insert(crops)
        .values({ tenantId, name: `Cultura ${++sequence}`, ...values })
        .returning(),
    );
    return row!.id;
  };
  const newPost = async (values: Partial<typeof tradingPosts.$inferInsert> = {}, tenantId = tenant.id): Promise<string> => {
    const [row] = await db.withTenant(tenantId, (tx) =>
      tx
        .insert(tradingPosts)
        .values({ tenantId, name: `Praça ${++sequence}`, ...values })
        .returning(),
    );
    return row!.id;
  };
  const post = (body: unknown, cookie = managerCookie, slug = tenant.slug) =>
    app.request(`/e/${slug}/quotes`, jsonRequest('POST', body, cookie));
  const launch = async (body: Record<string, unknown>, slug = tenant.slug): Promise<Quote> => {
    const response = await post(body, managerCookie, slug);
    expect(response.status).toBe(201);
    return (await response.json()) as Quote;
  };
  const list = (query = '', cookie = managerCookie, slug = tenant.slug) =>
    app.request(`/e/${slug}/quotes${query}`, { headers: { cookie } });
  const listed = async (query = '', slug = tenant.slug) => {
    const response = await list(query, managerCookie, slug);
    expect(response.status).toBe(200);
    return (await response.json()) as { items: Quote[]; total: number };
  };
  const rowsOf = (cropId: string) =>
    db.withTenant(tenant.id, (tx) => tx.select().from(cropQuotes).where(eq(cropQuotes.cropId, cropId)));

  /** Espera tantos pedidos pararem numa trava do banco, de linha ou de tabela. */
  const someoneWaits = async (requests = 1) => {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const { rows } = await pool.query<{ n: string }>(
        `select count(*) as n from pg_stat_activity
         where datname = current_database() and wait_event_type = 'Lock' and wait_event in ('transactionid', 'tuple', 'relation')`,
      );
      if (Number(rows[0]!.n) >= requests) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('Nenhum pedido esperou pela trava.');
  };

  beforeAll(async () => {
    tenant = await createTenant(db, 'cotacoes');
    otherTenant = await createTenant(db, 'cotacoes-outra');
    manager = await createUserWithPassword(db, 'Gestora');
    reader = await createUserWithPassword(db, 'Leitor');
    outsider = await createUserWithPassword(db, 'De fora');
    await createMembership(db, manager.id, tenant.id, { isDefault: true });
    await createMembership(db, manager.id, otherTenant.id);
    await createMembership(db, reader.id, tenant.id, { isDefault: true });
    await createMembership(db, outsider.id, otherTenant.id, { isDefault: true });
    for (const { id } of [tenant, otherTenant]) {
      await createLinkedAccessProfile(db, id, manager.id, 'Configurador', { permissions: ['configuracoes.gerenciar'] });
    }
    managerCookie = await loginAs(app, manager);
    readerCookie = await loginAs(app, reader);
    outsiderCookie = await loginAs(app, outsider);
  });

  afterAll(() => pool.end());

  describe('lançamento', () => {
    it('cria a cotação e a lista, com a cultura, o peso da saca e a praça', async () => {
      const cropId = await newCrop({ name: 'Soja', bagWeightKg: '60' });
      const tradingPostId = await newPost({ name: 'Jataí — GO' });

      const quote = await launch({ cropId, tradingPostId, quoteDate: '2026-12-30', pricePerBag: '121.5' });

      expect(quote).toMatchObject({
        crop: { id: cropId, name: 'Soja', bagWeightKg: '60.00' },
        tradingPost: { id: tradingPostId, name: 'Jataí — GO' },
        quoteDate: '2026-12-30',
        pricePerBag: '121.50',
      });
      expect(await listed(`?cropId=${cropId}`)).toMatchObject({ total: 1, items: [quote] });
    });

    it('audita a criação com o autor', async () => {
      const [cropId, tradingPostId] = [await newCrop(), await newPost()];
      const quote = await launch({ cropId, tradingPostId, quoteDate: '2026-12-30', pricePerBag: '100' });

      const entries = await db.withTenant(tenant.id, (tx) =>
        tx
          .select()
          .from(auditLog)
          .where(and(eq(auditLog.entity, 'crop_quotes'), eq(auditLog.entityId, quote.id))),
      );

      expect(entries.length).toBeGreaterThan(0);
      expect(new Set(entries.map((entry) => entry.userId))).toEqual(new Set([manager.id]));
      expect(entries.find((entry) => entry.field === 'price_per_bag')?.newValue).toBe('100.00');
    });

    const expectTaken = async (response: Response, existing: Quote) => {
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({
        error: {
          code: 'conflict',
          message: QUOTE_TAKEN_MESSAGE,
          existing: { id: existing.id, pricePerBag: existing.pricePerBag },
        },
      });
    };

    it('recusa repetir cultura, praça e data, devolvendo a cotação existente', async () => {
      const [cropId, tradingPostId] = [await newCrop(), await newPost()];
      const body = { cropId, tradingPostId, quoteDate: '2026-12-30', pricePerBag: '100' };
      const first = await launch(body);

      await expectTaken(await post({ ...body, pricePerBag: '200' }), first);
      expect(await rowsOf(cropId)).toHaveLength(1);
    });

    it('dois lançamentos simultâneos deixam uma linha e um 409', async () => {
      const [cropId, tradingPostId] = [await newCrop(), await newPost()];
      const body = { cropId, tradingPostId, quoteDate: '2026-12-30', pricePerBag: '100' };

      const responses = await Promise.all([post(body), post(body)]);

      expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
      expect(await rowsOf(cropId)).toHaveLength(1);
    });

    it('a repetição que só o índice único vê responde o mesmo 409', async () => {
      const [cropId, tradingPostId] = [await newCrop(), await newPost()];
      const body = { cropId, tradingPostId, quoteDate: '2026-12-30', pricePerBag: '100' };
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let written!: () => void;
      const inserted = new Promise<void>((resolve) => (written = resolve));
      // A primeira gravação fica sem confirmar: a pré-checagem do lançamento não a vê.
      const first = db.withTenant(tenant.id, async (tx) => {
        await tx.insert(cropQuotes).values({ tenantId: tenant.id, ...body });
        written();
        await released;
      });
      await inserted;

      const second = post({ ...body, pricePerBag: '200' });
      // A transação aberta é solta mesmo se o lançamento não chegar a esperar por ela.
      await someoneWaits().finally(release);
      await first;

      const [row] = await rowsOf(cropId);
      await expectTaken(await second, { id: row!.id, pricePerBag: '100.00' } as Quote);
    });

    it.each([
      ['preço zero', { pricePerBag: '0' }],
      ['preço negativo', { pricePerBag: '-1' }],
      ['preço com três casas', { pricePerBag: '100.123' }],
      ['data que não existe', { quoteDate: '2026-02-30' }],
      ['data no ano 0000, que o banco não guarda', { quoteDate: '0000-01-01' }],
      ['data anterior a 1900', { quoteDate: '1899-12-31' }],
      ['data de ano com cinco dígitos', { quoteDate: '10000-01-01' }],
      ['a maior data do formato, por ser futura', { quoteDate: '9999-12-31' }],
    ])('recusa %s', async (_case, change) => {
      const [cropId, tradingPostId] = [await newCrop(), await newPost()];

      const response = await post({ cropId, tradingPostId, quoteDate: '2026-12-30', pricePerBag: '100', ...change });

      expect(response.status).toBe(400);
      expect(await rowsOf(cropId)).toEqual([]);
    });

    it('aceita o primeiro dia de 1900', async () => {
      const [cropId, tradingPostId] = [await newCrop(), await newPost()];

      await launch({ cropId, tradingPostId, quoteDate: '1900-01-01', pricePerBag: '100' });
    });

    it.each([
      ['cultura', 'cropId', crops, QUOTE_CROP_UNKNOWN_MESSAGE],
      ['praça', 'tradingPostId', tradingPosts, QUOTE_TRADING_POST_UNKNOWN_MESSAGE],
    ] as const)('%s excluída entre a conferência e a gravação vira 400 no campo', async (_case, field, catalog, message) => {
      const body = { cropId: await newCrop(), tradingPostId: await newPost(), quoteDate: '2026-12-30', pricePerBag: '100' };
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let deleted!: () => void;
      const gone = new Promise<void>((resolve) => (deleted = resolve));
      // A exclusão fica sem confirmar: a conferência do lançamento a espera e já não acha a entrada.
      const removal = db.withTenant(tenant.id, async (tx) => {
        await tx.delete(catalog).where(eq(catalog.id, body[field]));
        deleted();
        await released;
      });
      await gone;

      const pending = post(body);
      await someoneWaits().finally(release);
      await removal;
      const response = await pending;

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: { code: 'validation_error', message, field } });
      expect((await listed(`?cropId=${body.cropId}`)).total).toBe(0);
    });

    const deactivate = (catalog: typeof crops | typeof tradingPosts) => (tx: Transaction, id: string) =>
      tx.update(catalog).set({ active: false }).where(eq(catalog.id, id));

    it.each([
      ['cultura desativada', 'cropId', deactivate(crops), QUOTE_CROP_INACTIVE_MESSAGE],
      [
        'cultura desmarcada de saca',
        'cropId',
        (tx: Transaction, id: string) => tx.update(crops).set({ tradedInBags: false }).where(eq(crops.id, id)),
        QUOTE_CROP_NOT_TRADED_IN_BAGS_MESSAGE,
      ],
      ['praça desativada', 'tradingPostId', deactivate(tradingPosts), QUOTE_TRADING_POST_INACTIVE_MESSAGE],
    ] as const)('%s durante o lançamento é recusada, sem gravar', async (_case, field, change, message) => {
      const body = { cropId: await newCrop(), tradingPostId: await newPost(), quoteDate: '2026-12-30', pricePerBag: '100' };
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let changed!: () => void;
      const updated = new Promise<void>((resolve) => (changed = resolve));
      // A mudança fica sem confirmar: sem trava, a conferência leria a versão antiga e gravaria.
      const update = db.withTenant(tenant.id, async (tx) => {
        await change(tx, body[field]);
        changed();
        await released;
      });
      await updated;

      const pending = post(body);
      await someoneWaits().finally(release);
      await update;
      const response = await pending;

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: { code: 'validation_error', message, field } });
      expect(await rowsOf(body.cropId)).toEqual([]);
    });

    it('exclusão e troca do peso esperam o lançamento em curso e são recusadas, sem impasse', async () => {
      const [cropId, tradingPostId] = [await newCrop(), await newPost()];
      const settings = (path: string, init: RequestInit) => app.request(`/e/${tenant.slug}/settings/vocabularies/${path}`, init);
      const remove = (path: string) => settings(path, { method: 'DELETE', headers: { cookie: managerCookie } });
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let locked!: () => void;
      const holding = new Promise<void>((resolve) => (locked = resolve));
      // Segura só o `insert`: o lançamento para depois de conferir cultura e praça.
      const blocker = db.withTenant(tenant.id, async (tx) => {
        await tx.execute(sql`lock table crop_quotes in share mode`);
        locked();
        await released;
      });
      await holding;

      const pending = post({ cropId, tradingPostId, quoteDate: '2026-12-30', pricePerBag: '100' });
      let others!: Promise<Response[]>;
      try {
        await someoneWaits();
        others = Promise.all([
          remove(`crops/${cropId}`),
          remove(`trading-posts/${tradingPostId}`),
          settings(`crops/${cropId}`, jsonRequest('PATCH', { bagWeightKg: '50' }, managerCookie)),
        ]);
        await someoneWaits(4);
      } finally {
        release();
      }
      await blocker;

      expect((await pending).status).toBe(201);
      expect((await others).map((response) => response.status)).toEqual([409, 409, 409]);
    });

    it.each([
      ['cultura inexistente', 'cropId', async (): Promise<string> => '0199a0c0-0000-7000-8000-000000000000'],
      ['cultura de outra empresa', 'cropId', () => newCrop({}, otherTenant.id)],
      ['cultura inativa', 'cropId', () => newCrop({ active: false })],
      ['cultura não negociada em saca', 'cropId', () => newCrop({ tradedInBags: false })],
      ['praça inexistente', 'tradingPostId', async (): Promise<string> => '0199a0c0-0000-7000-8000-000000000000'],
      ['praça de outra empresa', 'tradingPostId', () => newPost({}, otherTenant.id)],
      ['praça inativa', 'tradingPostId', () => newPost({ active: false })],
    ] as const)('recusa %s, no campo', async (_case, field, reference) => {
      const body = { cropId: await newCrop(), tradingPostId: await newPost(), quoteDate: '2026-12-30', pricePerBag: '100' };

      const response = await post({ ...body, [field]: await reference() });

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: 'validation_error', field } });
      expect((await listed(`?cropId=${body.cropId}`)).total).toBe(0);
    });
  });

  describe('o dia de hoje', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
    });
    afterEach(() => vi.useRealTimers());

    it('às 23h30 de Brasília aceita hoje e recusa amanhã, mesmo já sendo amanhã em UTC', async () => {
      vi.setSystemTime(new Date('2027-01-05T02:30:00Z'));
      const cookie = await loginAs(app, manager);
      const body = { cropId: await newCrop(), tradingPostId: await newPost(), pricePerBag: '100' };

      expect((await post({ ...body, quoteDate: '2027-01-05' }, cookie)).status).toBe(400);
      expect((await post({ ...body, quoteDate: '2027-01-04' }, cookie)).status).toBe(201);
    });
  });

  describe('acesso e isolamento', () => {
    it('sem configuracoes.gerenciar lê (200) e não lança (403)', async () => {
      const body = { cropId: await newCrop(), tradingPostId: await newPost(), quoteDate: '2026-12-30', pricePerBag: '100' };

      expect((await list('', readerCookie)).status).toBe(200);
      expect((await post(body, readerCookie)).status).toBe(403);
      expect(await rowsOf(body.cropId)).toEqual([]);
    });

    it('sem vínculo com a empresa é 404, na leitura e no lançamento', async () => {
      const body = { cropId: await newCrop(), tradingPostId: await newPost(), quoteDate: '2026-12-30', pricePerBag: '100' };

      expect((await list('', outsiderCookie)).status).toBe(404);
      expect((await post(body, outsiderCookie)).status).toBe(404);
    });

    it('não lista cotação de outra empresa, e as duas têm os mesmos nomes e data sem conflito', async () => {
      const quoteIn = async ({ id, slug }: Tenant) =>
        launch(
          {
            cropId: await newCrop({ name: 'Milho' }, id),
            tradingPostId: await newPost({ name: 'Catalão — GO' }, id),
            quoteDate: '2026-12-29',
            pricePerBag: '70',
          },
          slug,
        );
      const here = await quoteIn(tenant);
      const there = await quoteIn(otherTenant);

      const ids = (await listed('?pageSize=100')).items.map((item) => item.id);

      expect(ids).toContain(here.id);
      expect(ids).not.toContain(there.id);
    });
  });

  describe('filtros e ordenação', () => {
    let soy: string;
    let corn: string;
    let rioVerde: string;
    let sorriso: string;
    let barreiras: string;

    /** Os preços da lista, que aqui identificam cada cotação do cenário. */
    const prices = async (query: string) => {
      const { items, total } = await listed(query);
      expect(total).toBe(items.length);
      return items.map((item) => item.pricePerBag);
    };

    beforeAll(async () => {
      soy = await newCrop({ name: 'Soja do cenário' });
      corn = await newCrop({ name: 'Milho do cenário' });
      rioVerde = await newPost({ name: 'Rio Verde — GO' });
      sorriso = await newPost({ name: 'Sorriso — MT' });
      barreiras = await newPost({ name: 'Luís Eduardo Magalhães — BA' });
      for (const [cropId, tradingPostId, quoteDate, pricePerBag] of [
        [soy, rioVerde, '2026-12-28', '101'],
        [soy, sorriso, '2026-12-28', '102'],
        [soy, barreiras, '2026-12-28', '103'],
        [soy, rioVerde, '2026-12-30', '104'],
        [corn, rioVerde, '2026-12-29', '105'],
      ] as const) {
        await launch({ cropId, tradingPostId, quoteDate, pricePerBag });
      }
    });

    it('praças diferentes têm preços diferentes na mesma cultura e data, e o filtro por duas traz só as duas', async () => {
      const query = `?cropId=${soy}&tradingPostId=${rioVerde},${sorriso}&dateTo=2026-12-28&sort=pricePerBag`;

      expect(await prices(query)).toEqual(['101.00', '102.00']);
    });

    it('combina cultura, praça e período, com o total certo', async () => {
      const query = `?cropId=${soy},${corn}&tradingPostId=${rioVerde}&dateFrom=2026-12-29&dateTo=2026-12-30`;

      expect(await prices(query)).toEqual(['104.00', '105.00']);
    });

    it('sem ordenação pedida, vai da data mais recente para a mais antiga', async () => {
      const { items } = await listed(`?cropId=${soy},${corn}`);

      expect(items.map((item) => item.quoteDate)).toEqual(['2026-12-30', '2026-12-29', '2026-12-28', '2026-12-28', '2026-12-28']);
    });

    it.each([
      '?dateFrom=0000-01-01',
      '?dateFrom=0000-01-01&dateTo=2026-12-31',
      '?dateTo=0000-01-01',
      '?dateFrom=1899-12-31',
      '?dateTo=10000-01-01',
    ])('recusa o período fora do intervalo aceito, sem 500 (%s)', async (query) => {
      expect((await list(query)).status).toBe(400);
    });

    it('aceita as pontas do intervalo: 01/01/1900 e a maior data do formato', async () => {
      expect((await list('?dateFrom=1900-01-01&dateTo=9999-12-31')).status).toBe(200);
      expect((await list('?dateFrom=9999-12-31')).status).toBe(200);
    });

    it('recusa período invertido', async () => {
      expect((await list('?dateFrom=2026-12-30&dateTo=2026-12-29')).status).toBe(400);
    });

    it('recusa excluir cultura ou praça com cotação, dizendo "cotações"', async () => {
      for (const path of [`crops/${soy}`, `trading-posts/${sorriso}`]) {
        const response = await app.request(`/e/${tenant.slug}/settings/vocabularies/${path}`, {
          method: 'DELETE',
          headers: { cookie: managerCookie },
        });

        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ error: { message: expect.stringContaining('cotações') } });
      }
    });
  });

  describe('peso da saca', () => {
    const patchWeight = (cropId: string, bagWeightKg: string) =>
      app.request(
        `/e/${tenant.slug}/settings/vocabularies/crops/${cropId}`,
        jsonRequest('PATCH', { bagWeightKg }, managerCookie),
      );

    it('não muda enquanto houver cotação da cultura', async () => {
      const [cropId, tradingPostId] = [await newCrop(), await newPost()];
      await launch({ cropId, tradingPostId, quoteDate: '2026-12-30', pricePerBag: '100' });

      const refused = await patchWeight(cropId, '50');

      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ error: { message: CROP_BAG_WEIGHT_LOCKED_MESSAGE } });
      await db.withTenant(tenant.id, (tx) => tx.delete(cropQuotes).where(eq(cropQuotes.cropId, cropId)));
      expect((await patchWeight(cropId, '50')).status).toBe(200);
    });
  });
});
