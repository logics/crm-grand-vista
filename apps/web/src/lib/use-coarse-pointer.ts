import { useSyncExternalStore } from 'react';

// "Celular" para quem decide como abrir um arquivo é o ponteiro de toque, não a largura da tela:
// `(pointer: coarse)`. É o que separa o navegador que não mostra PDF em `<iframe>` (Chrome no
// Android) ou o mostra mal (Safari no iOS) do computador.

const QUERY = '(pointer: coarse)';

const subscribe = (notify: () => void) => {
  const list = window.matchMedia?.(QUERY);
  list?.addEventListener('change', notify);
  return () => list?.removeEventListener('change', notify);
};
const read = () => window.matchMedia?.(QUERY).matches ?? false;

export const useCoarsePointer = (): boolean => useSyncExternalStore(subscribe, read, () => false);
