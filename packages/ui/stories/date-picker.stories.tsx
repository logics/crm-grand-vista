import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import {
  Button,
  DatePicker,
  type DatePickerProblem,
  type DatePickerProps,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Field,
} from '../src/index.js';
import { constrained, Stack } from './support/layout.js';

// Datas fixas: a story não muda de aparência conforme o dia em que abre.
const today = '2026-10-15';

const meta = {
  title: 'Formulário/DatePicker',
  component: DatePicker,
  args: { 'aria-label': 'Data da visita', size: 'md', today },
  decorators: [constrained('sm')],
} satisfies Meta<typeof DatePicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Vazio: Story = {};

export const Preenchido: Story = { args: { defaultValue: '2026-10-05' } };

export const Aberto: Story = {
  args: { defaultOpen: true, defaultValue: '2026-10-05' },
  decorators: [(Story) => <div className="min-h-[calc(10*var(--space-10))]">{Story()}</div>],
};

const problemMessages: Record<DatePickerProblem, string> = {
  incomplete: 'Complete a data: dd/mm/aaaa.',
  nonexistent: 'Essa data não existe no calendário.',
  'out-of-range': 'Data fora do período permitido.',
};

/** Campo num `Field`, com o valor que o formulário recebe e o motivo da recusa. */
function VisitDate({ onProblem, ...args }: DatePickerProps & { onProblem?: (problem: DatePickerProblem | null) => void }) {
  const [value, setValue] = useState<string | null>(today);
  const [problem, setProblem] = useState<DatePickerProblem | null>(null);
  return (
    <Stack>
      <Field label="Data da visita" error={problem ? problemMessages[problem] : undefined}>
        <DatePicker
          {...args}
          aria-label={undefined}
          value={value}
          onChange={setValue}
          onInvalid={(next) => {
            setProblem(next);
            onProblem?.(next);
          }}
        />
      </Field>
      <p className="text-sm text-text-muted">Valor entregue: {value ?? '—'}</p>
    </Stack>
  );
}

export const ValorEntregue: Story = {
  name: 'Valor entregue',
  render: (args) => <VisitDate {...args} />,
};

export const Limites: Story = {
  name: 'Com primeiro e último dia',
  args: { defaultOpen: true, min: '2026-10-05', max: today },
  decorators: Aberto.decorators,
};

/** O título do mês abre a lista de anos; o ano leva aos meses e o mês, aos dias. */
export const DataAntiga: Story = {
  name: 'Data antiga',
  args: { defaultOpen: true },
  render: function OldDate(args) {
    const [value, setValue] = useState<string | null>(null);
    return (
      <Stack>
        <Field label="Data da escritura" hint="Para outro ano, clique no mês, no alto do calendário.">
          <DatePicker {...args} aria-label={undefined} value={value} onChange={setValue} />
        </Field>
        <p className="text-sm text-text-muted">Valor entregue: {value ?? '—'}</p>
      </Stack>
    );
  },
  decorators: Aberto.decorators,
};

/** O formulário barra o envio enquanto o campo aponta um motivo. */
function VisitForm(args: DatePickerProps) {
  const [problem, setProblem] = useState<DatePickerProblem | null>(null);
  const [saved, setSaved] = useState(false);
  return (
    <form
      noValidate
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        setSaved(!problem);
      }}
    >
      <DialogHeader>
        <DialogTitle>Agendar visita</DialogTitle>
        <DialogDescription>Fazenda Três Barras</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <VisitDate
          {...args}
          onProblem={(next) => {
            setProblem(next);
            setSaved(false);
          }}
        />
        {saved && (
          <p role="status" className="text-sm text-text-body">
            Visita salva.
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        <Button type="submit">Salvar visita</Button>
      </DialogFooter>
    </form>
  );
}

export const EmDialogo: Story = {
  name: 'Em um diálogo',
  render: (args) => (
    <Dialog>
      <DialogTrigger asChild>
        <Button>Agendar visita</Button>
      </DialogTrigger>
      <DialogContent>
        <VisitForm {...args} />
      </DialogContent>
    </Dialog>
  ),
};

/**
 * No React Hook Form, o `reset` não alcança o texto recusado (o valor já era
 * `null`): a `key` nova limpa o campo, e o campo que sai zera o motivo.
 */
function VisitRecord(args: DatePickerProps) {
  const { control, handleSubmit, reset } = useForm<{ date: string | null }>({ defaultValues: { date: null } });
  const [problem, setProblem] = useState<DatePickerProblem | null>(null);
  const [round, setRound] = useState(0);
  const [saved, setSaved] = useState(false);
  return (
    <form noValidate onSubmit={handleSubmit(() => setSaved(true))}>
      <Stack>
        <Controller
          name="date"
          control={control}
          rules={{ validate: () => !problem || problemMessages[problem] }}
          render={({ field: { value, ...field } }) => (
            <Field label="Data da visita" error={problem ? problemMessages[problem] : undefined}>
              <DatePicker
                {...args}
                {...field}
                key={round}
                aria-label={undefined}
                value={value}
                onInvalid={(next) => {
                  setProblem(next);
                  setSaved(false);
                }}
              />
            </Field>
          )}
        />
        <Button type="submit">Salvar visita</Button>
        <Button
          variant="secondary"
          onClick={() => {
            reset();
            setRound(round + 1);
            setSaved(false);
          }}
        >
          Limpar formulário
        </Button>
        {saved && (
          <p role="status" className="text-sm text-text-body">
            Visita salva.
          </p>
        )}
      </Stack>
    </form>
  );
}

export const ReiniciarFormulario: Story = {
  name: 'Reiniciar o formulário',
  render: (args) => <VisitRecord {...args} />,
};

export const Estados: Story = {
  render: (args) => (
    <Stack>
      <Field label="Data da visita" error="Informe a data.">
        <DatePicker {...args} aria-label={undefined} />
      </Field>
      <Field label="Data do contrato" hint="Definida pelo contrato.">
        <DatePicker {...args} aria-label={undefined} disabled defaultValue="2026-07-01" />
      </Field>
    </Stack>
  ),
};

export const Tamanhos: Story = {
  render: (args) => (
    <Stack>
      <DatePicker {...args} size="sm" />
      <DatePicker {...args} size="md" />
      <DatePicker {...args} size="lg" />
    </Stack>
  ),
};
