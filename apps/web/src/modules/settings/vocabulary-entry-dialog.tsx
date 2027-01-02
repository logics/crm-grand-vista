import {
  compareDecimal,
  createVocabularyEntrySchema,
  CROP_BAG_WEIGHT_INVALID_MESSAGE,
  CROP_BAG_WEIGHT_LOCKED_MESSAGE,
  DEFAULT_BAG_WEIGHT_KG,
  FIELD_REGISTRY,
  formatFieldValue,
  type CreateVocabularyEntryInput,
  type VocabularyDefinition,
  type VocabularyEntry,
  VOCABULARY_NAME_TAKEN_INACTIVE_MESSAGE,
  VOCABULARY_NAME_TAKEN_MESSAGE,
  vocabularyMeaningRequiredMessage,
} from '@crm/shared';
import {
  Button,
  Checkbox,
  DecimalInput,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  MunicipalityPicker,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@crm/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRef } from 'react';
import { Controller, useForm, useWatch, type Control } from 'react-hook-form';
import { useTenantSlug } from '../../shell/tenant-query.js';
import { resolveMunicipalityItems, searchMunicipalities } from '../municipalities/municipality-source.js';

// Diálogo de entrada de cadastro auxiliar: criar ou editar. A recusa do
// servidor (nome repetido, entrada inativa homônima) aparece no campo e o
// diálogo continua aberto, para o usuário corrigir ou ir reativar.

interface VocabularyEntryDialogProps {
  /** A entrada a editar; ausente, o diálogo cria. */
  entry?: VocabularyEntry;
  /** Dá o significado de sistema, quando o cadastro o tem. */
  vocabulary: VocabularyDefinition;
  title: string;
  onClose: () => void;
  /** Rejeitar com `Error` mostra a mensagem no campo. */
  onSubmit: (input: CreateVocabularyEntryInput) => Promise<void>;
}

const cropFields = FIELD_REGISTRY.crops.fields;
const resolveEntry = zodResolver(createVocabularyEntrySchema);

/** Campo extra da praça: os municípios que ela atende, guardados como códigos IBGE. */
function ServedMunicipalitiesField({ control, error }: { control: Control<CreateVocabularyEntryInput>; error?: string }) {
  const slug = useTenantSlug();
  return (
    <Field label="Municípios atendidos" hint="Um município pertence a uma única praça." error={error}>
      <Controller
        control={control}
        name="municipalities"
        render={({ field }) => (
          <MunicipalityPicker
            multiple
            aria-label="Municípios atendidos"
            search={searchMunicipalities(slug)}
            resolve={resolveMunicipalityItems(slug)}
            value={field.value ?? []}
            onChange={(items) => field.onChange(items.map((item) => item.ibgeCode))}
            onBlur={field.onBlur}
          />
        )}
      />
    </Field>
  );
}

