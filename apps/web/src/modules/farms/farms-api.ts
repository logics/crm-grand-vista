import { FormSubmitError } from '@crm/ui';
import {
  farmOptionsPageSchema,
  vocabularyOptionsPageSchema,
  type ContactFarm,
  type AttachFarmDocumentInput,
  type UpdateFarmDocumentInput,
  type CreateFarmInput,
  type FarmDetail,
  type FarmDocument,
  type DispositionType,
  type FarmDocumentList,
  type FarmGallery,
  type FarmGalleryInput,
  type FarmGalleryList,
  type FarmPhoto,
  type FarmListItem,
  type FarmPhotoList,
  type UpdateFarmPhotoInput,
  type AttachFarmPhotoInput,
  type FarmDuplicate,
  type FarmDuplicatesQuery,
  type FarmListQuery,
  type FarmOption,
  type FarmOptionsPage,
  type ListPage,
  type UpdateFarmInput,
} from '@crm/shared';
import { api } from '../../lib/api.js';
import { ResourceNotFoundError } from '../../shell/tenant-query.js';

// Chamadas da API de fazendas (`/e/:tenant/farms`). A recusa de regra vira
// `FormSubmitError` com a mensagem pronta da API (e o campo, se ela o aponta),
// para o formulário exibi-la.

async function failure(response: Response): Promise<FormSubmitError> {
  const body: unknown = await response.json().catch(() => null);
  const error = (typeof body === 'object' && body !== null && 'error' in body ? body.error : null) as {
    message?: unknown;
    field?: unknown;
  } | null;
  const message = typeof error?.message === 'string' ? error.message : 'Não foi possível salvar. Tente de novo.';
  return new FormSubmitError(message, typeof error?.field === 'string' ? { [error.field]: message } : {});
}

/** Todo parâmetro da lista, como texto: listas viram `a,b`, o resto sai como o schema o leu. */
function listParams(query: FarmListQuery): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params[key] = Array.isArray(value) ? value.join(',') : String(value);
  }
  return params;
}

export async function fetchFarms(slug: string, query: FarmListQuery): Promise<ListPage<FarmListItem>> {
  const response = await api.e[':tenant'].farms.$get({ param: { tenant: slug }, query: listParams(query) });
  if (!response.ok) throw new Error(`Falha ao listar as fazendas: HTTP ${response.status}.`);
  return (await response.json()) as ListPage<FarmListItem>;
}

async function readOptions(response: Response): Promise<FarmOptionsPage> {
  if (!response.ok) throw new Error(`Falha ao buscar as fazendas: HTTP ${response.status}.`);
  return farmOptionsPageSchema.parse(await response.json());
}

/** Busca do `FarmPicker` em `GET /farms/options`: sem desativadas, no escopo de quem busca. */
export function searchFarmOptions(slug: string) {
  return async (term: string, { signal, cursor }: { signal: AbortSignal; cursor?: string }): Promise<FarmOptionsPage> => {
    const response = await api.e[':tenant'].farms.options.$get(
      { param: { tenant: slug }, query: { ...(term ? { q: term } : {}), ...(cursor ? { cursor } : {}) } },
      { init: { signal } },
    );
    return readOptions(response);
  };
}

/** Hidrata os ids gravados, desativadas inclusive. */
export function resolveFarmOptions(slug: string) {
  return async (ids: string[]): Promise<FarmOption[]> => {
    if (ids.length === 0) return [];
    const response = await api.e[':tenant'].farms.options.$get({ param: { tenant: slug }, query: { ids: ids.join(',') } });
    return (await readOptions(response)).items;
  };
}

export async function fetchFarm(slug: string, id: string): Promise<FarmDetail> {
  const response = await api.e[':tenant'].farms[':id'].$get({ param: { tenant: slug, id } });
  const status: number = response.status;
  if (status === 404) throw new ResourceNotFoundError();
  if (!response.ok) throw new Error(`Falha ao carregar a fazenda: HTTP ${response.status}.`);
  return (await response.json()) as FarmDetail;
}

export async function fetchFarmDuplicates(slug: string, query: FarmDuplicatesQuery): Promise<FarmDuplicate[]> {
  const params = Object.fromEntries(Object.entries(query).filter(([, value]) => typeof value === 'string' && value !== ''));
  const response = await api.e[':tenant'].farms.duplicates.$get({ param: { tenant: slug }, query: params });
  if (!response.ok) throw new Error(`Falha ao consultar duplicatas: HTTP ${response.status}.`);
  return ((await response.json()) as { items: FarmDuplicate[] }).items;
}

export async function createFarm(slug: string, json: CreateFarmInput): Promise<FarmDetail> {
  const response = await api.e[':tenant'].farms.$post({ param: { tenant: slug }, json });
  if (response.status !== 201) throw await failure(response);
  return (await response.json()) as FarmDetail;
}

