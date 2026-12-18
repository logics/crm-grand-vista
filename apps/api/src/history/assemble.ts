// Montagem do histórico de alterações a partir das linhas do `audit_log` de um
// registro e dos filhos declarados, sem I/O: agrupa por save (`change_id`), dá
// o título pelas regras da spec e troca coluna e valor gravado por rótulo e
// texto formatado, pelos metadados de campo de `@crm/shared`. O que pede o
// banco — nome dos autores e das referências — chega já lido.
import {
  DEFAULT_DISPLAY_CONTEXT,
  FIELD_REGISTRY,
  HISTORY_RESTRICTED_MESSAGE,
  SYSTEM_AUTHOR,
  metaFields,
  formatFieldValue,
  type DisplayContext,
  type EntityField,
  type EntityMeta,
  type GrammaticalGender,
  type HistoryChange,
  type HistoryChild,
  type HistoryEntry,
  type HistoryKind,
  type ReferenceField,
} from '@crm/shared';
import type { EffectiveAccess } from '../authorization/effective-access.js';

/** Uma linha de `audit_log`, como a consulta a lê. */
export interface AuditRow {
  /** A identity da linha: ordena os saves por gravação. */
  id: number;
  entity: string;
  entityId: string;
  changeId: string;
  field: string;
  oldValue: string | null;
  newValue: string | null;
  userId: string | null;
  createdAt: Date;
}

/** Um filho como o filtro de visibilidade o vê: cada coluna, no texto do `audit_log`. */
export type ChildState = Readonly<Record<string, string | null>>;

/**
 * Tabela filha que o módulo declara no histórico do registro
 * (`farm_documents.farm_id`). As alterações dela entram na entrada do mesmo
 * save, como linha própria — inclusive depois de excluída.
 */
export interface HistoryChildDeclaration<Table extends string = string> {
  entity: Table;
  /** A coluna que aponta para o pai: é por ela que o filho é achado. */
  parentColumn: string;
  /**
   * Coluna que nomeia o filho no título da linha ("Documento adicionado: Matrícula 12.345").
   * Com mais de uma, vale a primeira preenchida: a região é município ou UF, nunca os dois.
   */
  nameColumn?: string | readonly string[];
  /**
   * Complemento do título do filho, lido de uma coluna dele: "Indicador adicionado: João
   * (posição 1)". Só nos `kinds` pedidos — a posição aparece no cadastro, e na alteração
   * ela já é uma linha própria ("Posição: 1 → 2"). Se a coluna é uma referência nos
   * metadados, `format` recebe o nome atual do referenciado ("Documento anexado:
   * Matrícula.pdf (Matrículas)"), não o id.
   */
  qualifier?: {
    column: string;
    kinds: readonly HistoryKind[];
    format: (value: string) => string;
    /**
     * Onde o complemento entra no título. `suffix` (padrão): depois do nome, "Documento anexado:
     * Matrícula.pdf (Matrículas)". `prefix`: entre o verbo e o nome, com a preposição do tipo de
     * entrada, "Foto adicionada em Sede: IMG_4821.jpg".
     */
    placement?: 'suffix' | 'prefix';
    /** A preposição de cada tipo de entrada no `prefix` ("em", "de"); `em` se faltar. */
    prepositions?: Partial<Record<HistoryKind, string>>;
  };
  /**
   * O verbo do título por tipo de entrada, quando o padrão (adicionado, alterado,
   * removido) não serve: o documento da fazenda é "anexado".
   */
  verbs?: Partial<Record<HistoryKind, string>>;
  /**
   * Coluna booleana que marca um filho entre os irmãos (o proprietário principal).
   * Não vira linha do filho: a troca vira uma alteração da entrada, "Proprietário
   * principal: João → Maria", de quem perdeu a marca para quem a ganhou.
   */
  primaryFlag?: { column: string; label: string };
  /**
   * Agrupa, dentro de um save, os filhos desta declaração do mesmo tipo de entrada e com o mesmo
   * valor em `by` (a galeria da foto) numa linha só: "12 fotos adicionadas em Sede". Com um filho
   * só, a linha segue no singular. `created` e `deleted` agrupam; `updated` segue uma linha por filho,
   * salvo com `moved`. Precisa de `plural` nos metadados da entidade.
   *
   * `moved`: o filho cujo save troca o valor de `by` (a foto que passa para outra galeria) é uma foto
   * "movida": a linha diz de onde e para onde ("8 fotos movidas de Sede para Represa", "Foto movida de
   * Sede para Represa: IMG.jpg"), a mudança do próprio `by` não se repete como alteração, e o grupo é
   * dos que têm a mesma origem e o mesmo destino. `by` tem de ser uma referência por nome.
   */
  collapse?: { by: string; moved?: boolean };
  /**
   * Na alteração com uma única mudança visível, o título nomeia o campo que mudou, não o filho:
   * "Legenda alterada: IMG_4821.jpg" em vez de "Foto alterada: IMG_4821.jpg". Com mais de uma
   * mudança, segue o título do filho.
   */
  titleFromChangedField?: boolean;
  /**
   * Se o leitor vê o filho — a quarta camada de controle de acesso. Decide uma
   * vez por filho, sobre o último estado dele (o de antes da exclusão, se foi
   * excluído), e vale para todos os saves dele. Roda antes da paginação: filho
   * barrado some por inteiro, não aparece, não conta no título nem ocupa página.
   */
  canSee?: (reader: EffectiveAccess, child: ChildState) => boolean;
}

