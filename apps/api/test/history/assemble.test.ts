import { HIDDEN, RECORD_COLUMNS, municipalityReference, type EntityMeta, type ExpandedChange } from '@crm/shared';
import { describe, expect, it } from 'vitest';
import type { EffectiveAccess } from '../../src/authorization/effective-access.js';
import {
  DELETED_REFERENCE,
  assembleHistory,
  referenceColumns,
  referenceKey,
  referenceName,
  referencesToResolve,
  type AssembleOptions,
  type AuditRow,
  type HistoryChildDeclaration,
} from '../../src/history/assemble.js';

const USER_ID = '0190a000-0000-7000-8000-000000000001';
const AUTHOR_ID = '0190a000-0000-7000-8000-0000000000aa';
const AT = new Date('2026-07-24T17:30:00.000Z');

let nextId = 1;
const row = (
  changeId: string,
  field: string,
  oldValue: string | null,
  newValue: string | null,
  extra: Partial<AuditRow> = {},
): AuditRow => ({
  id: nextId++,
  entity: 'users',
  entityId: USER_ID,
  changeId,
  field,
  oldValue,
  newValue,
  userId: AUTHOR_ID,
  createdAt: AT,
  ...extra,
});

const authors = new Map([[AUTHOR_ID, 'Ana Gestora']]);
const reader: EffectiveAccess = { userId: AUTHOR_ID, permissions: new Set(), dataScopes: new Map() };
const base = { authors, reader, references: new Map() };
const assemble = (rows: AuditRow[]) => assembleHistory(rows, { ...base, entity: 'users', entityId: USER_ID });

describe('assembleHistory', () => {
  it('uma entrada por save, mais nova primeiro', () => {
    const rows = [row('c1', 'name', 'A', 'B'), row('c2', 'name', 'B', 'C'), row('c3', 'name', 'C', 'D')];

    expect(assemble(rows).map((entry) => entry.changeId)).toEqual(['c3', 'c2', 'c1']);
  });

  it('um campo alterado: título do campo, no gênero dele, com rótulo e valores formatados', () => {
    const [name] = assemble([row('c1', 'name', 'Ana', 'Ana Paula')]);
    const [image] = assemble([row('c2', 'image', null, 'foto.png')]);
    const [verified] = assemble([row('c3', 'email_verified', 'false', 'true')]);

    expect(name).toMatchObject({
      kind: 'updated',
      title: 'Nome alterado',
      changes: [{ field: 'Nome', from: 'Ana', to: 'Ana Paula' }],
    });
    expect(image).toMatchObject({ title: 'Foto alterada' });
    expect(verified?.changes).toEqual([{ field: 'E-mail verificado', from: 'Não', to: 'Sim' }]);
  });

  it('vários campos no mesmo save: "N alterações", campos na ordem do registro', () => {
    const [entry] = assemble([row('c1', 'email', 'a@x', 'b@x'), row('c1', 'name', 'A', 'B')]);

    expect(entry?.title).toBe('2 alterações');
    expect(entry?.changes.map((change) => change.field)).toEqual(['Nome', 'E-mail']);
  });

  it('cadastro: título no gênero da entidade e os valores iniciais, sem campo oculto', () => {
    const [entry] = assemble([
      row('c1', 'id', null, USER_ID),
      row('c1', 'name', null, 'Ana'),
      row('c1', 'email', null, 'ana@x'),
      row('c1', 'email_verified', null, 'false'),
    ]);

    expect(entry).toMatchObject({
      kind: 'created',
      title: 'Usuário cadastrado',
      changes: [
        { field: 'Nome', from: null, to: 'Ana' },
        { field: 'E-mail', from: null, to: 'ana@x' },
        { field: 'E-mail verificado', from: null, to: 'Não' },
      ],
    });
  });

  it('cadastro no feminino', () => {
    const rows = [row('c1', 'id', null, USER_ID), row('c1', 'name', null, 'GV')].map((r) => ({ ...r, entity: 'tenants' }));
    const [entry] = assembleHistory(rows, { ...base, entity: 'tenants', entityId: USER_ID });

    expect(entry?.title).toBe('Empresa cadastrada');
  });

  it('exclusão: título no gênero da entidade e os valores finais como anteriores', () => {
    const [entry] = assemble([row('c1', 'id', USER_ID, null), row('c1', 'name', 'Ana', null)]);

    expect(entry).toMatchObject({
      kind: 'deleted',
      title: 'Usuário excluído',
      changes: [{ field: 'Nome', from: 'Ana', to: null }],
    });
  });

  it('autor pelo nome, "Sistema" quando nulo', () => {
    const [person, cli] = assemble([row('c1', 'name', 'A', 'B', { userId: null }), row('c2', 'name', 'B', 'C')]);

    expect(person?.author).toBe('Ana Gestora');
    expect(cli?.author).toBe('Sistema');
  });

  it('instante em ISO 8601 UTC', () => {
    const [entry] = assemble([row('c1', 'name', 'A', 'B', { createdAt: new Date('2026-07-24T14:30:00-03:00') })]);

    expect(entry?.at).toBe('2026-07-24T17:30:00.000Z');
  });

  it('texto longo vem inteiro, marcado', () => {
    const description = 'linha 1\n'.repeat(50);
    const [entry] = assembleHistory([row('c1', 'description', null, description, { entity: 'access_profiles' })], {
      ...base,
      entity: 'access_profiles',
      entityId: USER_ID,
    });

    expect(entry?.changes).toEqual([{ field: 'Descrição', from: null, to: description, long: true }]);
  });

  it('campo oculto ou fora do registro não aparece, e save só com eles some', () => {
    const entries = assemble([
      row('c1', 'name', 'A', 'B'),
      row('c1', 'last_login_at', null, '2026-07-24T17:30:00.000Z'),
      row('c1', 'coluna_que_saiu', 'x', 'y'),
      row('c2', 'last_login_at', null, '2026-07-25T17:30:00.000Z'),
    ]);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ changeId: 'c1', title: 'Nome alterado', changes: [{ field: 'Nome' }] });
  });

  it('coluna gravada duas vezes no mesmo save: anterior da primeira linha, novo da última', () => {
    const [entry] = assemble([row('c1', 'name', 'A', 'B'), row('c1', 'name', 'B', 'C')]);

    expect(entry).toMatchObject({ title: 'Nome alterado', changes: [{ field: 'Nome', from: 'A', to: 'C' }] });
  });

  it('sem filhos nesta entidade, a lista de filhos vem vazia', () => {
    expect(assemble([row('c1', 'name', 'A', 'B')])[0]?.children).toEqual([]);
  });

  it('save que só altera uma referência aparece, com o título do campo e os nomes atuais', () => {
    const MEMBERSHIP_ID = '0190a000-0000-7000-8000-0000000000c1';
    const before = '0190a000-0000-7000-8000-0000000000b1';
    const after = '0190a000-0000-7000-8000-0000000000b2';
    const gone = '0190a000-0000-7000-8000-0000000000b3';
    const rows = [
      row('c1', 'user_id', before, after, { entity: 'memberships', entityId: MEMBERSHIP_ID }),
      row('c2', 'user_id', after, gone, { entity: 'memberships', entityId: MEMBERSHIP_ID }),
    ];
    const users = referenceKey({ table: 'users', nameColumn: 'name' });
    const names = new Map([
      [
        users,
        new Map([
          [before, 'Bruno'],
          [after, 'Carla'],
        ]),
      ],
    ]);

    const [deleted, renamed] = assembleHistory(rows, {
      ...base,
      references: names,
      entity: 'memberships',
      entityId: MEMBERSHIP_ID,
    });

    expect(renamed).toMatchObject({ title: 'Usuário alterado', changes: [{ field: 'Usuário', from: 'Bruno', to: 'Carla' }] });
    expect(deleted?.changes).toEqual([{ field: 'Usuário', from: 'Carla', to: DELETED_REFERENCE }]);
    expect(DELETED_REFERENCE).toBe('(registro excluído)');
  });
});

