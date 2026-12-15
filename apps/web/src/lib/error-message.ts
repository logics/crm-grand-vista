/** A mensagem da falha para a tela: a do erro (a recusa da API já vem em pt-BR) ou a de reserva. */
export const messageOf = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);
