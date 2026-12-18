import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { fn } from 'storybook/test';
import {
  Button,
  Field,
  type MediaItem,
  MediaUploader,
  type MediaUploaderProps,
  type MediaUploadOptions,
  createMediaUploadQueue,
} from '../src/index.js';
import { constrained } from './support/layout.js';

// Fotos de fazenda não existem no material da marca: a mídia enviada aparece
// sem miniatura, no espaço em areia com o rótulo do tipo.

const gallery: MediaItem[] = [
  { id: 'sede', kind: 'photo', name: 'sede-e-curral.jpg' },
  { id: 'pivo', kind: 'photo', name: 'pivo-central-talhao-3.jpg' },
  { id: 'voo', kind: 'video', name: 'sobrevoo-drone.mp4' },
  { id: 'armazem', kind: 'photo', name: 'armazem-graneleiro.jpg' },
];

/** Envio que nunca termina: cada arquivo para no progresso seguinte da lista. */
const stalled = (progress: number[]) => {
  let call = 0;
  return (_file: File, { onProgress }: MediaUploadOptions) => {
    onProgress(progress[call++ % progress.length]!);
    return new Promise<string>(() => {});
  };
};

const failing = () => Promise.reject(new Error('Falha simulada'));

const files = () => [
  new File([new Uint8Array(1)], 'sede-e-curral.jpg', { type: 'image/jpeg' }),
  new File([new Uint8Array(1)], 'pivo-central-talhao-3.jpg', { type: 'image/jpeg' }),
  new File([new Uint8Array(1)], 'sobrevoo-drone.mp4', { type: 'video/mp4' }),
];

/** Solta arquivos na área de envio ao montar, para a story abrir com a fila cheia. */
function WithDroppedFiles({ children }: { children: ReactNode }) {
  const container = useRef<HTMLDivElement>(null);
  const dropped = useRef(false);
  useEffect(() => {
    if (dropped.current) return;
    dropped.current = true;
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: { files: files(), types: ['Files'] } });
    container.current?.querySelector('[role="region"]')?.dispatchEvent(event);
  }, []);
  return <div ref={container}>{children}</div>;
}

/** Galeria com estado: reordenar e remover mudam a grade, como na tela. */
function StatefulGallery(props: MediaUploaderProps<string>) {
  const [items, setItems] = useState(props.items ?? []);
  return (
    <MediaUploader
      {...props}
      items={items}
      onReorder={(ids) => {
        props.onReorder?.(ids);
        setItems(ids.map((id) => items.find((item) => item.id === id)!));
      }}
      onRemove={(removed) => {
        props.onRemove?.(removed);
        setItems(items.filter((item) => item.id !== removed.id));
      }}
    />
  );
}

/** Galeria no modo de seleção, com a seleção na mão de quem usa, como na tela. */
function SelectableGallery(props: MediaUploaderProps<string>) {
  const [selected, setSelected] = useState<string[]>([...(props.selectedIds ?? [])]);
  return (
    <MediaUploader
      {...props}
      selectedIds={selected}
      onSelectionChange={(ids) => {
        props.onSelectionChange?.(ids);
        setSelected(ids);
      }}
    />
  );
}

const meta = {
  title: 'Formulário/MediaUploader',
  component: MediaUploader<string>,
  args: {
    upload: stalled([0]),
    onUploaded: fn(),
    maxSize: 200 * 1024 * 1024,
    maxFiles: 40,
  },
  decorators: [constrained('xl')],
} satisfies Meta<typeof MediaUploader<string>>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Vazio: Story = {};

export const AbrindoUmaFoto: Story = {
  name: 'Abrindo uma foto',
  args: { items: gallery, onOpen: fn() },
};

export const Enviando: Story = {
  args: { upload: stalled([35, 80, 10]) },
  render: (args) => (
    <WithDroppedFiles>
      <MediaUploader {...args} />
    </WithDroppedFiles>
  ),
};

export const ComErro: Story = {
  name: 'Com erro',
  args: { upload: failing },
  render: (args) => (
    <WithDroppedFiles>
      <MediaUploader {...args} />
    </WithDroppedFiles>
  ),
};

export const GradeComItens: Story = {
  name: 'Grade com itens',
  args: { items: gallery, onReorder: fn(), onRemove: fn() },
  render: (args) => <StatefulGallery {...args} />,
};