export function VocabularyEntryDialog({ entry, vocabulary, title, onClose, onSubmit }: VocabularyEntryDialogProps) {
  const weightUnreadable = useRef(false);
  const {
    register,
    control,
    handleSubmit,
    setError,
    resetField,
    clearErrors,
    formState: { errors, isSubmitting, dirtyFields },
  } = useForm<CreateVocabularyEntryInput>({
    // Com o texto do peso ilegível o formulário ainda guarda o último número: sem isto, gravaria esse.
    resolver: async (values, context, options) => {
      const result = await resolveEntry(values, context, options);
      if (!weightUnreadable.current || !values.tradedInBags) return result;
      const bagWeightKg = { type: 'validate', message: CROP_BAG_WEIGHT_INVALID_MESSAGE };
      return { values: {}, errors: { ...result.errors, bagWeightKg } };
    },
    defaultValues: {
      name: entry?.name ?? '',
      systemMeaning: entry?.systemMeaning,
      // Cultura nova nasce marcada e com a saca de 60 kg, como na API.
      ...(vocabulary.tradedInBags
        ? { tradedInBags: entry?.tradedInBags ?? true, bagWeightKg: entry?.bagWeightKg ?? DEFAULT_BAG_WEIGHT_KG }
        : {}),
      ...(vocabulary.servedMunicipalities
        ? { municipalities: entry?.municipalities?.map((municipality) => municipality.ibgeCode) ?? [] }
        : {}),
    },
  });

  const meanings = vocabulary.systemMeaning?.options;
  const tradedInBags = useWatch({ control, name: 'tradedInBags' });
  // O leitor de tela anuncia o que o diálogo edita: nos cadastros com campo extra, não é só o nome.
  const description = vocabulary.tradedInBags
    ? 'Informe o nome, se a cultura é negociada em saca e o peso da saca.'
    : vocabulary.servedMunicipalities
      ? 'Informe o nome e os municípios atendidos.'
      : 'Informe o nome da entrada.';

  const submit = handleSubmit(async (input) => {
    if (meanings && !entry && !input.systemMeaning) {
      setError('systemMeaning', { message: vocabularyMeaningRequiredMessage });
      return;
    }
    // Desmarcada, o peso não vai no pedido: o gravado fica como está.
    const bagWeightKg = input.tradedInBags ? input.bagWeightKg : undefined;
    const weightChanged =
      bagWeightKg !== undefined && compareDecimal(bagWeightKg, entry?.bagWeightKg ?? DEFAULT_BAG_WEIGHT_KG) !== 0;
    try {
      // O significado só vai na criação: no PATCH ele é recusado.
      // Marcação e peso só vão se mudaram: reenviar o valor lido ao abrir desfaria a mudança de outra pessoa.
      await onSubmit(
        entry
          ? {
              name: input.name,
              municipalities: input.municipalities,
              tradedInBags: dirtyFields.tradedInBags ? input.tradedInBags : undefined,
              bagWeightKg: weightChanged ? bagWeightKg : undefined,
            }
          : { ...input, bagWeightKg },
      );
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : 'Não foi possível salvar. Tente de novo.';
      if (message === CROP_BAG_WEIGHT_LOCKED_MESSAGE) {
        // Devolvido o peso gravado, ele não vai no pedido e o resto é salvo.
        const saved = formatFieldValue(cropFields.bag_weight_kg, entry?.bagWeightKg ?? DEFAULT_BAG_WEIGHT_KG);
        const back = `Volte para ${saved}\u00a0kg para salvar o resto.`;
        setError('bagWeightKg', { message: `${message} ${back}` }, { shouldFocus: true });
        return;
      }
      // O erro toma o lugar da dica no `Field`; no nome repetido, a orientação é justamente a saída.
      const nameTaken = message === VOCABULARY_NAME_TAKEN_MESSAGE || message === VOCABULARY_NAME_TAKEN_INACTIVE_MESSAGE;
      setError('name', {
        message: nameTaken && vocabulary.nameHint ? `${message} ${vocabulary.nameHint}` : message,
      });
    }
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form noValidate onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription className="sr-only">{description}</DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-6">
            <Field label="Nome" required hint={vocabulary.nameHint} error={errors.name?.message}>
              <Input autoFocus {...register('name')} />
            </Field>
            {meanings && (
              <Field
                label="Significado"
                required={!entry}
                hint={entry ? 'O significado não muda depois de criado.' : undefined}
                error={errors.systemMeaning?.message}
              >
                {entry ? (
                  <Input readOnly value={meanings[entry.systemMeaning ?? ''] ?? ''} />
                ) : (
                  <Controller
                    control={control}
                    name="systemMeaning"
                    render={({ field }) => (
                      <Select value={field.value ?? ''} onValueChange={field.onChange}>
                        <SelectTrigger aria-label="Significado">
                          <SelectValue placeholder="Escolha" />
                        </SelectTrigger>
                        <SelectContent>
                          {Object.entries(meanings).map(([value, label]) => (
                            <SelectItem key={value} value={value}>
                              {label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                )}
              </Field>
            )}
            {vocabulary.tradedInBags && (
              <Controller
                control={control}
                name="tradedInBags"
                render={({ field }) => (
                  <Field
                    orientation="horizontal"
                    label={cropFields.traded_in_bags.label}
                    hint="Só as marcadas podem ser cultura de referência da fazenda."
                  >
                    {/* O pseudo-elemento leva o alvo de toque da caixa de 16 a 48, sem mudar o desenho. */}
                    <Checkbox
                      className="relative after:absolute after:-inset-6"
                      ref={field.ref}
                      onBlur={field.onBlur}
                      checked={field.value ?? false}
                      onCheckedChange={(checked) => {
                        field.onChange(checked === true);
                        // O campo do peso some: o que foi digitado nele não pode barrar o envio.
                        if (checked !== true) {
                          weightUnreadable.current = false;
                          resetField('bagWeightKg');
                        }
                      }}
                    />
                  </Field>
                )}
              />
            )}
            {vocabulary.tradedInBags && tradedInBags && (
              <Field
                label={cropFields.bag_weight_kg.label}
                required
                hint="Não muda enquanto houver fazenda avaliada ou cotação desta cultura."
                error={errors.bagWeightKg?.message}
              >
                <Controller
                  control={control}
                  name="bagWeightKg"
                  render={({ field }) => (
                    <DecimalInput
                      ref={field.ref}
                      scale={2}
                      // o peso trava com a cultura em uso: "50.5" não pode gravar 50
                      dotAsDecimal
                      suffix="kg"
                      value={field.value ?? null}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      onUnreadableChange={(unreadable) => {
                        weightUnreadable.current = unreadable;
                        // Voltar ao número de antes não dispara mudança: o erro sai daqui.
                        if (!unreadable) clearErrors('bagWeightKg');
                      }}
                    />
                  )}
                />
              </Field>
            )}
            {vocabulary.servedMunicipalities && (
              <ServedMunicipalitiesField control={control} error={errors.municipalities?.message} />
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              Salvar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
