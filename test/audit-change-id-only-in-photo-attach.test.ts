// O `change_id` do `auditedWrites` é gerado por ele, um por envio. Só o anexar de foto o recebe de
// fora (o lote de envio, `docs/specs/fase-1-fazendas-galerias.md`): qualquer outra chamada com o
// terceiro argumento deixaria o chamador juntar escritas numa entrada de histórico que não é delas.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const API_SRC = join(rootDir, 'apps/api/src');
const ALLOWED_FILE = 'apps/api/src/modules/farms/photos.ts';
const CODE_FILE = /\.[cm]?[jt]sx?$/;

function listCodeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const path = join(dir, item.name);
    if (item.isDirectory()) return item.name === 'node_modules' ? [] : listCodeFiles(path);
    return CODE_FILE.test(item.name) ? [path] : [];
  });
}

const withoutComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

/** Os argumentos de cada chamada `auditedWrites(...)`, em qualquer número de linhas, pelo balanço dos parênteses. */
export function auditedWritesCalls(source: string): string[][] {
  const calls: string[][] = [];
  for (const match of source.matchAll(/\bauditedWrites\s*\(/g)) {
    let depth = 1;
    let current = '';
    const args: string[] = [];
    for (let index = match.index + match[0].length; index < source.length && depth > 0; index++) {
      const char = source[index]!;
      if ('([{'.includes(char)) depth++;
      if (')]}'.includes(char)) depth--;
      if (depth === 0) break;
      if (char === ',' && depth === 1) {
        args.push(current.trim());
        current = '';
      } else current += char;
    }
    if (current.trim() !== '') args.push(current.trim());
    calls.push(args);
  }
  return calls;
}

describe('auditedWrites com `changeId` de fora', () => {
  it('reconhece chamadas em várias linhas e conta só os argumentos de cima', () => {
    const source = 'auditedWrites(tx, actor); auditedWrites(\n tx,\n actor,\n cond ? undefined : { changeId: f(a, b) },\n)';
    expect(auditedWritesCalls(source).map((args) => args.length)).toEqual([2, 3]);
  });

  it('só uma chamada em `apps/api/src` passa o terceiro argumento: a do anexar de foto', () => {
    const withThird = listCodeFiles(API_SRC).flatMap((path) =>
      auditedWritesCalls(withoutComments(readFileSync(path, 'utf8')))
        .filter((args) => args.length > 2)
        .map(() => relative(rootDir, path)),
    );
    expect(withThird).toEqual([ALLOWED_FILE]);
  });

  it('a chamada permitida fica dentro de `attachFarmPhoto`', () => {
    const source = withoutComments(readFileSync(join(rootDir, ALLOWED_FILE), 'utf8'));
    const attach = source.slice(source.indexOf('export async function attachFarmPhoto'));
    const end = attach.indexOf('\nexport ', 1);
    const body = end === -1 ? attach : attach.slice(0, end);
    expect(auditedWritesCalls(body).filter((args) => args.length > 2)).toHaveLength(1);
  });
});
