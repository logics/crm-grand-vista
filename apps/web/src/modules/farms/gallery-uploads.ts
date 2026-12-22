import { type FarmPhotoList, farmGalleryNameSchema, farmPhotoTypeOf } from '@crm/shared';
import { createMediaUploadQueue, type MediaUploadQueue } from '@crm/ui';
import type { QueryClient } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';
import { messageOf } from '../../lib/error-message.js';
import { tenantQueryKey } from '../../shell/tenant-query.js';
import { uploadFile } from '../../storage/upload-file.js';
import { attachFarmPhoto, createFarmGallery } from './farms-api.js';
import { galleryPhotosKey } from './gallery-photos.js';
import { refreshFarmDetail } from './farm-detail.js';
import { generatePhotoVariants } from './photo-variants.js';

// O envio de fotos de cada galeria, fora da árvore de componentes (`docs/specs/fase-1-fazendas-galerias.md`,
// "Seção Galerias"): uma fila por galeria, com o seu `batchId`, que segue enviando quando a grade sai da
// tela (outra galeria aberta, volta ao índice). Em memória: nada vai para o disco, e a fila só continua
// enquanto a ficha estiver aberta. O que fica na tela (a grade, o cartão) apenas lê e enfileira.

/** A "galeria" ainda sem id: o vazio num gesto, onde a primeira foto cria a galeria. */
export const NEW_GALLERY = 'new';

const DEFAULT_GALLERY_NAME = 'Geral';

export interface UploadResult {
  uploadId: string;
  galleryId: string;
}

export interface GalleryUploadsContext {
  slug: string;
  farmId: string;
  queryClient: QueryClient;
}

/** O que a tela mostra do envio além das miniaturas: recusas e o nome da galeria que nasce. */
export interface GalleryUploadsState {
  /** Nome digitado no campo "Nome da galeria" do vazio; é o da galeria que a primeira foto cria. */
  name: string;
  /** Recusa da criação da galeria (nome repetido ou inválido). */
  nameError: string | null;
  /** Recusa da gravação de uma foto: “IMG_1.jpg”: o teto de fotos da galeria foi atingido. */
  failure: string | null;
  /** O id da galeria que o primeiro envio criou, enquanto a lista não a traz. */
  galleryId: string | null;
}

export interface UploadStatus {
  /** Fotos já gravadas desde que a fila esteve vazia. */
  done: number;
  total: number;
  /** Quantas ficaram com falha, à espera de nova tentativa. */
  failed: number;
}

const IDLE: UploadStatus = { done: 0, total: 0, failed: 0 };

export interface GalleryUploads {
  /** O UUID do lote: nasce com a fila e vai em cada anexar; o servidor deriva o `change_id` dele. */
  readonly batchId: string;
  readonly queue: MediaUploadQueue<UploadResult>;
  getState(): GalleryUploadsState;
  getStatus(): UploadStatus;
  subscribe(listener: () => void): () => void;
  setName(name: string): void;
  /** A grade que está na tela: ela põe a galeria recém-criada na URL. Sem grade (`null`), ninguém navega. */
  setOnCreated(listener: ((galleryId: string) => void) | null): void;
}

interface Registry {
  records: Map<string, GalleryUploads>;
  /** Quem assina qualquer mudança de qualquer fila (os cartões, o aviso de sair). */
  listeners: Set<() => void>;
}

const registries = new Map<string, Registry>();
const farmKey = (slug: string, farmId: string) => `${slug}/${farmId}`;

const registryOf = (slug: string, farmId: string): Registry => {
  const key = farmKey(slug, farmId);
  let registry = registries.get(key);
  if (!registry) {
    registry = { records: new Map(), listeners: new Set() };
    registries.set(key, registry);
  }
  return registry;
};

