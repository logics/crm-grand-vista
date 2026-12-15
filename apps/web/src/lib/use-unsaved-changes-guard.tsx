import { ConfirmDialog } from '@crm/ui';
import { type ReactNode, useCallback, useEffect, useRef } from 'react';
import { useBlocker } from 'react-router';

export interface UnsavedChangesGuardOptions {
  /**
   * Só sair da página conta; mudar o `search` não. É o caso de uma seção que guarda estado em
   * `?gallery=` e `?view=` (trocar de galeria com envio em curso não perde nada). O formulário não
   * liga: nele, o `search` é outra tela.
   */
  pathnameOnly?: boolean;
}

/**
 * Avisa antes de perder o que foi digitado e não salvo. Depende do roteador
 * (`useBlocker` exige o data router), por isso mora em `apps/web` e não no `EntityForm`.
 *
 * - Navegação interna com o formulário sujo abre o diálogo "Sair sem salvar?":
 *   confirmar sai; cancelar fica com o digitado. Formulário limpo sai sem perguntar.
 *   Trocar só o hash (índice de âncoras do formulário) não conta como sair.
 * - Fechar ou recarregar a aba usa o aviso nativo do navegador, sem texto próprio.
 *
 * Quem usa renderiza `dialog` e chama `release()` no save bem-sucedido (e ao sair
 * por um caminho já confirmado), logo antes de navegar: o guarda deixa de valer
 * e o redirecionamento não dispara o aviso.
 */
export function useUnsavedChangesGuard(
  isDirty: boolean,
  { pathnameOnly = false }: UnsavedChangesGuardOptions = {},
): { dialog: ReactNode; release: () => void } {
  const released = useRef(false);
  const release = useCallback(() => {
    released.current = true;
  }, []);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      isDirty &&
      !released.current &&
      // só o hash muda no índice de âncoras do formulário: nada se perde
      (currentLocation.pathname !== nextLocation.pathname || (!pathnameOnly && currentLocation.search !== nextLocation.search)),
  );

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (released.current) return;
      // O navegador mostra o próprio aviso; o texto não é configurável.
      event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  const blocked = blocker.state === 'blocked';
  const decided = useRef(false);
  const dialog = (
    <ConfirmDialog
      open={blocked}
      onOpenChange={(open) => {
        if (open) return;
        // Confirmar já seguiu a navegação; fechar de qualquer outro jeito é ficar.
        if (decided.current) decided.current = false;
        else if (blocker.state === 'blocked') blocker.reset();
      }}
      title="Sair sem salvar?"
      description="O que foi preenchido e não foi salvo se perde."
      confirmLabel="Sair sem salvar"
      cancelLabel="Continuar editando"
      onConfirm={() => {
        decided.current = true;
        if (blocker.state === 'blocked') blocker.proceed();
      }}
    />
  );
  return { dialog, release };
}
