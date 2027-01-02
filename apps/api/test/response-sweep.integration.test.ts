// Varredura das respostas da API: toda rota registrada é chamada por cada tipo
// de usuário, e nenhuma resposta pode trazer a flag de super admin — nem no
// corpo, nem nos cabeçalhos. A lista de rotas vem do próprio app, não deste
// arquivo: rota nova sem amostra aqui falha a suíte.
import { DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import {
  accessProfiles,
  auditedWrites,
  buyerProfiles,
  commercialStatuses,
  contactRoles,
  contacts,
  createDatabase,
  createPool,
  cropQuotes,
  crops,
  documentCategories,
  farmDocuments,
  farmGalleries,
  farmMedia,
  farms,
  referralLinks,
  storageUploads,
  tradingPosts,
  userProfiles,
  users,
} from '@crm/db';
import { loadApiEnv } from '@crm/shared/env';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createAuth } from '../src/modules/auth/auth.js';
import { seedAccessProfiles } from '../src/provisioning/seeded-access-profiles.js';
import { createPurposeRegistry } from '../src/storage/purposes.js';
import { createS3Client } from '../src/storage/s3-client.js';
import { createPendingUpload, signUploadVariants } from '../src/storage/service.js';
import { createLinkedAccessProfile, createMembership, createTenant, createUserWithPassword } from './support/fixtures.js';
import { loginAs } from './support/http.js';
import { TEST_PURPOSE } from './support/upload-purposes.js';

const env = loadApiEnv();

type Credentials = Awaited<ReturnType<typeof createUserWithPassword>>;

interface Actor {
  label: string;
  /** Nulo para a requisição anônima. */
  credentials: Credentials | null;
}

interface Sample {
  path: string;
  body?: unknown;
}

/** Entradas de cultura que as amostras de `PATCH` e `DELETE` apontam; criadas no `beforeAll`. */
const sweepCrops = { patch: '', delete: '' };

/** Contatos que as amostras de leitura e `PATCH` (`id`) e de `DELETE` (`delete`) apontam; criado no `beforeAll`. */
const sweepContact = { id: '', delete: '' };

/** Cultura e praça que a amostra do `POST /quotes` lança, e que já têm uma cotação para a lista; criadas no `beforeAll`. */
const sweepQuote = { cropId: '', tradingPostId: '' };

/** Quem tenta descobrir a flag manda a flag: a resposta não pode ecoá-la. */
const FLAG_PROBE = { is_super_admin: true, isSuperAdmin: true };

/**
 * Uma requisição válida por rota, chaveada por `MÉTODO caminho` como o Hono a
 * registra. Rota nova entra aqui com um corpo que a faça responder 2xx. As
 * rotas de empresa usam o slug da empresa da varredura.
 */
/** Fazenda e o status comercial da empresa da varredura. */
/** Envio confirmado que a amostra de leitura aponta; criado no `beforeAll`. */
const sweepUpload = { id: '' };

/** Envio `pending` com objeto no bucket e categoria que a amostra do `POST /farms/:id/documents` anexa; criados no `beforeAll`. */
const sweepDocument = { uploadId: '', categoryId: '' };
const sweepPhoto = { uploadId: '', id: '' };
/** Fotos próprias da reordenação e da remoção em lote: a varredura não mexe nas que as outras amostras usam. */
const sweepBatch = { orderGalleryId: '', orderIds: [] as string[], removableId: '' };

/** Documento já anexado à fazenda da varredura, que a amostra do `PATCH` edita; criado no `beforeAll`. */
const sweepAttached = { id: '' };

/** A finalidade de teste sem a tabela consumidora (que esta varredura não cria): lê o nome de uma constante. */
const SWEEP_PURPOSE = { ...TEST_PURPOSE, authorizeRead: async () => 'foto.jpg' };

/** Documento já anexado, que a amostra do `DELETE /farms/:id/documents/:documentId` remove; criado no `beforeAll`. */
const sweepRemovable = { id: '' };

/** Galerias da varredura: a que o `PATCH` renomeia, a que o `DELETE` apaga e as duas (de uma fazenda só delas) que o `PUT` reordena; criadas no `beforeAll`. */
const sweepGalleries = { id: '', removableId: '', orderFarmId: '', orderIds: [] as string[] };

const sweepFarm = { id: '', status: '', deactivatedStatus: '', delete: '' };

