import { FARM_GALLERY_NAME_MAX_LENGTH, farmGalleryNameSchema, type FarmGallery } from '@crm/shared';
import {
  Button,
  ConfirmDialog,
  Field,
  EmptyState,
  IconButton,
  Input,
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
  ReorderableList,
  actionMenu,
  cn,
  dangerText,
  focusRing,
  liftOnHover,
  mediaFill,
  mediaFrame,
  mobileTouchTarget,
} from '@crm/ui';
import { useQueryClient } from '@tanstack/react-query';
import { forwardRef, useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { messageOf } from '../../lib/error-message.js';
import { useUnsavedChangesGuard } from '../../lib/use-unsaved-changes-guard.js';
import { MEDIA_URL_STALE_TIME_MS, mediaId, mediaLoaded, recoverMediaUrl } from '../../lib/media-url-recovery.js';
import { ErrorMessage } from '../../shell/error-message.js';
import { LoadFailedState, LoadingState } from '../../shell/page-state.js';
import { useCan } from '../../shell/tenant-access.js';
import { tenantQueryKey, useTenantQuery, useTenantSlug } from '../../shell/tenant-query.js';
import {
  createFarmGallery,
  deleteFarmGallery,
  fetchFarmGalleries,
  renameFarmGallery,
  reorderFarmGalleries,
} from './farms-api.js';
import { FarmGalleryGrid, GalleryTitle, GalleryUploadProgress } from './farm-gallery-grid.js';
import { FarmPhotoViewer } from './farm-photo-viewer.js';
import { refreshFarmDetail } from './farm-detail.js';
import { NEW_GALLERY, disposeGalleryUploads, retainFarmUploads, useFarmPendingUploads } from './gallery-uploads.js';

// Seção "Galerias" da ficha da fazenda (`docs/specs/fase-1-fazendas-galerias.md`): o índice
// de galerias, reordenável, com criar, renomear e apagar para quem edita, e a grade da galeria
// aberta no lugar (`?gallery=<id>`). Com uma galeria só o índice é pulado, e sem nenhuma a seção é
// a área de envio com o nome da galeria ("vazio num gesto").

/** Marca da entrada de histórico que a abertura do visualizador empilhou (`location.state`). */
const VIEWER_STATE = { viewer: true } as const;
/** A mesma marca, quando o visualizador abriu pela capa no topo da ficha: Fechar devolve o foco à capa. */
const COVER_VIEWER_STATE = { viewer: true, fromCover: true } as const;
const isViewerState = (state: unknown): boolean =>
  typeof state === 'object' && state !== null && 'viewer' in state && state.viewer === true;
const isCoverViewerState = (state: unknown): boolean =>
  isViewerState(state) && typeof state === 'object' && state !== null && 'fromCover' in state && state.fromCover === true;

/** O botão da capa no topo da ficha (`FarmSummary`), para onde o foco volta quando o visualizador abriu por ele. */
export const FARM_COVER_TRIGGER = 'data-farm-cover-trigger';

/**
 * Os parâmetros da seção na URL, mantendo o resto dela: `gallery` e `view` (nulo tira, `undefined` deixa
 * como está) e `media`, que sai sempre que não é pedida (trocar de galeria ou voltar ao índice fecha o
 * visualizador). Única forma de escrevê-los, aqui e na capa do topo da ficha.
 */
function withGalleryParams(
  current: URLSearchParams,
  changes: { gallery?: string | null; view?: 'index' | null; media?: string },
) {
  const next = new URLSearchParams(current);
  for (const key of ['gallery', 'view'] as const) {
    const value = changes[key];
    if (value === null) next.delete(key);
    else if (value !== undefined) next.set(key, value);
  }
  if (changes.media === undefined) next.delete('media');
  else next.set('media', changes.media);
  return next;
}

/**
 * Abre o visualizador numa foto de qualquer galeria, de fora da seção (a capa no topo da ficha): a grade da
 * galeria fica atrás e a entrada empilhada leva a marca da capa, para Fechar desfazê-la e devolver o foco a ela.
 */
export function useOpenFarmPhoto() {
  const [, setParams] = useSearchParams();
  return (galleryId: string, photoId: string) =>
    setParams((current) => withGalleryParams(current, { gallery: galleryId, view: null, media: photoId }), {
      state: COVER_VIEWER_STATE,
    });
}

const useFarmGalleries = (farmId: string) =>
  useTenantQuery(['farms', farmId, 'galleries'], (slug) => fetchFarmGalleries(slug, farmId), {
    // O índice traz a `preview` assinada: relê antes de a URL vencer.
    staleTime: MEDIA_URL_STALE_TIME_MS,
  });

/** Título da seção, com as galerias e as fotos: "Galerias · 4 · 230 fotos" (sem galeria, "Galerias · 0"). */
export function FarmGalleriesTitle() {
  const farmId = useParams().id ?? '';
  const { data } = useFarmGalleries(farmId);
  if (!data) return 'Galerias';
  const galleries = data.items.length;
  if (galleries === 0) return 'Galerias · 0';
  const photos = data.items.reduce((total, gallery) => total + gallery.photoCount, 0);
  return `Galerias · ${galleries} · ${photos === 1 ? '1 foto' : `${photos.toLocaleString('pt-BR')} fotos`}`;
}

interface NameFormProps {
  initial: string;
  submitLabel: string;
  onSubmit: (name: string) => Promise<void>;
  onCancel: () => void;
}

/** Campo do nome da galeria, para criar e renomear: Enter salva, Esc cancela, e a recusa da API fica no campo. */
function NameForm({ initial, submitLabel, onSubmit, onCancel }: NameFormProps) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = farmGalleryNameSchema.safeParse(name);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Nome inválido.');
      return;
    }
    setSaving(true);
    try {
      await onSubmit(parsed.data);
    } catch (failure) {
      setError(messageOf(failure, 'Não foi possível salvar a galeria.'));
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={(event) => void submit(event)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onCancel();
      }}
      className="flex flex-wrap items-start gap-3"
    >
      <Field label="Nome da galeria" error={error} className="min-w-[calc(16*var(--space-6))] flex-1">
        <Input
          autoFocus
          value={name}
          maxLength={FARM_GALLERY_NAME_MAX_LENGTH}
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
        />
      </Field>
      <div className="flex items-center gap-2 pt-7">
        <Button type="submit" size="sm" disabled={saving}>
          {submitLabel}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}