/** Nome atual de cada registro referenciado, por `referenceKey` e pelo id. */
export type ReferenceNames = ReadonlyMap<string, ReadonlyMap<string, string>>;

/** Referência a registro que não existe mais. */
export const DELETED_REFERENCE = '(registro excluído)';

type Reference = ReferenceField['references'];

/** A chave de `ReferenceNames`: a tabela e a coluna de nome. */
export const referenceKey = ({ table, nameColumn, keyColumn = 'id', label }: Reference) =>
  `${table}[${keyColumn}].${label ? label.columns.join('+') : nameColumn}`;

/** As colunas que a consulta lê para nomear o registro: as do rótulo, se declarado, ou a de nome. */
export const referenceColumns = ({ nameColumn, label }: Reference): readonly string[] => label?.columns ?? [nameColumn];

/** O nome exibido do registro referenciado, a partir das colunas lidas: pelo rótulo, se declarado. */
export const referenceName = ({ nameColumn, label }: Reference, row: Readonly<Record<string, string>>): string =>
  label ? label.format(row) : (row[nameColumn] ?? '');

/** O registro cujo histórico se monta, e onde estão os metadados dele e dos filhos. */
export interface HistorySubject {
  entity: string;
  entityId: string;
  children?: readonly HistoryChildDeclaration[];
  /** Os metadados de campo; o registro de `@crm/shared` por padrão. */
  registry?: Readonly<Record<string, EntityMeta>>;
}

export interface AssembleOptions extends HistorySubject {
  /** Nome de cada autor, pelo id; quem não está aqui aparece como "Sistema". */
  authors: ReadonlyMap<string, string>;
  references: ReferenceNames;
  /** Quem lê, para o filtro de visibilidade dos filhos. */
  reader: EffectiveAccess;
  context?: DisplayContext;
}

/**
 * A coluna que denuncia cadastro e exclusão: o `id` nunca muda num update, e o
 * wrapper o grava como valor novo no insert e como anterior no delete.
 */
const RECORD_KEY = 'id';

export const inflect = (word: string, gender: GrammaticalGender) => (gender === 'f' ? `${word.slice(0, -1)}a` : word);

/** O rótulo seguido da palavra no gênero dele: "Fazenda cadastrada", "Nome alterado". */
export const labelWith = (word: string, { label, gender }: { label: string; gender: GrammaticalGender }) =>
  `${label} ${inflect(word, gender)}`;

const byId = (a: AuditRow, b: AuditRow) => a.id - b.id;

/** A coluna que nomeia o filho neste estado: a primeira declarada que tem valor, senão a primeira declarada. */
function nameColumnOf(declaration: HistoryChildDeclaration, state: ChildState): string | undefined {
  const columns = [declaration.nameColumn ?? []].flat();
  return columns.find((column) => state[column] !== null && state[column] !== undefined) ?? columns[0];
}

function metaOf(registry: Readonly<Record<string, EntityMeta>>, entity: string): EntityMeta {
  const meta = registry[entity];
  if (!meta) throw new Error(`Entidade sem metadados de campo: ${entity}.`);
  return meta;
}

