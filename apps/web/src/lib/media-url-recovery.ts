// Recuperação de URL de mídia vencida. A URL de leitura vale de 6 a 12 h; uma
// tela aberta por mais tempo (ou um cache velho) ainda a mostra depois do
// vencimento, e o `<img onError>` não informa o status. A regra é por isso "erro
// de carga": no primeiro erro de uma mídia, a consulta que trouxe a URL é
// invalidada **uma vez**; se a URL nova também falhar, a falha fica.
//
// Só lógica, sem componente. O estado fica fora do ciclo de vida da tela
// (por `QueryClient`): um `<img>` que remonta com a URL nova não zera a conta,
// e é isso que impede o laço.
import type { QueryClient, QueryKey } from '@tanstack/react-query';

/**
 * `staleTime` das consultas cujas listagens trazem URLs de leitura: abaixo de
 * 6 h, a vida mínima de uma URL recebida, para o refetch trocá-la antes do
 * vencimento.
 */
export const MEDIA_URL_STALE_TIME_MS = 5 * 60 * 60 * 1000;

interface RecoveryState {
  /** Mídias que já tiveram a única nova tentativa. Sai daqui só quando a própria mídia carrega. */
  retried: Set<string>;
  /** Invalidações em andamento, por consulta: várias mídias da mesma listagem erram juntas e disparam uma só. */
  pending: Map<string, Promise<void>>;
}

const states = new WeakMap<QueryClient, RecoveryState>();

function stateOf(queryClient: QueryClient): RecoveryState {
  let state = states.get(queryClient);
  if (!state) {
    state = { retried: new Set(), pending: new Map() };
    states.set(queryClient, state);
  }
  return state;
}

/** Identifica a mídia, não a URL (que muda a cada refetch): o envio e a variante. */
export const mediaId = (uploadId: string, variant: string): string => `${uploadId}:${variant}`;

/**
 * Chame no erro de carga da mídia. Invalida `queryKey` na primeira vez que `media`
 * falha; nas seguintes não faz nada. Devolve se houve nova tentativa.
 */
export function recoverMediaUrl(queryClient: QueryClient, { queryKey, media }: { queryKey: QueryKey; media: string }): boolean {
  const state = stateOf(queryClient);
  if (state.retried.has(media)) return false;
  state.retried.add(media);

  const hash = JSON.stringify(queryKey);
  if (!state.pending.has(hash)) {
    const invalidation = queryClient
      .invalidateQueries({ queryKey, exact: true })
      .catch(() => undefined)
      .finally(() => state.pending.delete(hash));
    state.pending.set(hash, invalidation);
  }
  return true;
}

/**
 * Chame quando a mídia carrega: só ela volta a poder se recuperar numa próxima
 * expiração. As outras mídias da mesma consulta não rearmam a que continua quebrada.
 */
export function mediaLoaded(queryClient: QueryClient, media: string): void {
  stateOf(queryClient).retried.delete(media);
}
