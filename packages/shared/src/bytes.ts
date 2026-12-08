const byteUnits = ['bytes', 'KB', 'MB', 'GB'] as const;

export type FormatBytesOptions = {
  /**
   * Arredonda o decimal para cima em vez de para o mais próximo. Serve ao tamanho
   * de um arquivo que passou de um limite: 200 MB e mais alguns bytes não pode
   * aparecer como "200 MB" ao lado do limite de "200 MB".
   */
  roundUp?: boolean;
};

/** Tamanho em pt-BR, na maior unidade que cabe: "2 MB", "1,5 GB", "800 KB". Unidades binárias (1 KB = 1024 bytes). */
export function formatBytes(bytes: number, { roundUp = false }: FormatBytesOptions = {}): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < byteUnits.length - 1) {
    value /= 1024;
    unit++;
  }
  if (roundUp) value = Math.ceil(value * 10) / 10;
  return `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(value)} ${byteUnits[unit]}`;
}