function kindOf(rows: readonly AuditRow[]): HistoryKind {
  const key = rows.find((row) => row.field === RECORD_KEY);
  if (key?.oldValue === null) return 'created';
  if (key?.newValue === null) return 'deleted';
  return 'updated';
}

interface VisibleChange {
  change: HistoryChange;
  /** Gênero do rótulo do campo, para o título de uma alteração só. */
  gender: GrammaticalGender;
}

interface FormatOptions {
  references: ReferenceNames;
  context: DisplayContext;
  /** Quem lê: campo com `requiresPermission` sai mascarado se ele não a tem. */
  reader: EffectiveAccess;
}

/** Objeto JSON gravado pelo wrapper; qualquer outra coisa conta como vazio. */
function parseObject(value: string | null): Readonly<Record<string, unknown>> | null {
  if (value === null) return null;
  const parsed: unknown = JSON.parse(value);
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
}

function formatReference(references: ReferenceNames, reference: Reference, id: string | null): string | null {
  if (id === null) return null;
  return references.get(referenceKey(reference))?.get(id) ?? DELETED_REFERENCE;
}

/**
 * As alterações visíveis de um campo, formatadas: nenhuma para coluna oculta,
 * uma por chave para jsonb expandido. Campo que exige permissão que o leitor não
 * tem sai como uma alteração só, com o rótulo e `HISTORY_RESTRICTED_MESSAGE`,
 * sem os valores (nem os anteriores de uma exclusão). Se o save gravou a coluna mais de uma
 * vez (inseriu e alterou no mesmo envio), vale o valor anterior da primeira
 * linha e o novo da última.
 */
function formatChanges(
  field: EntityField,
  rows: readonly AuditRow[],
  { references, context, reader }: FormatOptions,
): VisibleChange[] {
  const [first] = rows;
  const last = rows.at(-1);
  if (!first || !last || field.type === 'hidden') return [];
  const gender = field.gender ?? 'm';

  if (field.requiresPermission && !reader.permissions.has(field.requiresPermission)) {
    return [{ change: { field: field.label, from: null, to: null, restricted: HISTORY_RESTRICTED_MESSAGE }, gender }];
  }

  if (field.type === 'jsonb') {
    return field
      .expand(parseObject(first.oldValue), parseObject(last.newValue), context)
      .map(({ label, gender: keyGender = 'm', from, to }) => ({ change: { field: label, from, to }, gender: keyGender }));
  }

  const [from, to] =
    field.type === 'reference'
      ? [
          formatReference(references, field.references, first.oldValue),
          formatReference(references, field.references, last.newValue),
        ]
      : [formatFieldValue(field, first.oldValue, context), formatFieldValue(field, last.newValue, context)];
  return [{ change: { field: field.label, from, to, ...(field.type === 'long_text' ? { long: true as const } : {}) }, gender }];
}

/** As alterações visíveis de um save de uma entidade, na ordem do registro. */
function changesOf(fields: readonly EntityField[], rows: readonly AuditRow[], options: FormatOptions): VisibleChange[] {
  return fields.flatMap((field) => formatChanges(field, rows.filter((row) => row.field === field.column).sort(byId), options));
}

/**
 * O filho como estava ao fim do save, a partir de todas as suas linhas até
 * ali; no save que o exclui, como estava antes de sair.
 */
function childStateAt(history: readonly AuditRow[], changeId: string): ChildState {
  const saved = history.filter((row) => row.changeId === changeId);
  const deleted = kindOf(saved) === 'deleted';
  const last = Math.max(...saved.map((row) => row.id));
  const state: Record<string, string | null> = {};
  for (const row of history) {
    if (row.id > last) break;
    state[row.field] = deleted && row.changeId === changeId ? row.oldValue : row.newValue;
  }
  return state;
}

/** A história de cada filho visível, por id do filho, em ordem de gravação. */
export type ChildHistories = ReadonlyMap<string, readonly AuditRow[]>;

/**
 * Os filhos do registro que o leitor vê, de cada declaração, com a história
 * inteira de cada um. O filho é achado pela coluna do pai em qualquer linha
 * dele — valor novo no cadastro, anterior na exclusão —, o que acha também o
 * já excluído; a mesma regra, em SQL, está em `childRows` (query.ts). O filtro
 * olha o último estado do filho.
 *
 * A consulta pagina só sobre os filhos daqui, e a montagem só os exibe: os
 * dois lados decidem a visibilidade pela mesma função.
 */
