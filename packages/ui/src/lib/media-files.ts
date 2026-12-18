// Triagem dos arquivos escolhidos ou soltos antes do envio: tipo (pela mesma
// sintaxe do `accept` do `<input type="file">`), tamanho e quantidade. O
// seletor do sistema já filtra o tipo, mas o que chega soltando não passa por
// ele.

import { formatBytes } from '@crm/shared';
import type { ChangeEvent } from 'react';

export { formatBytes };

/**
 * `reason` é a frase que segue o nome do arquivo, já com o que fazer a respeito
 * ("tem 312 MB e passa do limite de 200 MB por arquivo. Comprima ou divida em
 * partes menores."). Quem exibe põe o nome na frente.
 */
export type RejectedFile = { file: File; reason: string };

export type FileRules = {
  /** Lista do `accept`: tipos (`image/*`, `video/mp4`) e extensões (`.png`). */
  accept: string;
  /** Tamanho máximo de cada arquivo, em bytes. */
  maxSize?: number;
  /** Quantos arquivos a lista comporta. */
  maxFiles?: number;
  /** Quantos ela já tem (enviados e na fila). */
  current?: number;
};

export function matchesAccept(file: File, accept: string): boolean {
  const patterns = accept
    .split(',')
    .map((pattern) => pattern.trim().toLowerCase())
    .filter(Boolean);
  if (patterns.length === 0) return true;
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return patterns.some((pattern) => {
    if (pattern.startsWith('.')) return name.endsWith(pattern);
    if (pattern.endsWith('/*')) return type.startsWith(pattern.slice(0, -1));
    return type === pattern;
  });
}

/** Separa o que pode subir do que é recusado, com o motivo em pt-BR. */
export function screenFiles(files: File[], { accept, maxSize, maxFiles, current = 0 }: FileRules) {
  const room = maxFiles === undefined ? Infinity : Math.max(0, maxFiles - current);
  const accepted: File[] = [];
  const rejected: RejectedFile[] = [];
  for (const file of files) {
    if (!matchesAccept(file, accept)) rejected.push({ file, reason: 'não é de um tipo aceito aqui. Escolha outro arquivo.' });
    else if (maxSize !== undefined && file.size > maxSize) {
      const size = formatBytes(file.size, { roundUp: true });
      const limit = formatBytes(maxSize);
      rejected.push({
        file,
        reason: `tem ${size} e passa do limite de ${limit} por arquivo. Comprima ou divida em partes menores.`,
      });
    } else if (accepted.length >= room) {
      const limit = maxFiles === 1 ? '1 arquivo' : `${maxFiles} arquivos`;
      rejected.push({
        file,
        reason: `ficou de fora: a lista aceita até ${limit}. Remova um arquivo da lista para incluir este.`,
      });
    } else accepted.push(file);
  }
  return { accepted, rejected };
}

/**
 * Encurta o nome no meio para caber em uma linha, mantendo o começo, o fim do
 * nome e a extensão: "paparazzifotografi…a_2025-12-19_1500.zip". Nome que cabe fica
 * como está. Extensão muito longa (mais de 12 caracteres) é tratada como parte do nome.
 */
export function truncateFileName(name: string, max = 40): string {
  if (name.length <= max) return name;
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : '';
  const base = name.slice(0, name.length - extension.length);
  const room = max - extension.length - 1;
  if (room < 2) return `${name.slice(0, max - 1)}…`;
  const head = Math.ceil(room / 2);
  const tail = room - head;
  return `${base.slice(0, head)}…${tail > 0 ? base.slice(-tail) : ''}${extension}`;
}

/**
 * O `<input type="file">` escondido atrás de um botão de envio: vários arquivos, entregues a `onFiles`; a
 * escolha é limpa depois, para escolher o mesmo arquivo de novo disparar outra vez. Quem usa põe `ref`,
 * `accept`, `disabled` e o `aria-label`.
 */
export const hiddenFileInput = (onFiles: (files: File[]) => void) =>
  ({
    type: 'file',
    multiple: true,
    hidden: true,
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      onFiles(Array.from(event.target.files ?? []));
      event.target.value = '';
    },
  }) as const;
