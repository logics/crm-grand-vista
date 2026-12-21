// Larguras dos filtros de lista pelos tokens (`--space-6` = 16px, `--space-10` = 40px). `w-N` fora da escala do
// tema não gera CSS: o campo ficaria do tamanho do conteúdo e a linha mudaria de altura a cada valor escolhido.
// No mobile, uma coluna.
const mobile = 'max-mobile:w-full max-mobile:min-w-0';

export const filterWidth = {
  /** 144: área mínima e máxima. */
  narrow: `w-[calc(9*var(--space-6))] ${mobile}`,
  /** 176: valor em reais. */
  money: `w-[calc(11*var(--space-6))] ${mobile}`,
  /** 200 */
  regular: `w-[calc(5*var(--space-10))] ${mobile}`,
  /** 220: "Pessoa física e jurídica" cabe. */
  medium: `w-[calc(5.5*var(--space-10))] ${mobile}`,
  /** 240: papéis, cultura, período, status. */
  wide: `w-[calc(6*var(--space-10))] ${mobile}`,
  /** 280: "Goiás (UF)" e "Rio Verde — GO" na mesma altura. */
  region: `w-[calc(7*var(--space-10))] ${mobile}`,
} as const;