function createGalleryUploads(context: GalleryUploadsContext, key: string, notify: () => void): GalleryUploads {
  const { slug, farmId, queryClient } = context;
  const listeners = new Set<() => void>();
  let state: GalleryUploadsState = { name: DEFAULT_GALLERY_NAME, nameError: null, failure: null, galleryId: null };
  let status = IDLE;
  // A galeria criada pelo primeiro envio: uma promessa só, para as fotos seguintes a reaproveitarem.
  let creation: Promise<string> | null = null;
  // O id da galeria dona da fila: o do índice, ou o que a criação devolveu. Muda uma vez, na criação.
  let galleryKey = key;
  let onCreated: ((galleryId: string) => void) | null = null;

  const emit = () => {
    for (const listener of [...listeners]) listener();
    notify();
  };
  const patch = (changes: Partial<GalleryUploadsState>) => {
    state = { ...state, ...changes };
    emit();
  };
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: tenantQueryKey(slug, 'farms', farmId, 'galleries') }),
      queryClient.invalidateQueries({ queryKey: tenantQueryKey(slug, 'farms', farmId, 'history') }),
      // A primeira foto da fazenda vira a capa derivada, e a contagem da ficha muda.
      refreshFarmDetail(queryClient, slug, farmId),
    ]);

  const record: GalleryUploads = {
    batchId: crypto.randomUUID(),
    getState: () => state,
    getStatus: () => status,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setName(name) {
      state = { ...state, name, nameError: null };
      emit();
    },
    setOnCreated(listener) {
      onCreated = listener;
    },
    queue: createMediaUploadQueue<UploadResult>({
      upload: async (file, options) => {
        options.signal.throwIfAborted();
        // Uma foto por vez: o gerador enfileira, e a variante só existe depois de decodificar o original.
        const variants = await generatePhotoVariants(file);
        const target = await ensureGallery();
        // O tipo do original sai da extensão, nunca de `file.type`.
        const original = new File([file], file.name, { type: farmPhotoTypeOf(file.name) ?? file.type });
        const { uploadId } = await uploadFile(
          slug,
          { purpose: 'farm_photo', variants: { original, display: variants.display.blob, thumb: variants.thumb.blob } },
          options,
        );
        return { uploadId, galleryId: target };
      },
      // a gravação é devolvida: a foto só sai da fila (e do aviso de sair) depois de gravada
      onUploaded: (result, media) => attach(result, media.file.name, media.width, media.height),
    }),
  };

  /** O id da galeria onde as fotos entram; sem galeria, a primeira chamada a cria com o nome do campo. */
  function ensureGallery(): Promise<string> {
    if (galleryKey !== NEW_GALLERY) return Promise.resolve(galleryKey);
    if (!creation) {
      const parsed = farmGalleryNameSchema.safeParse(state.name);
      if (!parsed.success) {
        const message = parsed.error.issues[0]?.message ?? 'Nome inválido.';
        patch({ nameError: message });
        return Promise.reject(new Error(message));
      }
      creation = createFarmGallery(slug, farmId, { name: parsed.data }).then(
        async ({ id }) => {
          galleryKey = id;
          moveGalleryUploads(context, NEW_GALLERY, id);
          patch({ galleryId: id, nameError: null });
          onCreated?.(id);
          await refresh();
          return id;
        },
        (error: unknown) => {
          // Nome repetido ou fora da regra: a fila mostra a recusa, e o próximo envio tenta de novo.
          creation = null;
          patch({ nameError: messageOf(error, 'Não foi possível criar a galeria.') });
          throw error;
        },
      );
    }
    return creation;
  }

  /**
   * Relê a lista e espera a foto gravada aparecer na grade aberta: o ladrilho só sai da fila quando a
   * foto já está no lugar dele, sem sumir e reaparecer. Envios simultâneos cancelam a releitura um do
   * outro; por isso a espera repete, com teto, enquanto a grade da galeria estiver na tela.
   */
  async function settle(galleryId: string, photoId: string | null) {
    await refresh();
    if (!photoId) return;
    const queryKey = galleryPhotosKey(slug, farmId, galleryId);
    const shown = () => queryClient.getQueryData<FarmPhotoList>(queryKey)?.items.some((photo) => photo.id === photoId) ?? false;
    for (let attempt = 0; attempt < 3 && !shown(); attempt += 1) {
      if (!queryClient.getQueryCache().find({ queryKey, exact: true })?.isActive()) return;
      await queryClient.refetchQueries({ queryKey, exact: true }, { cancelRefetch: false });
    }
  }

  /** Cada foto é gravada na hora em que o envio dela termina, no lote da fila. */
  async function attach({ uploadId, galleryId }: UploadResult, filename: string, width?: number, height?: number) {
    let photoId: string | null = null;
    try {
      ({ id: photoId } = await attachFarmPhoto(slug, farmId, galleryId, {
        uploadId,
        filename,
        // A prévia que não leu o tamanho devolve 0 ou nada: sem dimensão, em vez de um valor inválido.
        width: width || null,
        height: height || null,
        batchId: record.batchId,
      }));
      patch({ failure: null });
    } catch (error) {
      patch({ failure: `“${filename}”: ${messageOf(error, 'Não foi possível gravar a foto.')}` });
    } finally {
      // A lista de galerias (contagem e `preview`), as fotos de cada galeria e o histórico.
      await settle(galleryId, photoId);
    }
  }

  record.queue.subscribe(() => {
    const entries = record.queue.getEntries();
    const progress = record.queue.getProgress();
    const failed = entries.filter((entry) => entry.status === 'error').length;
    if (status.done !== progress.done || status.total !== progress.total || status.failed !== failed) {
      status = { done: progress.done, total: progress.total, failed };
    }
    emit();
  });
  return record;
}

