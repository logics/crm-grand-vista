// Registro de finalidades de envio: cada módulo consumidor declara a sua e a
// entrega na montagem da aplicação (`createApp`). Sem estado global, e módulo
// novo não toca o storage.
import type { Transaction } from '@crm/db';
import { formatBytes, type CreateUploadInput, type PermissionCode } from '@crm/shared';
import type { EffectiveAccess } from '../authorization/effective-access.js';

export interface UploadVariantRule {
  required: boolean;
  /** `content-type` exatos. */
  contentTypes: readonly string[];
  maxBytes: number;
}

export interface UploadPurpose {
  /** Vai para `storage_uploads.purpose` e para a chave no bucket. */
  name: string;
  /** Permissão exigida para **enviar**. */
  permission: PermissionCode;
  /** Por nome da variante. `original` é obrigatória em toda finalidade. */
  variants: Readonly<Record<string, UploadVariantRule>>;
  /**
   * Se quem pede pode ler o envio, pelo registro consumidor e pelo escopo de
   * dados do módulo: o nome atual do arquivo, ou nulo (vira 404).
   */
  authorizeRead: (tx: Transaction, uploadId: string, access: EffectiveAccess) => Promise<string | null>;
}

/** Uma variante como o cliente a declara no pedido. */
export type DeclaredVariant = CreateUploadInput['variants'][number];

export interface PurposeRegistry {
  find(name: string): UploadPurpose | undefined;
}

/** Limite do PUT único do R2; multipart está fora de escopo. */
export const MAX_VARIANT_BYTES = 5 * 1024 ** 3;

/** Tipos que o navegador executaria ao abrir o arquivo. */
const FORBIDDEN_CONTENT_TYPES: ReadonlySet<string> = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'text/javascript',
  'application/javascript',
]);

/** Sem os parâmetros nem a caixa: `Text/HTML; charset=utf-8` também é HTML. */
const mediaTypeOf = (contentType: string) => contentType.split(';', 1)[0]!.trim().toLowerCase();

function violationsOf({ name, variants }: UploadPurpose): string[] {
  const violations = Object.entries(variants).flatMap(([variant, { contentTypes, maxBytes }]) => [
    ...(maxBytes > MAX_VARIANT_BYTES ? [`${name}.${variant}: tamanho máximo acima de 5 GiB`] : []),
    ...contentTypes
      .filter((contentType) => FORBIDDEN_CONTENT_TYPES.has(mediaTypeOf(contentType)))
      .map((contentType) => `${name}.${variant}: tipo proibido (${contentType})`),
  ]);
  if (!variants.original?.required) violations.push(`${name}: a variante original precisa existir e ser obrigatória`);
  return violations;
}

/** Recusa o registro com qualquer finalidade inválida: o app não é criado com ela. */
export function createPurposeRegistry(purposes: readonly UploadPurpose[]): PurposeRegistry {
  const byName = new Map(purposes.map((purpose) => [purpose.name, purpose]));
  const repeated = purposes.filter(({ name }, index) => purposes.findIndex((other) => other.name === name) !== index);
  const violations = [...repeated.map(({ name }) => `${name}: registrada mais de uma vez`), ...purposes.flatMap(violationsOf)];
  if (violations.length > 0) {
    throw new Error(`Finalidades de envio inválidas:\n${violations.map((line) => `- ${line}`).join('\n')}`);
  }
  return { find: (name) => byName.get(name) };
}

/** A primeira variante que a finalidade não aceita, com o motivo; nulo se todas valem. */
export function findVariantProblem(
  purpose: UploadPurpose,
  declared: readonly DeclaredVariant[],
): { variant: string; reason: string; message?: string } | null {
  const seen = new Set<string>();
  for (const { name, contentType, size } of declared) {
    const problem = (reason: string) => ({ variant: name, reason });
    const rule = Object.hasOwn(purpose.variants, name) ? purpose.variants[name] : undefined;
    if (!rule) return problem('não existe nesta finalidade');
    if (seen.has(name)) return problem('repetida');
    seen.add(name);
    if (!rule.contentTypes.includes(contentType)) return problem(`tipo "${contentType}" não aceito`);
    if (size <= 0) return problem('tamanho deve ser maior que zero');
    if (size > rule.maxBytes) {
      const limit = formatBytes(rule.maxBytes);
      const found = problem(`tamanho acima do máximo de ${limit}`);
      // Só a variante `original` é o arquivo da pessoa: a mensagem dela chega à tela, sem o nome
      // técnico da variante e com o que fazer. As derivadas ficam com o texto técnico.
      if (name !== 'original') return found;
      const actual = formatBytes(size, { roundUp: true });
      return {
        ...found,
        message: `O arquivo tem ${actual} e passa do limite de ${limit} por arquivo. Comprima ou divida em partes menores.`,
      };
    }
  }
  const missing = Object.entries(purpose.variants).find(([name, { required }]) => required && !seen.has(name));
  return missing ? { variant: missing[0], reason: 'obrigatória, mas não informada' } : null;
}
