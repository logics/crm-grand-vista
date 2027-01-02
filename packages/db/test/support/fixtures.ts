// Dados de apoio da suíte de integração. O database de teste é zerado a cada
// execução, mas não entre arquivos: todo slug é único para os arquivos não colidirem.
import { loadMigrationEnv } from '@crm/shared/env';
import pg from 'pg';
import type { Database } from '../../src/database.js';
import {
  accessProfiles,
  auditLog,
  aptitudes,
  contactClassifications,
  contactRoles,
  contacts,
  cropQuotes,
  farmAptitudes,
  buyerCrops,
  buyerPaymentMethods,
  buyerProfiles,
  buyerRegions,
  farmCrops,
  farmDocuments,
  farmGalleries,
  farmMedia,
  farmOwners,
  farms,
  commercialStatuses,
  crops,
  documentCategories,
  leadSources,
  paymentMethods,
  purchaseProfiles,
  referralLinks,
  profileDataScopes,
  profilePermissions,
  storageUploads,
  tenantSettings,
  tenants,
  tradingPostMunicipalities,
  tradingPosts,
  userProfiles,
  users,
} from '../../src/schema/index.js';
import { uuidv7 } from '../../src/uuid.js';

/** Cria uma empresa pelo mesmo caminho do CLI de provisionamento e devolve o id. */
export async function createTenant(db: Database, name: string): Promise<string> {
  const [tenant] = await db.semTenant({ reason: 'cli' }, (tx) =>
    tx
      .insert(tenants)
      .values({ slug: `${name}-${uuidv7()}`, name })
      .returning({ id: tenants.id }),
  );
  if (!tenant) throw new Error(`A empresa "${name}" não foi criada.`);
  return tenant.id;
}

/** Cria um usuário, sem vínculo com empresa nenhuma, e devolve o id. */
export async function createUser(db: Database, name: string): Promise<string> {
  const [user] = await db.semTenant({ reason: 'cli' }, (tx) =>
    tx
      .insert(users)
      .values({ name, email: `${uuidv7()}@teste.local` })
      .returning({ id: users.id }),
  );
  if (!user) throw new Error(`O usuário "${name}" não foi criado.`);
  return user.id;
}

/** Cria um perfil de acesso dentro da empresa informada e devolve o id. */
export async function createAccessProfile(db: Database, tenantId: string, name: string): Promise<string> {
  const [profile] = await db.withTenant(tenantId, (tx) =>
    tx.insert(accessProfiles).values({ tenantId, name }).returning({ id: accessProfiles.id }),
  );
  if (!profile) throw new Error(`O perfil de acesso "${name}" não foi criado.`);
  return profile.id;
}

/** Permissão de catálogo usada só pelos testes. */
export const TEST_PERMISSION = 'testes.isolamento';

/**
 * Garante a permissão de teste no catálogo. Vai pelo `crm_owner` porque a
 * aplicação só lê o catálogo — em produção quem o escreve é a migration.
 */
export async function ensureTestPermission(): Promise<void> {
  const owner = new pg.Client({ connectionString: loadMigrationEnv().MIGRATION_DATABASE_URL });
  await owner.connect();
  try {
    await owner.query(
      `insert into permissions (code, module, action, scope, description)
       values ($1, 'testes', 'isolamento', 'tenant', 'Permissão usada só pela suíte de integração')
       on conflict (code) do nothing`,
      [TEST_PERMISSION],
    );
  } finally {
    await owner.end();
  }
}

/**
 * Cria uma empresa com **uma linha em cada tabela de negócio** e devolve o id.
 * Tabela de negócio nova ganha a sua linha aqui: o teste de isolamento falha
 * enquanto ela não tiver.
 */