export function visibleChildren(
  rows: readonly AuditRow[],
  { entityId, children = [] }: HistorySubject,
  reader: EffectiveAccess,
): ChildHistories[] {
  const sorted = [...rows].sort(byId);
  return children.map((declaration) => {
    const linked = new Set(
      sorted
        .filter(
          (row) =>
            row.entity === declaration.entity &&
            row.field === declaration.parentColumn &&
            (row.oldValue === entityId || row.newValue === entityId),
        )
        .map((row) => row.entityId),
    );
    const histories = new Map<string, AuditRow[]>();
    for (const row of sorted) {
      if (row.entity === declaration.entity && linked.has(row.entityId)) {
        histories.set(row.entityId, [...(histories.get(row.entityId) ?? []), row]);
      }
    }
    return new Map(
      [...histories].filter(([, history]) => {
        const last = history.at(-1);
        return !declaration.canSee || (last !== undefined && declaration.canSee(reader, childStateAt(history, last.changeId)));
      }),
    );
  });
}

const CHILD_VERBS: Record<HistoryKind, string> = { created: 'adicionado', updated: 'alterado', deleted: 'removido' };

/** O verbo do filho que mudou de pai (`collapse.moved`): "Foto movida de Sede para Represa". */
const MOVED_VERB = 'movido';

interface VisibleChild {
  child: HistoryChild;
  /** Título sem o nome do filho, para a entrada que só tem ele. */
  shortTitle: string;
  /** Presente nos filhos que a declaração manda agrupar: a chave do grupo e o título dele para `count` filhos. */
  group?: { key: string; title: (count: number) => string };
}

/**
 * Junta os filhos agrupáveis do mesmo grupo numa linha só, na posição do primeiro. Grupo de um
 * filho só fica como está; o resto da lista segue na ordem. Pura: não conhece banco nem metadados.
 */
export function collapseChildren(children: readonly VisibleChild[]): VisibleChild[] {
  const sizes = new Map<string, number>();
  for (const { group } of children) if (group) sizes.set(group.key, (sizes.get(group.key) ?? 0) + 1);
  const emitted = new Set<string>();
  return children.flatMap((visible) => {
    const { group } = visible;
    const count = group ? (sizes.get(group.key) ?? 1) : 1;
    if (!group || count === 1) return [visible];
    if (emitted.has(group.key)) return [];
    emitted.add(group.key);
    const title = group.title(count);
    return [{ child: { title, changes: [] }, shortTitle: title }];
  });
}

/** O que a montagem dos filhos de um save consome, além das fontes. */
interface ChildrenContext extends FormatOptions {
  entityId: string;
}

interface ChildSource {
  declaration: HistoryChildDeclaration;
  meta: EntityMeta;
  fields: EntityField[];
  histories: ChildHistories;
}

/** Cadastro e exclusão pelo registro; senão, o título da única alteração, ou "N alterações". */
function titleOf(
  kind: HistoryKind,
  meta: EntityMeta,
  changes: readonly VisibleChange[],
  children: readonly VisibleChild[],
): string {
  if (kind === 'created') return labelWith('cadastrado', meta);
  if (kind === 'deleted') return labelWith('excluído', meta);
  const singles = [
    ...changes.map(({ change, gender }) => labelWith('alterado', { label: change.field, gender })),
    ...children.map((child) => child.shortTitle),
  ];
  const [only, ...rest] = singles;
  return only !== undefined && rest.length === 0 ? only : `${singles.length} alterações`;
}

/**
 * Se o save do filho é deste registro: a coluna do pai aponta para ele ao fim
 * do save, ou o save a tirou dele. Filho que passou para outro registro some
 * daqui a partir dos saves seguintes à mudança.
 */
function belongsTo(entityId: string, parentColumn: string, state: ChildState, saved: readonly AuditRow[]): boolean {
  return (
    state[parentColumn] === entityId ||
    saved.some((row) => row.field === parentColumn && (row.oldValue === entityId || row.newValue === entityId))
  );
}

/** O nome do filho no título: lista fechada (`role`) pelo rótulo, referência (`contact_id`) pelo nome atual. */
function childName(
  nameField: EntityField | undefined,
  rawName: string | null | undefined,
  options: FormatOptions,
): string | null {
  if (rawName === null || rawName === undefined) return null;
  if (nameField?.type === 'enum') return formatFieldValue(nameField, rawName);
  if (nameField?.type === 'reference') return formatReference(options.references, nameField.references, rawName);
  return rawName;
}