export async function updateFarm(slug: string, id: string, json: UpdateFarmInput): Promise<FarmDetail> {
  const response = await api.e[':tenant'].farms[':id'].$patch({ param: { tenant: slug, id }, json });
  if (response.status !== 200) throw await failure(response);
  return (await response.json()) as FarmDetail;
}

export const fetchFarmHistory = (slug: string, id: string, cursor: string | undefined) =>
  api.e[':tenant'].farms[':id'].history.$get({
    param: { tenant: slug, id },
    query: cursor ? { cursor } : {},
  });

/** Exclui a fazenda (só desativada). 409 traz a mensagem pronta da API. */
export async function deleteFarm(slug: string, id: string): Promise<void> {
  const response = await api.e[':tenant'].farms[':id'].$delete({ param: { tenant: slug, id } });
  if (response.status !== 204) throw await failure(response);
}

/** Fazendas de que o contato é proprietário, em qualquer status, no escopo de quem lê. */
export async function fetchFarmsByOwner(slug: string, contactId: string, page: number): Promise<ListPage<ContactFarm>> {
  const response = await api.e[':tenant'].farms['by-owner'][':contactId'].$get({
    param: { tenant: slug, contactId },
    query: { page: String(page), pageSize: '25' },
  });
  if (!response.ok) throw new Error(`Falha ao listar as fazendas do contato: HTTP ${response.status}.`);
  return (await response.json()) as ListPage<ContactFarm>;
}

/** Os documentos da fazenda (até o teto) e se há mais. Sem URL de leitura: ela só se pede ao clicar. */
export async function fetchFarmDocuments(slug: string, id: string): Promise<FarmDocumentList> {
  const response = await api.e[':tenant'].farms[':id'].documents.$get({ param: { tenant: slug, id } });
  // 404 não vira a página de erro da ficha: a fazenda já carregou, e a seção mostra a própria falha.
  if (!response.ok) throw new Error(`Falha ao carregar os documentos: HTTP ${response.status}.`);
  return (await response.json()) as FarmDocumentList;
}

/** Anexa um envio já concluído na categoria. A recusa traz a mensagem pronta da API. */
export async function attachFarmDocument(slug: string, id: string, json: AttachFarmDocumentInput): Promise<FarmDocument> {
  const response = await api.e[':tenant'].farms[':id'].documents.$post({ param: { tenant: slug, id }, json });
  if (response.status !== 201) throw await failure(response);
  return (await response.json()) as FarmDocument;
}

/** Edita nome, nota e/ou categoria do documento; só o que veio no corpo. */
export async function updateFarmDocument(
  slug: string,
  farmId: string,
  documentId: string,
  json: UpdateFarmDocumentInput,
): Promise<FarmDocument> {
  const response = await api.e[':tenant'].farms[':id'].documents[':documentId'].$patch({
    param: { tenant: slug, id: farmId, documentId },
    json,
  });
  if (response.status !== 200) throw await failure(response);
  return (await response.json()) as FarmDocument;
}

/** Remove o documento da fazenda (204). A recusa traz a mensagem pronta da API. */
export async function deleteFarmDocument(slug: string, id: string, documentId: string): Promise<void> {
  const response = await api.e[':tenant'].farms[':id'].documents[':documentId'].$delete({
    param: { tenant: slug, id, documentId },
  });
  if (response.status !== 204) throw await failure(response);
}

/** As categorias de documento ativas da empresa, na ordem do cadastro (leitura de apoio: basta o vínculo). */
export async function fetchDocumentCategories(slug: string): Promise<{ id: string; name: string }[]> {
  const response = await api.e[':tenant'].settings.vocabularies[':vocabulary'].options.$get({
    param: { tenant: slug, vocabulary: 'document-categories' },
    query: { limit: '100' },
  });
  if (!response.ok) throw new Error(`Falha ao carregar as categorias de documento: HTTP ${response.status}.`);
  return (await vocabularyOptionsPageSchema.parse(await response.json())).items.map(({ id, name }) => ({ id, name }));
}

/** A URL assinada de leitura do arquivo, pedida no clique: `attachment` baixa; `inline` abre no navegador (a API rebaixa o que ele não abre). */
export async function fetchDocumentUrl(slug: string, uploadId: string, disposition: DispositionType): Promise<string> {
  const response = await api.e[':tenant'].uploads[':id'].url.$get({
    param: { tenant: slug, id: uploadId },
    query: { disposition },
  });
  if (!response.ok)
    throw new Error(
      disposition === 'inline'
        ? 'Não foi possível abrir o arquivo. Tente de novo.'
        : 'Não foi possível baixar o arquivo. Tente de novo.',
    );
  return ((await response.json()) as { url: string }).url;
}

/** As galerias da fazenda, na ordem do cadastro. A falha de carga é da seção, não a página de erro da ficha. */
export async function fetchFarmGalleries(slug: string, id: string): Promise<FarmGalleryList> {
  const response = await api.e[':tenant'].farms[':id'].galleries.$get({ param: { tenant: slug, id } });
  if (!response.ok) throw new Error(`Falha ao carregar as galerias: HTTP ${response.status}.`);
  return (await response.json()) as FarmGalleryList;
}