describe('assembleHistory com filhos, referências e jsonb expandido', () => {
  const FARM_ID = '0190a000-0000-7000-8000-00000000f001';
  const OTHER_FARM_ID = '0190a000-0000-7000-8000-00000000f002';
  const DOC_ID = '0190a000-0000-7000-8000-00000000d001';
  const STATUS_OLD = '0190a000-0000-7000-8000-00000000s001';
  const STATUS_NEW = '0190a000-0000-7000-8000-00000000s002';
  const COLLEAGUE_ID = '0190a000-0000-7000-8000-0000000000bb';

  /** Rótulos das chaves do jsonb: na vida real, dado da empresa (`custom_field_defs`). */
  const customFieldLabels: Record<string, string> = { irrigation: 'Irrigação', pivots: 'Pivôs' };
  const expand = (previous: Readonly<Record<string, unknown>> | null, next: Readonly<Record<string, unknown>> | null) =>
    [...new Set([...Object.keys(previous ?? {}), ...Object.keys(next ?? {})])].flatMap((key): ExpandedChange[] => {
      const [from, to] = [previous?.[key], next?.[key]].map((value) => (value === undefined ? null : String(value)));
      return from === to ? [] : [{ label: customFieldLabels[key] ?? key, from: from ?? null, to: to ?? null }];
    });

  const registry = {
    farms: {
      label: 'Fazenda',
      gender: 'f',
      fields: {
        ...RECORD_COLUMNS,
        tenant_id: HIDDEN,
        name: { type: 'text', label: 'Nome' },
        status_id: { type: 'reference', label: 'Status', references: { table: 'farm_statuses', nameColumn: 'name' } },
        custom_fields: { type: 'jsonb', label: 'Campos personalizados', expand },
        notes: { type: 'long_text', label: 'Observações', gender: 'f' },
      },
    },
    farm_documents: {
      label: 'Documento',
      gender: 'm',
      fields: { ...RECORD_COLUMNS, farm_id: HIDDEN, title: { type: 'text', label: 'Título' } },
    },
    farm_brokers: {
      label: 'Corretora',
      gender: 'f',
      fields: {
        ...RECORD_COLUMNS,
        farm_id: HIDDEN,
        user_id: { type: 'reference', label: 'Usuário', references: { table: 'users', nameColumn: 'name' } },
        percent: { type: 'percent', label: 'Percentual' },
      },
    },
  } satisfies Record<string, EntityMeta>;

  const documents: HistoryChildDeclaration = { entity: 'farm_documents', parentColumn: 'farm_id', nameColumn: 'title' };
  // O filtro da quarta camada: sem permissão de ver terceiros, só a própria linha.
  const brokers: HistoryChildDeclaration = {
    entity: 'farm_brokers',
    parentColumn: 'farm_id',
    canSee: (who, child) => child['user_id'] === who.userId,
  };

  const farm = (changeId: string, field: string, oldValue: string | null, newValue: string | null) =>
    row(changeId, field, oldValue, newValue, { entity: 'farms', entityId: FARM_ID });
  const child =
    (entity: string, entityId: string) => (changeId: string, field: string, oldValue: string | null, newValue: string | null) =>
      row(changeId, field, oldValue, newValue, { entity, entityId });
  const doc = child('farm_documents', DOC_ID);

  const options: AssembleOptions = {
    ...base,
    entity: 'farms',
    entityId: FARM_ID,
    registry,
    children: [documents, brokers],
    references: new Map([
      [referenceKey({ table: 'farm_statuses', nameColumn: 'name' }), new Map([[STATUS_NEW, 'Em negociação']])],
      [referenceKey({ table: 'users', nameColumn: 'name' }), new Map([[AUTHOR_ID, 'Ana Gestora']])],
    ]),
  };
  const assembleFarm = (rows: AuditRow[]) => assembleHistory(rows, options);

  it('filho declarado entra na entrada do mesmo save, como linha própria', () => {
    const [entry] = assembleFarm([
      farm('c1', 'name', 'Boa Vista', 'Boa Vista II'),
      doc('c1', 'id', null, DOC_ID),
      doc('c1', 'farm_id', null, FARM_ID),
      doc('c1', 'title', null, 'Matrícula 12.345'),
    ]);

    expect(entry).toMatchObject({
      changeId: 'c1',
      kind: 'updated',
      title: '2 alterações',
      changes: [{ field: 'Nome', from: 'Boa Vista', to: 'Boa Vista II' }],
      children: [
        {
          title: 'Documento adicionado: Matrícula 12.345',
          changes: [{ field: 'Título', from: null, to: 'Matrícula 12.345' }],
        },
      ],
    });
  });

  it('só um filho no save: o título é o do filho', () => {
    const [entry] = assembleFarm([
      doc('c1', 'id', null, DOC_ID),
      doc('c1', 'farm_id', null, FARM_ID),
      doc('c1', 'title', null, 'CAR'),
    ]);

    expect(entry).toMatchObject({ kind: 'updated', title: 'Documento adicionado', changes: [] });
  });

  it('filho excluído é achado pela coluna do pai no valor anterior', () => {
    const [entry] = assembleFarm([
      doc('c9', 'id', DOC_ID, null),
      doc('c9', 'farm_id', FARM_ID, null),
      doc('c9', 'title', 'Matrícula 12.345', null),
    ]);

    expect(entry).toMatchObject({
      title: 'Documento removido',
      children: [
        { title: 'Documento removido: Matrícula 12.345', changes: [{ field: 'Título', from: 'Matrícula 12.345', to: null }] },
      ],
    });
  });

  it('filho alterado depois, sem a coluna do pai no save, continua achado pelo cadastro dele', () => {
    const entries = assembleFarm([
      doc('c1', 'id', null, DOC_ID),
      doc('c1', 'farm_id', null, FARM_ID),
      doc('c1', 'title', null, 'CAR'),
      doc('c2', 'title', 'CAR', 'CAR retificado'),
    ]);

    expect(entries[0]).toMatchObject({
      changeId: 'c2',
      title: 'Documento alterado',
      children: [
        { title: 'Documento alterado: CAR retificado', changes: [{ field: 'Título', from: 'CAR', to: 'CAR retificado' }] },
      ],
    });
  });

  it('filho de outro registro não entra', () => {
    const other = child('farm_documents', '0190a000-0000-7000-8000-00000000d002');
    const entries = assembleFarm([
      other('c1', 'id', null, 'x'),
      other('c1', 'farm_id', null, OTHER_FARM_ID),
      other('c1', 'title', null, 'CAR'),
    ]);

    expect(entries).toEqual([]);
  });

  it('filho que passou para outro registro sai do histórico deste a partir da mudança', () => {
    const entries = assembleFarm([
      doc('c1', 'id', null, DOC_ID),
      doc('c1', 'farm_id', null, FARM_ID),
      doc('c1', 'title', null, 'CAR'),
      doc('c2', 'farm_id', FARM_ID, OTHER_FARM_ID),
      doc('c2', 'title', 'CAR', 'CAR da outra'),
      doc('c3', 'title', 'CAR da outra', 'CAR retificado'),
    ]);

    // O save da mudança ainda é deste registro (a coluna do pai saiu dele); o seguinte, não.
    expect(entries.map((entry) => entry.changeId)).toEqual(['c2', 'c1']);
  });

  it('referência pelo nome atual; referenciado que não existe mais vira "(registro excluído)"', () => {
    const [entry] = assembleFarm([farm('c1', 'status_id', STATUS_OLD, STATUS_NEW)]);

    expect(entry).toMatchObject({
      title: 'Status alterado',
      changes: [{ field: 'Status', from: '(registro excluído)', to: 'Em negociação' }],
    });
  });

  it('referência vazia continua nula', () => {
    const [entry] = assembleFarm([farm('c1', 'status_id', null, STATUS_NEW)]);

    expect(entry?.changes).toEqual([{ field: 'Status', from: null, to: 'Em negociação' }]);
  });

  it('linha barrada pelo filtro de visibilidade não aparece nem conta no título', () => {
    const own = child('farm_brokers', '0190a000-0000-7000-8000-00000000b001');
    const colleague = child('farm_brokers', '0190a000-0000-7000-8000-00000000b002');
    const [entry] = assembleFarm([
      farm('c1', 'name', 'A', 'B'),
      own('c1', 'id', null, 'b1'),
      own('c1', 'farm_id', null, FARM_ID),
      own('c1', 'user_id', null, AUTHOR_ID),
      own('c1', 'percent', null, '50'),
      colleague('c1', 'id', null, 'b2'),
      colleague('c1', 'farm_id', null, FARM_ID),
      colleague('c1', 'user_id', null, COLLEAGUE_ID),
      colleague('c1', 'percent', null, '0.5'),
    ]);

    expect(entry?.title).toBe('2 alterações');
    expect(entry?.children).toEqual([
      {
        title: 'Corretora adicionada',
        changes: [
          { field: 'Usuário', from: null, to: 'Ana Gestora' },
          { field: 'Percentual', from: null, to: '50%' },
        ],
      },
    ]);
  });

  it('nomeia o filho pela referência quando a coluna de nome é uma referência', () => {
    const byUser: HistoryChildDeclaration = { entity: 'farm_brokers', parentColumn: 'farm_id', nameColumn: 'user_id' };
    const broker = child('farm_brokers', '0190a000-0000-7000-8000-00000000b003');
    const [entry] = assembleHistory(
      [
        farm('c1', 'name', 'A', 'B'),
        broker('c1', 'id', null, '0190a000-0000-7000-8000-00000000b003'),
        broker('c1', 'farm_id', null, FARM_ID),
        broker('c1', 'user_id', null, AUTHOR_ID),
      ],
      { ...options, children: [byUser] },
    );

    expect(entry?.children[0]?.title).toBe('Corretora adicionada: Ana Gestora');
  });

  it('o filtro vê a linha inteira do filho, mesmo num save que não grava a coluna que ele lê', () => {
    const colleague = child('farm_brokers', '0190a000-0000-7000-8000-00000000b002');
    const entries = assembleFarm([
      colleague('c1', 'id', null, 'b2'),
      colleague('c1', 'farm_id', null, FARM_ID),
      colleague('c1', 'user_id', null, COLLEAGUE_ID),
      colleague('c2', 'percent', '0.5', '0.4'),
      colleague('c3', 'id', 'b2', null),
      colleague('c3', 'farm_id', FARM_ID, null),
      colleague('c3', 'user_id', COLLEAGUE_ID, null),
      colleague('c3', 'percent', '0.4', null),
    ]);

    // Nenhum dos três saves tem algo que o leitor veja: nenhum vira entrada vazia.
    expect(entries).toEqual([]);
  });

  it('o filtro decide por filho, pelo último estado dele: vale para todos os saves do filho', () => {
    const broker = child('farm_brokers', '0190a000-0000-7000-8000-00000000b003');
    const entries = assembleFarm([
      broker('c1', 'id', null, 'b3'),
      broker('c1', 'farm_id', null, FARM_ID),
      broker('c1', 'user_id', null, COLLEAGUE_ID),
      broker('c2', 'user_id', COLLEAGUE_ID, AUTHOR_ID),
    ]);

    expect(entries.map((entry) => entry.changeId)).toEqual(['c2', 'c1']);
  });

  it('save que só altera um jsonb expandido aparece, com uma alteração por chave e o rótulo do resolvedor', () => {
    const [entry] = assembleFarm([
      farm('c1', 'custom_fields', '{"irrigation":"Não","pivots":2}', '{"irrigation":"Sim","pivots":3,"slope":"plano"}'),
    ]);

    expect(entry).toMatchObject({
      title: '3 alterações',
      changes: [
        { field: 'Irrigação', from: 'Não', to: 'Sim' },
        { field: 'Pivôs', from: '2', to: '3' },
        { field: 'slope', from: null, to: 'plano' },
      ],
    });
  });

  it('chave de jsonb com rótulo feminino: título no gênero dela', () => {
    const feminine = {
      ...registry,
      farms: {
        ...registry.farms,
        fields: {
          ...registry.farms.fields,
          custom_fields: {
            type: 'jsonb',
            label: 'Campos personalizados',
            expand: (): ExpandedChange[] => [{ label: 'Irrigação', gender: 'f', from: 'Não', to: 'Sim' }],
          },
        },
      },
    } satisfies Record<string, EntityMeta>;
    const [entry] = assembleHistory([farm('c1', 'custom_fields', '{}', '{"irrigation":"Sim"}')], {
      ...options,
      registry: feminine,
    });

    expect(entry?.title).toBe('Irrigação alterada');
  });

  it('jsonb expandido na ordem do campo dentro do registro', () => {
    const [entry] = assembleFarm([
      farm('c1', 'notes', null, 'ok'),
      farm('c1', 'custom_fields', null, '{"pivots":1}'),
      farm('c1', 'name', 'A', 'B'),
    ]);

    expect(entry?.changes.map((change) => change.field)).toEqual(['Nome', 'Pivôs', 'Observações']);
  });

  it('jsonb sem chave alterada não conta: save só com ele some', () => {
    expect(assembleFarm([farm('c1', 'custom_fields', '{"pivots":1}', '{ "pivots": 1 }')])).toEqual([]);
  });

  it('referencesToResolve junta os ids de referência do registro e dos filhos, por tabela e coluna de nome', () => {
    const own = child('farm_brokers', '0190a000-0000-7000-8000-00000000b001');
    const wanted = referencesToResolve(
      [
        farm('c1', 'status_id', STATUS_OLD, STATUS_NEW),
        farm('c1', 'name', 'A', 'B'),
        own('c1', 'farm_id', null, FARM_ID),
        own('c1', 'user_id', COLLEAGUE_ID, AUTHOR_ID),
      ],
      options,
    );

    expect(wanted).toEqual(
      new Map([
        [
          referenceKey({ table: 'farm_statuses', nameColumn: 'name' }),
          { table: 'farm_statuses', nameColumn: 'name', ids: new Set([STATUS_OLD, STATUS_NEW]) },
        ],
        [
          referenceKey({ table: 'users', nameColumn: 'name' }),
          { table: 'users', nameColumn: 'name', ids: new Set([COLLEAGUE_ID, AUTHOR_ID]) },
        ],
      ]),
    );
  });
});

