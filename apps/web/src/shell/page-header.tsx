import type { ReactNode } from 'react';

/**
 * Cabeçalho de página: o título à esquerda e, se houver, a ação principal à direita. Quando os dois não cabem
 * numa linha (o nome longo de uma ficha no celular), as ações descem para a linha de baixo, em vez de espremer
 * o título ou sair da tela. Um nome sem espaço (um código) quebra no meio, em vez de transbordar.
 */
export function PageHeader({ title, action }: { title: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <h1 className="min-w-0 text-lg font-semibold wrap-break-word text-text-heading">{title}</h1>
      {action}
    </div>
  );
}
