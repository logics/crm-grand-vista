import type { ComponentProps, ReactNode } from 'react';
import { cn } from '../lib/cn.js';
import { actionDock } from '../lib/styles.js';

// A barra fixa do modo de seleção: o resumo do que está selecionado ("8 selecionadas") à esquerda e as
// ações da seleção (mover, remover, cancelar) à direita, presa ao rodapé da janela (`fixed`) enquanto a
// lista rola. É a `actionDock` do formulário (pedra com sombra flutuante, que no celular quebra em duas
// linhas), mas `fixed` e não `sticky`: a seção da ficha mora num cartão com `overflow-hidden`, que
// prenderia o `sticky` ao próprio fim. No celular os botões ganham o alvo de toque de 48 px.

export type SelectionBarProps = Omit<ComponentProps<'div'>, 'children'> & {
  /** O resumo da seleção, anunciado a quem usa leitor de tela a cada mudança: "8 selecionadas". */
  summary: string;
  /** As ações da seleção, em botões. */
  children: ReactNode;
};

export function SelectionBar({ summary, children, className, ...props }: SelectionBarProps) {
  return (
    <div
      role="region"
      aria-label="Ações da seleção"
      data-slot="selection-bar"
      className={cn(actionDock, 'fixed inset-x-5 bottom-5 mx-auto w-auto max-w-[calc(18*var(--space-10))]', className)}
      {...props}
    >
      <p role="status" className="m-0 mr-auto text-sm text-text-body max-mobile:w-full">
        {summary}
      </p>
      <div className="flex flex-wrap items-center gap-3 max-mobile:[&>button]:h-control-height-lg">{children}</div>
    </div>
  );
}