describe('referência a município', () => {
  const registry = {
    farms: {
      label: 'Fazenda',
      gender: 'f',
      fields: {
        ...RECORD_COLUMNS,
        municipality_id: { type: 'reference', label: 'Município', references: municipalityReference },
      },
    },
  } satisfies Record<string, EntityMeta>;
  const FARM_ID = '0190a000-0000-7000-8000-00000000f001';
  const IBGE_OLD = '5218805';
  const IBGE_NEW = '5203203';

  it('o resolvedor lê nome e UF e devolve o rótulo com UF', () => {
    expect(referenceColumns(municipalityReference)).toEqual(['name', 'uf']);
    expect(referenceName(municipalityReference, { name: 'Bom Jesus', uf: 'GO' })).toBe('Bom Jesus — GO');
  });

  it('referência só com a coluna de nome segue pelo nome', () => {
    const users = { table: 'users', nameColumn: 'name' };
    expect(referenceColumns(users)).toEqual(['name']);
    expect(referenceName(users, { name: 'Ana' })).toBe('Ana');
  });

  it('o histórico exibe "Município: Bom Jesus — GO", nunca o nome sozinho', () => {
    const [entry] = assembleHistory([row('c1', 'municipality_id', IBGE_OLD, IBGE_NEW, { entity: 'farms', entityId: FARM_ID })], {
      entity: 'farms',
      entityId: FARM_ID,
      registry,
      authors: new Map(),
      references: new Map([
        [
          referenceKey(municipalityReference),
          new Map([
            [IBGE_OLD, referenceName(municipalityReference, { name: 'Rio Verde', uf: 'GO' })],
            [IBGE_NEW, referenceName(municipalityReference, { name: 'Bom Jesus', uf: 'GO' })],
          ]),
        ],
      ]),
      reader: {} as EffectiveAccess,
    });
    expect(entry?.changes).toEqual([{ field: 'Município', from: 'Rio Verde — GO', to: 'Bom Jesus — GO' }]);
  });

  describe('filho por referência e marca de principal', () => {
    const OWNER_A = '0190a000-0000-7000-8000-0000000000b1';
    const OWNER_B = '0190a000-0000-7000-8000-0000000000b2';
    const CONTACT_A = '0190a000-0000-7000-8000-0000000000c1';
    const CONTACT_B = '0190a000-0000-7000-8000-0000000000c2';
    const ownersRegistry = {
      farms: { label: 'Fazenda', gender: 'f', fields: { ...RECORD_COLUMNS } },
      farm_owners: {
        label: 'Proprietário',
        gender: 'm',
        fields: {
          ...RECORD_COLUMNS,
          farm_id: HIDDEN,
          contact_id: { type: 'reference', label: 'Proprietário', references: { table: 'contacts', nameColumn: 'name' } },
          is_primary: { type: 'boolean', label: 'Proprietário principal' },
        },
      },
    } satisfies Record<string, EntityMeta>;
    const ownersOptions: AssembleOptions = {
      ...base,
      entity: 'farms',
      entityId: FARM_ID,
      registry: ownersRegistry,
      children: [
        {
          entity: 'farm_owners',
          parentColumn: 'farm_id',
          nameColumn: 'contact_id',
          primaryFlag: { column: 'is_primary', label: 'Proprietário principal' },
        },
      ],
      references: new Map([
        [
          referenceKey({ table: 'contacts', nameColumn: 'name' }),
          new Map([
            [CONTACT_A, 'João'],
            [CONTACT_B, 'Maria'],
          ]),
        ],
      ]),
    };
    const owner = (entityId: string) => (changeId: string, field: string, oldValue: string | null, newValue: string | null) =>
      row(changeId, field, oldValue, newValue, { entity: 'farm_owners', entityId });
    const ownerA = owner(OWNER_A);
    const ownerB = owner(OWNER_B);

    it('nomeia o filho por referência ("Proprietário adicionado: Maria")', () => {
      const [entry] = assembleHistory(
        [
          ownerB('c1', 'id', null, OWNER_B),
          ownerB('c1', 'farm_id', null, FARM_ID),
          ownerB('c1', 'contact_id', null, CONTACT_B),
          ownerB('c1', 'is_primary', null, 'false'),
        ],
        ownersOptions,
      );

      expect(entry?.children.map((c) => c.title)).toEqual(['Proprietário adicionado: Maria']);
      expect(entry?.children[0]?.changes.map((c) => c.field)).toEqual(['Proprietário']);
    });

    it('troca de principal vira "Proprietário principal: João → Maria", sem linha dos filhos', () => {
      const [entry] = assembleHistory(
        [
          ownerA('c1', 'id', null, OWNER_A),
          ownerA('c1', 'farm_id', null, FARM_ID),
          ownerA('c1', 'contact_id', null, CONTACT_A),
          ownerA('c1', 'is_primary', null, 'true'),
          ownerB('c1', 'id', null, OWNER_B),
          ownerB('c1', 'farm_id', null, FARM_ID),
          ownerB('c1', 'contact_id', null, CONTACT_B),
          ownerB('c1', 'is_primary', null, 'false'),
          ownerA('c2', 'is_primary', 'true', 'false'),
          ownerB('c2', 'is_primary', 'false', 'true'),
        ],
        ownersOptions,
      );

      expect(entry).toMatchObject({
        title: 'Proprietário principal alterado',
        changes: [{ field: 'Proprietário principal', from: 'João', to: 'Maria' }],
        children: [],
      });
    });
  });
});

