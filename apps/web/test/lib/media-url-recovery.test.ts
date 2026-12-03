import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mediaId, mediaLoaded, MEDIA_URL_STALE_TIME_MS, recoverMediaUrl } from '../../src/lib/media-url-recovery.js';

const queryKey = ['farm-media', 'f1'];

/** Consulta real com um observador inscrito (sem ele, invalidar só marca como velha e nada é refeito). */
function subscribed(queryFn = vi.fn(async () => ({ url: 'https://r2/x' }))) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const observer = new QueryObserver(queryClient, { queryKey, queryFn });
  const unsubscribe = observer.subscribe(() => undefined);
  return { queryClient, queryFn, unsubscribe };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

let cleanup: (() => void) | undefined;
afterEach(() => cleanup?.());

describe('recoverMediaUrl', () => {
  it('no primeiro erro, a consulta é refeita uma vez', async () => {
    const { queryClient, queryFn, unsubscribe } = subscribed();
    cleanup = unsubscribe;
    await settle();
    expect(queryFn).toHaveBeenCalledTimes(1);

    expect(recoverMediaUrl(queryClient, { queryKey, media: mediaId('u1', 'thumb') })).toBe(true);
    await settle();

    expect(queryFn).toHaveBeenCalledTimes(2);
  });

  it('se a URL nova também falha, para: o segundo erro não refaz nada, por mais que repita', async () => {
    const { queryClient, queryFn, unsubscribe } = subscribed();
    cleanup = unsubscribe;
    await settle();
    const media = mediaId('u1', 'thumb');

    recoverMediaUrl(queryClient, { queryKey, media });
    await settle();
    for (let attempt = 0; attempt < 5; attempt++) {
      expect(recoverMediaUrl(queryClient, { queryKey, media })).toBe(false);
      await settle();
    }

    expect(queryFn).toHaveBeenCalledTimes(2);
  });

  it('uma quebrada entre várias boas: as boas carregarem não rearma a quebrada, e não há laço', async () => {
    const { queryClient, queryFn, unsubscribe } = subscribed();
    cleanup = unsubscribe;
    await settle();
    const broken = mediaId('u0', 'thumb');
    const good = Array.from({ length: 9 }, (_, index) => mediaId(`u${index + 1}`, 'thumb'));

    recoverMediaUrl(queryClient, { queryKey, media: broken });
    await settle();
    good.forEach((media) => mediaLoaded(queryClient, media));
    expect(recoverMediaUrl(queryClient, { queryKey, media: broken })).toBe(false);
    await settle();

    expect(queryFn).toHaveBeenCalledTimes(2);
  });

  it('várias mídias da mesma listagem errando juntas refazem a consulta uma vez só', async () => {
    const { queryClient, queryFn, unsubscribe } = subscribed();
    cleanup = unsubscribe;
    await settle();

    for (const id of ['u1', 'u2', 'u3']) recoverMediaUrl(queryClient, { queryKey, media: mediaId(id, 'thumb') });
    await settle();

    expect(queryFn).toHaveBeenCalledTimes(2);
  });

  it('a conta sobrevive à remontagem da tela: outro chamador, mesmo QueryClient, mesma mídia', async () => {
    const { queryClient, queryFn, unsubscribe } = subscribed();
    cleanup = unsubscribe;
    await settle();
    const media = mediaId('u1', 'thumb');

    recoverMediaUrl(queryClient, { queryKey, media });
    await settle();
    // Remontou com a URL nova e errou de novo: nada de estado local para zerar.
    expect(recoverMediaUrl(queryClient, { queryKey, media })).toBe(false);
    await settle();

    expect(queryFn).toHaveBeenCalledTimes(2);
  });

  it('a mídia que carregou pode se recuperar de uma expiração futura', async () => {
    const { queryClient, queryFn, unsubscribe } = subscribed();
    cleanup = unsubscribe;
    await settle();
    const media = mediaId('u1', 'thumb');

    recoverMediaUrl(queryClient, { queryKey, media });
    await settle();
    mediaLoaded(queryClient, media);
    expect(recoverMediaUrl(queryClient, { queryKey, media })).toBe(true);
    await settle();

    expect(queryFn).toHaveBeenCalledTimes(3);
  });

  it('o estado é por QueryClient', async () => {
    const one = subscribed();
    const two = subscribed();
    cleanup = () => {
      one.unsubscribe();
      two.unsubscribe();
    };
    await settle();
    const media = mediaId('u1', 'thumb');

    recoverMediaUrl(one.queryClient, { queryKey, media });

    expect(recoverMediaUrl(two.queryClient, { queryKey, media })).toBe(true);
  });
});

describe('MEDIA_URL_STALE_TIME_MS', () => {
  it('fica abaixo das 6 h de vida mínima da URL', () => {
    expect(MEDIA_URL_STALE_TIME_MS).toBeLessThan(6 * 60 * 60 * 1000);
  });
});