interface GalleryMenuProps {
  gallery: FarmGallery;
  onRename: () => void;
  onDelete: () => void;
  /** Sobre a foto do cartão: branco com filete, como os botões dos ladrilhos. */
  overPhoto?: boolean;
}

/** O menu "⋯" da galeria, no cartão do índice e no cabeçalho da grade; mesmo desenho do menu do ladrilho da foto. */
const GalleryMenu = forwardRef<HTMLButtonElement, GalleryMenuProps>(function GalleryMenu(
  { gallery, onRename, onDelete, overPhoto = false },
  ref,
) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton
          ref={ref}
          icon="more-horizontal"
          label={`Ações de ${gallery.name}`}
          size="sm"
          variant={overPhoto ? 'outline' : undefined}
          // sobre a foto, só a área de toque cresce no celular: o botão de 48 cobriria a prévia
          className={overPhoto ? mobileTouchTarget.overlay : mobileTouchTarget.square}
        />
      </PopoverTrigger>
      <PopoverContent align="end" className={actionMenu.panel}>
        <PopoverClose asChild>
          <Button variant="ghost" size="sm" icon="pencil" className={actionMenu.item} onClick={onRename}>
            Renomear
          </Button>
        </PopoverClose>
        <PopoverClose asChild>
          <Button variant="ghost" size="sm" icon="trash-2" className={cn(actionMenu.item, dangerText)} onClick={onDelete}>
            Apagar galeria
          </Button>
        </PopoverClose>
      </PopoverContent>
    </Popover>
  );
});

