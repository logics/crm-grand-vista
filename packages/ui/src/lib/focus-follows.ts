import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

/**
 * Controle que muda de lugar na árvore (o botão de envio que sai do vazio para o cabeçalho quando a
 * lista ganha o primeiro item) é outro elemento: o focado sai do DOM e o foco cairia no `body`. Com o
 * mesmo `ref` nos dois lugares, este hook leva o foco ao novo quando `place` muda, se o antigo era o
 * focado e o foco não foi para outro lugar.
 */
export function useFocusFollows(ref: RefObject<HTMLElement | null>, place: unknown) {
  // o elemento removido não dispara `focusout`: o último `focusin` diz quem tinha o foco antes da troca
  const focused = useRef(false);
  useEffect(() => {
    const track = (event: FocusEvent) => {
      focused.current = event.target === ref.current;
    };
    document.addEventListener('focusin', track);
    return () => document.removeEventListener('focusin', track);
  }, [ref]);

  const previous = useRef(place);
  useLayoutEffect(() => {
    if (Object.is(previous.current, place)) return;
    previous.current = place;
    const active = document.activeElement;
    if (focused.current && (active === null || active === document.body)) ref.current?.focus();
  }, [ref, place]);
}
