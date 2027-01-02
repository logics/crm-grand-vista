// A lista de cotações com muitas praças: paginação em cada ordenação, busca pelo
// nome da praça e da cultura, e o número de consultas por página.
import { createDatabase, createPool, cropQuotes, crops, tradingPosts } from '@crm/db';
import { QUOTE_SORT_FIELDS, type Quote, type QuoteSortField } from '@crm/shared';
import { loadApiEnv } from '@crm/shared/env';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/app.js';
import { createAuth } from '../../../src/modules/auth/auth.js';
import { createMembership, createTenant, createUserWithPassword } from '../../support/fixtures.js';
import { loginAs } from '../../support/http.js';

const env = loadApiEnv();

const POSTS = 120;

const collator = new Intl.Collator('pt-BR');

describe('lista de cotações com cotações em 120 praças', () => {
  const pool = createPool(env.DATABASE_URL);
  const db = createDatabase(pool);
  const app = createApp({ auth: createAuth({ db, env }), db, env });

  let slug: string;
  let cookie: string;
  let allIds: string[];

  const page = async (query: string) => {
    const response = await app.request(`/e/${slug}/quotes?${query}`, { headers: { cookie } });
    expect(response.status).toBe(200);
    return (await response.json()) as { items: Quote[]; total: number };
  };

  /** Todas as páginas da consulta, na ordem em que vêm. */
  const everyPage = async (query: string) => {
    const items: Quote[] = [];
    for (let number = 1; ; number += 1) {
      const result = await page(`${query}&pageSize=50&page=${number}`);
      items.push(...result.items);
      if (items.length >= result.total || result.items.length === 0) return items;
    }
  };

  beforeAll(async () => {
    const tenant = await createTenant(db, 'cotacoes-muitas-pracas');
    slug = tenant.slug;
    const reader = await createUserWithPassword(db, 'Leitora');
    await createMembership(db, reader.id, tenant.id, { isDefault: true });
    cookie = await loginAs(app, reader);

    allIds = await db.withTenant(tenant.id, async (tx) => {
      // Acento e maiúscula nos nomes: a ordem é a do português, e a busca os ignora.
      const cropRows = await tx
        .insert(crops)
        .values(['Açafrão', 'Milho', 'Soja'].map((name) => ({ tenantId: tenant.id, name })))
        .returning();
      const postRows = await tx
        .insert(tradingPosts)
        .values(
          Array.from({ length: POSTS }, (_, index) => ({
            tenantId: tenant.id,
            name: `${['Águas Lindas', 'Alto Horizonte', 'Barreiras', 'sorriso'][index % 4]} ${String(index).padStart(3, '0')}`,
          })),
        )
        .returning();
      // Datas e preços se repetem de propósito: sem o desempate, as páginas trocariam linhas.
      const quotes = await tx
        .insert(cropQuotes)
        .values(
          postRows.map((post, index) => ({
            tenantId: tenant.id,
            cropId: cropRows[index % 3]!.id,
            tradingPostId: post.id,
            quoteDate: `2026-12-${String(1 + (index % 5)).padStart(2, '0')}`,
            pricePerBag: String(100 + (index % 7)),
          })),
        )
        .returning({ id: cropQuotes.id });
      return quotes.map((quote) => quote.id).sort();
    });
  });

  afterAll(() => pool.end());

  const COMPARE: Record<QuoteSortField, (left: Quote, right: Quote) => number> = {
    quoteDate: (left, right) => left.quoteDate.localeCompare(right.quoteDate),
    cropName: (left, right) => collator.compare(left.crop.name, right.crop.name),
    tradingPostName: (left, right) => collator.compare(left.tradingPost.name, right.tradingPost.name),
    pricePerBag: (left, right) => Number(left.pricePerBag) - Number(right.pricePerBag),
  };

  it.each(QUOTE_SORT_FIELDS.flatMap((field) => [field, `-${field}`]))(
    'percorre todas as páginas ordenando por %s, sem repetir nem omitir',
    async (sort) => {
      const items = await everyPage(`sort=${sort}`);
      const field = sort.replace('-', '') as QuoteSortField;
      const direction = sort.startsWith('-') ? -1 : 1;

      expect(items.map((item) => item.id).sort()).toEqual(allIds);
      expect(items).toEqual(
        [...items].sort((left, right) => direction * COMPARE[field](left, right) || left.id.localeCompare(right.id)),
      );
    },
  );

  it.each([
    ['o nome da praça', 'aguas lindas', 30],
    ['o nome da praça em maiúsculas', 'SORRISO', 30],
    ['o nome da cultura', 'acafrao', 40],
    ['um texto que não há', 'arroz', 0],
  ])('q acha por %s, sem diferenciar acento nem maiúsculas', async (_case, q, total) => {
    const result = await page(`q=${encodeURIComponent(q)}&pageSize=100`);

    expect(result.total).toBe(total);
    expect(result.items).toHaveLength(total);
  });

  it('q combina com os filtros, com o total certo', async () => {
    // "sorriso" são as praças 3, 7, 11…; em 01/12 caem as múltiplas de 5 entre elas: 15, 35, 55, 75, 95 e 115.
    const result = await page('q=sorriso&dateTo=2026-12-01');

    expect(result.total).toBe(6);
    expect(result.items.map((item) => item.tradingPost.name).sort()).toEqual(
      ['015', '035', '055', '075', '095', '115'].map((number) => `sorriso ${number}`),
    );
  });

  it('q combina com o filtro de cultura e o de praça, com o total certo', async () => {
    const first = await page('q=sorriso&pageSize=100');
    const { crop, tradingPost } = first.items[0]!;

    // as praças "sorriso" são 30, de três culturas: dez de cada
    const byCrop = await page(`q=sorriso&cropId=${crop.id}&pageSize=100`);
    expect(byCrop.total).toBe(10);
    expect(byCrop.items.every((item) => item.crop.id === crop.id && item.tradingPost.name.startsWith('sorriso'))).toBe(true);

    const byPost = await page(`q=sorriso&tradingPostId=${tradingPost.id}`);
    expect(byPost.total).toBe(1);
    expect(byPost.items[0]?.tradingPost.id).toBe(tradingPost.id);
  });

  it('o número de consultas não cresce com o número de linhas da página', async () => {
    const queries = vi.spyOn(pg.Client.prototype, 'query');
    const countFor = async (pageSize: number) => {
      queries.mockClear();
      expect((await page(`pageSize=${pageSize}`)).items).toHaveLength(pageSize);
      return queries.mock.calls.length;
    };

    const small = await countFor(25);
    const large = await countFor(100);
    queries.mockRestore();

    expect(small).toBeGreaterThan(0);
    expect(large).toBe(small);
  });
});