const SAMPLES: Record<string, (actor: Actor, tenantSlug: string) => Sample> = {
  'GET /health': () => ({ path: '/health' }),
  'POST /auth/login': ({ credentials }) => ({
    path: '/auth/login',
    body: {
      email: credentials?.email ?? 'ninguem@teste.local',
      password: credentials?.password ?? 'senha-qualquer',
      ...FLAG_PROBE,
    },
  }),
  'POST /auth/logout': () => ({ path: '/auth/logout' }),
  'GET /auth/session': () => ({ path: '/auth/session' }),
  'GET /e/:tenant/contacts': (_actor, tenantSlug) => ({ path: `/e/${tenantSlug}/contacts` }),
  'POST /e/:tenant/contacts': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/contacts`,
    body: { personType: 'pf', name: 'Sebastião', roles: ['external_broker'], ...FLAG_PROBE },
  }),
  'GET /e/:tenant/contacts/options': (_actor, tenantSlug) => ({ path: `/e/${tenantSlug}/contacts/options?q=Varredura` }),
  'GET /e/:tenant/contacts/duplicates': (_actor, tenantSlug) => ({ path: `/e/${tenantSlug}/contacts/duplicates?name=Varredura` }),
  'GET /e/:tenant/contacts/:id': (_actor, tenantSlug) => ({ path: `/e/${tenantSlug}/contacts/${sweepContact.id}` }),
  'PATCH /e/:tenant/contacts/:id': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/contacts/${sweepContact.id}`,
    body: { name: 'Sebastião Souza', ...FLAG_PROBE },
  }),
  'DELETE /e/:tenant/contacts/:id': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/contacts/${sweepContact.delete}`,
  }),
  'GET /e/:tenant/contacts/:id/history': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/contacts/${sweepContact.id}/history`,
  }),
  'GET /e/:tenant/municipalities': (_actor, tenantSlug) => ({ path: `/e/${tenantSlug}/municipalities?q=rio` }),
  'GET /e/:tenant/permissions': (_actor, tenantSlug) => ({ path: `/e/${tenantSlug}/permissions` }),
  'GET /e/:tenant/permissions/effective': (_actor, tenantSlug) => ({ path: `/e/${tenantSlug}/permissions/effective` }),
  'GET /e/:tenant/quotes': (_actor, tenantSlug) => ({ path: `/e/${tenantSlug}/quotes` }),
  'POST /e/:tenant/quotes': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/quotes`,
    body: { ...sweepQuote, quoteDate: '2026-01-10', pricePerBag: '120.00', ...FLAG_PROBE },
  }),
  'GET /e/:tenant/settings/vocabularies': (_actor, tenantSlug) => ({ path: `/e/${tenantSlug}/settings/vocabularies` }),
  'GET /e/:tenant/settings/vocabularies/:vocabulary': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/settings/vocabularies/crops`,
  }),
  'GET /e/:tenant/settings/vocabularies/:vocabulary/options': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/settings/vocabularies/crops/options`,
  }),
  'GET /e/:tenant/settings/vocabularies/:vocabulary/defaults': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/settings/vocabularies/commercial-statuses/defaults`,
  }),
  'GET /e/:tenant/settings/trading-posts/suggestion': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/settings/trading-posts/suggestion?municipality=5218805`,
  }),
  'GET /e/:tenant/settings': (_actor, tenantSlug) => ({ path: `/e/${tenantSlug}/settings` }),
  'PATCH /e/:tenant/settings': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/settings`,
    body: { areaDisplayUnit: 'hectare', ...FLAG_PROBE },
  }),
  'POST /e/:tenant/settings/vocabularies/:vocabulary': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/settings/vocabularies/crops`,
    body: { name: `Cultura ${crypto.randomUUID()}`, ...FLAG_PROBE },
  }),
  'PATCH /e/:tenant/settings/vocabularies/:vocabulary/:id': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/settings/vocabularies/crops/${sweepCrops.patch}`,
    body: { name: 'Qualquer', ...FLAG_PROBE },
  }),
  'DELETE /e/:tenant/settings/vocabularies/:vocabulary/:id': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/settings/vocabularies/crops/${sweepCrops.delete}`,
  }),
  'PUT /e/:tenant/settings/vocabularies/:vocabulary/order': (_actor, tenantSlug) => ({
    // A empresa da varredura tem dois status comerciais (o das fazendas e o de desativada): a lista deles é a completa.
    path: `/e/${tenantSlug}/settings/vocabularies/commercial-statuses/order`,
    body: { ids: [sweepFarm.status, sweepFarm.deactivatedStatus], ...FLAG_PROBE },
  }),
  'GET /e/:tenant/farms/duplicates': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/duplicates?name=Varredura&municipalityIbgeCode=5218805`,
  }),
  'GET /e/:tenant/farms/options': (_actor, tenantSlug) => ({ path: `/e/${tenantSlug}/farms/options?q=Varredura` }),
  'GET /e/:tenant/farms': (_actor, tenantSlug) => ({ path: `/e/${tenantSlug}/farms` }),
  'POST /e/:tenant/farms': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms`,
    body: { name: 'Fazenda da varredura', municipalityIbgeCode: '5218805', totalAreaHa: '100', ...FLAG_PROBE },
  }),
  'GET /e/:tenant/farms/by-owner/:contactId': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/by-owner/${sweepContact.id}`,
  }),
  'GET /e/:tenant/farms/:id': (_actor, tenantSlug) => ({ path: `/e/${tenantSlug}/farms/${sweepFarm.id}` }),
  'PATCH /e/:tenant/farms/:id': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepFarm.id}`,
    body: { name: 'Fazenda da varredura (editada)', ...FLAG_PROBE },
  }),
  'DELETE /e/:tenant/farms/:id': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepFarm.delete}`,
  }),
  'GET /e/:tenant/farms/:id/documents': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepFarm.id}/documents`,
  }),
  'POST /e/:tenant/farms/:id/documents': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepFarm.id}/documents`,
    body: { ...sweepDocument, filename: 'varredura.pdf', ...FLAG_PROBE },
  }),
  'PATCH /e/:tenant/farms/:id/documents/:documentId': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepFarm.id}/documents/${sweepAttached.id}`,
    body: { notes: 'Nota da varredura', ...FLAG_PROBE },
  }),
  'DELETE /e/:tenant/farms/:id/documents/:documentId': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepFarm.id}/documents/${sweepRemovable.id}`,
  }),
  'GET /e/:tenant/farms/:id/galleries': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepFarm.id}/galleries`,
  }),
  'POST /e/:tenant/farms/:id/galleries': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepFarm.id}/galleries`,
    body: { name: 'Galeria nova da varredura', ...FLAG_PROBE },
  }),
  'PUT /e/:tenant/farms/:id/galleries/order': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepGalleries.orderFarmId}/galleries/order`,
    body: { ids: sweepGalleries.orderIds, ...FLAG_PROBE },
  }),
  'PATCH /e/:tenant/farms/:id/galleries/:galleryId': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepFarm.id}/galleries/${sweepGalleries.id}`,
    body: { name: 'Galeria renomeada da varredura', ...FLAG_PROBE },
  }),
  'DELETE /e/:tenant/farms/:id/galleries/:galleryId': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepFarm.id}/galleries/${sweepGalleries.removableId}`,
  }),
  'GET /e/:tenant/farms/:id/galleries/:galleryId/photos': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepFarm.id}/galleries/${sweepGalleries.id}/photos`,
  }),
  'POST /e/:tenant/farms/:id/galleries/:galleryId/photos': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepFarm.id}/galleries/${sweepGalleries.id}/photos`,
    body: { uploadId: sweepPhoto.uploadId, filename: 'varredura.jpg', ...FLAG_PROBE },
  }),
  'PUT /e/:tenant/farms/:id/galleries/:galleryId/photos/order': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepFarm.id}/galleries/${sweepBatch.orderGalleryId}/photos/order`,
    body: { ids: sweepBatch.orderIds, ...FLAG_PROBE },
  }),
  // a foto já está na galeria de destino: o pedido é válido e não muda nada
  'POST /e/:tenant/farms/:id/photos/move': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepFarm.id}/photos/move`,
    body: { ids: [sweepPhoto.id], galleryId: sweepGalleries.id, ...FLAG_PROBE },
  }),
  'POST /e/:tenant/farms/:id/photos/remove': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepFarm.id}/photos/remove`,
    body: { ids: [sweepBatch.removableId], ...FLAG_PROBE },
  }),
  'PATCH /e/:tenant/farms/:id/photos/:photoId': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepFarm.id}/photos/${sweepPhoto.id}`,
    body: { caption: 'Legenda da varredura', ...FLAG_PROBE },
  }),
  'PUT /e/:tenant/farms/:id/cover': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepFarm.id}/cover`,
    body: { photoId: sweepPhoto.id, ...FLAG_PROBE },
  }),
  'GET /e/:tenant/farms/:id/history': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/farms/${sweepFarm.id}/history`,
  }),
  'POST /e/:tenant/uploads': (_actor, tenantSlug) => ({
    path: `/e/${tenantSlug}/uploads`,
    body: {
      purpose: TEST_PURPOSE.name,
      variants: [{ name: 'original', contentType: 'image/jpeg', size: 100, ...FLAG_PROBE }],
      ...FLAG_PROBE,
    },
  }),
  'GET /e/:tenant/uploads/:id/url': (_actor, tenantSlug) => ({ path: `/e/${tenantSlug}/uploads/${sweepUpload.id}/url` }),
  'GET /e/:tenant/users': (_actor, tenantSlug) => ({ path: `/e/${tenantSlug}/users` }),
  'PATCH /e/:tenant/users/:id': ({ credentials }, tenantSlug) => ({
    // Cada um altera o próprio usuário; o anônimo aponta para um id qualquer.
    path: `/e/${tenantSlug}/users/${credentials?.id ?? '00000000-0000-7000-8000-000000000000'}`,
    body: { name: credentials?.name ?? 'Ninguém', ...FLAG_PROBE },
  }),
  'GET /e/:tenant/users/:id/history': ({ credentials }, tenantSlug) => ({
    // Cada um lê o próprio histórico; o anônimo aponta para um id qualquer.
    path: `/e/${tenantSlug}/users/${credentials?.id ?? '00000000-0000-7000-8000-000000000000'}/history`,
  }),
};

/** A flag em qualquer grafia: `is_super_admin`, `isSuperAdmin`, `super-admin`. */
const SUPER_ADMIN_TRACE = /super/i;

/** Folga da varredura: o tempo cresce com o número de rotas registradas. */
const SWEEP_TIMEOUT_MS = 60_000;

describe('varredura das respostas da API', () => {
  const pool = createPool(env.DATABASE_URL);
  const db = createDatabase(pool);
  const s3 = createS3Client(env);
  const app = createApp({ auth: createAuth({ db, env }), db, env, uploadPurposes: createPurposeRegistry([SWEEP_PURPOSE]) });

  // `ALL` é middleware (`use`), não rota; validador e handler repetem a mesma chave.
  const routes = [
    ...new Set(app.routes.filter((route) => route.method !== 'ALL').map((route) => `${route.method} ${route.path}`)),
  ].sort();

  const actors: Actor[] = [{ label: 'anônimo', credentials: null }];
  let tenantSlug: string;
  let tenantId: string;

  beforeAll(async () => {
    const tenant = await createTenant(db, 'varredura');
    tenantSlug = tenant.slug;
    tenantId = tenant.id;
    // Os nomes não dizem quem tem a flag: a varredura procura a palavra na resposta.
    const commonUser = await createUserWithPassword(db, 'Bruno Corretor');
    const superAdmin = await createUserWithPassword(db, 'Ana Gestora', { isSuperAdmin: true });
    const bareSuperAdmin = await createUserWithPassword(db, 'Carla Sem Vínculo', { isSuperAdmin: true });

    await db.withTenant(tenant.id, async (tx) => {
      const rows = await tx
        .insert(crops)
        .values([
          { tenantId: tenant.id, name: 'Varredura A' },
          { tenantId: tenant.id, name: 'Varredura B' },
        ])
        .returning({ id: crops.id });
      sweepCrops.patch = rows[0]!.id;
      sweepCrops.delete = rows[1]!.id;
      const [quoteCrop] = await tx.insert(crops).values({ tenantId: tenant.id, name: 'Varredura cotada' }).returning();
      const [quotePost] = await tx.insert(tradingPosts).values({ tenantId: tenant.id, name: 'Praça da varredura' }).returning();
      sweepQuote.cropId = quoteCrop!.id;
      sweepQuote.tradingPostId = quotePost!.id;
      await tx
        .insert(cropQuotes)
        .values({ tenantId: tenant.id, ...sweepQuote, quoteDate: '2026-01-09', pricePerBag: '119.00' });
      const sweptContacts = await tx
        .insert(contacts)
        .values([
          { tenantId: tenant.id, personType: 'pf', name: 'Contato da varredura' },
          { tenantId: tenant.id, personType: 'pf', name: 'Contato da varredura a excluir' },
        ])
        .returning({ id: contacts.id });
      sweepContact.id = sweptContacts[0]!.id;
      sweepContact.delete = sweptContacts[1]!.id;
      const [status, deactivatedStatus] = await tx
        .insert(commercialStatuses)
        .values([
          { tenantId: tenant.id, name: 'Disponível', systemMeaning: 'available', displayOrder: 0 },
          { tenantId: tenant.id, name: 'Desativada', systemMeaning: 'inactive', displayOrder: 1 },
        ])
        .returning({ id: commercialStatuses.id });
      sweepFarm.status = status!.id;
      sweepFarm.deactivatedStatus = deactivatedStatus!.id;
      const [farm, deletable, orderFarm] = await tx
        .insert(farms)
        .values([
          {
            tenantId: tenant.id,
            name: 'Fazenda da varredura',
            municipalityIbgeCode: '5218805',
            responsibleUserId: commonUser.id,
            commercialStatusId: status!.id,
            totalAreaHa: '100',
          },
          {
            tenantId: tenant.id,
            name: 'Fazenda da varredura a excluir',
            municipalityIbgeCode: '5218805',
            responsibleUserId: commonUser.id,
            commercialStatusId: deactivatedStatus!.id,
            totalAreaHa: '100',
          },
          {
            tenantId: tenant.id,
            name: 'Fazenda da varredura da ordem',
            municipalityIbgeCode: '5218805',
            responsibleUserId: commonUser.id,
            commercialStatusId: status!.id,
            totalAreaHa: '100',
          },
        ])
        .returning({ id: farms.id });
      const [upload] = await tx
        .insert(storageUploads)
        .values({
          tenantId: tenant.id,
          purpose: TEST_PURPOSE.name,
          status: 'attached',
          variants: [{ name: 'original', content_type: 'image/jpeg', size_bytes: 10, etag: '"abc"' }],
          expiresAt: new Date(Date.now() + 60_000),
        })
        .returning({ id: storageUploads.id });
      sweepUpload.id = upload!.id;
      const [category] = await tx.insert(documentCategories).values({ tenantId: tenant.id, name: 'Varredura' }).returning();
      sweepDocument.categoryId = category!.id;
      const [documentUpload] = await tx
        .insert(storageUploads)
        .values({
          tenantId: tenant.id,
          purpose: 'farm_document',
          status: 'attached',
          variants: [],
          expiresAt: new Date(Date.now() + 60_000),
        })
        .returning({ id: storageUploads.id });
      const [attached] = await tx
        .insert(farmDocuments)
        .values({
          tenantId: tenant.id,
          farmId: farm!.id,
          documentCategoryId: category!.id,
          uploadId: documentUpload!.id,
          filename: 'anexado.pdf',
          contentType: 'application/pdf',
          sizeBytes: 10,
        })
        .returning({ id: farmDocuments.id });
      sweepAttached.id = attached!.id;
      sweepFarm.id = farm!.id;
      sweepFarm.delete = deletable!.id;
      const [removableUpload] = await tx
        .insert(storageUploads)
        .values({ tenantId: tenant.id, purpose: 'farm_document', status: 'attached', variants: [], expiresAt: new Date() })
        .returning({ id: storageUploads.id });
      const [removable] = await tx
        .insert(farmDocuments)
        .values({
          tenantId: tenant.id,
          farmId: farm!.id,
          documentCategoryId: category!.id,
          uploadId: removableUpload!.id,
          filename: 'a-remover.pdf',
          contentType: 'application/pdf',
          sizeBytes: 1,
        })
        .returning({ id: farmDocuments.id });
      sweepRemovable.id = removable!.id;
      const [renamable, removableGallery] = await tx
        .insert(farmGalleries)
        .values([
          { tenantId: tenant.id, farmId: farm!.id, name: 'A renomear', displayOrder: 0 },
          { tenantId: tenant.id, farmId: farm!.id, name: 'A apagar', displayOrder: 1 },
        ])
        .returning({ id: farmGalleries.id });
      sweepGalleries.id = renamable!.id;
      sweepGalleries.removableId = removableGallery!.id;
      const ordered = await tx
        .insert(farmGalleries)
        .values([
          { tenantId: tenant.id, farmId: orderFarm!.id, name: 'Primeira', displayOrder: 0 },
          { tenantId: tenant.id, farmId: orderFarm!.id, name: 'Segunda', displayOrder: 1 },
        ])
        .returning({ id: farmGalleries.id });
      // Uma foto já anexada, que as amostras da legenda e da capa alcançam.
      const [photoUpload] = await tx
        .insert(storageUploads)
        .values({ tenantId: tenant.id, purpose: 'farm_photo', status: 'attached', variants: [], expiresAt: new Date() })
        .returning({ id: storageUploads.id });
      const [attachedPhoto] = await tx
        .insert(farmMedia)
        .values({
          tenantId: tenant.id,
          farmId: farm!.id,
          galleryId: renamable!.id,
          kind: 'photo',
          uploadId: photoUpload!.id,
          filename: 'varredura-anexada.jpg',
          contentType: 'image/jpeg',
          sizeBytes: 1,
        })
        .returning({ id: farmMedia.id });
      sweepPhoto.id = attachedPhoto!.id;
      // Uma galeria com duas fotos para a reordenação e uma foto a remover em lote.
      const [orderGallery] = await tx
        .insert(farmGalleries)
        .values({ tenantId: tenant.id, farmId: farm!.id, name: 'Fotos em lote', displayOrder: 2 })
        .returning({ id: farmGalleries.id });
      const batchUploads = await tx
        .insert(storageUploads)
        .values(
          Array.from({ length: 3 }, () => ({
            tenantId: tenant.id,
            purpose: 'farm_photo',
            status: 'attached' as const,
            variants: [],
            expiresAt: new Date(),
          })),
        )
        .returning({ id: storageUploads.id });
      const batchPhotos = await tx
        .insert(farmMedia)
        .values(
          batchUploads.map((upload, index) => ({
            tenantId: tenant.id,
            farmId: farm!.id,
            // as duas primeiras ficam na galeria da reordenação; a terceira, na outra, para sair pela remoção
            galleryId: index < 2 ? orderGallery!.id : renamable!.id,
            kind: 'photo',
            uploadId: upload.id,
            filename: `lote-${index}.jpg`,
            contentType: 'image/jpeg',
            sizeBytes: 1,
            displayOrder: index,
          })),
        )
        .returning({ id: farmMedia.id });
      sweepBatch.orderGalleryId = orderGallery!.id;
      // A remoção apaga a terceira; a reordenação inverte as duas da galeria própria. Uma não depende da outra.
      sweepBatch.removableId = batchPhotos[2]!.id;
      sweepBatch.orderIds = [batchPhotos[1]!.id, batchPhotos[0]!.id];
      sweepGalleries.orderFarmId = orderFarm!.id;
      sweepGalleries.orderIds = ordered.map(({ id }) => id).reverse();
    });

    // Envio de documento de verdade: o `POST` confere o objeto no bucket.
    const pending = await db.withTenant(tenant.id, (tx) =>
      createPendingUpload(tx, {
        tenantId: tenant.id,
        purpose: 'farm_document',
        variants: [{ name: 'original', contentType: 'application/pdf', size: 10 }],
      }),
    );
    for (const { url, headers } of await signUploadVariants({ client: s3, bucket: env.R2_BUCKET }, pending)) {
      expect((await fetch(url, { method: 'PUT', headers, body: Buffer.alloc(10, 'a') })).status).toBe(200);
    }
    sweepDocument.uploadId = pending.id;

    // Envio de foto de verdade, com as três variantes.
    const pendingPhoto = await db.withTenant(tenant.id, (tx) =>
      createPendingUpload(tx, {
        tenantId: tenant.id,
        purpose: 'farm_photo',
        variants: [
          { name: 'original', contentType: 'image/jpeg', size: 10 },
          { name: 'display', contentType: 'image/webp', size: 10 },
          { name: 'thumb', contentType: 'image/webp', size: 10 },
        ],
      }),
    );
    for (const { url, headers } of await signUploadVariants({ client: s3, bucket: env.R2_BUCKET }, pendingPhoto)) {
      expect((await fetch(url, { method: 'PUT', headers, body: Buffer.alloc(10, 'a') })).status).toBe(200);
    }
    sweepPhoto.uploadId = pendingPhoto.id;

    for (const user of [commonUser, superAdmin]) {
      await createMembership(db, user.id, tenant.id, { isDefault: true });
      await createLinkedAccessProfile(db, tenant.id, user.id, `Perfil de ${user.name}`);
    }

    // Cadeia mista no contato da varredura: o usuário comum na 1, um contato na 2 e, na 3, um
    // usuário que vira super admin **depois** de gravado como indicador. Nenhuma resposta (inclusive o
    // `GET /contacts/:id` e o histórico) pode trazer a flag dele.
    const laterSuperAdmin = await createUserWithPassword(db, 'Diego Indicador');
    await createMembership(db, laterSuperAdmin.id, tenant.id);
    await db.withTenant(tenant.id, async (tx) => {
      const [brokerContact] = await tx
        .insert(contacts)
        .values({ tenantId: tenant.id, personType: 'pf', name: 'Indicador externo da varredura' })
        .returning({ id: contacts.id });
      await tx.insert(contactRoles).values({ tenantId: tenant.id, contactId: brokerContact!.id, role: 'external_broker' });
      await tx.insert(referralLinks).values([
        { tenantId: tenant.id, subjectContactId: sweepContact.id, referrerUserId: commonUser.id, position: 1 },
        { tenantId: tenant.id, subjectContactId: sweepContact.id, referrerContactId: brokerContact!.id, position: 2 },
        { tenantId: tenant.id, subjectContactId: sweepContact.id, referrerUserId: laterSuperAdmin.id, position: 3 },
      ]);
    });
    await db.semTenant({ reason: 'cli' }, (tx) =>
      tx.update(users).set({ isSuperAdmin: true }).where(eq(users.id, laterSuperAdmin.id)),
    );

    actors.push(
      { label: 'usuário comum', credentials: commonUser },
      { label: 'super admin com vínculo e perfil', credentials: superAdmin },
      { label: 'super admin sem vínculo', credentials: bareSuperAdmin },
    );
  });

  afterAll(async () => {
    const { Contents = [] } = await s3.send(new ListObjectsV2Command({ Bucket: env.R2_BUCKET, Prefix: `${tenantId}/` }));
    if (Contents.length > 0) {
      await s3.send(new DeleteObjectsCommand({ Bucket: env.R2_BUCKET, Delete: { Objects: Contents.map(({ Key }) => ({ Key })) } }));
    }
    s3.destroy();
    await pool.end();
  });

  /** Sessão nova por requisição: a rota de logout não derruba a amostra seguinte. */
  const cookieFor = async ({ credentials }: Actor): Promise<string | null> => (credentials ? loginAs(app, credentials) : null);

  const call = async (route: string, sample: Sample, actor: Actor) => {
    const method = route.slice(0, route.indexOf(' '));
    const { path, body } = sample;
    const cookie = await cookieFor(actor);

    const response = await app.request(path, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const headers = [...response.headers].map(([name, value]) => `${name}: ${value}`).join('\n');

    return { status: response.status, text: `${headers}\n${await response.text()}` };
  };

  it('toda rota registrada tem amostra, e toda amostra é de rota que existe', () => {
    expect(routes.length).toBeGreaterThan(0);
    expect(Object.keys(SAMPLES).sort()).toEqual(routes);
  });

  it(
    'nenhuma resposta traz a flag de super admin, para nenhum tipo de usuário',
    async () => {
      const leaks: string[] = [];
      const answered = new Set<string>();

      for (const route of routes) {
        for (const actor of actors) {
          // Rota sem amostra já falha o teste acima; aqui ela conta como não respondida.
          const sample = SAMPLES[route]?.(actor, tenantSlug);
          if (!sample) continue;
          const { status, text } = await call(route, sample, actor);

          if (SUPER_ADMIN_TRACE.test(text)) leaks.push(`${route} como ${actor.label} (${status})`);
          if (actor.credentials && status >= 200 && status < 300) answered.add(route);
        }
      }

      expect(leaks).toEqual([]);
      // Amostra que só colhe 4xx não prova nada: toda rota respondeu 2xx a alguém logado.
      expect(routes.filter((route) => !answered.has(route))).toEqual([]);
      // A varredura é sequencial (rotas × atores) e cresce a cada rota nova: os 5 s padrão não bastam.
    },
    SWEEP_TIMEOUT_MS,
  );

  it('comprador com perfil completo: o Gestor lê as chaves financeiras, o Corretor não, e nenhum traz a flag', async () => {
    const gestor = await createUserWithPassword(db, 'Helena Perfil Gestor');
    const corretor = await createUserWithPassword(db, 'Igor Perfil Corretor');
    const contactId = await db.withTenant(tenantId, async (tx) => {
      const [contact] = await tx
        .insert(contacts)
        .values({ tenantId, personType: 'pf', name: 'Comprador com perfil completo' })
        .returning({ id: contacts.id });
      await tx.insert(contactRoles).values({ tenantId, contactId: contact!.id, role: 'buyer' });
      await tx.insert(buyerProfiles).values({
        tenantId,
        contactId: contact!.id,
        urgency: 'high',
        avgTicket: '8000000.00',
        estimatedNetWorth: '50000000.00',
        investmentCapacity: '9000000.00',
      });
      const ids = await seedAccessProfiles(tx, auditedWrites(tx, { tenantId, userId: null }), tenantId);
      for (const [user, name] of [
        [gestor, 'Gestor'],
        [corretor, 'Corretor'],
      ] as const) {
        await createMembership(db, user.id, tenantId, { isDefault: true });
        await tx.insert(userProfiles).values({ tenantId, userId: user.id, profileId: ids.get(name)! });
      }
      return contact!.id;
    });

    const read = async (user: Credentials) => {
      const { status, text } = await call(
        'GET /e/:tenant/contacts/:id',
        { path: `/e/${tenantSlug}/contacts/${contactId}` },
        { label: user.name, credentials: user },
      );
      return { status, text, body: JSON.parse(text.slice(text.indexOf('{'))) as { buyerProfile: Record<string, unknown> } };
    };

    const asManager = await read(gestor);
    expect(asManager.status).toBe(200);
    expect(asManager.body.buyerProfile).toMatchObject({ estimatedNetWorth: '50000000.00', investmentCapacity: '9000000.00' });
    expect(SUPER_ADMIN_TRACE.test(asManager.text)).toBe(false);

    const asBroker = await read(corretor);
    expect(asBroker.status).toBe(200);
    expect(asBroker.body.buyerProfile).toMatchObject({ urgency: 'high', avgTicket: '8000000.00' });
    expect(asBroker.text).not.toMatch(/estimatedNetWorth|investmentCapacity|50000000|9000000\.00/);
    expect(SUPER_ADMIN_TRACE.test(asBroker.text)).toBe(false);
  });
  it('contato de cadeia mista: a cadeia sai com os nomes, inclusive o de quem virou super admin depois, sem traço da flag', async () => {
    const gestor = await createUserWithPassword(db, 'Lia Leitora Gestor');
    await db.withTenant(tenantId, async (tx) => {
      // Os perfis semeados já existem (o teste do comprador os criou); só se lê o do Gestor.
      const [profile] = await tx.select({ id: accessProfiles.id }).from(accessProfiles).where(eq(accessProfiles.name, 'Gestor'));
      await createMembership(db, gestor.id, tenantId, { isDefault: true });
      await tx.insert(userProfiles).values({ tenantId, userId: gestor.id, profileId: profile!.id });
    });
    const reader = { label: gestor.name, credentials: gestor };
    const detail = await call('GET /e/:tenant/contacts/:id', { path: `/e/${tenantSlug}/contacts/${sweepContact.id}` }, reader);
    const history = await call(
      'GET /e/:tenant/contacts/:id/history',
      { path: `/e/${tenantSlug}/contacts/${sweepContact.id}/history` },
      reader,
    );

    expect(detail.status).toBe(200);
    expect(detail.text).toContain('Diego Indicador');
    expect(detail.text).toContain('Indicador externo da varredura');
    expect(SUPER_ADMIN_TRACE.test(detail.text)).toBe(false);
    expect(history.status).toBe(200);
    expect(SUPER_ADMIN_TRACE.test(history.text)).toBe(false);
  });

  it('fazenda de cadeia mista: Gestor e Corretor leem a cadeia com nomes e linked, sem traço da flag', async () => {
    const gestor = await createUserWithPassword(db, 'Mel Leitora Gestora');
    const corretor = await createUserWithPassword(db, 'Nando Leitor Corretor');
    const indicador = await createUserWithPassword(db, 'Olga Indicadora');
    await createMembership(db, indicador.id, tenantId);
    const { farmId, brokerContactId } = await db.withTenant(tenantId, async (tx) => {
      const profiles = await tx.select({ id: accessProfiles.id, name: accessProfiles.name }).from(accessProfiles);
      const profileOf = (name: string) => profiles.find((profile) => profile.name === name)!.id;
      for (const [user, name] of [
        [gestor, 'Gestor'],
        [corretor, 'Corretor'],
      ] as const) {
        await createMembership(db, user.id, tenantId, { isDefault: true });
        await tx.insert(userProfiles).values({ tenantId, userId: user.id, profileId: profileOf(name) });
      }
      const [farm] = await tx
        .insert(farms)
        .values({
          tenantId,
          name: 'Fazenda de cadeia mista',
          municipalityIbgeCode: '5218805',
          responsibleUserId: corretor.id,
          commercialStatusId: sweepFarm.status,
          totalAreaHa: '100',
        })
        .returning({ id: farms.id });
      const [brokerContact] = await tx
        .insert(contacts)
        .values({ tenantId, personType: 'pf', name: 'Indicador externo da fazenda' })
        .returning({ id: contacts.id });
      await tx.insert(contactRoles).values({ tenantId, contactId: brokerContact!.id, role: 'external_broker' });
      return { farmId: farm!.id, brokerContactId: brokerContact!.id };
    });
    // A cadeia entra pelo PATCH, o caminho real e auditado: é ele que alimenta o histórico lido abaixo.
    const seeded = await call(
      'PATCH /e/:tenant/farms/:id',
      {
        path: `/e/${tenantSlug}/farms/${farmId}`,
        body: {
          referralChain: [
            { referrer: { kind: 'user', id: gestor.id } },
            { referrer: { kind: 'contact', id: brokerContactId } },
            { referrer: { kind: 'user', id: indicador.id } },
          ],
        },
      },
      { label: gestor.name, credentials: gestor },
    );
    expect(seeded.status).toBe(200);
    // O indicador vira super admin **depois** de gravado: nenhuma resposta pode trazer a flag dele.
    await db.semTenant({ reason: 'cli' }, (tx) => tx.update(users).set({ isSuperAdmin: true }).where(eq(users.id, indicador.id)));

    for (const user of [gestor, corretor]) {
      const reader = { label: user.name, credentials: user };
      for (const [route, path] of [
        ['GET /e/:tenant/farms/:id', `/e/${tenantSlug}/farms/${farmId}`],
        ['GET /e/:tenant/farms/:id/history', `/e/${tenantSlug}/farms/${farmId}/history`],
      ] as const) {
        const { status, text } = await call(route, { path }, reader);
        expect(status, `${route} como ${user.name}`).toBe(200);
        // Detalhe e histórico trazem os nomes dos indicadores, inclusive o de quem virou super admin depois.
        expect(text).toContain('Indicador externo da fazenda');
        expect(text).toContain('Olga Indicadora');
        if (route.endsWith(':id')) expect(text).toContain('"linked":');
        expect(SUPER_ADMIN_TRACE.test(text)).toBe(false);
      }
    }
  });
});
