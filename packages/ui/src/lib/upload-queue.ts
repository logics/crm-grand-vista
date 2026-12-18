import { useLayoutEffect, useEffect, useState, useSyncExternalStore } from 'react';

// Fila de envio de arquivos com limite de paralelismo, progresso por arquivo,
// cancelamento e nova tentativa. Não sabe para onde o arquivo vai: o envio é a
// função `upload` de quem usa. Serve à mídia das galerias e aos documentos.
//
// A fila (`createUploadQueue`) não depende do React: quem a cria decide a vida dela. O hook
// `useUploadQueue` cria uma que morre com o componente; uma fila criada fora da árvore (a de cada
// galeria, num store do módulo) segue enviando com a tela desmontada.

export type UploadOptions = {
  /** Progresso do envio, de 0 a 100. */
  onProgress: (percent: number) => void;
  /** Abortado quando quem envia cancela o arquivo ou o componente sai da tela. */
  signal: AbortSignal;
};

export type UploadEntry<P> = {
  key: string;
  file: File;
  /**
   * queued à espera de vaga · uploading subindo · finishing subiu e espera o `complete` de quem usa (gravar,
   * reler a lista), sem ocupar vaga · error falhou, à espera de nova tentativa
   */
  status: 'queued' | 'uploading' | 'finishing' | 'error';
  progress: number;
  /** O que quem usa associa ao arquivo ao enfileirá-lo (a prévia, por exemplo). */
  payload: P;
};

export type UploadQueueOptions<T, P> = {
  /** Envia o arquivo; recebe também o dado associado a ele (a categoria de um documento, por exemplo). */
  upload: (file: File, options: UploadOptions, payload: P) => Promise<T>;
  /** Quantos arquivos sobem ao mesmo tempo. */
  concurrency: number;
  /** Libera o dado associado quando o arquivo sai da fila ou o componente sai da tela. */
  release?: (payload: P) => void;
  /**
   * Envio concluído; o arquivo sai da fila quando a promessa devolvida termina. Enquanto ela corre, a
   * entrada fica `finishing` e a vaga já é do próximo arquivo.
   */
  complete: (result: T, entry: UploadEntry<P>) => void | Promise<void>;
};

/** O andamento de uma fila: quantos arquivos terminaram desde que ela esteve vazia e quantos há no total. */
export type UploadProgress = { done: number; total: number };

export type UploadQueue<T, P> = {
  getEntries(): readonly UploadEntry<P>[];
  /** Estável entre mudanças: muda de identidade só quando o andamento muda. */
  getProgress(): UploadProgress;
  subscribe(listener: () => void): () => void;
  /** Enfileira os arquivos; `prepare` associa um dado a cada um. */
  add(files: File[], prepare: (file: File) => P): void;
  /** Cancela o envio em curso ou descarta o arquivo que falhou. */
  remove(entry: UploadEntry<P>): void;
  /** Devolve à fila o arquivo que falhou. */
  retry(entry: UploadEntry<P>): void;
  /** Troca as opções; o envio em curso e os seguintes usam as mais recentes. */
  setOptions(options: UploadQueueOptions<T, P>): void;
  /** Cancela tudo o que está subindo, libera o dado de cada arquivo e esvazia a fila. */
  destroy(): void;
};

let nextKey = 0;

export function createUploadQueue<T, P>(initial: UploadQueueOptions<T, P>): UploadQueue<T, P> {
  let options = initial;
  let entries: readonly UploadEntry<P>[] = [];
  let completed = 0;
  let progress: UploadProgress = { done: 0, total: 0 };
  const listeners = new Set<() => void>();
  // envio em curso de cada arquivo, pela chave
  const controllers = new Map<string, AbortController>();

  const publish = (next: readonly UploadEntry<P>[]) => {
    entries = next;
    if (entries.length === 0) completed = 0;
    const total = completed + entries.length;
    if (progress.done !== completed || progress.total !== total) progress = { done: completed, total };
    for (const listener of [...listeners]) listener();
  };
  const update = (key: string, patch: Partial<UploadEntry<P>>) =>
    publish(entries.map((entry) => (entry.key === key ? { ...entry, ...patch } : entry)));

  const remove = (entry: UploadEntry<P>) => {
    controllers.get(entry.key)?.abort();
    controllers.delete(entry.key);
    // um arquivo que já saiu da fila (ou nunca entrou) não libera duas vezes
    if (!entries.some((item) => item.key === entry.key)) return;
    options.release?.(entry.payload);
    publish(entries.filter((item) => item.key !== entry.key));
  };

  const start = (entry: UploadEntry<P>) => {
    const controller = new AbortController();
    controllers.set(entry.key, controller);
    update(entry.key, { status: 'uploading', progress: 0 });
    options
      .upload(
        entry.file,
        {
          signal: controller.signal,
          onProgress: (percent) => {
            if (!controller.signal.aborted) update(entry.key, { progress: percent });
          },
        },
        entry.payload,
      )
      .then(
        async (result) => {
          if (controller.signal.aborted) return;
          // a vaga é do envio dos bytes: o que quem usa faz depois (gravar, reler) não segura a fila
          update(entry.key, { status: 'finishing', progress: 100 });
          pump();
          await options.complete(result, entry);
          if (controller.signal.aborted) return;
          controllers.delete(entry.key);
          completed++;
          remove(entry);
          pump();
        },
        () => {
          // a rejeição de um envio cancelado é o próprio cancelamento, não falha
          if (controller.signal.aborted) return;
          controllers.delete(entry.key);
          update(entry.key, { status: 'error' });
          pump();
        },
      );
  };

  // a fila anda a cada mudança: arquivo à espera sobe quando há vaga
  const pump = () => {
    let free = options.concurrency - entries.filter((entry) => entry.status === 'uploading').length;
    for (const entry of entries) {
      if (free <= 0) break;
      if (entry.status !== 'queued' || controllers.has(entry.key)) continue;
      start(entry);
      free--;
    }
  };

  return {
    getEntries: () => entries,
    getProgress: () => progress,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    add(files, prepare) {
      publish([
        ...entries,
        ...files.map(
          (file): UploadEntry<P> => ({
            key: `upload-${nextKey++}`,
            file,
            status: 'queued',
            progress: 0,
            payload: prepare(file),
          }),
        ),
      ]);
      pump();
    },
    remove(entry) {
      remove(entry);
      pump();
    },
    retry(entry) {
      update(entry.key, { status: 'queued', progress: 0 });
      pump();
    },
    setOptions(next) {
      options = next;
    },
    destroy() {
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
      const released = entries;
      publish([]);
      for (const entry of released) options.release?.(entry.payload);
    },
  };
}

/** A fila de um componente: nasce com ele e, ao desmontar, nada fica subindo nem preso na memória. */
export function useUploadQueue<T, P>(options: UploadQueueOptions<T, P>) {
  const [queue] = useState(() => createUploadQueue(options));
  useLayoutEffect(() => queue.setOptions(options));
  useEffect(() => () => queue.destroy(), [queue]);
  const entries = useUploadEntries(queue);
  return { entries, add: queue.add, remove: queue.remove, retry: queue.retry };
}

/** As entradas da fila, relidas a cada mudança dela. */
export function useUploadEntries<T, P>(queue: UploadQueue<T, P>): readonly UploadEntry<P>[] {
  return useSyncExternalStore(queue.subscribe, queue.getEntries);
}
