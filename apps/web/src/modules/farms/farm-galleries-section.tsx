import { FARM_GALLERY_NAME_MAX_LENGTH, farmGalleryNameSchema, type FarmGallery } from '@crm/shared';
import {
  Button,
  ConfirmDialog,
  Field,
  IconButton,
  Input,
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
  ReorderableList,
} from '@crm/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useParams } from 'react-router';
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

// Seção "Galerias" da ficha da fazenda (`docs/specs/fase-1-fazendas-galerias.md`): o índice
// de galerias, reordenável, com criar, renomear e apagar para quem edita. As fotos e a grade
// chegam com a fatia seguinte; por ora o cartão mostra o espaço em areia com o nome.

const useFarmGalleries = (farmId: string) =>
  useTenantQuery(['farms', farmId, 'galleries'], (slug) => fetchFarmGalleries(slug, farmId));

/** Título da seção, com a contagem de fotos: "Galerias · 230". */
export function FarmGalleriesTitle() {
  const farmId = useParams().id ?? '';
  const { data } = useFarmGalleries(farmId);
  if (!data) return 'Galerias';
  return `Galerias · ${data.items.reduce((total, gallery) => total + gallery.photoCount, 0)}`;
}

const messageOf = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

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
      <Field label="Nome da galeria" error={error} className="min-w-64 flex-1">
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

interface GalleryCardProps {
  gallery: FarmGallery;
  canEdit: boolean;
  renaming: boolean;
  onRename: () => void;
  onRenameSubmit: (name: string) => Promise<void>;
  onRenameCancel: () => void;
  onDelete: () => void;
}

/** O cartão da galeria: o espaço em areia com o nome, "Nome · contagem" e, para quem edita, o menu "⋯". */
function GalleryCard({ gallery, canEdit, renaming, onRename, onRenameSubmit, onRenameCancel, onDelete }: GalleryCardProps) {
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
    <div className="flex items-center gap-4">
      <div
        aria-hidden="true"
        className="grid h-12 w-16 shrink-0 place-items-center overflow-hidden rounded-media bg-surface-muted px-2 text-xs text-text-muted"
      >
        <span className="line-clamp-2 text-center break-words">{gallery.name}</span>
      </div>
      <p className="m-0 min-w-0 flex-1 truncate text-sm text-text-body">
        <span className="font-semibold">{gallery.name}</span>
        <span className="text-text-muted"> · {gallery.photoCount}</span>
      </p>
      {canEdit && (
        <Popover>
          <PopoverTrigger asChild>
            <IconButton ref={trigger} icon="more-horizontal" label={`Ações de ${gallery.name}`} size="sm" />
          </PopoverTrigger>
          <PopoverContent align="end" className="flex w-auto min-w-44 flex-col gap-1 p-2">
            <PopoverClose asChild>
              <Button variant="ghost" size="sm" onClick={onRename}>
                Renomear
              </Button>
            </PopoverClose>
            <PopoverClose asChild>
              <Button variant="ghost" size="sm" onClick={onDelete}>
                Apagar galeria
              </Button>
            </PopoverClose>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

export function FarmGalleriesSection() {
  const slug = useTenantSlug();
  const farmId = useParams().id ?? '';
  const canEdit = useCan('fazendas.editar');
  const queryClient = useQueryClient();
  const galleries = useFarmGalleries(farmId);
  const [creating, setCreating] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<FarmGallery | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const wasCreating = useRef(false);
  // O campo da criação some ao salvar ou cancelar: o foco volta ao botão "Nova galeria".
  useEffect(() => {
    if (wasCreating.current && !creating) newButton.current?.focus();
    wasCreating.current = creating;
  }, [creating]);

  const galleriesKey = tenantQueryKey(slug, 'farms', farmId, 'galleries');
  /** A lista e o histórico da ficha relidos depois de uma escrita (inclusive a recusada: a lista pode ter mudado em outra aba). */
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: galleriesKey }),
      queryClient.invalidateQueries({ queryKey: tenantQueryKey(slug, 'farms', farmId, 'history') }),
    ]);
  };

  if (galleries.isPending) return <LoadingState />;
  if (!galleries.data) {
    return <LoadFailedState inline title="Não foi possível carregar as galerias" onRetry={() => void galleries.refetch()} />;
  }
  const { items } = galleries.data;

  const create = async (name: string) => {
    await createFarmGallery(slug, farmId, { name });
    setCreating(false);
    setFailure(null);
    await refresh();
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
      await queryClient.invalidateQueries({ queryKey: galleriesKey });
    }
  };

  const remove = async (gallery: FarmGallery) => {
    try {
      await deleteFarmGallery(slug, farmId, gallery.id);
      setFailure(null);
    } catch (error) {
      setFailure(messageOf(error, 'Não foi possível apagar a galeria.'));
    } finally {
      await refresh();
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {failure && (
        <p role="alert" className="m-0 text-sm text-status-danger-fg">
          {failure}
        </p>
      )}
      {items.length === 0 && !creating && (
        <p className="m-0 text-sm text-text-muted">
          {canEdit ? 'Nenhuma galeria ainda. Crie a primeira para organizar as fotos.' : 'Nenhuma foto cadastrada.'}
        </p>
      )}
      {items.length > 0 && (
        <ReorderableList
          aria-label="Galerias da fazenda"
          items={items}
          getId={(gallery) => gallery.id}
          getLabel={(gallery) => gallery.name}
          onReorder={canEdit ? (ids) => void reorder(ids) : undefined}
          renderItem={(gallery) => (
            <GalleryCard
              gallery={gallery}
              canEdit={canEdit}
              renaming={renamingId === gallery.id}
              onRename={() => {
                setCreating(false);
                setRenamingId(gallery.id);
              }}
              onRenameSubmit={(name) => rename(gallery, name)}
              onRenameCancel={() => setRenamingId(null)}
              onDelete={() => setDeleting(gallery)}
            />
          )}
        />
      )}
      {canEdit && creating && (
        <NameForm initial="" submitLabel="Criar galeria" onSubmit={create} onCancel={() => setCreating(false)} />
      )}
      {canEdit && !creating && (
        <div>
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
        </div>
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={`Apagar a galeria ${deleting?.name ?? ''}?`}
        description="A galeria será apagada, sem possibilidade de recuperação."
        confirmLabel="Apagar galeria"
        onConfirm={() => {
          const target = deleting;
          setDeleting(null);
          if (target) void remove(target);
        }}
        focusAfterConfirm={() => newButton.current}
      />
    </div>
  );
}
