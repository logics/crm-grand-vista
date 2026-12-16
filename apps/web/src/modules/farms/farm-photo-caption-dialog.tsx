import { FARM_PHOTO_CAPTION_MAX_LENGTH, type FarmPhoto } from '@crm/shared';
import {
  Button,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
} from '@crm/ui';
import { useState, type FormEvent } from 'react';
import { messageOf } from '../../lib/error-message.js';

interface FarmPhotoCaptionDialogProps {
  photo: Pick<FarmPhoto, 'filename' | 'caption'>;
  /** Grava a legenda (nula se vazia); a recusa da API volta como exceção e fica no campo. */
  onSave: (caption: string | null) => Promise<void>;
  /** O elemento que recebe o foco ao fechar: o "⋯" da foto, que saiu e voltou à tela com o menu. */
  focusAfterClose: () => HTMLElement | null;
}

/** A legenda da foto: um campo de até 200 caracteres; Enter salva, Esc fecha, e a recusa da API fica no campo. */
export function FarmPhotoCaptionDialog({ photo, onSave, focusAfterClose }: FarmPhotoCaptionDialogProps) {
  const [caption, setCaption] = useState(photo.caption ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await onSave(caption.trim() === '' ? null : caption.trim());
    } catch (failure) {
      setError(messageOf(failure, 'Não foi possível salvar a legenda.'));
      setSaving(false);
    }
  };

  return (
    <DialogContent
      onCloseAutoFocus={(event) => {
        // O menu que abriu o diálogo já fechou e desmontou o gatilho: sem isto o foco cairia no corpo da página.
        const target = focusAfterClose();
        if (target) {
          event.preventDefault();
          target.focus();
        }
      }}
    >
      <form noValidate onSubmit={(event) => void submit(event)} className="contents">
        <DialogHeader>
          <DialogTitle>Editar legenda</DialogTitle>
          <DialogDescription>{photo.filename}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Field label="Legenda" hint="Aparece no visualizador e descreve a foto para quem usa leitor de tela." error={error}>
            <Input
              autoFocus
              value={caption}
              maxLength={FARM_PHOTO_CAPTION_MAX_LENGTH}
              onChange={(event) => {
                setCaption(event.target.value);
                setError(null);
              }}
            />
          </Field>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost" type="button">
              Cancelar
            </Button>
          </DialogClose>
          <Button type="submit" icon="check" disabled={saving}>
            Salvar
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
