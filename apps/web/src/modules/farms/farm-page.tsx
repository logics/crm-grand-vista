import {
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@crm/ui';
import { FARM_DELETE_NOT_INACTIVE_MESSAGE } from '@crm/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams, useNavigate } from 'react-router';
import { ErrorMessage } from '../../shell/error-message.js';
import { RecordPageActions } from '../../record-sections/record-page-actions.js';
import { RecordSections } from '../../record-sections/record-sections.js';
import { LoadFailedState, LoadingState } from '../../shell/page-state.js';
import { PageHeader } from '../../shell/page-header.js';
import { useCan } from '../../shell/tenant-access.js';
import { tenantPath } from '../../shell/tenant-path.js';
import { tenantQueryKey, useTenantQuery, useTenantSlug } from '../../shell/tenant-query.js';
import { farmSections } from './farm-sections.js';
import { deleteFarm, fetchFarm, fetchFarmHistory } from './farms-api.js';

/**
 * Aviso do diálogo de exclusão: as fotos e os documentos saem junto e os arquivos não voltam. Junta numa frase só as
 * partes com contagem maior que zero; sozinha, cada parte concorda com o próprio substantivo, e as duas juntas
 * pedem "serão apagados". Nulo sem fotos nem documentos.
 */
function deletionWarning(photoCount: number, documentCount: number): string | null {
  const hasPhotos = photoCount > 0;
  const hasDocuments = documentCount > 0;
  if (hasPhotos && hasDocuments) {
    const photos = photoCount === 1 ? 'A foto' : `As ${photoCount} fotos`;
    const documents = documentCount === 1 ? 'o documento' : `os ${documentCount} documentos`;
    return `${photos} e ${documents} da fazenda também serão apagados, sem possibilidade de recuperação.`;
  }
  if (hasPhotos) {
    const [subject, verb] = photoCount === 1 ? ['A foto', 'será apagada'] : [`As ${photoCount} fotos`, 'serão apagadas'];
    return `${subject} da fazenda também ${verb}, sem possibilidade de recuperação.`;
  }
  if (hasDocuments) {
    const [subject, verb] =
      documentCount === 1 ? ['O documento', 'será apagado'] : [`Os ${documentCount} documentos`, 'serão apagados'];
    return `${subject} da fazenda também ${verb}, sem possibilidade de recuperação.`;
  }
  return null;
}

/** Ficha da fazenda: cabeçalho e as seções registradas. */
export function FarmPage() {
  const slug = useTenantSlug();
  const id = useParams().id ?? '';
  const navigate = useNavigate();
  const canEdit = useCan('fazendas.editar');
  const canDelete = useCan('fazendas.excluir');
  const queryClient = useQueryClient();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // A recusa (409: a fazenda deixou de estar desativada) traz a mensagem pronta e a ficha continua na tela.
  const remove = useMutation({
    mutationFn: () => deleteFarm(slug, id),
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: tenantQueryKey(slug, 'farms', id) });
      await queryClient.invalidateQueries({ queryKey: tenantQueryKey(slug, 'farms') });
      navigate(tenantPath(slug, 'farms'));
    },
  });
  const farm = useTenantQuery(['farms', id], (tenant) => fetchFarm(tenant, id));

  if (farm.isPending) return <LoadingState />;
  if (!farm.data)
    return <LoadFailedState inline title="Não foi possível carregar a fazenda" onRetry={() => void farm.refetch()} />;
  const record = farm.data;
  const warning = deletionWarning(record.photoCount, record.documentCount);

  return (
    <div className="flex flex-col gap-gap-shell">
      <PageHeader
        title={record.name}
        action={
          <RecordPageActions
            history={{
              subject: 'nesta fazenda',
              queryKey: ['farms', id],
              fetchPage: (tenant, cursor) => fetchFarmHistory(tenant, id, cursor),
            }}
            editPath={canEdit ? `farms/${id}/edit` : undefined}
            onDelete={
              canDelete
                ? () => {
                    remove.reset();
                    // O anexo novo não invalida a ficha: reconsulta para o aviso do diálogo não usar uma contagem velha.
                    void farm.refetch();
                    setConfirmingDelete(true);
                  }
                : undefined
            }
          />
        }
      />
      {remove.error && <ErrorMessage>{remove.error.message}</ErrorMessage>}
      {record.commercialStatus.systemMeaning === 'inactive' ? (
        <ConfirmDialog
          open={confirmingDelete}
          onOpenChange={setConfirmingDelete}
          title={`Excluir ${record.name}?`}
          description={
            <>
              A exclusão não pode ser desfeita. Os vínculos da fazenda saem junto.
              {warning && <span className="mt-2 block font-medium">{warning}</span>}
            </>
          }
          confirmLabel="Excluir"
          confirmIcon="trash-2"
          confirmationText={record.name}
          confirmationLabel="Digite o nome da fazenda para confirmar"
          onConfirm={() => remove.mutate()}
        />
      ) : (
        <Dialog open={confirmingDelete} onOpenChange={setConfirmingDelete}>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>{FARM_DELETE_NOT_INACTIVE_MESSAGE}</DialogTitle>
              <DialogDescription>
                Troque o status comercial da fazenda para um de significado Desativada. Depois disso, ela pode ser excluída.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="ghost">Entendi</Button>
              </DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Badge>{record.commercialStatus.name}</Badge>
      </div>
      <RecordSections registry={farmSections} record={record} />
    </div>
  );
}