/**
 * A troca da marca de principal num save, por declaração: de quem a perdeu (retirado
 * ou desmarcado) para quem a ganhou (incluído ou promovido). Nada se o save não a mexeu.
 */
function primaryChangesOf(sources: readonly ChildSource[], changeId: string, options: ChildrenContext): VisibleChange[] {
  return sources.flatMap(({ declaration, fields, histories }) => {
    const flag = declaration.primaryFlag;
    if (!flag) return [];
    let lost: string | null = null;
    let gained: string | null = null;
    for (const history of histories.values()) {
      const saved = history.filter((row) => row.changeId === changeId);
      if (saved.length === 0) continue;
      const state = childStateAt(history, changeId);
      if (!belongsTo(options.entityId, declaration.parentColumn, state, saved)) continue;
      const flagRows = saved.filter((row) => row.field === flag.column).sort(byId);
      if (flagRows.length === 0) continue;
      const before = flagRows[0]!.oldValue === 'true';
      const after = kindOf(saved) !== 'deleted' && flagRows.at(-1)!.newValue === 'true';
      const nameColumn = nameColumnOf(declaration, state);
      const name = childName(
        fields.find((field) => field.column === nameColumn),
        nameColumn ? state[nameColumn] : null,
        options,
      );
      if (before && !after) lost = name;
      if (after && !before) gained = name;
    }
    return lost === null && gained === null
      ? []
      : [{ change: { field: flag.label, from: lost, to: gained }, gender: 'm' as GrammaticalGender }];
  });
}

/** O valor do complemento do filho, já legível (a referência vira o nome atual do referenciado). */
function qualifierValue(
  declaration: HistoryChildDeclaration,
  state: ChildState,
  qualifierField: EntityField | undefined,
  options: FormatOptions,
): string | null | undefined {
  const { qualifier } = declaration;
  const stored = qualifier ? state[qualifier.column] : null;
  return qualifierField?.type === 'reference'
    ? formatReference(options.references, qualifierField.references, stored ?? null)
    : stored;
}

/** O título do grupo de `count` filhos: "12 fotos adicionadas em Sede"; sem plural nos metadados, não agrupa. */
function groupTitle(
  declaration: HistoryChildDeclaration,
  meta: EntityMeta,
  kind: HistoryKind,
  raw: string | null | undefined,
  shortVerb: string,
): ((count: number) => string) | undefined {
  if (!meta.plural) return undefined;
  const { qualifier } = declaration;
  const verb = `${inflect(shortVerb, meta.gender)}s`;
  return (count) => {
    const head = `${count} ${meta.plural} ${verb}`;
    return qualifier && raw && qualifier.kinds.includes(kind)
      ? `${head} ${qualifier.prepositions?.[kind] ?? 'em'} ${qualifier.format(raw)}`
      : head;
  };
}

/** De onde e para onde a foto foi movida, com os nomes atuais (ou o da auditoria); nulo se o save não troca `by`. */
function movedBetween(
  declaration: HistoryChildDeclaration,
  fields: readonly EntityField[],
  saved: readonly AuditRow[],
  options: FormatOptions,
): { from: string; to: string; fromId: string; toId: string } | null {
  const by = declaration.collapse?.by;
  if (!declaration.collapse?.moved || !by) return null;
  const rows = saved.filter((row) => row.field === by).sort(byId);
  const fromId = rows[0]?.oldValue;
  const toId = rows.at(-1)?.newValue;
  if (fromId === null || fromId === undefined || toId === null || toId === undefined || fromId === toId) return null;
  const field = fields.find((candidate) => candidate.column === by);
  if (field?.type !== 'reference') return null;
  const name = (id: string) => formatReference(options.references, field.references, id) ?? DELETED_REFERENCE;
  return { from: name(fromId), to: name(toId), fromId, toId };
}

/** O título do grupo de `count` fotos movidas: "8 fotos movidas de Sede para Represa"; sem plural nos metadados, não agrupa. */
function movedGroupTitle(meta: EntityMeta, { from, to }: { from: string; to: string }): ((count: number) => string) | undefined {
  if (!meta.plural) return undefined;
  return (count) => `${count} ${meta.plural} ${inflect(MOVED_VERB, meta.gender)}s de ${from} para ${to}`;
}

