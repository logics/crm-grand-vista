import {
  businessDateOf,
  createQuoteSchema,
  type CreateQuoteInput,
  type ExistingQuote,
  FIELD_REGISTRY,
  formatFieldValue,
  formatMoney,
  QUOTE_MIN_DATE,
  QUOTE_TAKEN_MESSAGE,
  type VocabularyOption,
} from '@crm/shared';
import {
  Button,
  cn,
  dangerBanner,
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
  FormSubmitError,
  MoneyInput,
  successBanner,
} from '@crm/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Controller, useForm } from 'react-hook-form';
import { tenantQueryKey, useTenantSlug } from '../../shell/tenant-query.js';
import { VocabularyField } from '../settings/vocabulary-field.js';
import { bagLabel } from './bag-label.js';
import { createQuote, QuoteTakenError } from './quotes-api.js';

const FIELDS = FIELD_REGISTRY.crop_quotes.fields;

const DATE_PROBLEMS: Record<DatePickerProblem, string> = {
  incomplete: 'Data incompleta. Use dd/mm/aaaa.',
  nonexistent: 'Essa data não existe.',
  'out-of-range': `Informe uma data de ${QUOTE_MIN_DATE.slice(0, 4)} até hoje.`,
};

/** O aviso recebe o foco ao aparecer: o campo que o tinha ficou desabilitado no envio. */
const focusOnMount = (node: HTMLElement | null) => node?.focus();

const combobox = (wrapper: HTMLElement | null) => wrapper?.querySelector<HTMLElement>('[role="combobox"]') ?? null;

export function QuoteDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  // cada abertura é um formulário novo, com o dia de agora: reaberto durante a animação de saída, o
  // conteúdo ainda está montado, e sem a `key` o formulário anterior voltaria com o envio em curso
  const [opening, setOpening] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setOpening(opening + 1);
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <QuoteForm key={opening} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function QuoteForm({ onClose }: { onClose: () => void }) {
  const slug = useTenantSlug();
  const queryClient = useQueryClient();
  // o dia de Brasília, qualquer que seja o fuso do aparelho: é o que a API aceita como hoje.
  // Relido quando um campo recebe o foco, para o diálogo aberto na virada do dia aceitar o dia novo.
  const [today, setToday] = useState(() => businessDateOf(new Date()));
  const [crop, setCrop] = useState<VocabularyOption | null>(null);
  const [tradingPost, setTradingPost] = useState<VocabularyOption | null>(null);
  const [dateProblem, setDateProblem] = useState<DatePickerProblem | null>(null);
  const [taken, setTaken] = useState<ExistingQuote | null>(null);
  const [saved, setSaved] = useState('');
  const [failure, setFailure] = useState('');
  const [sending, setSending] = useState(false);
  const cropWrapper = useRef<HTMLDivElement>(null);
  // a resposta de um diálogo já fechado não pode fechar o que foi aberto depois
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const form = useForm<CreateQuoteInput>({
    resolver: zodResolver(createQuoteSchema),
    defaultValues: { cropId: '', tradingPostId: '', quoteDate: today, pricePerBag: '' },
  });
  const bag = crop?.bagWeightKg ? bagLabel(crop.bagWeightKg) : null;

  const save = async (values: CreateQuoteInput, another: boolean) => {
    setSaved('');
    setFailure('');
    setTaken(null);
    setSending(true);
    const refusal = await createQuote(slug, values).then(
      () => null,
      (error: unknown) => ({ error }),
    );
    // sem esperar a releitura: o lançamento já está feito, e a falha dela é da lista
    if (!refusal) void queryClient.invalidateQueries({ queryKey: tenantQueryKey(slug, 'quotes') });
    if (!mounted.current) return;
    // os campos voltam antes de qualquer foco: desabilitado não o recebe
    flushSync(() => setSending(false));
    if (refusal) {
      const { error } = refusal;
      const [refused] = error instanceof FormSubmitError ? Object.entries(error.fieldErrors) : [];
      if (error instanceof QuoteTakenError) setTaken(error.existing);
      else if (refused) {
        const [field, message] = refused;
        form.setError(field as keyof CreateQuoteInput, { type: 'server', message }, { shouldFocus: true });
      } else setFailure('Não foi possível salvar. Tente de novo.');
      return;
    }
    if (!another) {
      onClose();
      return;
    }
    const date = formatFieldValue(FIELDS.quote_date, values.quoteDate);
    setSaved(`Cotação lançada: ${crop?.name} em ${tradingPost?.name}, ${date}, ${formatMoney(values.pricePerBag)}.`);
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
        <DialogBody>
          {/* parados enquanto envia: o que está na tela é o que foi enviado */}
          <fieldset
            disabled={sending}
            className="m-0 flex min-w-0 flex-col gap-6 border-0 p-0"
            onFocus={() => setToday(businessDateOf(new Date()))}
          >
            {failure && <Alert>{failure}</Alert>}
            {taken && (
              <Alert>
                {QUOTE_TAKEN_MESSAGE} Preço lançado: {formatMoney(taken.pricePerBag)}
                {bag && ` (${bag})`}.
              </Alert>
            )}
            {/* sempre na árvore, para o leitor de tela anunciar o que entrar nela */}
            <p role="status" className={saved ? cn('m-0', successBanner) : 'sr-only'}>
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
                    min={QUOTE_MIN_DATE}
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
          </fieldset>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant="secondary"
            disabled={sending}
            onClick={(event) => void form.handleSubmit((values) => save(values, true))(event)}
          >
            Salvar e lançar outra
          </Button>
          <Button type="submit" disabled={sending}>
            Salvar
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}

function Alert({ children }: { children: ReactNode }) {
  return (
    <p ref={focusOnMount} role="alert" tabIndex={-1} className={cn('m-0', dangerBanner)}>
      {children}
    </p>
  );
}