describe('qualifier do filho (cadeia de indicação)', () => {
  const CONTACT_ID = '0190a000-0000-7000-8000-0000000000c1';
  const LINK_A = '0190a000-0000-7000-8000-00000000e001';
  const LINK_B = '0190a000-0000-7000-8000-00000000e002';
  const JOAO = '0190a000-0000-7000-8000-0000000000a1';
  const SEBASTIAO = '0190a000-0000-7000-8000-0000000000a2';

  const registry = {
    contacts: { label: 'Contato', gender: 'm', fields: { ...RECORD_COLUMNS, name: { type: 'text', label: 'Nome' } } },
    referral_links: {
      label: 'Indicador',
      gender: 'm',
      fields: {
        ...RECORD_COLUMNS,
        subject_contact_id: HIDDEN,
        referrer_contact_id: {
          type: 'reference',
          label: 'Corretor externo',
          references: { table: 'contacts', nameColumn: 'name' },
        },
        position: { type: 'number', label: 'Posição', gender: 'f' },
      },
    },
  } satisfies Record<string, EntityMeta>;

  const declaration: HistoryChildDeclaration = {
    entity: 'referral_links',
    parentColumn: 'subject_contact_id',
    nameColumn: 'referrer_contact_id',
    qualifier: { column: 'position', kinds: ['created'], format: (value) => `posição ${value}` },
  };
  const link = (entityId: string) => (changeId: string, field: string, oldValue: string | null, newValue: string | null) =>
    row(changeId, field, oldValue, newValue, { entity: 'referral_links', entityId });
  const a = link(LINK_A);
  const b = link(LINK_B);
  const contact = (changeId: string, field: string, oldValue: string | null, newValue: string | null) =>
    row(changeId, field, oldValue, newValue, { entity: 'contacts', entityId: CONTACT_ID });

  const assemble = (rows: AuditRow[]) =>
    assembleHistory(rows, {
      ...base,
      entity: 'contacts',
      entityId: CONTACT_ID,
      registry,
      children: [declaration],
      references: new Map([
        [
          referenceKey({ table: 'contacts', nameColumn: 'name' }),
          new Map([
            [JOAO, 'João'],
            [SEBASTIAO, 'Sebastião'],
          ]),
        ],
      ]),
    });

  it('só o cadastro leva "(posição N)"; alterado e removido ficam sem', () => {
    const rows = [
      contact('c1', 'id', null, CONTACT_ID),
      a('c1', 'id', null, LINK_A),
      a('c1', 'subject_contact_id', null, CONTACT_ID),
      a('c1', 'referrer_contact_id', null, JOAO),
      a('c1', 'position', null, '1'),
      b('c1', 'id', null, LINK_B),
      b('c1', 'subject_contact_id', null, CONTACT_ID),
      b('c1', 'referrer_contact_id', null, SEBASTIAO),
      b('c1', 'position', null, '2'),
      // Inversão: os dois mudam só a posição.
      a('c2', 'position', '1', '2'),
      b('c2', 'position', '2', '1'),
      // Remoção do Sebastião.
      b('c3', 'id', LINK_B, null),
      b('c3', 'subject_contact_id', CONTACT_ID, null),
      b('c3', 'referrer_contact_id', SEBASTIAO, null),
      b('c3', 'position', '1', null),
    ];
    const byChange = Object.fromEntries(assemble(rows).map((entry) => [entry.changeId, entry]));

    expect(byChange['c1']?.children.map((child) => child.title)).toEqual([
      'Indicador adicionado: João (posição 1)',
      'Indicador adicionado: Sebastião (posição 2)',
    ]);
    expect(byChange['c2']?.children).toEqual([
      { title: 'Indicador alterado: João', changes: [{ field: 'Posição', from: '1', to: '2' }] },
      { title: 'Indicador alterado: Sebastião', changes: [{ field: 'Posição', from: '2', to: '1' }] },
    ]);
    expect(byChange['c3']?.children[0]?.title).toBe('Indicador removido: Sebastião');
  });
});