/** "Indicador adicionado: João (posição 1)": o nome do filho e, se a declaração pede, o complemento. */
function titleOfChild(
  declaration: HistoryChildDeclaration,
  kind: HistoryKind,
  state: ChildState,
  shortTitle: string,
  name: string | null,
  qualifierField: EntityField | undefined,
  options: FormatOptions,
): string {
  const { qualifier } = declaration;
  const raw = qualifierValue(declaration, state, qualifierField, options);
  const applies = qualifier && raw && qualifier.kinds.includes(kind);
  if (applies && qualifier.placement === 'prefix') {
    const head = `${shortTitle} ${qualifier.prepositions?.[kind] ?? 'em'} ${qualifier.format(raw)}`;
    return name ? `${head}: ${name}` : head;
  }
  const suffix = applies ? ` (${qualifier.format(raw)})` : '';
  return name ? `${shortTitle}: ${name}${suffix}` : `${shortTitle}${suffix}`;
}

/** As linhas dos filhos (já só os visíveis) num save, uma por filho. */
function childrenOf(sources: readonly ChildSource[], changeId: string, options: ChildrenContext): VisibleChild[] {
  return sources.flatMap(({ declaration, meta, fields, histories }) =>
    [...histories.values()].flatMap((history): VisibleChild[] => {
      const saved = history.filter((row) => row.changeId === changeId);
      if (saved.length === 0) return [];

      const kind = kindOf(saved);
      const state = childStateAt(history, changeId);
      if (!belongsTo(options.entityId, declaration.parentColumn, state, saved)) return [];

      const flagColumn = declaration.primaryFlag?.column;
      const movement = kind === 'updated' ? movedBetween(declaration, fields, saved, options) : null;
      const changes = changesOf(
        fields.filter((field) => field.column !== flagColumn && !(movement && field.column === declaration.collapse?.by)),
        saved,
        options,
      );
      if (kind === 'updated' && changes.length === 0 && !movement) return [];

      const verb = movement ? MOVED_VERB : (declaration.verbs?.[kind] ?? CHILD_VERBS[kind]);
      const [onlyChange] = changes;
      const shortTitle =
        declaration.titleFromChangedField && kind === 'updated' && !movement && changes.length === 1 && onlyChange
          ? labelWith(verb, { label: onlyChange.change.field, gender: onlyChange.gender })
          : labelWith(verb, meta);
      const qualifierField = fields.find((field) => field.column === declaration.qualifier?.column);
      const title = !declaration.collapse
        ? undefined
        : movement
          ? changes.length === 0
            ? movedGroupTitle(meta, movement)
            : undefined
          : groupTitle(declaration, meta, kind, qualifierValue(declaration, state, qualifierField, options), verb);
      const nameColumn = nameColumnOf(declaration, state);
      const name = childName(
        fields.find((field) => field.column === nameColumn),
        nameColumn ? state[nameColumn] : null,
        options,
      );
      const childTitle = movement
        ? `${shortTitle} de ${movement.from} para ${movement.to}${name ? `: ${name}` : ''}`
        : titleOfChild(declaration, kind, state, shortTitle, name, qualifierField, options);
      const groupKey = movement
        ? JSON.stringify([declaration.entity, 'moved', movement.fromId, movement.toId])
        : JSON.stringify([declaration.entity, kind, state[declaration.collapse?.by ?? ''] ?? null]);
      return [
        {
          child: { title: childTitle, changes: changes.map(({ change }) => change) },
          shortTitle,
          ...(declaration.collapse && title && (kind !== 'updated' || movement) ? { group: { key: groupKey, title } } : {}),
        },
      ];
    }),
  );
}

/**
 * Os ids que cada referência das linhas pede resolver — do registro e dos
 * filhos —, por `referenceKey`. A consulta os lê e devolve em `ReferenceNames`.
 */
