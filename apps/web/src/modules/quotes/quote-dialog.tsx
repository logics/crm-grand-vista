import {
  businessDateOf,
  createQuoteSchema,
  type CreateQuoteInput,
  type ExistingQuote,
  FIELD_REGISTRY,
  formatFieldValue,
  formatMoney,
  type VocabularyOption,
} from '@crm/shared';
import {
  Button,
  DatePicker,
  type DatePickerProblem,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  MoneyInput,
} from '@crm/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { tenantQueryKey, useTenantSlug } from '../../shell/tenant-query.js';
import { VocabularyField } from '../settings/vocabulary-field.js';
import { createQuote, QuoteFieldError, QuoteTakenError } from './quotes-api.js';

const FIELDS = FIELD_REGISTRY.crop_quotes.fields;

const DATE_PROBLEMS: Record<DatePickerProblem, string> = {
  incomplete: 'Data incompleta. Use dd/mm/aaaa.',
  nonexistent: 'Essa data não existe.',
  'out-of-range': 'Informe uma data de 1900 até hoje.',
};

/** O peso da saca da cultura, como se lê: "saca de 60 kg". */
export const bagLabel = (bagWeightKg: string) =>
  `saca de ${formatFieldValue(FIELD_REGISTRY.crops.fields.bag_weight_kg, bagWeightKg)} kg`;

const combobox = (wrapper: HTMLElement | null) => wrapper?.querySelector<HTMLElement>('[role="combobox"]') ?? null;

export function QuoteDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {/* montado só aberto: cada abertura começa do zero, com o dia de agora */}
        <QuoteForm onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function QuoteForm({ onClose }: { onClose: () => void }) {
  const slug = useTenantSlug();
  const queryClient = useQueryClient();
  // o dia de Brasília, qualquer que seja o fuso do aparelho: é o que a API aceita como hoje
  const [today] = useState(() => businessDateOf(new Date()));
  const [crop, setCrop] = useState<VocabularyOption | null>(null);
  const [tradingPost, setTradingPost] = useState<VocabularyOption | null>(null);
  const [dateProblem, setDateProblem] = useState<DatePickerProblem | null>(null);
  const [taken, setTaken] = useState<ExistingQuote | null>(null);
  const [saved, setSaved] = useState('');
  const [failure, setFailure] = useState('');
  const cropWrapper = useRef<HTMLDivElement>(null);

  const form = useForm<CreateQuoteInput>({
    resolver: zodResolver(createQuoteSchema),
    defaultValues: { cropId: '', tradingPostId: '', quoteDate: today, pricePerBag: '' },
  });
  const { isSubmitting } = form.formState;
  const bag = crop?.bagWeightKg ? bagLabel(crop.bagWeightKg) : null;

  const save = async (values: CreateQuoteInput, another: boolean) => {
    setSaved('');
    setFailure('');
    setTaken(null);
    try {
      await createQuote(slug, values);
    } catch (error) {
      if (error instanceof QuoteTakenError) setTaken(error.existing);
      else if (error instanceof QuoteFieldError) {
        form.setError(error.field, { type: 'server', message: error.message }, { shouldFocus: true });
      } else setFailure('Não foi possível salvar. Tente de novo.');
      return;
    }
    // sem esperar a releitura: o lançamento já está feito, e a falha dela é da lista
    void queryClient.invalidateQueries({ queryKey: tenantQueryKey(slug, 'quotes') });
    if (!another) {
      onClose();
      return;
    }
    setSaved(`Cotação lançada: ${crop?.name} em ${tradingPost?.name}, ${formatMoney(values.pricePerBag)}.`);
    setCrop(null);
    // praça e data ficam para a próxima cultura da mesma tabela de preços
    form.reset({ ...values, cropId: '', pricePerBag: '' });
    combobox(cropWrapper.current)?.focus();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Lançar cotação</DialogTitle>
        <DialogDescription>O preço de uma saca da cultura, na praça e no dia.</DialogDescription>
      </DialogHeader>
      <form noValidate className="contents" onSubmit={(event) => void form.handleSubmit((values) => save(values, false))(event)}>
        <DialogBody className="flex flex-col gap-6">
          {failure && <Alert>{failure}</Alert>}
          {taken && (
            <Alert>
              Já existe cotação desta cultura nesta praça e data. Preço lançado: {formatMoney(taken.pricePerBag)}
              {bag && ` (${bag})`}.
            </Alert>
          )}
          {/* sempre na árvore, para o leitor de tela anunciar o que entrar nela */}
          <p
            role="status"
            className={saved ? 'm-0 rounded-input bg-status-success-bg px-6 py-5 text-sm text-status-success-fg' : 'sr-only'}
          >
            {saved}
          </p>
          <Controller
            control={form.control}
            name="cropId"
            render={({ field, fieldState }) => (
              <Field label={FIELDS.crop_id.label} error={fieldState.error?.message} required>
                <div
                  ref={(node) => {
                    cropWrapper.current = node;
                    field.ref(combobox(node));
                  }}
                >
                  <VocabularyField
                    vocabulary="crops"
                    tradedInBags
                    value={crop}
                    onBlur={field.onBlur}
                    onChange={(entry) => {
                      setCrop(entry);
                      setTaken(null);
                      field.onChange(entry?.id ?? '');
                    }}
                  />
                </div>
              </Field>
            )}
          />
          <Controller
            control={form.control}
            name="tradingPostId"
            render={({ field, fieldState }) => (
              <Field label={FIELDS.trading_post_id.label} error={fieldState.error?.message} required>
                <div ref={(node) => field.ref(combobox(node))}>
                  <VocabularyField
                    vocabulary="trading-posts"
                    value={tradingPost}
                    onBlur={field.onBlur}
                    onChange={(entry) => {
                      setTradingPost(entry);
                      setTaken(null);
                      field.onChange(entry?.id ?? '');
                    }}
                  />
                </div>
              </Field>
            )}
          />
          <Controller
            control={form.control}
            name="quoteDate"
            render={({ field, fieldState }) => (
              <Field
                label={FIELDS.quote_date.label}
                error={dateProblem ? DATE_PROBLEMS[dateProblem] : fieldState.error?.message}
                required
              >
                <DatePicker
                  ref={field.ref}
                  value={field.value}
                  max={today}
                  today={today}
                  onBlur={field.onBlur}
                  onInvalid={setDateProblem}
                  onChange={(date) => {
                    setTaken(null);
                    field.onChange(date ?? '');
                  }}
                />
              </Field>
            )}
          />
          <Controller
            control={form.control}
            name="pricePerBag"
            render={({ field, fieldState }) => (
              <Field label={bag ? `Preço da ${bag}` : FIELDS.price_per_bag.label} error={fieldState.error?.message} required>
                <MoneyInput
                  ref={field.ref}
                  value={field.value}
                  onBlur={field.onBlur}
                  onChange={(value) => field.onChange(value ?? '')}
                />
              </Field>
            )}
          />
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant="secondary"
            disabled={isSubmitting}
            onClick={(event) => void form.handleSubmit((values) => save(values, true))(event)}
          >
            Salvar e lançar outra
          </Button>
          <Button type="submit" disabled={isSubmitting}>
            Salvar
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}

function Alert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="m-0 rounded-input bg-status-danger-bg px-6 py-5 text-sm text-status-danger-fg">
      {children}
    </p>
  );
}
