// Header `Content-Disposition` de um arquivo servido pelo R2: o navegador abre
// (`inline`) ou baixa (`attachment`) com o nome atual do registro. Função pura,
// no navegador e no Node.

export type DispositionType = 'inline' | 'attachment';

/** Nome usado quando o registro não tem nenhum, ou só tem caracteres que somem. */
export const FALLBACK_FILENAME = 'arquivo';

/** Limite em caracteres: nome maior que isso é cortado, com a extensão preservada. */
export const MAX_FILENAME_LENGTH = 200;

// eslint-disable-next-line no-control-regex -- o que se quer tirar são justamente os controles
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g;
const PATH_SEPARATORS = /[/\\]/g;

/** Sem controles (CR/LF abriria outro header) e sem barras (o nome nunca é um caminho). */
function sanitize(filename: string): string {
  return filename.replace(CONTROL_CHARACTERS, '').replace(PATH_SEPARATORS, '_').trim();
}

/** Corta em `MAX_FILENAME_LENGTH` pontos de código, sem partir par substituto, mantendo a extensão. */
function truncate(filename: string): string {
  const characters = Array.from(filename);
  if (characters.length <= MAX_FILENAME_LENGTH) return filename;
  const dot = filename.lastIndexOf('.');
  const extension = dot > 0 ? Array.from(filename.slice(dot)) : [];
  // Extensão absurda (sem ponto de verdade) não pode consumir o nome inteiro.
  const kept = extension.length <= 16 ? extension : [];
  return characters.slice(0, MAX_FILENAME_LENGTH - kept.length).join('') + kept.join('');
}

/** `Matrícula` → `Matricula`; o que não tem equivalente ASCII vira `_`; aspas viram `_`. */
function asciiFallback(filename: string): string {
  return filename
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\]/g, '_');
}

/** RFC 5987: `encodeURIComponent` deixa passar `' ( ) *`, que o `attr-char` não admite. */
const encodeRfc5987 = (value: string): string =>
  encodeURIComponent(value).replace(/['()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * `attachment; filename="Matricula 123.pdf"; filename*=UTF-8''Matr%C3%ADcula%20123.pdf`:
 * o `filename` ASCII serve a quem não lê `filename*`, e o `filename*` leva o nome
 * exato em UTF-8.
 */
export function contentDisposition(type: DispositionType, filename: string): string {
  const clean = truncate(sanitize(filename)) || FALLBACK_FILENAME;
  return `${type}; filename="${asciiFallback(clean)}"; filename*=UTF-8''${encodeRfc5987(clean)}`;
}