export async function createTenantWithBusinessData(db: Database, name: string): Promise<string> {
  await ensureTestPermission();
  const tenantId = await createTenant(db, name);
  const userId = await createUser(db, `Usuário de ${name}`);
  const profileId = await createAccessProfile(db, tenantId, `Perfil de ${name}`);

  await db.withTenant(tenantId, async (tx) => {
    await tx.insert(profilePermissions).values({ tenantId, profileId, permissionCode: TEST_PERMISSION });
    await tx.insert(profileDataScopes).values({ tenantId, profileId, module: 'testes', scope: 'own' });
    await tx.insert(userProfiles).values({ tenantId, userId, profileId });
    const [crop] = await tx.insert(crops).values({ tenantId, name: 'Soja' }).returning();
    const [aptitude] = await tx.insert(aptitudes).values({ tenantId, name: 'Exemplo' }).returning();
    await tx.insert(tenantSettings).values({ tenantId });
    const [status] = await tx
      .insert(commercialStatuses)
      .values({ tenantId, name: 'Exemplo', systemMeaning: 'available' })
      .returning();
    const [post] = await tx.insert(tradingPosts).values({ tenantId, name: 'Exemplo' }).returning();
    await tx.insert(tradingPostMunicipalities).values({ tenantId, tradingPostId: post!.id, municipalityIbgeCode: '5218805' });
    await tx
      .insert(cropQuotes)
      .values({ tenantId, cropId: crop!.id, tradingPostId: post!.id, quoteDate: '2026-12-30', pricePerBag: '120' });
    const [contact] = await tx.insert(contacts).values({ tenantId, personType: 'pf', name: 'Exemplo' }).returning();
    await tx.insert(contactRoles).values({ tenantId, contactId: contact!.id, role: 'buyer' });
    // Contato A indicado pelo contato B, posição 1: dá ao `referral_links` uma linha por empresa.
    const [referrer] = await tx.insert(contacts).values({ tenantId, personType: 'pf', name: 'Indicador' }).returning();
    await tx.insert(contactRoles).values({ tenantId, contactId: referrer!.id, role: 'external_broker' });
    await tx
      .insert(referralLinks)
      .values({ tenantId, subjectContactId: contact!.id, referrerContactId: referrer!.id, position: 1 });
    const [farm] = await tx
      .insert(farms)
      .values({
        tenantId,
        name: 'Exemplo',
        municipalityIbgeCode: '5218805',
        responsibleUserId: userId,
        commercialStatusId: status!.id,
        totalAreaHa: '100',
      })
      .returning();
    await tx.insert(farmAptitudes).values({ tenantId, farmId: farm!.id, aptitudeId: aptitude!.id });
    await tx.insert(farmCrops).values({ tenantId, farmId: farm!.id, cropId: crop!.id });
    await tx.insert(farmOwners).values({ tenantId, farmId: farm!.id, contactId: contact!.id, isPrimary: true });
    const [payment] = await tx.insert(paymentMethods).values({ tenantId, name: 'Exemplo' }).returning();
    const [purchaseProfile] = await tx.insert(purchaseProfiles).values({ tenantId, name: 'Exemplo' }).returning();
    await tx.insert(buyerProfiles).values({ tenantId, contactId: contact!.id, purchaseProfileId: purchaseProfile!.id });
    await tx.insert(buyerRegions).values({ tenantId, contactId: contact!.id, uf: 'GO' });
    await tx.insert(buyerCrops).values({ tenantId, contactId: contact!.id, cropId: crop!.id });
    await tx.insert(buyerPaymentMethods).values({ tenantId, contactId: contact!.id, paymentMethodId: payment!.id });
    for (const table of [contactClassifications, leadSources]) {
      await tx.insert(table).values({ tenantId, name: 'Exemplo' });
    }
    const [category] = await tx.insert(documentCategories).values({ tenantId, name: 'Exemplo' }).returning();
    await tx
      .insert(storageUploads)
      .values({ tenantId, purpose: 'exemplo', status: 'pending', variants: [], expiresAt: new Date() });
    const [upload] = await tx
      .insert(storageUploads)
      .values({ tenantId, purpose: 'farm_document', status: 'attached', variants: [], expiresAt: new Date() })
      .returning();
    await tx.insert(farmDocuments).values({
      tenantId,
      farmId: farm!.id,
      documentCategoryId: category!.id,
      uploadId: upload!.id,
      filename: 'Exemplo.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1,
    });
    const [gallery] = await tx.insert(farmGalleries).values({ tenantId, farmId: farm!.id, name: 'Exemplo' }).returning();
    const [photoUpload] = await tx
      .insert(storageUploads)
      .values({ tenantId, purpose: 'farm_photo', status: 'attached', variants: [], expiresAt: new Date() })
      .returning();
    await tx.insert(farmMedia).values({
      tenantId,
      farmId: farm!.id,
      galleryId: gallery!.id,
      kind: 'photo',
      uploadId: photoUpload!.id,
      filename: 'Exemplo.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 1,
    });
    await tx
      .insert(auditLog)
      .values({ tenantId, entity: 'access_profiles', entityId: profileId, field: 'name', newValue: name, userId });
  });

  return tenantId;
}
