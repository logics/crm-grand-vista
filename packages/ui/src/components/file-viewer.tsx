import { type ReactNode, type TouchEvent, useRef, useState } from 'react';
import { mobileTouchTarget } from '../lib/styles.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../primitives/dialog.js';
import { Button } from './button.js';
import { IconButton } from './icon-button.js';

// Visualizador de arquivos em tela cheia, sem conhecer a API: recebe itens já com a URL
// (`docs/specs/fase-1-fazendas-galerias.md`). Foto ajustada à tela, sem zoom próprio (no celular,
// a pinça nativa); PDF num `<iframe>`. Foco preso, Esc e a devolução do foco a quem abriu vêm do
// `DialogContent`. ← → e o deslize trocam de item; no último, o slot `end` ocupa o lugar do
// "Próximo" (a ficha põe ali o "Próxima galeria"). Sem editar nem remover: quem usa não passa essas ações.

export type FileViewerItem = {
  id: string;
  kind: 'image' | 'pdf';
  /** Endereço do arquivo (a variante que se mostra). */
  src: string;
  /** Nome do arquivo, no cabeçalho. */
  title: string;
  /** Onde o arquivo está, por exemplo o nome da galeria. */
  subtitle?: string;
  /** Legenda, abaixo da imagem. */
  caption?: string;
};

export type FileViewerProps = {
  items: FileViewerItem[];
  /** Posição do item aberto; nulo é o visualizador fechado (o foco volta a quem o abriu). */
  index: number | null;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  onDownload: (item: FileViewerItem) => void;
  onOpenInNewTab: (item: FileViewerItem) => void;
  /** A imagem não carregou (a URL assinada pode ter vencido): quem usa pode pedir uma nova. */
  onImageError?: (item: FileViewerItem) => void;
  /** A imagem carregou: libera aquele item para uma próxima expiração. */
  onImageLoad?: (item: FileViewerItem) => void;
  /** No último item, no lugar do "Próximo". */
  end?: ReactNode;
  /**
   * Para onde o foco vai ao fechar, dado o item que estava na tela. Sem ele (ou sem elemento), o foco volta a
   * quem abriu o visualizador; serve a quem abriu e saiu da tela no meio do caminho (a grade da galeria anterior).
   */
  focusAfterClose?: (item: FileViewerItem) => HTMLElement | null | undefined;
  /** Falha de uma ação (baixar, abrir a seguinte): o visualizador cobre a tela, então o aviso mora no rodapé dele. */
  error?: string | null;
};

/** Distância horizontal mínima, em pixels de tela, para um toque valer como deslize. */
const SWIPE_DISTANCE = 50;

export function FileViewer({
  items,
  index,
  onIndexChange,
  onClose,
  onDownload,
  onOpenInNewTab,
  onImageError,
  onImageLoad,
  end,
  focusAfterClose,
  error,
}: FileViewerProps) {
  // Ao fechar, o índice vira nulo antes da saída terminar: o último item segue na tela até lá.
  const [lastIndex, setLastIndex] = useState(index ?? 0);
  if (index !== null && index !== lastIndex) setLastIndex(index);
  const current = index ?? lastIndex;
  const item = items[current];
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  const go = (next: number) => {
    if (next >= 0 && next < items.length) onIndexChange(next);
  };

  const onTouchStart = (event: TouchEvent) => {
    const touch = event.touches[0];
    // dois dedos são a pinça: não é deslize
    touchStart.current = event.touches.length === 1 && touch ? { x: touch.clientX, y: touch.clientY } : null;
  };
  const onTouchEnd = (event: TouchEvent) => {
    const start = touchStart.current;
    const touch = event.changedTouches[0];
    touchStart.current = null;
    // com a tela ampliada pela pinça, o gesto é arrastar a imagem
    if (!start || !touch || (window.visualViewport?.scale ?? 1) > 1) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < Math.abs(dy)) return;
    go(dx < 0 ? current + 1 : current - 1);
  };

  const last = current === items.length - 1;

  return (
    <Dialog open={index !== null && item !== undefined} onOpenChange={(open) => !open && onClose()}>
      {item && (
        <DialogContent
          variant="fullscreen"
          showCloseButton={false}
          // sem subtítulo não há descrição: `undefined` explícito silencia o aviso do Radix
          {...(item.subtitle ? {} : { 'aria-describedby': undefined })}
          className="gap-0 bg-surface-inverse text-text-on-inverse"
          onCloseAutoFocus={(event) => {
            const target = focusAfterClose?.(item);
            if (!target) return;
            event.preventDefault();
            target.focus();
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft') go(current - 1);
            else if (event.key === 'ArrowRight') go(current + 1);
          }}
        >
          <header className="flex shrink-0 items-center gap-4 border-b border-border-inverse px-6 py-4">
            <div className="flex min-w-0 flex-1 flex-col">
              <DialogTitle className="truncate text-body text-text-on-inverse">{item.title}</DialogTitle>
              {item.subtitle ? (
                <DialogDescription className="truncate text-text-on-inverse/70">{item.subtitle}</DialogDescription>
              ) : null}
            </div>
            {/* informação, não rótulo: o tamanho de corpo do cabeçalho, não o eyebrow de 10,5 */}
            <span aria-live="polite" className="gv-num text-sm text-text-on-inverse/85">
              {current + 1} de {items.length}
            </span>
            <div className="flex items-center gap-2">
              <IconButton
                variant="outline"
                icon="download"
                label="Baixar"
                className={mobileTouchTarget.square}
                onClick={() => onDownload(item)}
              />
              <IconButton
                variant="outline"
                icon="arrow-up-right"
                label="Abrir em nova aba"
                className={mobileTouchTarget.square}
                onClick={() => onOpenInNewTab(item)}
              />
              <IconButton variant="outline" icon="x" label="Fechar" className={mobileTouchTarget.square} onClick={onClose} />
            </div>
          </header>

          <div
            data-slot="file-viewer-stage"
            className="flex min-h-0 flex-1 items-center justify-center p-4"
            onTouchStart={onTouchStart}
            onTouchEnd={onTouchEnd}
          >
            {item.kind === 'pdf' ? (
              <iframe key={item.id} title={item.title} src={item.src} className="size-full rounded-md bg-surface-card" />
            ) : (
              <figure key={item.id} className="m-0 flex size-full min-h-0 flex-col items-center gap-3">
                <img
                  src={item.src}
                  alt={item.caption ?? item.title}
                  className="min-h-0 w-auto max-w-full flex-1 object-contain"
                  onError={onImageError && (() => onImageError(item))}
                  onLoad={onImageLoad && (() => onImageLoad(item))}
                />
                {item.caption && (
                  <figcaption className="max-h-[calc(4*var(--space-6))] w-full shrink-0 overflow-auto text-center text-sm text-text-on-inverse">
                    {item.caption}
                  </figcaption>
                )}
              </figure>
            )}
          </div>

          <footer className="flex shrink-0 items-center gap-4 border-t border-border-inverse px-6 py-4">
            {current > 0 && (
              <Button variant="secondary" size="lg" icon="arrow-left" onClick={() => go(current - 1)}>
                Anterior
              </Button>
            )}
            {error && (
              <p role="alert" className="m-0 min-w-0 flex-1 text-sm text-text-on-inverse">
                {error}
              </p>
            )}
            <div className="ml-auto flex min-w-0 items-center">
              {last ? (
                end
              ) : (
                <Button variant="secondary" size="lg" iconRight="arrow-right" onClick={() => go(current + 1)}>
                  Próximo
                </Button>
              )}
            </div>
          </footer>
        </DialogContent>
      )}
    </Dialog>
  );
}
