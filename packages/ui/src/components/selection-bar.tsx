import type { ComponentProps, ReactNode } from 'react';
import { cn } from '../lib/cn.js';
import { actionDock } from '../lib/styles.js';

// A barra fixa do modo de seleção: o resumo do que está selecionado ("8 selecionadas") à esquerda e as
// ações da seleção (mover, remover, cancelar) à direita, presa ao rodapé da tela enquanto a lista rola.
// É a `actionDock` do formulário: pedra com sombra flutuante, que no celular quebra em duas linhas.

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
      className={cn(actionDock, className)}
      {...props}
    >
      <p role="status" className="m-0 mr-auto text-sm text-text-body max-mobile:w-full">
        {summary}
      </p>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}