export function referencesToResolve(
  rows: readonly AuditRow[],
  { entity, children = [], registry = FIELD_REGISTRY }: HistorySubject,
): Map<string, Reference & { ids: Set<string> }> {
  const wanted = new Map<string, Reference & { ids: Set<string> }>();
  for (const table of [entity, ...children.map((child) => child.entity)]) {
    const references = metaFields(metaOf(registry, table)).flatMap((field) => (field.type === 'reference' ? [field] : []));
    for (const row of rows) {
      const field = row.entity === table ? references.find((reference) => reference.column === row.field) : undefined;
      if (!field) continue;
      const key = referenceKey(field.references);
      const entry = wanted.get(key) ?? { ...field.references, ids: new Set<string>() };
      for (const id of [row.oldValue, row.newValue]) if (id !== null) entry.ids.add(id);
      wanted.set(key, entry);
    }
  }
  return wanted;
}

/**
 * Referência a registro que já foi apagado e cujo histórico está entre as linhas (um filho
 * declarado, como a galeria da foto): o nome é o último que a auditoria registrou dele, nunca
 * o id nem "(registro excluído)". Só referências por coluna de nome e chave `id`.
 */
function withAuditedNames(references: ReferenceNames, rows: readonly AuditRow[], subject: HistorySubject): ReferenceNames {
  const resolved = new Map([...references].map(([key, names]) => [key, new Map(names)]));
  for (const [key, { ids, table, nameColumn, label, keyColumn = 'id' }] of referencesToResolve(rows, subject)) {
    if (label || keyColumn !== 'id') continue;
    const names = resolved.get(key) ?? new Map<string, string>();
    for (const id of ids) {
      if (names.has(id)) continue;
      const last = rows
        .filter((row) => row.entity === table && row.entityId === id && row.field === nameColumn)
        .sort(byId)
        .at(-1);
      const name = last?.newValue ?? last?.oldValue;
      if (name) names.set(id, name);
    }
    resolved.set(key, names);
  }
  return resolved;
}

/**
 * Uma entrada por save, mais nova primeiro, com os campos na ordem do registro
 * e os filhos declarados como linhas próprias. Coluna oculta ou fora do
 * registro não aparece, nem linha de filho barrada pelo filtro; save sem nada
 * visível não vira entrada vazia: some.
 */
export function assembleHistory(rows: readonly AuditRow[], options: AssembleOptions): HistoryEntry[] {
  const { entity, entityId, children = [], registry = FIELD_REGISTRY, authors, references, reader } = options;
  const meta = metaOf(registry, entity);
  const fields = metaFields(meta);
  const formatting: ChildrenContext = { entityId, references: withAuditedNames(references, rows, options), reader, context: options.context ?? DEFAULT_DISPLAY_CONTEXT };

  const sorted = [...rows].sort(byId);
  const seen = visibleChildren(sorted, options, reader);
  const sources: ChildSource[] = children.map((declaration, index) => {
    const childMeta = metaOf(registry, declaration.entity);
    return { declaration, meta: childMeta, fields: metaFields(childMeta), histories: seen[index] ?? new Map() };
  });

  // Só as linhas do registro e dos seus filhos; a de maior id é a mais recente
  // do save, e é ela que ordena as entradas.
  const ownRows = sorted.filter(
    (row) =>
      (row.entity === entity && row.entityId === entityId) ||
      sources.some((source) => source.declaration.entity === row.entity && source.histories.has(row.entityId)),
  );
  const saves = new Map<string, { newest: AuditRow; rows: AuditRow[] }>();
  for (const row of ownRows) {
    const save = saves.get(row.changeId);
    if (!save) saves.set(row.changeId, { newest: row, rows: [row] });
    else {
      save.rows.push(row);
      save.newest = row;
    }
  }

  return [...saves.values()]
    .sort((a, b) => b.newest.id - a.newest.id)
    .flatMap(({ newest, rows: saved }): HistoryEntry[] => {
      const recordRows = saved.filter((row) => row.entity === entity && row.entityId === entityId);
      const changes = [...changesOf(fields, recordRows, formatting), ...primaryChangesOf(sources, newest.changeId, formatting)];
      const visibleChildren = collapseChildren(childrenOf(sources, newest.changeId, formatting));
      if (changes.length === 0 && visibleChildren.length === 0) return [];

      const kind = kindOf(recordRows);
      return [
        {
          changeId: newest.changeId,
          at: newest.createdAt.toISOString(),
          author: (newest.userId && authors.get(newest.userId)) || SYSTEM_AUTHOR,
          kind,
          title: titleOf(kind, meta, changes, visibleChildren),
          changes: changes.map(({ change }) => change),
          children: visibleChildren.map(({ child }) => child),
        },
      ];
    });
}
