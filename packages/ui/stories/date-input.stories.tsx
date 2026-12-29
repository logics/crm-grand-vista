import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import {
  Button,
  DateInput,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Field,
} from '../src/index.js';
import { constrained, Stack } from './support/layout.js';

// Datas fixas: a story não muda de aparência conforme o dia em que abre.
const today = '2026-10-15';

const meta = {
  title: 'Formulário/DateInput',
  component: DateInput,
  args: { 'aria-label': 'Data da visita', size: 'md', today },
  decorators: [constrained('sm')],
} satisfies Meta<typeof DateInput>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Vazio: Story = {};

export const Preenchido: Story = { args: { defaultValue: '2026-10-05' } };

export const Aberto: Story = {
  args: { defaultOpen: true, defaultValue: '2026-10-05' },
  decorators: [(Story) => <div className="min-h-[calc(10*var(--space-10))]">{Story()}</div>],
};

export const ValorEntregue: Story = {
  name: 'Valor entregue',
  render: function Render(args) {
    const [value, setValue] = useState<string | null>(today);
    return (
      <Field label="Data da visita" hint={`Valor entregue: ${value ?? '—'}`}>
        <DateInput {...args} aria-label={undefined} value={value} onChange={setValue} />
      </Field>
    );
  },
};

export const Limites: Story = {
  name: 'Com primeiro e último dia',
  args: { defaultOpen: true, min: '2026-10-05', max: today },
  decorators: Aberto.decorators,
};

export const EmDialogo: Story = {
  name: 'Em um diálogo',
  render: function Render(args) {
    const [value, setValue] = useState<string | null>(today);
    return (
      <Dialog>
        <DialogTrigger asChild>
          <Button>Agendar visita</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Agendar visita</DialogTitle>
            <DialogDescription>Fazenda Três Barras</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Field label="Data da visita" hint={`Valor entregue: ${value ?? '—'}`}>
              <DateInput {...args} aria-label={undefined} value={value} onChange={setValue} />
            </Field>
          </DialogBody>
        </DialogContent>
      </Dialog>
    );
  },
};

export const Estados: Story = {
  render: (args) => (
    <Stack>
      <Field label="Data da visita" error="Informe a data.">
        <DateInput {...args} aria-label={undefined} />
      </Field>
      <Field label="Data do contrato" hint="Definida pelo contrato.">
        <DateInput {...args} aria-label={undefined} disabled defaultValue="2026-07-01" />
      </Field>
    </Stack>
  ),
};

export const Tamanhos: Story = {
  render: (args) => (
    <Stack>
      <DateInput {...args} size="sm" />
      <DateInput {...args} size="md" />
      <DateInput {...args} size="lg" />
    </Stack>
  ),
};
