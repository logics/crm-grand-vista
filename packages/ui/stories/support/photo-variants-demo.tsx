import { FARM_PHOTO_ACCEPT, farmPhotoTypeOf, formatBytes } from '@crm/shared';
import { useEffect, useRef, useState } from 'react';
import {
  Button,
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
  | { status: 'done'; name: string; original: File; variants: PhotoVariants }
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

  const run = (file: File) => {
    // O codificador do navegador só nasce aqui, nunca na renderização.
    generator.current ??= generate ?? createPhotoVariantGenerator(createBrowserPhotoEncoder()).generate;
    setState({ status: 'working', name: file.name });
    generator.current(file).then(
      (variants) => setState({ status: 'done', name: file.name, original: file, variants }),
      (error: unknown) =>
        setState({
          status: 'failed',
          name: file.name,
          message: error instanceof PhotoProcessingError ? error.message : 'Não foi possível processar esta foto.',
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
        <p role="alert" className="text-sm text-text-body">
          {state.message}
        </p>
      )}
      {state.status === 'done' && (
        <div className="grid grid-cols-2 gap-6">
          <VariantCard title="Display" variant={state.variants.display} />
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
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const objectUrl = URL.createObjectURL(variant.blob);
    if (image.current) image.current.src = objectUrl;
    return () => URL.revokeObjectURL(objectUrl);
  }, [variant]);

  return (
    <figure className="flex flex-col gap-3 rounded-card bg-surface-card p-5">
      <img ref={image} alt={title} className="w-full rounded-card" />
      <figcaption className="text-sm text-text-body">
        <strong>{title}</strong>: {variant.type}, {variant.width} × {variant.height} px, {formatBytes(variant.blob.size)}
      </figcaption>
    </figure>
  );
}