describe('verbo e qualifier por referência do filho (documento da fazenda)', () => {
  const FARM_ID = '0190a000-0000-7000-8000-0000000000f1';
  const DOC_ID = '0190a000-0000-7000-8000-00000000d001';
  const CATEGORY = '0190a000-0000-7000-8000-00000000ca01';

  const registry = {
    farms: { label: 'Fazenda', gender: 'f', fields: { ...RECORD_COLUMNS, name: { type: 'text', label: 'Nome' } } },
    farm_documents: {
      label: 'Documento',
      gender: 'm',
      fields: {
        ...RECORD_COLUMNS,
        farm_id: HIDDEN,
        filename: { type: 'text', label: 'Nome' },
        document_category_id: {
          type: 'reference',
          label: 'Categoria',
          gender: 'f',
          references: { table: 'document_categories', nameColumn: 'name' },
        },
      },
    },
  } satisfies Record<string, EntityMeta>;

  const declaration: HistoryChildDeclaration = {
    entity: 'farm_documents',
    parentColumn: 'farm_id',
    nameColumn: 'filename',
    verbs: { created: 'anexado' },
    qualifier: { column: 'document_category_id', kinds: ['created'], format: (name) => name },
  };
  const doc = (field: string, oldValue: string | null, newValue: string | null) =>
    row('c1', field, oldValue, newValue, { entity: 'farm_documents', entityId: DOC_ID });

  const assemble = (rows: AuditRow[]) =>
    assembleHistory(rows, {
      ...base,
      entity: 'farms',
      entityId: FARM_ID,
      registry,
      children: [declaration],
      references: new Map([
        [referenceKey({ table: 'document_categories', nameColumn: 'name' }), new Map([[CATEGORY, 'Matrículas']])],
      ]),
    });

  it('o cadastro vira "Documento anexado: nome (categoria)" e a entrada só com ele, "Documento anexado"', () => {
    const [entry] = assemble([
      doc('id', null, DOC_ID),
      doc('farm_id', null, FARM_ID),
      doc('filename', null, 'Matrícula 123.pdf'),
      doc('document_category_id', null, CATEGORY),
    ]);
    expect(entry?.title).toBe('Documento anexado');
    expect(entry?.children[0]?.title).toBe('Documento anexado: Matrícula 123.pdf (Matrículas)');
  });
});

