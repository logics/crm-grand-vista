import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { fn } from 'storybook/test';
import { Button, FileViewer, type FileViewerItem, type FileViewerProps } from '../src/index.js';
import { placeholderImage } from './support/placeholder-image.js';

/** O botão reabre o visualizador depois de fechado, e o índice anda como na tela. */
function WithTrigger({ index: initial, ...props }: FileViewerProps) {
  const [index, setIndex] = useState(initial);
  return (
    <>
      <Button variant="soft" onClick={() => setIndex(initial ?? 0)}>
        Abrir visualizador
      </Button>
      <FileViewer {...props} index={index} onIndexChange={setIndex} onClose={() => setIndex(null)} />
    </>
  );
}

const landscape = (n: number): FileViewerItem => ({
  id: `foto-${n}`,
  kind: 'image',
  src: placeholderImage(1600, 1200, `Foto ${n}`),
  title: `sede-e-curral-${n}.jpg`,
  subtitle: 'Sede',
});

const items: FileViewerItem[] = [1, 2, 3, 4].map(landscape);

// Aberto, o visualizador cobre a página de documentação: as stories ficam só no canvas.
const meta = {
  title: 'Feedback/FileViewer',
  component: FileViewer,
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' },
  args: {
    items,
    index: 0,
    onIndexChange: fn(),
    onClose: fn(),
    onDownload: fn(),
    onOpenInNewTab: fn(),
  },
  render: (args) => <WithTrigger {...args} />,
} satisfies Meta<typeof FileViewer>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Foto: Story = {};

export const Retrato: Story = {
  args: {
    items: [
      { ...landscape(1), src: placeholderImage(900, 1200, 'Retrato'), title: 'porteira-de-entrada.jpg' },
      ...items.slice(1),
    ],
  },
};

export const Pdf: Story = {
  name: 'PDF',
  args: {
    items: [{ id: 'matricula', kind: 'pdf', src: 'about:blank', title: 'matricula-12345.pdf', subtitle: 'Documentos' }, ...items],
  },
};

export const LegendaLonga: Story = {
  name: 'Legenda longa',
  args: {
    items: [
      {
        ...landscape(1),
        caption:
          'Vista do curral novo a partir da sede, com o gado já separado por lote; ao fundo, a represa que abastece os dois pivôs e a estrada de acesso pelo lado leste, que passa a ser a entrada principal depois da cheia de março.',
      },
      ...items.slice(1),
    ],
  },
};

export const UltimoItemComProximaGaleria: Story = {
  name: 'Último item com "Próxima galeria"',
  args: {
    index: items.length - 1,
    end: (
      <Button variant="primary" size="lg" iconRight="arrow-right">
        Próxima galeria: Lavoura
      </Button>
    ),
  },
};
