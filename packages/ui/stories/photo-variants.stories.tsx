import type { Meta, StoryObj } from '@storybook/react-vite';
import { PhotoVariantsDemo } from './support/photo-variants-demo.js';
import { PhotoProcessingError, PHOTO_JXL_UNSUPPORTED_MESSAGE } from '../src/index.js';
import { constrained } from './support/layout.js';

// A geração de display (2048 px) e thumb (640 px) no navegador, usada pelo envio da galeria
// da fazenda. Não é um componente: a story escolhe uma foto e mostra o que o gerador entrega.
const meta = {
  title: 'Mídia/Variantes de foto',
  component: PhotoVariantsDemo,
  decorators: [constrained('form')],
} satisfies Meta<typeof PhotoVariantsDemo>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Escolha uma foto: o gerador do navegador produz as duas variantes e mostra tipo e dimensões. */
export const Padrao: Story = { name: 'Padrão' };

export const JxlSemSuporte: Story = {
  name: 'JXL que o navegador não abre',
  args: {
    initialFile: new File(['x'], 'panoramica.jxl'),
    generate: () => Promise.reject(new PhotoProcessingError(PHOTO_JXL_UNSUPPORTED_MESSAGE, 'jxl')),
  },
};

/** Recusa real do gerador, sem tocar nas APIs do navegador. */
export const Heic: Story = {
  name: 'Foto HEIC',
  args: { initialFile: new File(['x'], 'IMG_0001.HEIC') },
};