describe('galeria da fazenda como filho (verbos no feminino, ordem oculta)', () => {
  const FARM_ID = '0190a000-0000-7000-8000-0000000000f1';
  const GALLERY_ID = '0190a000-0000-7000-8000-00000000a001';

  const registry = {
    farms: { label: 'Fazenda', gender: 'f', fields: { ...RECORD_COLUMNS, name: { type: 'text', label: 'Nome' } } },
    farm_galleries: {
      label: 'Galeria',
      gender: 'f',
      fields: {
        ...RECORD_COLUMNS,
        tenant_id: HIDDEN,
        farm_id: HIDDEN,
        name: { type: 'text', label: 'Nome' },
        display_order: HIDDEN,
      },
    },
  } satisfies Record<string, EntityMeta>;

  const declaration: HistoryChildDeclaration = {
    entity: 'farm_galleries',
    parentColumn: 'farm_id',
    nameColumn: 'name',
    verbs: { created: 'criado', updated: 'renomeado', deleted: 'apagado' },
  };
  const gallery = (changeId: string, field: string, oldValue: string | null, newValue: string | null) =>
    row(changeId, field, oldValue, newValue, { entity: 'farm_galleries', entityId: GALLERY_ID });

  const assemble = (rows: AuditRow[]) =>
    assembleHistory(rows, { ...base, entity: 'farms', entityId: FARM_ID, registry, children: [declaration] });

  it('criar: "Galeria criada: Sede"', () => {
    const [entry] = assemble([
      gallery('c1', 'id', null, GALLERY_ID),
      gallery('c1', 'farm_id', null, FARM_ID),
      gallery('c1', 'name', null, 'Sede'),
      gallery('c1', 'display_order', null, '0'),
    ]);
    expect(entry?.children[0]?.title).toBe('Galeria criada: Sede');
  });

  it('renomear: "Galeria renomeada" com "Nome: Sede → Casa sede"', () => {
    const [entry] = assemble([gallery('c2', 'farm_id', FARM_ID, FARM_ID), gallery('c2', 'name', 'Sede', 'Casa sede')]);
    expect(entry?.title).toBe('Galeria renomeada');
    expect(entry?.children[0]).toMatchObject({
      title: 'Galeria renomeada: Casa sede',
      changes: [{ field: 'Nome', from: 'Sede', to: 'Casa sede' }],
    });
  });

  it('apagar: "Galeria apagada: Sede"', () => {
    const [entry] = assemble([
      gallery('c3', 'id', GALLERY_ID, null),
      gallery('c3', 'farm_id', FARM_ID, null),
      gallery('c3', 'name', 'Sede', null),
      gallery('c3', 'display_order', '1', null),
    ]);
    expect(entry?.children[0]?.title).toBe('Galeria apagada: Sede');
  });

  it('um save só com a ordem das galerias não vira entrada', () => {
    const entries = assemble([gallery('c4', 'farm_id', FARM_ID, FARM_ID), gallery('c4', 'display_order', '0', '2')]);
    expect(entries).toEqual([]);
  });
});

describe('foto da fazenda como filho (galeria no título, nome da galeria apagada)', () => {
  const FARM_ID = '0190a000-0000-7000-8000-0000000000f1';
  const GALLERY_ID = '0190a000-0000-7000-8000-00000000a001';
  const PHOTO_ID = '0190a000-0000-7000-8000-00000000b001';

  const registry = {
    farms: { label: 'Fazenda', gender: 'f', fields: { ...RECORD_COLUMNS, name: { type: 'text', label: 'Nome' } } },
    farm_galleries: {
      label: 'Galeria',
      gender: 'f',
      fields: { ...RECORD_COLUMNS, farm_id: HIDDEN, name: { type: 'text', label: 'Nome' }, display_order: HIDDEN },
    },
    farm_media: {
      label: 'Foto',
      gender: 'f',
      fields: {
        ...RECORD_COLUMNS,
        farm_id: HIDDEN,
        gallery_id: {
          type: 'reference',
          label: 'Galeria',
          gender: 'f',
          references: { table: 'farm_galleries', nameColumn: 'name' },
        },
        filename: HIDDEN,
        display_order: HIDDEN,
      },
    },
  } satisfies Record<string, EntityMeta>;

  const children: HistoryChildDeclaration[] = [
    { entity: 'farm_galleries', parentColumn: 'farm_id', nameColumn: 'name', verbs: { created: 'criado', updated: 'renomeado', deleted: 'apagado' } },
    {
      entity: 'farm_galleries',
      parentColumn: 'farm_id',
      nameColumn: 'name',
      verbs: { created: 'criado', updated: 'renomeado', deleted: 'apagado' },
    },
    {
      entity: 'farm_media',
      parentColumn: 'farm_id',
      nameColumn: 'filename',
      qualifier: {
        column: 'gallery_id',
        kinds: ['created', 'deleted'],
        format: (name) => name,
        placement: 'prefix',
        prepositions: { created: 'em', deleted: 'de' },
      },
    },
  ];
  const assemble = (rows: AuditRow[], names: [string, string][] = []) =>
    assembleHistory(rows, {
      ...base,
      entity: 'farms',
      entityId: FARM_ID,
      registry,
      children,
      references: new Map([[referenceKey({ table: 'farm_galleries', nameColumn: 'name' }), new Map(names)]]),
    });
  const gallery = (changeId: string, field: string, oldValue: string | null, newValue: string | null) =>
    row(changeId, field, oldValue, newValue, { entity: 'farm_galleries', entityId: GALLERY_ID });
  const photo = (changeId: string, field: string, oldValue: string | null, newValue: string | null) =>
    row(changeId, field, oldValue, newValue, { entity: 'farm_media', entityId: PHOTO_ID });

  const created = [
    photo('c2', 'id', null, PHOTO_ID),
    photo('c2', 'farm_id', null, FARM_ID),
    photo('c2', 'gallery_id', null, GALLERY_ID),
    photo('c2', 'filename', null, 'IMG_4821.jpg'),
    photo('c2', 'display_order', null, '0'),
  ];

  it('foto adicionada leva o nome da galeria antes do nome do arquivo', () => {
    const [entry] = assemble(created, [[GALLERY_ID, 'Sede']]);
    expect(entry?.children[0]?.title).toBe('Foto adicionada em Sede: IMG_4821.jpg');
  });

  it('galeria apagada: usa o último nome registrado dela, nunca o id nem "(registro excluído)"', () => {
    const rows = [
      gallery('c1', 'id', null, GALLERY_ID),
      gallery('c1', 'farm_id', null, FARM_ID),
      gallery('c1', 'name', null, 'Sede'),
      ...created,
      gallery('c3', 'name', 'Sede', 'Casa sede'),
      photo('c4', 'id', PHOTO_ID, null),
      photo('c4', 'farm_id', FARM_ID, null),
      photo('c4', 'gallery_id', GALLERY_ID, null),
      photo('c4', 'filename', 'IMG_4821.jpg', null),
      gallery('c4', 'id', GALLERY_ID, null),
      gallery('c4', 'farm_id', FARM_ID, null),
      gallery('c4', 'name', 'Casa sede', null),
    ];
    const byChange = Object.fromEntries(assemble(rows).map((entry) => [entry.changeId, entry]));
    expect(byChange['c2']?.children[0]?.title).toBe('Foto adicionada em Casa sede: IMG_4821.jpg');
    expect(byChange['c4']?.children.map((child) => child.title)).toEqual(
      expect.arrayContaining(['Foto removida de Casa sede: IMG_4821.jpg', 'Galeria apagada: Casa sede']),
    );
  });

  it('reordenar (só coluna oculta) não gera entrada', () => {
    expect(assemble([photo('c5', 'display_order', '0', '1')])).toEqual([]);
  });
});

