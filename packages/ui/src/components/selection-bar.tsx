import { type ComponentProps, type ReactNode, useEffect, useRef } from 'react';
import { cn } from '../lib/cn.js';
import { actionDock, mobileTouchTarget, textLink } from '../lib/styles.js';

// A barra fixa do modo de seleção: o resumo do que está selecionado ("8 selecionadas") à esquerda e as
// ações da seleção (mover, remover, cancelar) à direita, presa ao rodapé da janela (`fixed`) enquanto a
// lista rola. É a `actionDock` do formulário (pedra com sombra flutuante, que no celular quebra em duas
// linhas), mas `fixed` e não `sticky`: a seção da ficha mora num cartão com `overflow-hidden`, que
// prenderia o `sticky` ao próprio fim. Fica à direita da navegação lateral do shell (264 px aberta, 76 px
// recolhida, nenhuma no celular), centrada na coluna de conteúdo. No celular os botões ganham o alvo de
// toque de 48 px. Ao lado do resumo, "Selecionar todas · Limpar" (cada um só quando quem usa passa o
// handler: tudo selecionado não oferece selecionar, nada selecionado não oferece limpar).

export type SelectionBarProps = Omit<ComponentProps<'div'>, 'children'> & {
  /** O resumo da seleção, anunciado a quem usa leitor de tela a cada mudança: "8 selecionadas". */
  summary: string;
  /** As ações da seleção, em botões. */
  children: ReactNode;
  /** Seleciona tudo o que está à vista; ausente quando já está tudo selecionado. */
  onSelectAll?: () => void;
  /** Desmarca tudo, sem sair do modo; ausente quando nada está selecionado. */
  onClear?: () => void;
  /** Rótulo de `onSelectAll`, no gênero do que se seleciona. */
  selectAllLabel?: string;
};

type Shortcut = 'selectAll' | 'clear';

export function SelectionBar({
  summary,
  children,
  onSelectAll,
  onClear,
  selectAllLabel = 'Selecionar todas',
  className,
  ...props
}: SelectionBarProps) {
  const shortcuts = { selectAll: useRef<HTMLButtonElement>(null), clear: useRef<HTMLButtonElement>(null) };
  // o atalho acionado pode sumir (tudo selecionado não oferece "Selecionar todas"): na renderização
  // seguinte, o foco vai ao outro
  const acted = useRef<Shortcut | null>(null);
  useEffect(() => {
    const name = acted.current;
    if (!name) return;
    acted.current = null;
    if (!shortcuts[name].current) shortcuts[name === 'selectAll' ? 'clear' : 'selectAll'].current?.focus();
  });
  const shortcut = (name: Shortcut, label: string, action: () => void) => (
    <button
      ref={shortcuts[name]}
      type="button"
      className={cn(textLink, 'text-sm', mobileTouchTarget.bar)}
      onClick={() => {
        acted.current = name;
        action();
      }}
    >
      {label}
    </button>
  );

  return (
    <div
      role="region"
      aria-label="Ações da seleção"
      data-slot="selection-bar"
      className={cn(
        actionDock,
        'fixed right-5 bottom-5 left-[calc(var(--sidebar-width)+var(--gap-shell)*2)] mx-auto max-w-[calc(18*var(--space-10))]',
        'max-rail:left-[calc(var(--sidebar-width-collapsed)+var(--gap-shell)*2)] max-mobile:left-5',
        className,
      )}
      {...props}
    >
      <div className="mr-auto flex flex-wrap items-center gap-x-6 gap-y-2 max-mobile:w-full">
        <p role="status" className="m-0 text-sm text-text-body">
          {summary}
        </p>
        {(onSelectAll || onClear) && (
          <span className="flex items-center gap-3 text-sm text-text-muted">
            {onSelectAll && shortcut('selectAll', selectAllLabel, onSelectAll)}
            {onSelectAll && onClear && <span aria-hidden="true">·</span>}
            {onClear && shortcut('clear', 'Limpar', onClear)}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3 max-mobile:[&>button]:h-control-height-lg">{children}</div>
    </div>
  );
}