/** Cria a galeria no fim. A recusa (nome repetido, teto) traz a mensagem pronta da API. */
export async function createFarmGallery(slug: string, id: string, json: FarmGalleryInput): Promise<FarmGallery> {
  const response = await api.e[':tenant'].farms[':id'].galleries.$post({ param: { tenant: slug, id }, json });
  if (response.status !== 201) throw await failure(response);
  return (await response.json()) as FarmGallery;
}

export async function renameFarmGallery(
  slug: string,
  id: string,
  galleryId: string,
  json: FarmGalleryInput,
): Promise<FarmGallery> {
  const response = await api.e[':tenant'].farms[':id'].galleries[':galleryId'].$patch({
    param: { tenant: slug, id, galleryId },
    json,
  });
  if (response.status !== 200) throw await failure(response);
  return (await response.json()) as FarmGallery;
}

/** Grava a nova ordem: a lista completa de ids. */
export async function reorderFarmGalleries(slug: string, id: string, ids: string[]): Promise<void> {
  const response = await api.e[':tenant'].farms[':id'].galleries.order.$put({ param: { tenant: slug, id }, json: { ids } });
  if (response.status !== 204) throw await failure(response);
}

export async function deleteFarmGallery(slug: string, id: string, galleryId: string): Promise<void> {
  const response = await api.e[':tenant'].farms[':id'].galleries[':galleryId'].$delete({
    param: { tenant: slug, id, galleryId },
  });
  if (response.status !== 204) throw await failure(response);
}

/** As fotos da galeria, com as URLs assinadas de `thumb` e `display`. */
export async function fetchGalleryPhotos(slug: string, id: string, galleryId: string): Promise<FarmPhotoList> {
  const response = await api.e[':tenant'].farms[':id'].galleries[':galleryId'].photos.$get({
    param: { tenant: slug, id, galleryId },
  });
  if (!response.ok) throw new Error(`Falha ao carregar as fotos: HTTP ${response.status}.`);
  return (await response.json()) as FarmPhotoList;
}

/** Anexa a foto já enviada ao fim da galeria. A recusa (teto, tipo, envio vencido) traz a mensagem pronta da API. */
export async function attachFarmPhoto(
  slug: string,
  id: string,
  galleryId: string,
  json: AttachFarmPhotoInput,
): Promise<FarmPhoto> {
  const response = await api.e[':tenant'].farms[':id'].galleries[':galleryId'].photos.$post({
    param: { tenant: slug, id, galleryId },
    json,
  });
  if (response.status !== 201) throw await failure(response);
  return (await response.json()) as FarmPhoto;
}

/** Grava a legenda da foto (vazia vira nula na API); a recusa traz a mensagem pronta. */
export async function updateFarmPhoto(slug: string, id: string, photoId: string, json: UpdateFarmPhotoInput): Promise<FarmPhoto> {
  const response = await api.e[':tenant'].farms[':id'].photos[':photoId'].$patch({
    param: { tenant: slug, id, photoId },
    json,
  });
  if (response.status !== 200) throw await failure(response);
  return (await response.json()) as FarmPhoto;
}

/** Faz da foto a capa da fazenda (de qualquer galeria dela). */
export async function setFarmCover(slug: string, id: string, photoId: string): Promise<void> {
  const response = await api.e[':tenant'].farms[':id'].cover.$put({ param: { tenant: slug, id }, json: { photoId } });
  if (response.status !== 204) throw await failure(response);
}

/** Grava a nova ordem das fotos da galeria: a lista completa de ids. */
export async function reorderFarmPhotos(slug: string, id: string, galleryId: string, ids: string[]): Promise<void> {
  const response = await api.e[':tenant'].farms[':id'].galleries[':galleryId'].photos.order.$put({
    param: { tenant: slug, id, galleryId },
    json: { ids },
  });
  if (response.status !== 204) throw await failure(response);
}

/** Move as fotos para o fim da galeria de destino. A recusa (margem do teto de 300) traz a mensagem pronta. */
export async function moveFarmPhotos(slug: string, id: string, ids: string[], galleryId: string): Promise<{ moved: number }> {
  const response = await api.e[':tenant'].farms[':id'].photos.move.$post({
    param: { tenant: slug, id },
    json: { ids, galleryId },
  });
  if (response.status !== 200) throw await failure(response);
  return (await response.json()) as { moved: number };
}

/** Remove as fotos, apagando os arquivos. */
export async function removeFarmPhotos(slug: string, id: string, ids: string[]): Promise<void> {
  const response = await api.e[':tenant'].farms[':id'].photos.remove.$post({ param: { tenant: slug, id }, json: { ids } });
  if (response.status !== 204) throw await failure(response);
}