describe('foto da fazenda: legenda e capa (título pelo campo alterado, coluna oculta sem entrada)', () => {
  const FARM_ID = '0190a000-0000-7000-8000-0000000000f1';
  const PHOTO_ID = '0190a000-0000-7000-8000-00000000b001';

  const registry = {
    farms: { label: 'Fazenda', gender: 'f', fields: { ...RECORD_COLUMNS, name: { type: 'text', label: 'Nome' } } },
    farm_media: {
      label: 'Foto',
      gender: 'f',
      fields: {
        ...RECORD_COLUMNS,
        farm_id: HIDDEN,
        filename: HIDDEN,
        caption: { type: 'text', label: 'Legenda', gender: 'f' },
        is_cover: HIDDEN,
        display_order: HIDDEN,
      },
    },
  } satisfies Record<string, EntityMeta>;

  const children: HistoryChildDeclaration[] = [
    { entity: 'farm_media', parentColumn: 'farm_id', nameColumn: 'filename', titleFromChangedField: true },
  ];
  const assemble = (rows: AuditRow[], declarations = children) =>
    assembleHistory(rows, {
      ...base,
      entity: 'farms',
      entityId: FARM_ID,
      registry,
      children: declarations,
      references: new Map(),
    });
  const photo = (changeId: string, field: string, oldValue: string | null, newValue: string | null) =>
    row(changeId, field, oldValue, newValue, { entity: 'farm_media', entityId: PHOTO_ID });
  // O estado da foto vem das linhas de criação: `farm_id` e `filename` a ligam à fazenda.
  const created = [
    photo('c1', 'id', null, PHOTO_ID),
    photo('c1', 'farm_id', null, FARM_ID),
    photo('c1', 'filename', null, 'IMG_4821.jpg'),
  ];

  it('só a legenda mudou: o título do filho e o da entrada são "Legenda alterada", no feminino', () => {
    const [entry] = assemble([...created, photo('c2', 'caption', null, 'Curral')]).filter((item) => item.changeId === 'c2');
    expect(entry?.title).toBe('Legenda alterada');
    expect(entry?.children[0]?.title).toBe('Legenda alterada: IMG_4821.jpg');
    expect(entry?.children[0]?.changes).toEqual([{ field: 'Legenda', from: null, to: 'Curral' }]);
  });

  it('sem `titleFromChangedField`, o título continua o do filho ("Foto alterada")', () => {
    const plain = [{ entity: 'farm_media', parentColumn: 'farm_id', nameColumn: 'filename' }];
    const entry = assemble([...created, photo('c2', 'caption', null, 'Curral')], plain).find((item) => item.changeId === 'c2');
    expect(entry?.children[0]?.title).toBe('Foto alterada: IMG_4821.jpg');
  });

  it('trocar a capa (só `is_cover`, oculto) não gera entrada', () => {
    const entries = assemble([...created, photo('c3', 'is_cover', 'false', 'true'), photo('c4', 'is_cover', 'true', 'false')]);
    expect(entries.map((entry) => entry.changeId)).toEqual(['c1']);
  });
});

