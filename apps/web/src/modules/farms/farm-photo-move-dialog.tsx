import type { FarmGallery } from '@crm/shared';
import {
  Button,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@crm/ui';
import { useState } from 'react';
import { messageOf } from '../../lib/error-message.js';
import { ErrorMessage } from '../../shell/error-message.js';

interface FarmPhotoMoveDialogProps {
  /** O que se move, para o título: o nome do arquivo (uma foto) ou "8 fotos". */
  subject: string;
  /** As outras galerias da fazenda: o destino nunca é a de origem. */
  targets: readonly FarmGallery[];
  /** Move para a galeria escolhida; a recusa da API (a margem do teto) volta como exceção e fica no diálogo. */
  onMove: (galleryId: string) => Promise<void>;
  /** O elemento que recebe o foco ao fechar: quem abriu o diálogo pode ter saído da tela. */
  focusAfterClose: () => HTMLElement | null;
}

/** "Mover para…": a lista das outras galerias da fazenda, com a contagem de cada uma; escolher uma move. */
export function FarmPhotoMoveDialog({ subject, targets, onMove, focusAfterClose }: FarmPhotoMoveDialogProps) {
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);

  const choose = async (galleryId: string) => {
    setMoving(true);
    setError(null);
    try {
      await onMove(galleryId);
    } catch (failure) {
      setError(messageOf(failure, 'Não foi possível mover as fotos.'));
      setMoving(false);
    }
  };

  return (
    <DialogContent
      onCloseAutoFocus={(event) => {
        // Quem abriu pode ter saído da tela (o "⋯" da foto movida, a barra da seleção): o foco vai a um lugar que existe.
        const target = focusAfterClose();
        if (target) {
          event.preventDefault();
          target.focus();
        }
      }}
    >
      <DialogHeader>
        <DialogTitle>{`Mover ${subject} para…`}</DialogTitle>
        <DialogDescription>
          {targets.length > 0
            ? 'Escolha a galeria de destino. As fotos vão para o fim dela, na ordem em que estão.'
            : 'Crie outra galeria para ter para onde mover as fotos.'}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        {targets.length > 0 && (
          <ul aria-label="Galerias de destino" className="m-0 flex list-none flex-col gap-3 p-0">
            {targets.map((gallery) => (
              <li key={gallery.id}>
                <Button
                  variant="secondary"
                  className="w-full justify-between max-mobile:h-control-height-lg"
                  disabled={moving}
                  onClick={() => void choose(gallery.id)}
                >
                  <span className="min-w-0 truncate">
                    <span className="font-semibold">{gallery.name}</span>
                    <span className="text-text-muted"> · {gallery.photoCount}</span>
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        )}
        {error && <ErrorMessage>{error}</ErrorMessage>}
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="ghost" type="button">
            Cancelar
          </Button>
        </DialogClose>
      </DialogFooter>
    </DialogContent>
  );
}
