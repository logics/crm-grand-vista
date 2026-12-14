import { FARM_PHOTO_ACCEPT, farmPhotoTypeOf, formatBytes } from '@crm/shared';
import { useEffect, useRef, useState } from 'react';
import {
  Button,
  PHOTO_NOT_PROCESSED_MESSAGE,
  PhotoProcessingError,
  createBrowserPhotoEncoder,
  createPhotoVariantGenerator,
  type PhotoVariant,
  type PhotoVariants,
} from '../../src/index.js';

// Demonstração da geração de variantes para a story: escolhe uma foto, gera `display` e
// `thumb` no navegador e mostra tipo, dimensões e tamanho de cada uma. Não é componente de
// produção; o envio da galeria usa `createPhotoVariantGenerator` direto.

type Generate = (file: File) => Promise<PhotoVariants>;

type State =
  | { status: 'idle' }
  | { status: 'working'; name: string }
  | { status: 'done'; id: number; name: string; original: File; variants: PhotoVariants }
  | { status: 'failed'; name: string; message: string };

interface PhotoVariantsDemoProps {
  /** Para mostrar um estado sem depender do navegador; o padrão é o gerador real. */
  generate?: Generate;
  /** Arquivo já escolhido, para as stories de recusa. */
  initialFile?: File;
}

export function PhotoVariantsDemo({ generate, initialFile }: PhotoVariantsDemoProps) {
  const [state, setState] = useState<State>({ status: 'idle' });
  const input = useRef<HTMLInputElement>(null);
  const generator = useRef<Generate | null>(null);
  const runs = useRef(0);

  const run = (file: File) => {
    // O codificador do navegador só nasce aqui, nunca na renderização.
    generator.current ??= generate ?? createPhotoVariantGenerator(createBrowserPhotoEncoder()).generate;
    setState({ status: 'working', name: file.name });
    generator.current(file).then(
      (variants) => setState({ status: 'done', id: ++runs.current, name: file.name, original: file, variants }),
      (error: unknown) =>
        setState({
          status: 'failed',
          name: file.name,
          message: error instanceof PhotoProcessingError ? error.message : PHOTO_NOT_PROCESSED_MESSAGE,
        }),
    );
  };

  useEffect(() => {
    if (initialFile) run(initialFile);
    // Roda uma vez, com o arquivo da story.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-5">
        <Button icon="upload" onClick={() => input.current?.click()}>
          Escolher foto
        </Button>
        <input
          ref={input}
          type="file"
          accept={FARM_PHOTO_ACCEPT}
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) run(file);
            event.target.value = '';
          }}
        />
        {state.status !== 'idle' && <span className="text-sm text-text-body">{state.name}</span>}
      </div>
      {state.status === 'idle' && <p className="text-sm text-text-body">Escolha uma foto JPEG, PNG, WebP ou JXL.</p>}
      {state.status === 'working' && <p className="text-sm text-text-body">Gerando as variantes…</p>}
      {state.status === 'failed' && (
        <p role="alert" className="text-sm text-status-danger-fg">
          {state.message}
        </p>
      )}
      {state.status === 'done' && (
        <div key={state.id} className="grid grid-cols-2 gap-6">
          <VariantCard title="Exibição" variant={state.variants.display} />
          <VariantCard title="Miniatura" variant={state.variants.thumb} />
          <p className="col-span-2 text-sm text-text-body">
            Original: {farmPhotoTypeOf(state.original.name) ?? '—'}, {formatBytes(state.original.size)}, sem alteração.
          </p>
        </div>
      )}
    </div>
  );
}

function VariantCard({ title, variant }: { title: string; variant: PhotoVariant }) {
  // A URL nasce com o cartão (o pai usa `key` por variante) e é revogada ao desmontar.
  const [url] = useState(() => URL.createObjectURL(variant.blob));
  useEffect(() => () => URL.revokeObjectURL(url), [url]);

  return (
    <figure className="flex flex-col gap-3 rounded-card bg-surface-card p-5">
      <img src={url} alt={title} className="w-full rounded-card" />
      <figcaption className="text-sm text-text-body">
        <strong>{title}</strong>: {variant.type}, {variant.width} × {variant.height} px, {formatBytes(variant.blob.size)}
      </figcaption>
    </figure>
  );
}