describe('foto da fazenda: várias fotos do mesmo save numa linha (collapse)', () => {
  const FARM_ID = '0190a000-0000-7000-8000-0000000000f1';
  const SEDE = '0190a000-0000-7000-8000-00000000a001';
  const REPRESA = '0190a000-0000-7000-8000-00000000a002';

  const registry = {
    farms: { label: 'Fazenda', gender: 'f', fields: { ...RECORD_COLUMNS, name: { type: 'text', label: 'Nome' } } },
    farm_galleries: {
      label: 'Galeria',
      gender: 'f',
      fields: { ...RECORD_COLUMNS, farm_id: HIDDEN, name: { type: 'text', label: 'Nome' } },
    },
    farm_media: {
      label: 'Foto',
      plural: 'fotos',
      gender: 'f',
      fields: {
        ...RECORD_COLUMNS,
        farm_id: HIDDEN,
        gallery_id: {
          type: 'reference',
          label: 'Galeria',
          gender: 'f',
          references: { table: 'farm_galleries', nameColumn: 'name' },
        },
        filename: HIDDEN,
      },
    },
  } satisfies Record<string, EntityMeta>;

  const children: HistoryChildDeclaration[] = [
    {
      entity: 'farm_media',
      parentColumn: 'farm_id',
      nameColumn: 'filename',
      collapse: { by: 'gallery_id' },
      qualifier: {
        column: 'gallery_id',
        kinds: ['created', 'deleted'],
        format: (name) => name,
        placement: 'prefix',
        prepositions: { created: 'em', deleted: 'de' },
      },
    },
  ];
  const assemble = (rows: AuditRow[], declared = children) =>
    assembleHistory(rows, {
      ...base,
      entity: 'farms',
      entityId: FARM_ID,
      registry,
      children: declared,
      references: new Map([
        [
          referenceKey({ table: 'farm_galleries', nameColumn: 'name' }),
          new Map([
            [SEDE, 'Sede'],
            [REPRESA, 'Represa'],
          ]),
        ],
      ]),
    });

  /** Uma foto criada (ou apagada) no save `changeId`. */
  const photo = (changeId: string, index: number, galleryId: string, deleted = false, at = AT) => {
    const id = `0190a000-0000-7000-8000-0000000c${String(index).padStart(4, '0')}`;
    const make = (field: string, value: string) =>
      row(changeId, field, deleted ? value : null, deleted ? null : value, { entity: 'farm_media', entityId: id, createdAt: at });
    return [make('id', id), make('farm_id', FARM_ID), make('gallery_id', galleryId), make('filename', `IMG_${index}.jpg`)];
  };

  it('três fotos adicionadas na mesma galeria: uma linha, e o título da entrada é o dela', () => {
    const [entry, ...rest] = assemble([...photo('c1', 1, SEDE), ...photo('c1', 2, SEDE), ...photo('c1', 3, SEDE)]);
    expect(rest).toEqual([]);
    expect(entry?.title).toBe('3 fotos adicionadas em Sede');
    expect(entry?.children).toEqual([{ title: '3 fotos adicionadas em Sede', changes: [] }]);
  });

  it('uma foto só fica no singular, com o nome do arquivo', () => {
    const [entry] = assemble(photo('c1', 1, SEDE));
    expect(entry?.title).toBe('Foto adicionada');
    expect(entry?.children[0]?.title).toBe('Foto adicionada em Sede: IMG_1.jpg');
  });

  it('galerias diferentes no mesmo save não se misturam', () => {
    const [entry] = assemble([...photo('c1', 1, SEDE), ...photo('c1', 2, SEDE), ...photo('c1', 3, REPRESA)]);
    expect(entry?.children.map((child) => child.title)).toEqual([
      '2 fotos adicionadas em Sede',
      'Foto adicionada em Represa: IMG_3.jpg',
    ]);
    expect(entry?.title).toBe('2 alterações');
  });

  it('fotos removidas: "2 fotos removidas de Sede"; adicionadas e removidas não se misturam', () => {
    const [entry] = assemble([...photo('c1', 1, SEDE, true), ...photo('c1', 2, SEDE, true), ...photo('c1', 3, SEDE)]);
    expect(entry?.children.map((child) => child.title)).toEqual([
      '2 fotos removidas de Sede',
      'Foto adicionada em Sede: IMG_3.jpg',
    ]);
  });

  it('saves diferentes não se juntam', () => {
    const entries = assemble([...photo('c1', 1, SEDE), ...photo('c2', 2, SEDE)]);
    expect(entries.map((entry) => entry.title)).toEqual(['Foto adicionada', 'Foto adicionada']);
  });

  it('o grupo retomado depois de uma pausa é datado pela foto mais recente', () => {
    const later = new Date('2026-07-24T18:45:00.000Z');
    const [entry] = assemble([...photo('c1', 1, SEDE), ...photo('c1', 2, SEDE, false, later)]);
    expect(entry?.at).toBe(later.toISOString());
  });

  describe('mover (a foto muda de galeria)', () => {
    const moved = { ...children[0]!, collapse: { by: 'gallery_id', moved: true } } satisfies HistoryChildDeclaration;
    const assembleMoves = (rows: AuditRow[]) => assemble(rows, [moved]);
    /** A foto criada na galeria de origem (save c0) e movida no save `changeId`. */
    const move = (changeId: string, index: number, from: string, to: string, extra: AuditRow[] = []) => {
      const id = `0190a000-0000-7000-8000-0000000c${String(index).padStart(4, '0')}`;
      return [
        row(changeId, 'gallery_id', from, to, { entity: 'farm_media', entityId: id }),
        row(changeId, 'display_order', '0', '5', { entity: 'farm_media', entityId: id }),
        ...extra,
      ];
    };
    const created = (index: number, galleryId: string) => photo('c0', index, galleryId);

    it('várias fotos de uma origem para um destino: uma linha, e o título da entrada é a dela', () => {
      const [entry] = assembleMoves([
        ...created(1, SEDE),
        ...created(2, SEDE),
        ...created(3, SEDE),
        ...move('c1', 1, SEDE, REPRESA),
        ...move('c1', 2, SEDE, REPRESA),
        ...move('c1', 3, SEDE, REPRESA),
      ]);
      expect(entry?.title).toBe('3 fotos movidas de Sede para Represa');
      expect(entry?.children).toEqual([{ title: '3 fotos movidas de Sede para Represa', changes: [] }]);
    });

    it('uma foto só fica no singular, com o nome do arquivo e sem a mudança "Galeria" repetida', () => {
      const [entry] = assembleMoves([...created(1, SEDE), ...move('c1', 1, SEDE, REPRESA)]);
      expect(entry?.title).toBe('Foto movida');
      expect(entry?.children).toEqual([{ title: 'Foto movida de Sede para Represa: IMG_1.jpg', changes: [] }]);
    });

    it('origens e destinos diferentes no mesmo save não se misturam', () => {
      const [entry] = assembleMoves([
        ...created(1, SEDE),
        ...created(2, SEDE),
        ...created(3, REPRESA),
        ...move('c1', 1, SEDE, REPRESA),
        ...move('c1', 2, SEDE, REPRESA),
        ...move('c1', 3, REPRESA, SEDE),
      ]);
      expect(entry?.children.map((child) => child.title)).toEqual([
        '2 fotos movidas de Sede para Represa',
        'Foto movida de Represa para Sede: IMG_3.jpg',
      ]);
    });

    it('mover não se mistura com adicionar nem com remover', () => {
      const [entry] = assembleMoves([
        ...created(1, SEDE),
        ...move('c1', 1, SEDE, REPRESA),
        ...photo('c1', 2, REPRESA),
        ...photo('c1', 3, REPRESA, true),
      ]);
      expect(entry?.children.map((child) => child.title).sort()).toEqual([
        'Foto adicionada em Represa: IMG_2.jpg',
        'Foto movida de Sede para Represa: IMG_1.jpg',
        'Foto removida de Represa: IMG_3.jpg',
      ]);
    });

    it('a galeria de origem já apagada sai pelo último nome da auditoria, nunca pelo id', () => {
      const gone = '0190a000-0000-7000-8000-00000000a003';
      const galleryRow = (changeId: string, field: string, from: string | null, to: string | null) =>
        row(changeId, field, from, to, { entity: 'farm_galleries', entityId: gone });
      const [entry] = assembleHistory(
        [
          ...created(1, gone),
          galleryRow('c0', 'id', null, gone),
          galleryRow('c0', 'farm_id', null, FARM_ID),
          galleryRow('c0', 'name', null, 'Antiga'),
          ...move('c1', 1, gone, REPRESA),
        ],
        {
          ...base,
          entity: 'farms',
          entityId: FARM_ID,
          registry,
          children: [moved, { entity: 'farm_galleries', parentColumn: 'farm_id', nameColumn: 'name' }],
          references: new Map([[referenceKey({ table: 'farm_galleries', nameColumn: 'name' }), new Map([[REPRESA, 'Represa']])]]),
        },
      );
      expect(entry?.children[0]?.title).toBe('Foto movida de Antiga para Represa: IMG_1.jpg');
    });

    it('legenda e galeria no mesmo save: a foto é "movida" e a legenda segue como mudança', () => {
      const withCaption = {
        ...registry,
        farm_media: {
          ...registry.farm_media,
          fields: { ...registry.farm_media.fields, caption: { type: 'text' as const, label: 'Legenda', gender: 'f' as const } },
        },
      } satisfies Record<string, EntityMeta>;
      const id = '0190a000-0000-7000-8000-0000000c0001';
      const [entry] = assembleHistory(
        [
          ...created(1, SEDE),
          ...move('c1', 1, SEDE, REPRESA, [row('c1', 'caption', null, 'Pôr do sol', { entity: 'farm_media', entityId: id })]),
        ],
        {
          ...base,
          entity: 'farms',
          entityId: FARM_ID,
          registry: withCaption,
          children: [moved],
          references: new Map([
            [
              referenceKey({ table: 'farm_galleries', nameColumn: 'name' }),
              new Map([
                [SEDE, 'Sede'],
                [REPRESA, 'Represa'],
              ]),
            ],
          ]),
        },
      );
      expect(entry?.children).toEqual([
        { title: 'Foto movida de Sede para Represa: IMG_1.jpg', changes: [{ field: 'Legenda', from: null, to: 'Pôr do sol' }] },
      ]);
    });

    it('sem `moved` na declaração, a troca de galeria segue como alteração de campo', () => {
      const [entry] = assemble([...created(1, SEDE), ...move('c1', 1, SEDE, REPRESA)]);
      expect(entry?.children[0]?.changes).toEqual([{ field: 'Galeria', from: 'Sede', to: 'Represa' }]);
    });
  });

  it('sem `collapse` na declaração (ou sem plural), cada foto segue na sua linha', () => {
    const { collapse: _collapse, ...plain } = children[0]!;
    const [entry] = assemble([...photo('c1', 1, SEDE), ...photo('c1', 2, SEDE)], [plain]);
    expect(entry?.children).toHaveLength(2);
  });
});