/** A fila da galeria (`NEW_GALLERY` para o vazio), criada na primeira vez que alguém a pede. */
export function galleryUploads(context: GalleryUploadsContext, key: string): GalleryUploads {
  const registry = registryOf(context.slug, context.farmId);
  let record = registry.records.get(key);
  if (!record) {
    record = createGalleryUploads(context, key, () => {
      for (const listener of [...registry.listeners]) listener();
    });
    registry.records.set(key, record);
  }
  return record;
}

/** A fila da galeria, se já existe: o cartão do índice não cria fila para quem nunca enviou. */
export function peekGalleryUploads(slug: string, farmId: string, key: string): GalleryUploads | undefined {
  return registries.get(farmKey(slug, farmId))?.records.get(key);
}

/** A galeria nasceu do primeiro envio: a fila do vazio passa a ser a dela, sem perder o `batchId` nem os arquivos. */
function moveGalleryUploads({ slug, farmId }: GalleryUploadsContext, from: string, to: string): void {
  const { records } = registryOf(slug, farmId);
  const record = records.get(from);
  if (!record) return;
  records.delete(from);
  records.set(to, record);
}

/** Cancela o envio e esquece a fila de uma galeria (apagada, ou a ficha foi deixada). */
export function disposeGalleryUploads(slug: string, farmId: string, key: string): void {
  const registry = registries.get(farmKey(slug, farmId));
  const record = registry?.records.get(key);
  if (!registry || !record) return;
  registry.records.delete(key);
  record.queue.destroy();
  for (const listener of [...registry.listeners]) listener();
}

/** Cancela e esquece todas as filas da ficha. */
export function disposeFarmUploads(slug: string, farmId: string): void {
  const registry = registries.get(farmKey(slug, farmId));
  if (!registry) return;
  for (const key of [...registry.records.keys()]) disposeGalleryUploads(slug, farmId, key);
  if (registry.listeners.size === 0) registries.delete(farmKey(slug, farmId));
}

const mounted = new Map<string, number>();

/**
 * A seção de galerias da ficha está na tela: enquanto houver uma, as filas continuam. Ao sair da
 * ficha (a última seção desmonta e ninguém volta no mesmo instante), as filas são canceladas e
 * esquecidas: o envio retomado só continua na mesma ficha. O adiamento cobre o remontar do React em
 * desenvolvimento, que desmonta e monta de imediato.
 */
export function retainFarmUploads(slug: string, farmId: string): () => void {
  const key = farmKey(slug, farmId);
  mounted.set(key, (mounted.get(key) ?? 0) + 1);
  return () => {
    mounted.set(key, (mounted.get(key) ?? 1) - 1);
    setTimeout(() => {
      if ((mounted.get(key) ?? 0) > 0) return;
      mounted.delete(key);
      disposeFarmUploads(slug, farmId);
    }, 0);
  };
}

/** A assinatura de qualquer fila da ficha; estável enquanto a ficha é a mesma. */
function useFarmSubscription(slug: string, farmId: string) {
  return useCallback(
    (listener: () => void) => {
      const { listeners } = registryOf(slug, farmId);
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    [slug, farmId],
  );
}

/** O andamento da galeria ("Enviando 12 de 40"); parado, se ela nunca recebeu envio. */
export function useGalleryUploadStatus(slug: string, farmId: string, key: string): UploadStatus {
  const subscribe = useFarmSubscription(slug, farmId);
  return useSyncExternalStore(subscribe, () => peekGalleryUploads(slug, farmId, key)?.getStatus() ?? IDLE);
}

/** Quantas fotos da ficha ainda não terminaram de subir (à espera, subindo ou com falha), em todas as galerias. */
export function useFarmPendingUploads(slug: string, farmId: string): number {
  const subscribe = useFarmSubscription(slug, farmId);
  return useSyncExternalStore(subscribe, () => {
    let pending = 0;
    for (const record of registries.get(farmKey(slug, farmId))?.records.values() ?? [])
      pending += record.queue.getEntries().length;
    return pending;
  });
}

/** O estado da fila lido pela grade (nome, recusas), relido a cada mudança. */
export function useGalleryUploadsState(record: GalleryUploads): GalleryUploadsState {
  return useSyncExternalStore(record.subscribe, record.getState);
}
