// A trava do peso da saca, por HTTP, contra o Postgres real: cultura usada na
// avaliação de uma fazenda não muda de peso, inclusive quando o save da fazenda e
// a troca do peso correm ao mesmo tempo.
import { auditedWrites, commercialStatuses, createDatabase, createPool, crops, farmCrops, farms, userProfiles } from '@crm/db';
import { CROP_BAG_WEIGHT_LOCKED_MESSAGE } from '@crm/shared';
import { loadApiEnv } from '@crm/shared/env';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { createAuth } from '../../../src/modules/auth/auth.js';
import { updateEntry } from '../../../src/modules/settings/service.js';
import { seedAccessProfiles } from '../../../src/provisioning/seeded-access-profiles.js';
import { createLinkedAccessProfile, createMembership, createTenant, createUserWithPassword } from '../../support/fixtures.js';
import { jsonRequest, loginAs } from '../../support/http.js';

const env = loadApiEnv();

const RIO_VERDE = '5218805';

interface Crop {
  id: string;
  name: string;
  tradedInBags: boolean;
  bagWeightKg: string;
}

describe('trava do peso da saca', () => {
  const pool = createPool(env.DATABASE_URL);
  const db = createDatabase(pool);
  const app = createApp({ auth: createAuth({ db, env }), db, env });

  let tenant: Awaited<ReturnType<typeof createTenant>>;
  let manager: Awaited<ReturnType<typeof createUserWithPassword>>;
  let broker: Awaited<ReturnType<typeof createUserWithPassword>>;
  let managerCookie: string;
  let brokerCookie: string;
  let inactiveStatus: string;
  let crop = 0;

  const newCrop = async (name = `Cultura ${++crop}`): Promise<Crop> => {
    const response = await app.request(
      `/e/${tenant.slug}/settings/vocabularies/crops`,
      jsonRequest('POST', { name }, managerCookie),
    );
    expect(response.status).toBe(201);
    return (await response.json()) as Crop;
  };
  const patchCrop = async (id: string, body: unknown) =>
    app.request(`/e/${tenant.slug}/settings/vocabularies/crops/${id}`, jsonRequest('PATCH', body, managerCookie));
  const readCrop = async (id: string): Promise<Crop> => {
    const response = await app.request(`/e/${tenant.slug}/settings/vocabularies/crops/options?ids=${id}`, {
      headers: { cookie: managerCookie },
    });
    return ((await response.json()) as { items: Crop[] }).items[0]!;
  };
  const priceIn = (cropId: string) => ({
    pricingMode: 'bags',
    valuationBags: '500',
    valuationBagsUnit: 'per_hectare',
    valuationCropId: cropId,
  });
  const farmBody = (extra: Record<string, unknown> = {}) => ({
    name: 'Fazenda da trava',
    municipalityIbgeCode: RIO_VERDE,
    totalAreaHa: '1000',
    ...extra,
  });
  const createFarm = async (extra: Record<string, unknown> = {}): Promise<string> => {
    const response = await app.request(`/e/${tenant.slug}/farms`, jsonRequest('POST', farmBody(extra), brokerCookie));
    expect(response.status).toBe(201);
    return ((await response.json()) as { id: string }).id;
  };

  const expectLocked = async (response: Response) => {
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { message: CROP_BAG_WEIGHT_LOCKED_MESSAGE } });
  };

  /** Espera um pedido ficar parado numa trava deste banco: sem a trava, ninguém para e o prazo esgota. */
  const someoneWaits = async () => {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const { rows } = await pool.query<{ n: string }>(
        `select count(*) as n from pg_stat_activity
         where datname = current_database() and wait_event_type = 'Lock' and wait_event in ('transactionid', 'tuple')`,
      );
      if (Number(rows[0]!.n) > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('Nenhum pedido esperou pela trava da cultura.');
  };

  /** Uma transação que fica aberta depois de `write`, até `release`. */
  const openTransaction = async (write: Parameters<typeof db.withTenant<unknown>>[1]) => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let written!: () => void;
    const done = new Promise<void>((resolve) => (written = resolve));
    const transaction = db.withTenant(tenant.id, async (tx) => {
      await write(tx);
      written();
      await released;
    });
    await Promise.race([done, transaction]);
    return async () => {
      release();
      await transaction;
    };
  };

  beforeAll(async () => {
    tenant = await createTenant(db, 'peso-da-saca');
    manager = await createUserWithPassword(db, 'Gestora');
    broker = await createUserWithPassword(db, 'Corretor');
    await createMembership(db, manager.id, tenant.id, { isDefault: true });
    await createMembership(db, broker.id, tenant.id, { isDefault: true });
    // Quem configura não tem permissão nem escopo de fazenda: a trava conta as fazendas assim mesmo.
    await createLinkedAccessProfile(db, tenant.id, manager.id, 'Configurador', { permissions: ['configuracoes.gerenciar'] });
    await db.withTenant(tenant.id, async (tx) => {
      const ids = await seedAccessProfiles(tx, auditedWrites(tx, { tenantId: tenant.id, userId: null }), tenant.id);
      await tx.insert(userProfiles).values({ tenantId: tenant.id, userId: broker.id, profileId: ids.get('Corretor')! });
      const statuses = await tx
        .insert(commercialStatuses)
        .values([
          { tenantId: tenant.id, name: 'Disponível', systemMeaning: 'available', displayOrder: 0 },
          { tenantId: tenant.id, name: 'Desativada', systemMeaning: 'inactive', displayOrder: 1 },
        ])
        .returning();
      inactiveStatus = statuses[1]!.id;
    });
    managerCookie = await loginAs(app, manager);
    brokerCookie = await loginAs(app, broker);
  });

  afterAll(() => pool.end());

  it('a cultura sem uso muda de peso, mesmo plantada numa fazenda que não é avaliada nela', async () => {
    const { id } = await newCrop();
    const farm = await createFarm();
    await db.withTenant(tenant.id, (tx) => tx.insert(farmCrops).values({ tenantId: tenant.id, farmId: farm, cropId: id }));

    const response = await patchCrop(id, { bagWeightKg: '50' });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ bagWeightKg: '50.00' });
  });

  it('a cultura usada na avaliação recusa outro peso, sem gravar nada do pedido', async () => {
    const { id, name } = await newCrop();
    await createFarm(priceIn(id));

    await expectLocked(await patchCrop(id, { bagWeightKg: '50' }));
    await expectLocked(await patchCrop(id, { name: 'Outro nome', tradedInBags: false, bagWeightKg: '59.99' }));

    expect(await readCrop(id)).toMatchObject({ name, tradedInBags: true, bagWeightKg: '60.00' });
  });

  it('o mesmo peso passa, e o nome e a marcação seguem editáveis', async () => {
    const { id } = await newCrop();
    await createFarm(priceIn(id));

    for (const bagWeightKg of ['60', '60.0', '60.00']) expect((await patchCrop(id, { bagWeightKg })).status).toBe(200);
    expect((await patchCrop(id, { name: 'Cultura renomeada', tradedInBags: false, bagWeightKg: '60' })).status).toBe(200);
    expect(await readCrop(id)).toMatchObject({ name: 'Cultura renomeada', tradedInBags: false, bagWeightKg: '60.00' });
    // a marcação tirada não solta o peso: a fazenda continua avaliada nela
    await expectLocked(await patchCrop(id, { bagWeightKg: '50' }));
  });

  it('a fazenda desativada continua contando', async () => {
    const { id } = await newCrop();
    const farm = await createFarm(priceIn(id));
    await db.withTenant(tenant.id, (tx) =>
      tx.update(farms).set({ commercialStatusId: inactiveStatus }).where(eq(farms.id, farm)),
    );

    await expectLocked(await patchCrop(id, { bagWeightKg: '50' }));
  });

  it('a troca de peso espera o save de fazenda em curso, e o recusa depois dele', async () => {
    const { id } = await newCrop();
    const farm = await createFarm();
    const release = await openTransaction((tx) =>
      tx
        .update(farms)
        .set({ pricingMode: 'bags', valuationBags: '500', valuationBagsUnit: 'per_hectare', valuationCropId: id })
        .where(eq(farms.id, farm)),
    );

    const response = patchCrop(id, { bagWeightKg: '50' });
    await someoneWaits();
    await release();

    await expectLocked(await response);
    expect((await readCrop(id)).bagWeightKg).toBe('60.00');
  }, 30_000);

  it('o save de fazenda espera a troca de peso em curso', async () => {
    const { id } = await newCrop();
    const release = await openTransaction(async (tx) => {
      const result = await updateEntry(tx, { tenantId: tenant.id, userId: manager.id }, 'crops', id, { bagWeightKg: '50' });
      expect(result.ok).toBe(true);
    });

    const saved = createFarm(priceIn(id));
    await someoneWaits();
    await release();
    await saved;

    const [row] = await db.withTenant(tenant.id, (tx) => tx.select().from(crops).where(eq(crops.id, id)));
    expect(row!.bagWeightKg).toBe('50.00');
  }, 30_000);
});