interface GalleryCardProps {
  gallery: FarmGallery;
  canEdit: boolean;
  renaming: boolean;
  onOpen: () => void;
  onRename: () => void;
  onRenameSubmit: (name: string) => Promise<void>;
  onRenameCancel: () => void;
  onDelete: () => void;
  onPreviewError: () => void;
  onPreviewLoad: () => void;
}

/**
 * O cartão da galeria: a `preview` em 4:3 (ou o espaço em areia com o nome, nunca imagem inventada), "Nome ·
 * contagem", o andamento do envio e, para quem edita, o menu "⋯" no canto da foto. O cartão inteiro abre a grade.
 */
function GalleryCard({
  gallery,
  canEdit,
  renaming,
  onOpen,
  onRename,
  onRenameSubmit,
  onRenameCancel,
  onDelete,
  onPreviewError,
  onPreviewLoad,
}: GalleryCardProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  const wasRenaming = useRef(false);
  // O campo do renomear some ao salvar ou cancelar: o foco volta ao menu "⋯" do cartão.
  useEffect(() => {
    if (wasRenaming.current && !renaming) trigger.current?.focus();
    wasRenaming.current = renaming;
  }, [renaming]);

  if (renaming) {
    return <NameForm initial={gallery.name} submitLabel="Salvar" onSubmit={onRenameSubmit} onCancel={onRenameCancel} />;
  }
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className={cn(mediaFrame, 'aspect-4/3 shadow-xs hover:shadow-md', liftOnHover)}>
        {gallery.preview ? (
          <img
            src={gallery.preview.thumbUrl}
            alt=""
            loading="lazy"
            className={mediaFill}
            onError={onPreviewError}
            onLoad={onPreviewLoad}
          />
        ) : (
          <span className="gv-eyebrow px-5 text-center break-words">{gallery.name}</span>
        )}
        {/* o botão cobre a foto; o "⋯" fica por cima dele, no canto */}
        <button
          type="button"
          onClick={onOpen}
          aria-label={`Abrir ${gallery.name}`}
          className={cn('absolute inset-0 cursor-pointer rounded-media', focusRing)}
        />
        {canEdit && (
          <div className="absolute top-3 right-3">
            <GalleryMenu ref={trigger} gallery={gallery} onRename={onRename} onDelete={onDelete} overPhoto />
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="truncate text-sm text-text-body">
          <GalleryTitle gallery={gallery} />
        </span>
        {/* fora do botão: o andamento precisa ser anunciado */}
        <GalleryUploadProgress uploadsKey={gallery.id} />
      </div>
    </div>
  );
}

/** Uma linha do modo "Organizar": a miniatura pequena e "Nome · contagem", entre a alça e as setas do `ReorderableList`. */
function GalleryOrderRow({ gallery }: { gallery: FarmGallery }) {
  return (
    <span className="flex min-w-0 items-center gap-4">
      {/* 64 × 48: 4:3 com 16 de unidade */}
      <span aria-hidden="true" className={cn(mediaFrame, 'h-[calc(3*var(--space-6))] w-[calc(4*var(--space-6))] shrink-0')}>
        {gallery.preview && <img src={gallery.preview.thumbUrl} alt="" loading="lazy" className={mediaFill} />}
      </span>
      <span className="min-w-0 flex-1 truncate text-sm text-text-body">
        <GalleryTitle gallery={gallery} />
      </span>
    </span>
  );
}

/** "As 23 fotos desta galeria também serão apagadas, sem possibilidade de recuperação." */
function deletionNotice(photoCount: number) {
  if (photoCount === 0) return 'A galeria será apagada, sem possibilidade de recuperação.';
  const photos =
    photoCount === 1 ? 'A foto desta galeria também será apagada' : `As ${photoCount} fotos desta galeria também serão apagadas`;
  return `${photos}, sem possibilidade de recuperação.`;
}

export function FarmGalleriesSection() {
  const slug = useTenantSlug();
  const farmId = useParams().id ?? '';
  const canEdit = useCan('fazendas.editar');
  const queryClient = useQueryClient();
  const galleries = useFarmGalleries(farmId);
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  // "Organizar": os cartões dão lugar à lista de ordem (alça e setas), só enquanto a pessoa reordena.
  const [organizing, setOrganizing] = useState(false);
  const organizeButton = useRef<HTMLButtonElement>(null);
  const wasOrganizing = useRef(false);
  useEffect(() => {
    if (wasOrganizing.current && !organizing) organizeButton.current?.focus();
    wasOrganizing.current = organizing;
  }, [organizing]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<FarmGallery | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // Enquanto a seção está na tela, as filas de envio da ficha continuam; ao sair da ficha, são canceladas.
  useEffect(() => retainFarmUploads(slug, farmId), [slug, farmId]);
  // Foto ainda subindo é trabalho não salvo: sair da ficha pergunta antes; trocar de galeria na mesma ficha não.
  const pendingUploads = useFarmPendingUploads(slug, farmId);
  const guard = useUnsavedChangesGuard(pendingUploads > 0, { pathnameOnly: true });
  const newButton = useRef<HTMLButtonElement>(null);
  const wasCreating = useRef(false);
  // O campo da criação some ao salvar ou cancelar: o foco volta ao botão "Nova galeria".
  useEffect(() => {
    if (wasCreating.current && !creating) newButton.current?.focus();
    wasCreating.current = creating;
  }, [creating]);

  const galleriesKey = tenantQueryKey(slug, 'farms', farmId, 'galleries');
  /**
   * A lista, as fotos, o histórico e a ficha (a capa derivada segue a ordem das galerias e some com a galeria
   * apagada) relidos depois de uma escrita, inclusive a recusada: a lista pode ter mudado em outra aba.
   */
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: galleriesKey }),
      queryClient.invalidateQueries({ queryKey: tenantQueryKey(slug, 'farms', farmId, 'history') }),
      refreshFarmDetail(queryClient, slug, farmId),
    ]);
  };

  /** Grava `gallery`, `view` e `media` na URL (`withGalleryParams`). Empilha uma entrada no histórico, salvo `replace`. */
  const patchParams = (
    changes: { gallery?: string | null; view?: 'index' | null; media?: string },
    options?: { replace?: boolean; state?: unknown },
  ) => setParams((current) => withGalleryParams(current, changes), options);
  // O visualizador (`?media=`): abrir empilha uma entrada marcada com `viewer`, para o "voltar" do navegador
  // fechá-lo; folhear troca a foto na mesma entrada. Fechar desfaz a entrada que a abertura empilhou; aberto
  // direto pela URL (sem a marca), tira só o parâmetro, sem sair da ficha.
  const viewerOpenedHere = isViewerState(location.state);
  // Aberto pela capa do topo, Fechar devolve o foco a ela. A origem é guardada enquanto o visualizador está
  // aberto: o foco se resolve no fechamento, quando a URL já voltou e a marca da entrada não existe mais.
  const openedFromCover = useRef(false);
  const viewing = params.get('media') !== null;
  const fromCover = isCoverViewerState(location.state);
  useEffect(() => {
    if (viewing) openedFromCover.current = fromCover;
  }, [viewing, fromCover]);
  const coverTrigger = () => (openedFromCover.current ? document.querySelector<HTMLElement>(`[${FARM_COVER_TRIGGER}]`) : null);
  const openMedia = (photoId: string) => patchParams({ media: photoId }, { state: VIEWER_STATE });
  const moveMedia = (photoId: string) => patchParams({ media: photoId }, { replace: true, state: location.state });
  const closeMedia = () => (viewerOpenedHere ? void navigate(-1) : patchParams({}, { replace: true }));
  const dismissMedia = () => patchParams({}, { replace: true });
  /** Cruza para a galeria seguinte: a grade dela passa a ser a de trás ("voltar" e Fechar param nela) e a primeira foto abre à frente. */
  const crossTo = (next: FarmGallery, firstPhotoId: string | null) => {
    // As duas escritas partem da mesma `location` (o `setParams` funcional não enfileira): por isso a segunda
    // diz `gallery` e `media` por inteiro, em vez de depender do que a primeira deixou na URL.
    patchParams({ gallery: next.id }, { replace: true, state: null });
    if (firstPhotoId) patchParams({ gallery: next.id, media: firstPhotoId }, { state: VIEWER_STATE });
  };
  /** Abre a grade da galeria no lugar (`?gallery=`); o índice explícito (`?view=index`) sai da URL. */
  const open = (id: string) => patchParams({ gallery: id, view: null });
  /** Volta ao índice, mesmo com uma galeria só (senão o índice, e o "⋯" dele, seriam inalcançáveis). */
  const backToIndex = () => patchParams({ gallery: null, view: 'index' });

  if (galleries.isPending) return <LoadingState />;
  if (!galleries.data) {
    return <LoadFailedState inline title="Não foi possível carregar as galerias" onRetry={() => void galleries.refetch()} />;
  }
  const { items } = galleries.data;

  /** A galeria criada abre no lugar, pronta para receber as fotos. */
  const create = async (name: string) => {
    const created = await createFarmGallery(slug, farmId, { name });
    setCreating(false);
    setFailure(null);
    await refresh();
    open(created.id);
  };

  const rename = async (gallery: FarmGallery, name: string) => {
    if (name !== gallery.name) await renameFarmGallery(slug, farmId, gallery.id, { name });
    setRenamingId(null);
    setFailure(null);
    await refresh();
  };

  /** A nova ordem aparece de imediato; se a API recusa, a releitura devolve a ordem do servidor. */
  const reorder = async (ids: string[]) => {
    const byId = new Map(items.map((gallery) => [gallery.id, gallery]));
    queryClient.setQueryData(galleriesKey, { items: ids.flatMap((id) => byId.get(id) ?? []) });
    try {
      await reorderFarmGalleries(slug, farmId, ids);
      setFailure(null);
    } catch (error) {
      setFailure(messageOf(error, 'Não foi possível reordenar as galerias.'));
    } finally {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: galleriesKey }),
        refreshFarmDetail(queryClient, slug, farmId),
      ]);
    }
  };

  const remove = async (gallery: FarmGallery) => {
    try {
      await deleteFarmGallery(slug, farmId, gallery.id);
      setFailure(null);
      // O envio que a galeria apagada ainda tinha não tem para onde ir.
      disposeGalleryUploads(slug, farmId, gallery.id);
      // As fotos da galeria apagada não existem mais: nada de relê-las (404).
      queryClient.removeQueries({ queryKey: [...galleriesKey, gallery.id] });
      // A grade da galeria apagada não pode ficar aberta; sem galeria nenhuma, a URL volta limpa (o vazio recomeça).
      if (items.length <= 1) patchParams({ gallery: null, view: null });
      else if (params.get('gallery') === gallery.id) backToIndex();
    } catch (error) {
      setFailure(messageOf(error, 'Não foi possível apagar a galeria.'));
    } finally {
      await refresh();
    }
  };

  // A galeria da grade: a da URL; ou a única, se o índice não foi pedido.
  const requested = items.find((gallery) => gallery.id === params.get('gallery'));
  const single = items.length === 1 && params.get('view') !== 'index' ? items[0] : undefined;
  const active = requested ?? single;
  const empty = items.length === 0;

  const menuFor = (gallery: FarmGallery) => (
    <GalleryMenu gallery={gallery} onRename={() => setRenamingId(gallery.id)} onDelete={() => setDeleting(gallery)} />
  );

  // Sem permissão de editar e sem galeria: nada a enviar, o vazio só diz que não há fotos.
  if (empty && !canEdit) {
    return (
      <EmptyState
        compact
        icon="image"
        title="Nenhuma foto cadastrada"
        description="As fotos enviadas para a fazenda aparecem aqui, em galerias."
      />
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {failure && <ErrorMessage>{failure}</ErrorMessage>}
      {(empty || active) && (
        <FarmGalleryGrid
          key={active?.id ?? NEW_GALLERY}
          farmId={farmId}
          gallery={active ?? null}
          canEdit={canEdit}
          onBack={active && !empty ? backToIndex : undefined}
          onOpenPhoto={openMedia}
          galleries={items}
          actions={active && renamingId !== active.id ? menuFor(active) : undefined}
          onCreated={open}
        />
      )}
      {active && (
        <FarmPhotoViewer
          farmId={farmId}
          gallery={active}
          next={items[items.findIndex((gallery) => gallery.id === active.id) + 1] ?? null}
          mediaId={params.get('media')}
          onMove={moveMedia}
          onClose={closeMedia}
          onDismiss={dismissMedia}
          onCross={crossTo}
          returnFocus={coverTrigger}
        />
      )}
      {active && renamingId === active.id && (
        <NameForm
          initial={active.name}
          submitLabel="Salvar"
          onSubmit={(name) => rename(active, name)}
          onCancel={() => setRenamingId(null)}
        />
      )}
      {!empty && !active && (
        <>
          {canEdit && (
            <div className="flex flex-wrap items-center justify-end gap-3">
              {organizing ? (
                <Button size="sm" onClick={() => setOrganizing(false)}>
                  Concluir
                </Button>
              ) : (
                <>
                  {items.length > 1 && (
                    <Button
                      ref={organizeButton}
                      variant="ghost"
                      size="sm"
                      icon="arrow-up-down"
                      onClick={() => {
                        setCreating(false);
                        setRenamingId(null);
                        setOrganizing(true);
                      }}
                    >
                      Organizar
                    </Button>
                  )}
                  {!creating && (
                    <Button
                      ref={newButton}
                      variant="secondary"
                      size="sm"
                      icon="plus"
                      onClick={() => {
                        setRenamingId(null);
                        setCreating(true);
                      }}
                    >
                      Nova galeria
                    </Button>
                  )}
                </>
              )}
            </div>
          )}
          {canEdit && creating && (
            <NameForm initial="" submitLabel="Criar galeria" onSubmit={create} onCancel={() => setCreating(false)} />
          )}
          {organizing ? (
            <ReorderableList
              aria-label="Ordem das galerias"
              items={items}
              getId={(gallery) => gallery.id}
              getLabel={(gallery) => gallery.name}
              onReorder={(ids) => void reorder(ids)}
              renderItem={(gallery) => <GalleryOrderRow gallery={gallery} />}
            />
          ) : (
            // cartões de 240 px (6 × --space-10) no mínimo, quantos couberem na linha
            <ul
              aria-label="Galerias da fazenda"
              className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(calc(6*var(--space-10)),1fr))] gap-6 p-0"
            >
              {items.map((gallery) => (
                <li key={gallery.id} className={renamingId === gallery.id ? 'col-span-full' : 'min-w-0'}>
                  <GalleryCard
                    gallery={gallery}
                    canEdit={canEdit}
                    renaming={renamingId === gallery.id}
                    onOpen={() => open(gallery.id)}
                    onRename={() => {
                      setCreating(false);
                      setRenamingId(gallery.id);
                    }}
                    onRenameSubmit={(name) => rename(gallery, name)}
                    onRenameCancel={() => setRenamingId(null)}
                    onDelete={() => setDeleting(gallery)}
                    onPreviewError={() =>
                      recoverMediaUrl(queryClient, { queryKey: galleriesKey, media: mediaId(gallery.id, 'preview') })
                    }
                    onPreviewLoad={() => mediaLoaded(queryClient, mediaId(gallery.id, 'preview'))}
                  />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={`Apagar a galeria ${deleting?.name ?? ''}?`}
        description={deletionNotice(deleting?.photoCount ?? 0)}
        confirmLabel="Apagar galeria"
        onConfirm={() => {
          const target = deleting;
          setDeleting(null);
          if (target) void remove(target);
        }}
        focusAfterConfirm={() => newButton.current}
      />
      {guard.dialog}
    </div>
  );
}
