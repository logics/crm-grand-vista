import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from '@tailwindcss/node';
import { beforeAll, describe, expect, it } from 'vitest';

// O tema padrão do Tailwind não é importado (`@crm/ui/styles.css`): classe fora
// dos tokens (`w-16`, `min-w-44`, `max-w-96`) não gera CSS e falha em silêncio,
// com o elemento sem a medida. O `packages/ui` verifica isso renderizando as
// stories; aqui a verificação é estática: todo candidato a utilitário de medida,
// espaçamento, cor ou tipo escrito no código da aplicação tem de gerar regra.

const appDir = `${dirname(fileURLToPath(import.meta.url))}/../src`;
const stylesPath = createRequire(import.meta.url).resolve('@crm/ui/styles.css');

/** Raízes de utilitário cujo valor vem dos tokens — as que falham em silêncio. */
const roots = [
  'w',
  'h',
  'size',
  'min-w',
  'max-w',
  'min-h',
  'max-h',
  'basis',
  'p',
  'px',
  'py',
  'pt',
  'pb',
  'pl',
  'pr',
  'ps',
  'pe',
  'm',
  'mx',
  'my',
  'mt',
  'mb',
  'ml',
  'mr',
  'ms',
  'me',
  'gap',
  'gap-x',
  'gap-y',
  'space-x',
  'space-y',
  'inset',
  'inset-x',
  'inset-y',
  'top',
  'right',
  'bottom',
  'left',
  'text',
  'bg',
  'border',
  'border-t',
  'border-b',
  'border-l',
  'border-r',
  'rounded',
  'shadow',
  'leading',
  'tracking',
  'font',
  'z',
  'ring',
  'outline',
  'grid-cols',
  'col-span',
  'duration',
];
const rootPattern = roots.sort((a, b) => b.length - a.length).join('|');
/**
 * Variantes (`sm:`, `hover:`), importante e negativo opcionais. O valor começa
 * em minúscula, dígito ou colchete (`pt-BR` é locale, não classe) e vai até o
 * próximo separador, com o `calc(...)` dos valores arbitrários.
 */
const candidate = new RegExp(
  `(?<![\\w:/.-])((?:[a-z0-9-]+:)*!?-?(?:${rootPattern})-[a-z0-9[][\\w./%\\[\\]()#,*+-]*)(?![\\w-])`,
  'g',
);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** Só o que está entre aspas ou crases: comentário e código não são classe. */
function stringContents(source: string): string[] {
  return [...source.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g)].map((match) => match[1] ?? match[2] ?? match[3] ?? '');
}

const selectorOf = (className: string) =>
  `.${className.replace(/[^\w-]/g, (char) => `\\${char}`)}`.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
const hasRule = (css: string, className: string) => new RegExp(`${selectorOf(className)}(?![\\w\\\\-])`).test(css);

describe('classes da aplicação', () => {
  let build: (candidates: string[]) => string;

  beforeAll(async () => {
    const compiler = await compile(readFileSync(stylesPath, 'utf8'), { base: dirname(stylesPath), onDependency: () => {} });
    build = (candidates) => compiler.build(candidates);
  });

  it('todo utilitário de token escrito em src/ gera CSS com o tema do Design System', () => {
    const found = new Map<string, string>();
    for (const file of sourceFiles(appDir)) {
      for (const text of stringContents(readFileSync(file, 'utf8'))) {
        for (const match of text.matchAll(candidate)) {
          const className = match[1] ?? '';
          if (!found.has(className)) found.set(className, relative(appDir, file));
        }
      }
    }
    expect(found.size).toBeGreaterThan(50);
    const css = build([...found.keys()]);
    const missing = [...found]
      .filter(([className]) => !hasRule(css, className))
      .map(([className, file]) => `${className} (${file})`);
    expect(missing).toEqual([]);
  });
});
