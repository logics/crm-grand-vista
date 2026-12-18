import {
  type ComponentProps,
  type DragEvent,
  type ReactNode,
  type SyntheticEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { cn } from '../lib/cn.js';
import { dangerText, focusRing, mediaFill, mediaFrame, mobileTouchTarget } from '../lib/styles.js';
import { type FieldControlProps, useFieldControl } from '../lib/field-control.js';
import { formatBytes, type RejectedFile, screenFiles } from '../lib/media-files.js';
import { useReorder } from '../lib/reorder.js';
import { ReorderStatus } from '../lib/reorder-status.js';
import {
  type UploadEntry,
  type UploadOptions,
  type UploadQueue,
  type UploadQueueOptions,
  createUploadQueue,
  useUploadEntries,
} from '../lib/upload-queue.js';
import { Badge } from './badge.js';
import { Button } from './button.js';
import { ConfirmDialog } from './confirm-dialog.js';
import { Icon, type IconName } from './icon.js';
import { IconButton, type IconButtonProps } from './icon-button.js';
import { Checkbox } from '../primitives/checkbox.js';
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '../primitives/popover.js';
import { RejectedFiles, UploadStatus, removalNotice, uploadDismissLabel } from './upload-status.js';

// Envio de fotos e vídeos de uma galeria. Não conhece R2 nem API: o envio é a
// função `upload` recebida, que reporta o progresso e respeita o cancelamento;
// gravar o resultado, remover e reordenar são de quem usa. Antes de subir, cada
// arquivo ganha uma prévia local, de onde saem largura, altura e duração.

export type MediaKind = 'photo' | 'video';

export type MediaUploadOptions = UploadOptions;

/** O arquivo enviado e o que a prévia leu dele, para quem grava. */
export type UploadedMedia = {
  file: File;
  kind: MediaKind;
  width?: number;
  height?: number;
  /** Só de vídeo, arredondada para o segundo. */
  durationSeconds?: number;
};

/** Mídia já enviada, na ordem de exibição. */
export type MediaItem = {
  id: string;
  kind: MediaKind;
  /** Nome da mídia nos rótulos ("Abrir …", "Ações de …") e, sem `caption`, embaixo da miniatura. */
  name: string;
  /**
   * Legenda embaixo da miniatura, no lugar do nome. Nula: nada embaixo (a foto fala por si). Ausente: o nome,
   * como antes. Quem usa decide se o nome do arquivo aparece: na galeria da fazenda, nunca.
   */
  caption?: string | null;
  /** Texto alternativo da miniatura; sem ele, o nome do arquivo. */
  alt?: string;
  /** Endereço da miniatura; sem ele, fica o espaço em areia. */
  thumbnail?: string;
  /** Selo de texto sobre a miniatura, no canto inferior esquerdo ("Capa"). */
  badge?: string;
};

/** Item do menu "⋯" do ladrilho: o que fazer com a mídia, decidido por quem usa o componente. */
export type MediaTileAction = {
  label: string;
  icon?: IconName;
  onSelect: () => void;
  disabled?: boolean;
  /** `danger`: a ação destrói (Remover), em vermelho. */
  tone?: 'danger';
};

type Dimensions = Pick<UploadedMedia, 'width' | 'height' | 'durationSeconds'>;

/** Prévia de um arquivo na fila e a leitura das dimensões, que termina num evento do elemento. */
type Preview = {
  kind: MediaKind;
  url: string;
  dimensions: Promise<Dimensions>;
  settle: (dimensions: Dimensions) => void;
};

function createPreview(file: File): Preview {
  let settle!: Preview['settle'];
  const dimensions = new Promise<Dimensions>((resolve) => {
    settle = resolve;
  });
  const kind = file.type.startsWith('video/') ? 'video' : 'photo';
  const preview: Preview = { kind, url: URL.createObjectURL(file), dimensions, settle };
  // As dimensões saem de um elemento solto, não do ladrilho da fila: com a grade desmontada (a fila
  // externa segue enviando em outra tela), nada renderiza o ladrilho e a foto esperaria o prazo à toa.
  // O ladrilho também reporta (`settle` aceita só a primeira resposta).
  if (typeof document !== 'undefined') {
    if (kind === 'video') {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.muted = true;
      const done = (dimensions: Dimensions) => {
        settle(dimensions);
        // a leitura acabou: o elemento solto não segura o arquivo decodificado
        video.onloadedmetadata = video.onerror = null;
        video.removeAttribute('src');
        video.load();
      };
      video.onloadedmetadata = () => done(readDimensions(video));
      video.onerror = () => done({});
      video.src = preview.url;
    } else {
      const image = new Image();
      const done = (dimensions: Dimensions) => {
        settle(dimensions);
        // a leitura acabou: o elemento solto não segura a imagem decodificada
        image.onload = image.onerror = null;
        image.removeAttribute('src');
      };
      image.onload = () => done(readDimensions(image));
      image.onerror = () => done({});
      image.src = preview.url;
    }
  }
  return preview;
}

function readDimensions(element: HTMLImageElement | HTMLVideoElement): Dimensions {
  if (element instanceof HTMLVideoElement) {
    return {
      width: element.videoWidth,
      height: element.videoHeight,
      durationSeconds: Number.isFinite(element.duration) ? Math.round(element.duration) : undefined,
    };
  }
  return { width: element.naturalWidth, height: element.naturalHeight };
}

const kindLabel = { photo: 'Foto', video: 'Vídeo' } as const satisfies Record<MediaKind, string>;

/** Ladrilhos de 160px (4 × --space-10) no mínimo, quantos couberem na linha. */
const tileGrid = 'grid grid-cols-[repeat(auto-fill,minmax(calc(4*var(--space-10)),1fr))] gap-5';

/** Sem resposta da prévia nesse prazo, o resultado sai sem dimensões e a vaga se libera. */
const dimensionsTimeout = 5000;

/** A fila interna de quem usa uma fila de fora nunca recebe arquivo; o envio dela não existe. */
const noUpload = () => Promise.reject(new Error('MediaUploader sem `upload` nem `queue`.'));

const withoutDimensions = () =>
  new Promise<Dimensions>((resolve) => {
    setTimeout(() => resolve({}), dimensionsTimeout);
  });

/** A prévia local de um arquivo na fila, de onde saem as dimensões. */
export type MediaPreview = Preview;

/** Uma fila de envio de mídia; `createMediaUploadQueue` cria uma que vive fora da árvore de componentes. */
export type MediaUploadQueue<T> = UploadQueue<T, MediaPreview>;

type MediaQueueConfig<T> = {
  upload: (file: File, options: MediaUploadOptions) => Promise<T>;
  onUploaded?: (result: T, media: UploadedMedia) => void | Promise<void>;
  concurrency?: number;
};

function mediaQueueOptions<T>({ upload, onUploaded, concurrency = 3 }: MediaQueueConfig<T>): UploadQueueOptions<T, Preview> {
  return {
    // a prévia é interna: não vai para o `upload` de quem usa
    upload: (file, options) => upload(file, options),
    concurrency,
    release: (preview) => URL.revokeObjectURL(preview.url),
    async complete(result, { file, payload }) {
      const dimensions = await Promise.race([payload.dimensions, withoutDimensions()]);
      await onUploaded?.(result, { file, kind: payload.kind, ...dimensions });
    },
  };
}

/**
 * Cria uma fila de envio que não pertence a um componente: passada a `MediaUploader` por `queue`,
 * ela sobrevive à desmontagem dele e segue enviando (o envio e a gravação são os desta fila, de quem
 * a criou). Quem a cria decide quando descartá-la, com `destroy()`.
 */
export function createMediaUploadQueue<T>(config: MediaQueueConfig<T>): MediaUploadQueue<T> {
  return createUploadQueue(mediaQueueOptions(config));
}

export type MediaUploaderProps<T> = Omit<ComponentProps<'div'>, 'children'> & {
  /**
   * Fila de fora (`createMediaUploadQueue`): o componente mostra e enfileira nela, mas não a cria
   * nem a destrói; o envio, a gravação e o paralelismo são de quem a criou, e `upload`, `onUploaded`
   * e `concurrency` não valem.
   */
  queue?: MediaUploadQueue<T>;
  /** Envia um arquivo: reporta o progresso (0 a 100) por `onProgress` e para quando `signal` aborta. Obrigatório sem `queue`. */
  upload?: (file: File, options: MediaUploadOptions) => Promise<T>;
  /**
   * Envio concluído: o resultado de `upload` e o arquivo com as dimensões lidas. Se devolve uma promessa,
   * o arquivo só sai da fila quando ela termina: a gravação que ainda está em voo conta como envio em curso.
   */
  onUploaded?: (result: T, media: UploadedMedia) => void | Promise<void>;
  /** Quantos arquivos sobem ao mesmo tempo. */
  concurrency?: number;
  /** Mídia já enviada, na ordem de exibição. */
  items?: MediaItem[];
  /** Nova ordem, pelos ids, ao soltar um item movido. Sem ela, a grade não reordena. */
  onReorder?: (ids: string[]) => void;
  /** Remoção confirmada. Sem ela, a grade não remove. */
  onRemove?: (item: MediaItem) => void;
  /** Clique na miniatura de um item enviado (o visualizador). Sem ele, a miniatura não é botão. */
  onOpen?: (item: MediaItem) => void;
  /**
   * Os itens do menu "⋯" de cada ladrilho, escolhidos por quem usa. Lista vazia (ou sem a prop): sem
   * menu. A alça de arrastar não entra aqui: segue visível no canto do ladrilho.
   */
  tileActions?: (item: MediaItem) => MediaTileAction[];
  /** Tipos aceitos, na sintaxe do `accept` do `<input type="file">`. */
  accept?: string;
  /**
   * Triagem própria de quem usa, antes da fila e do `accept`: devolve o motivo da recusa (a
   * frase que segue o nome do arquivo na lista de recusados) ou `null` se o arquivo pode seguir.
   */
  screen?: (file: File) => string | null;
  /** A miniatura de um item enviado não carregou (a URL assinada pode ter vencido): quem usa pode pedir uma nova. */
  onThumbnailError?: (item: MediaItem) => void;
  /** A miniatura de um item enviado carregou: quem recupera URL vencida libera aquele item para uma próxima expiração. */
  onThumbnailLoad?: (item: MediaItem) => void;
  /**
   * Modo de seleção: cada ladrilho enviado ganha uma caixa de seleção, a alça de arrastar some (e o
   * arrastar desliga) e o clique na miniatura alterna a seleção em vez de abrir. O "⋯" segue. A
   * seleção é de quem usa (`selectedIds`), que também desenha a barra de ações.
   */
  selectable?: boolean;
  /** Ids dos itens selecionados; só vale com `selectable`. */
  selectedIds?: readonly string[];
  /** A nova seleção, em ordem de escolha, ao marcar ou desmarcar um item. */
  onSelectionChange?: (ids: string[]) => void;
  /** Tamanho máximo de cada arquivo, em bytes. */
  maxSize?: number;
  /** Quantos arquivos a galeria comporta, contando os já enviados. */
  maxFiles?: number;
  /** Rótulo do botão de envio. */
  uploadLabel?: string;
  /** Convite da área de envio. */
  dropLabel?: string;
  /** Rótulo do espaço em areia quando não há mídia. */
  placeholder?: string;
  /**
   * O que fica na linha do botão de envio (título, contagem, ações da galeria). Com mídia, a área
   * tracejada recolhe e o botão vai para o fim desta linha; sem mídia, a linha fica acima da área.
   */
  header?: ReactNode;
  /** Somente leitura (quem não pode enviar): sem botão, sem área de envio e sem aceitar o que é solto. */
  readOnly?: boolean;
  /**
   * A lista ainda não chegou: quantos itens são esperados (a contagem já conhecida). Mostra até 8
   * molduras em areia no lugar do vazio, que seria falso; 0 ou ausente, sem carregamento.
   */
  loading?: number;
  disabled?: boolean;
};

export function MediaUploader<T>({
  className,
  queue: externalQueue,
  upload,
  onUploaded,
  items = [],
  onReorder,
  onRemove,
  onOpen,
  tileActions,
  selectable = false,
  selectedIds = [],
  onSelectionChange,
  accept = 'image/*,video/*',
  screen: screenFile,
  onThumbnailError,
  onThumbnailLoad,
  maxSize,
  maxFiles,
  concurrency = 3,
  uploadLabel = 'Enviar fotos',
  dropLabel = 'Arraste fotos e vídeos para cá',
  placeholder = 'Fotos da propriedade',
  header,
  readOnly = false,
  loading = 0,
  disabled = false,
  id,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
  'aria-required': ariaRequired,
  ...props
}: MediaUploaderProps<T>) {
  // o botão de envio é o controle que o `Field` nomeia e descreve
  const control = useFieldControl<FieldControlProps>({
    id,
    'aria-describedby': ariaDescribedBy,
    'aria-invalid': ariaInvalid,
    'aria-required': ariaRequired,
  });
  const input = useRef<HTMLInputElement>(null);
  const uploadButton = useRef<HTMLButtonElement>(null);
  const [rejected, setRejected] = useState<RejectedFile[]>([]);
  const [dragging, setDragging] = useState(false);
  // o item fica guardado depois de fechar: o título não some durante a animação de saída
  const [removal, setRemoval] = useState<{ item: MediaItem; open: boolean } | null>(null);

  // A fila interna só trabalha sem `queue`; com ela, fica parada e vazia.
  const [ownQueue] = useState(() => createMediaUploadQueue<T>({ upload: upload ?? noUpload, onUploaded, concurrency }));
  useLayoutEffect(() => {
    ownQueue.setOptions(mediaQueueOptions({ upload: upload ?? noUpload, onUploaded, concurrency }));
  });
  useEffect(() => () => ownQueue.destroy(), [ownQueue]);
  const queue = externalQueue ?? ownQueue;
  const queueEntries = useUploadEntries(queue);

  const reorder = useReorder({
    items,
    getId: (item) => item.id,
    getLabel: (item) => item.name,
    onReorder,
    disabled: disabled || selectable,
  });

  // o último item clicado é a âncora do intervalo: Shift + clique leva o intervalo inteiro ao estado novo do clicado
  const selectionAnchor = useRef<string | null>(null);
  const toggleSelection = (id: string, range: boolean) => {
    const select = !selectedIds.includes(id);
    const ids = reorder.ordered.map((item) => item.id);
    const from = range && selectionAnchor.current !== null ? ids.indexOf(selectionAnchor.current) : -1;
    const to = ids.indexOf(id);
    const span = from === -1 ? [id] : ids.slice(Math.min(from, to), Math.max(from, to) + 1);
    selectionAnchor.current = id;
    onSelectionChange?.(
      select
        ? [...selectedIds, ...span.filter((other) => !selectedIds.includes(other))]
        : selectedIds.filter((other) => !span.includes(other)),
    );
  };

  const add = (files: File[]) => {
    const refused: RejectedFile[] = [];
    const candidates = files.filter((file) => {
      const reason = screenFile?.(file) ?? null;
      if (reason === null) return true;
      refused.push({ file, reason });
      return false;
    });
    const screened = screenFiles(candidates, {
      accept,
      maxSize,
      maxFiles,
      current: items.length + queueEntries.length,
    });
    setRejected([...refused, ...screened.rejected]);
    queue.add(screened.accepted, createPreview);
  };

  // só arquivos do sistema: o arrastar da grade é reordenação, não envio
  const acceptsDrag = (event: DragEvent) => !disabled && !readOnly && event.dataTransfer.types.includes('Files');
  const dropZone = {
    onDragOver(event: DragEvent) {
      if (!acceptsDrag(event)) return;
      event.preventDefault();
      setDragging(true);
    },
    onDragLeave(event: DragEvent) {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop(event: DragEvent) {
      if (!acceptsDrag(event)) return;
      event.preventDefault();
      setDragging(false);
      add(Array.from(event.dataTransfer.files));
    },
  };

  const limits = [
    maxSize !== undefined && `Até ${formatBytes(maxSize)} por arquivo`,
    maxFiles !== undefined && `até ${maxFiles} arquivos`,
  ].filter(Boolean);

  // carregando conta como mídia: o envio já fica no cabeçalho, onde estará quando a lista chegar
  const placeholders = items.length === 0 ? Math.min(loading, 8) : 0;
  const hasMedia = items.length > 0 || queueEntries.length > 0 || placeholders > 0;
  // o teto anunciado antes de escolher: perto dele, quantos ainda cabem; nele, o envio desliga
  const remaining = maxFiles === undefined ? null : maxFiles - items.length - queueEntries.length;
  const full = remaining !== null && remaining <= 0;
  const capacityText =
    remaining === null || remaining > Math.max(10, maxFiles! / 10)
      ? null
      : full
        ? `Limite de ${maxFiles} arquivos atingido`
        : remaining === 1
          ? 'Cabe mais 1 arquivo'
          : `Cabem mais ${remaining} arquivos`;
  const limitsText = limits.length > 0 && <span className="text-xs text-text-muted">{limits.join(' · ')}</span>;
  const uploadControls = !readOnly && (
    <>
      <Button
        ref={uploadButton}
        variant="secondary"
        size={hasMedia ? 'sm' : 'md'}
        icon="upload"
        disabled={disabled || full}
        onClick={() => input.current?.click()}
        {...control}
      >
        {uploadLabel}
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={accept}
        disabled={disabled}
        aria-label="Selecionar arquivos"
        onChange={(event) => {
          add(Array.from(event.target.files ?? []));
          // limpa a seleção: escolher o mesmo arquivo de novo dispara outra vez
          event.target.value = '';
        }}
      />
    </>
  );
  // o espaço em areia da foto, com o rótulo do que vai ali
  const emptyFrame = (
    <span className={cn(mediaFrame, 'aspect-4/3 w-[calc(4*var(--space-10))]')}>
      <span className="gv-eyebrow">{placeholder}</span>
    </span>
  );

  return (
    <div
      data-slot="media-uploader"
      data-disabled={disabled || undefined}
      className={cn('relative flex flex-col gap-6', className)}
      // com mídia, a grade inteira recebe o que é solto (sem mídia, só a área tracejada)
      {...(hasMedia ? dropZone : {})}
      {...props}
    >
      {(header || (hasMedia && uploadControls)) && (
        <div data-slot="media-uploader-header" className="flex flex-wrap items-center gap-3">
          {header}
          {hasMedia && uploadControls && (
            <div className="ml-auto flex items-center gap-3">
              {capacityText && <span className="text-xs text-text-muted">{capacityText}</span>}
              {uploadControls}
            </div>
          )}
        </div>
      )}

      {!hasMedia &&
        (readOnly ? (
          <div className="flex justify-center py-6">{emptyFrame}</div>
        ) : (
          <div
            role="region"
            aria-label="Área de envio"
            data-dragging={dragging || undefined}
            data-disabled={disabled || undefined}
            // a superfície dos campos: branca com filete em repouso, contorno dourado e
            // anel de foco ao receber arquivos, afundada quando desabilitada
            className={cn(
              'flex flex-col items-center gap-4 rounded-media border border-dashed border-border-default bg-surface-card px-7 py-9 text-center',
              'transition-control data-dragging:border-brand-accent data-dragging:shadow-ring-focus',
              'data-disabled:cursor-not-allowed data-disabled:bg-surface-sunken',
            )}
            {...dropZone}
          >
            {emptyFrame}
            {/* no toque não há o que arrastar: fica só o botão */}
            <p className="m-0 text-sm text-text-muted pointer-coarse:hidden">{dropLabel}</p>
            {uploadControls}
            {limitsText}
          </div>
        ))}

      {hasMedia && dragging && (
        // o convite só durante o arrasto: contorno dourado sobre a grade, sem tirar nada do lugar
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-3 z-10 flex flex-col items-center justify-center gap-2 rounded-media border border-dashed border-brand-accent bg-surface-card/85 shadow-ring-focus"
        >
          <p className="m-0 text-sm font-medium text-text-body">{dropLabel}</p>
          {limitsText}
        </div>
      )}

      <RejectedFiles files={rejected} />

      {placeholders > 0 && (
        <div role="status" aria-label="Carregando mídia">
          <span className="sr-only">Carregando…</span>
          <div aria-hidden="true" className={tileGrid}>
            {Array.from({ length: placeholders }, (_, index) => (
              <span key={index} data-slot="media-placeholder" className={cn(mediaFrame, 'aspect-4/3')} />
            ))}
          </div>
        </div>
      )}

      {items.length > 0 && (
        <ul aria-label="Mídia enviada" className={tileGrid} {...reorder.listProps}>
          {reorder.ordered.map((item) => (
            <MediaTile
              key={item.id}
              data-media-id={item.id}
              name={item.name}
              caption={item.caption === undefined ? item.name : item.caption}
              onOpen={onOpen && (() => onOpen(item))}
              selection={
                selectable
                  ? {
                      checked: selectedIds.includes(item.id),
                      onToggle: (range) => toggleSelection(item.id, range),
                      disabled,
                    }
                  : undefined
              }
              moving={reorder.movingId === item.id}
              {...reorder.itemProps(item)}
              thumbnail={
                item.thumbnail ? (
                  <img
                    src={item.thumbnail}
                    alt={item.alt ?? item.name}
                    loading="lazy"
                    className={mediaFill}
                    onError={onThumbnailError && (() => onThumbnailError(item))}
                    onLoad={onThumbnailLoad && (() => onThumbnailLoad(item))}
                  />
                ) : (
                  <KindPlaceholder kind={item.kind} />
                )
              }
              badge={item.kind === 'video' && item.thumbnail && <Icon name="video" title={kindLabel.video} />}
              label={
                item.badge && (
                  <Badge size="sm" tone="gold">
                    {item.badge}
                  </Badge>
                )
              }
              start={
                onReorder && (
                  // a alça é do teclado (o mouse arrasta o ladrilho inteiro): no toque, só cobriria a foto
                  <TileAction
                    icon="grip-vertical"
                    label={`Mover ${item.name}`}
                    className="pointer-coarse:hidden"
                    {...reorder.handleProps(item)}
                  />
                )
              }
              end={
                (onRemove || tileActions) && (
                  <div className="flex items-center gap-2">
                    {tileActions && <TileMenu item={item} actions={tileActions(item)} disabled={disabled} />}
                    {onRemove && (
                      <TileAction
                        icon="trash-2"
                        label={`Remover ${item.name}`}
                        disabled={disabled}
                        className={mobileTouchTarget.overlay}
                        onClick={() => setRemoval({ item, open: true })}
                      />
                    )}
                  </div>
                )
              }
            />
          ))}
        </ul>
      )}

      {/* depois da mídia enviada: o ladrilho concluído vira foto no mesmo ponto da grade, sem salto */}
      {queueEntries.length > 0 && (
        <ul aria-label="Envios em andamento" className={tileGrid}>
          {queueEntries.map((entry) => (
            <QueueTile key={entry.key} entry={entry} disabled={disabled} onRemove={queue.remove} onRetry={queue.retry} />
          ))}
        </ul>
      )}

      <ReorderStatus reorder={reorder} />

      <ConfirmDialog
        open={removal?.open ?? false}
        onOpenChange={(open) => setRemoval((current) => current && { ...current, open })}
        title={`Remover ${removal?.item.name}?`}
        description={removalNotice(1)}
        confirmLabel="Remover"
        confirmIcon="trash-2"
        onConfirm={() => removal && onRemove?.(removal.item)}
        // o botão que abriu o diálogo saiu da grade com o item: o foco vai para o envio
        focusAfterConfirm={() => uploadButton.current}
      />
    </div>
  );
}

type QueueTileProps = {
  entry: UploadEntry<Preview>;
  disabled: boolean;
  onRemove: (entry: UploadEntry<Preview>) => void;
  onRetry: (entry: UploadEntry<Preview>) => void;
};

/** Arquivo na fila: a prévia local, de onde saem as dimensões, e o progresso ou a falha. */
function QueueTile({ entry, disabled, onRemove, onRetry }: QueueTileProps) {
  const { file, payload: preview } = entry;
  const failed = entry.status === 'error';
  // HEIC no Chrome, vídeo sem codec: sem prévia, fica a areia; o envio segue
  const [unreadable, setUnreadable] = useState(false);
  const media = {
    'data-preview': file.name,
    className: cn(mediaFill, !failed && 'opacity-60'),
    onError: () => {
      preview.settle({});
      setUnreadable(true);
    },
  };
  return (
    <MediaTile
      name={file.name}
      thumbnail={
        unreadable ? (
          <KindPlaceholder kind={preview.kind} />
        ) : preview.kind === 'video' ? (
          <video
            {...media}
            src={preview.url}
            muted
            preload="metadata"
            onLoadedMetadata={(event: SyntheticEvent<HTMLVideoElement>) => preview.settle(readDimensions(event.currentTarget))}
          />
        ) : (
          <img {...media} src={preview.url} alt="" onLoad={(event) => preview.settle(readDimensions(event.currentTarget))} />
        )
      }
      end={<TileAction icon="x" label={uploadDismissLabel(entry)} disabled={disabled} onClick={() => onRemove(entry)} />}
    >
      <UploadStatus entry={entry} disabled={disabled} onRetry={() => onRetry(entry)} />
    </MediaTile>
  );
}

/** Botão no canto da miniatura: branco com filete, para destacar sobre a foto. */
function TileAction(props: Omit<IconButtonProps, 'size' | 'variant'>) {
  return <IconButton size="sm" variant="outline" {...props} />;
}

/** O "⋯" do ladrilho: um popover com os itens de quem usa; cada escolha fecha o menu e devolve o foco ao gatilho. */
function TileMenu({ item, actions, disabled }: { item: MediaItem; actions: MediaTileAction[]; disabled: boolean }) {
  if (actions.length === 0) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton
          icon="more-horizontal"
          label={`Ações de ${item.name}`}
          size="sm"
          variant="outline"
          disabled={disabled}
          className={mobileTouchTarget.overlay}
        />
      </PopoverTrigger>
      {/* largura mínima de 160 px (4 × espaço 10), para o rótulo mais longo não quebrar */}
      <PopoverContent align="end" className="flex w-auto min-w-[calc(4*var(--space-10))] flex-col gap-1 p-2">
        {actions.map((action) => (
          <PopoverClose asChild key={action.label}>
            <Button
              variant="ghost"
              size="sm"
              icon={action.icon}
              disabled={action.disabled}
              data-tone={action.tone}
              className={cn('justify-start', mobileTouchTarget.bar, action.tone === 'danger' && dangerText)}
              onClick={action.onSelect}
            >
              {action.label}
            </Button>
          </PopoverClose>
        ))}
      </PopoverContent>
    </Popover>
  );
}

/** Sem miniatura: o rótulo do tipo sobre a areia do ladrilho, nunca imagem genérica. */
function KindPlaceholder({ kind }: { kind: MediaKind }) {
  return <span className="gv-eyebrow">{kindLabel[kind]}</span>;
}

type MediaTileProps = Omit<ComponentProps<'li'>, 'children'> & {
  name: string;
  /** Texto embaixo da miniatura; nulo, nenhum. Sem a prop, o nome. */
  caption?: string | null;
  /** Clique na miniatura: um botão sobre ela, abaixo dos botões dos cantos. */
  onOpen?: () => void;
  thumbnail: ReactNode;
  /** Marca no canto inferior da miniatura (vídeo). */
  badge?: ReactNode;
  /** Selo de texto no canto inferior esquerdo ("Capa"); com o `badge` do vídeo, os dois ficam lado a lado. */
  label?: ReactNode;
  /** Botão no canto superior esquerdo da miniatura. */
  start?: ReactNode;
  /** Botão no canto superior direito da miniatura. */
  end?: ReactNode;
  /** Modo de seleção: a caixa no canto superior esquerdo no lugar da alça, e o clique na miniatura alterna (`range` com Shift). */
  selection?: { checked: boolean; onToggle: (range: boolean) => void; disabled: boolean };
  /** Item sendo movido: anel dourado. */
  moving?: boolean;
  /** Situação sob o nome: progresso, falha. */
  children?: ReactNode;
};

/** Ladrilho da grade: miniatura sobre a areia, nome e situação. */
function MediaTile({
  className,
  name,
  caption = name,
  onOpen,
  thumbnail,
  badge,
  label,
  start,
  end,
  selection,
  moving = false,
  children,
  ...props
}: MediaTileProps) {
  return (
    <li aria-label={name} className={cn('flex min-w-0 flex-col gap-3', className)} {...props}>
      {/* 4:3, a proporção das fotos de campo */}
      <div
        className={cn(
          mediaFrame,
          'aspect-4/3 transition-shadow',
          moving && 'shadow-ring-focus',
          // selecionado é verde (o dourado é o foco e o selo "Capa": uma peça dourada por vista)
          selection?.checked && 'ring-2 ring-brand-primary',
        )}
      >
        {thumbnail}
        {selection && (
          // só para o mouse e o toque: o teclado e o leitor de tela usam a caixa de seleção
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            disabled={selection.disabled}
            className="absolute inset-0 cursor-pointer rounded-media"
            onClick={(event) => selection.onToggle(event.shiftKey)}
          />
        )}
        {onOpen && !selection && (
          <button
            type="button"
            aria-label={`Abrir ${name}`}
            className={cn('absolute inset-0 cursor-pointer rounded-media', focusRing)}
            onClick={onOpen}
          />
        )}
        {(badge || label) && (
          <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-2">
            {badge && (
              <span className="grid size-control-height-sm place-items-center rounded-pill bg-surface-card text-text-body shadow-xs">
                {badge}
              </span>
            )}
            {label}
          </div>
        )}
        {selection ? (
          <div className="absolute top-3 left-3">
            <Checkbox
              aria-label={`Selecionar ${name}`}
              checked={selection.checked}
              disabled={selection.disabled}
              className={mobileTouchTarget.overlay}
              // o clique (e não `onCheckedChange`) traz o Shift; Espaço chega aqui como clique também
              onClick={(event) => {
                event.preventDefault();
                selection.onToggle(event.shiftKey);
              }}
            />
          </div>
        ) : (
          start && <div className="absolute top-3 left-3">{start}</div>
        )}
        {end && <div className="absolute top-3 right-3">{end}</div>}
      </div>
      {caption && <span className="truncate text-xs text-text-muted">{caption}</span>}
      {children}
    </li>
  );
}