/** O "⋯" de cada ladrilho traz os itens de quem usa; a alça de arrastar segue ao lado, e o selo marca a capa. */
export const ComMenuESelo: Story = {
  name: 'Com menu e selo',
  args: {
    items: gallery.map((item, index) => (index === 0 ? { ...item, badge: 'Capa' } : item)),
    onReorder: fn(),
    tileActions: () => [
      { label: 'Editar legenda', icon: 'pencil', onSelect: fn() },
      { label: 'Usar como capa', icon: 'image', onSelect: fn() },
    ],
  },
  render: (args) => <StatefulGallery {...args} />,
};

/** O modo "Selecionar": a caixa no lugar da alça, o ladrilho marcado com o anel verde e o "⋯" no lugar. */
export const ModoDeSelecao: Story = {
  name: 'Modo de seleção',
  args: {
    items: gallery,
    onReorder: fn(),
    selectable: true,
    selectedIds: ['sede', 'armazem'],
    tileActions: () => [{ label: 'Mover para…', icon: 'arrow-right', onSelect: fn() }],
  },
  render: (args) => <SelectableGallery {...args} />,
};

export const SelecaoDesabilitada: Story = {
  name: 'Seleção desabilitada',
  args: { items: gallery, selectable: true, selectedIds: ['pivo'], disabled: true },
};

export const ComCabecalho: Story = {
  name: 'Com cabeçalho',
  // com mídia, a área tracejada recolhe: o botão vai para a linha do título e a grade inteira recebe o que é solto
  args: {
    items: gallery,
    onReorder: fn(),
    uploadLabel: 'Adicionar fotos',
    dropLabel: 'Solte as fotos para enviar',
    header: (
      <h3 className="m-0 min-w-0 flex-1 truncate text-sm">
        <span className="font-semibold">Sede</span>
        <span className="text-text-muted"> · 4</span>
      </h3>
    ),
  },
  render: (args) => <StatefulGallery {...args} />,
};

export const SomenteLeitura: Story = {
  name: 'Somente leitura',
  args: { items: gallery, readOnly: true },
};

export const SomenteLeituraVazio: Story = {
  name: 'Somente leitura, vazio',
  args: { readOnly: true, placeholder: 'Fotos da galeria' },
};

/** A lista ainda não chegou: molduras em areia (a contagem já conhecida) no lugar do vazio, que seria falso. */
export const Carregando: Story = {
  args: { loadingCount: 5, uploadLabel: 'Adicionar fotos' },
};

/** Perto do teto, o cabeçalho diz quantos arquivos ainda cabem. */
export const PertoDoTeto: Story = {
  name: 'Perto do teto',
  args: { items: gallery, maxFiles: gallery.length + 3, uploadLabel: 'Adicionar fotos' },
};

export const Desabilitado: Story = {
  args: { items: gallery, onReorder: fn(), onRemove: fn(), disabled: true },
};

export const NoCampo: Story = {
  name: 'No campo',
  render: (args) => (
    <Field label="Galeria principal" hint="Fotos aéreas primeiro: a primeira vira a capa do cartão.">
      <MediaUploader {...args} uploadLabel="Enviar fotos e vídeos" />
    </Field>
  ),
};

export const TriagemDeQuemUsa: Story = {
  name: 'Triagem de quem usa',
  args: {
    upload: stalled([35, 80]),
    accept: 'image/*,video/*',
    screen: (file) => (file.type.startsWith('video/') ? 'é um vídeo; aqui só entram fotos.' : null),
  },
  render: (args) => (
    <WithDroppedFiles>
      <MediaUploader {...args} />
    </WithDroppedFiles>
  ),
};

/** A fila nasce fora do componente: esconder o envio não a interrompe, e mostrá-lo de novo a retoma. */
function ExternalQueue(args: MediaUploaderProps<string>) {
  const [queue] = useState(() => createMediaUploadQueue<string>({ upload: stalled([35, 80, 10]) }));
  useEffect(() => () => queue.destroy(), [queue]);
  const [visible, setVisible] = useState(true);
  return (
    <WithDroppedFiles>
      <Button variant="secondary" size="sm" onClick={() => setVisible((current) => !current)}>
        {visible ? 'Esconder o envio' : 'Mostrar o envio'}
      </Button>
      {visible && <MediaUploader {...args} queue={queue} />}
    </WithDroppedFiles>
  );
}

export const FilaDeFora: Story = {
  name: 'Fila de fora',
  render: (args) => <ExternalQueue {...args} />,
};
