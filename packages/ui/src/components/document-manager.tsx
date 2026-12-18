import { type ComponentProps, type FormEvent, type ReactNode, type RefObject, useId, useRef, useState } from 'react';
import { cn } from '../lib/cn.js';
import { documentKind } from '../lib/document-kind.js';
import { formatBytes, hiddenFileInput, type RejectedFile, screenFiles } from '../lib/media-files.js';
import { useFocusFollows } from '../lib/focus-follows.js';
import { matchesSearch } from '../lib/search-text.js';
import { disabledControl, mobileTouchTarget, quietLink } from '../lib/styles.js';
import { type UploadEntry, type UploadOptions, useUploadQueue } from '../lib/upload-queue.js';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../primitives/dialog.js';
import { Input } from '../primitives/input.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../primitives/select.js';
import { Button } from './button.js';
import { ConfirmDialog } from './confirm-dialog.js';
import { EmptyState } from './empty-state.js';
import { Field } from './field.js';
import { Icon } from './icon.js';
import { IconButton, type IconButtonProps } from './icon-button.js';
import { RejectedFiles, UploadStatus, removalNotice, uploadDismissLabel } from './upload-status.js';

// Documentos de uma fazenda (ou de uma due diligence), agrupados pelas
// categorias da empresa. Não conhece R2 nem API: o envio é a função `upload`
// recebida, que reporta o progresso e respeita o cancelamento — a mesma fila
// do `MediaUploader`; baixar, editar e remover são de quem usa. Cada ação só
// aparece quando quem usa passa a função dela.

export type DocumentCategory = {
  id: string;
  name: string;
  /** Categoria inativa só aparece se tem documento, sem "Adicionar" e sem ser oferecida na troca. Omitido, é ativa. */
  active?: boolean;
};

/** Documento já enviado. */
export type DocumentItem = {
  id: string;
  categoryId: string;
  /** Nome do arquivo. */
  name: string;
  /** Tamanho em bytes. */
  size: number;
  /** Define o ícone; sem ele, vale a extensão do nome. */
  contentType?: string;
  /** Data do envio: `Date` ou ISO ("2026-07-24", "2026-07-24T14:30:00Z"). */
  uploadedAt: Date | string;
  notes?: string;
};

export type DocumentUploadOptions = UploadOptions & {
  /** Categoria em que o arquivo entra. */
  categoryId: string;
};

/** O que a edição de um documento traz: o nome **completo** (a extensão é fixa), a nota e a categoria (a atual, se não trocou). */
export type DocumentChanges = { name: string; notes: string; categoryId: string };

export type DocumentManagerProps<T> = Omit<ComponentProps<'div'>, 'children'> & {
  /** Categorias da empresa, na ordem de exibição; cada uma vira um grupo, mesmo vazia. */
  categories: DocumentCategory[];
  documents?: DocumentItem[];
  /** Envia um arquivo na categoria: reporta o progresso (0 a 100) e para quando `signal` aborta. Sem ela, não há "Adicionar". */
  upload?: (file: File, options: DocumentUploadOptions) => Promise<T>;
  /** Envio concluído: o resultado de `upload`, o arquivo e a categoria. */
  onUploaded?: (result: T, document: { file: File; categoryId: string }) => void;
  onDownload?: (document: DocumentItem) => void;
  /** Abre o documento (aba nova, a critério de quem usa). Só vale onde `canOpen` permite. */
  onOpen?: (document: DocumentItem) => void;
  /** Se o documento pode ser aberto no navegador; sem ela, nenhum nome vira botão de abrir. */
  canOpen?: (document: DocumentItem) => boolean;
  /** Nome, nota e categoria, ao salvar a edição. */
  onEdit?: (document: DocumentItem, changes: DocumentChanges) => void;
  /** Remoção confirmada. */
  onRemove?: (document: DocumentItem) => void;
  /** Tipos aceitos, na sintaxe do `accept` do `<input type="file">`; vazio aceita tudo. */
  accept?: string;
  /** Tamanho máximo de cada arquivo, em bytes. */
  maxSize?: number;
  /** Quantos arquivos sobem ao mesmo tempo. */
  concurrency?: number;
  disabled?: boolean;
  /** Há mais documentos do que a lista traz: exibe o aviso de que só os primeiros aparecem. */
  truncated?: boolean;
};

const dateFormat = new Intl.DateTimeFormat('pt-BR');

/** "24/07/2026". Data sem hora é do calendário, não um instante em UTC: não volta um dia no fuso do Brasil. */
function formatDate(value: Date | string) {
  const day = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.exec(value);
  if (day) {
    const [year, month, date] = value.split('-').map(Number) as [number, number, number];
    return dateFormat.format(new Date(year, month - 1, date));
  }
  return dateFormat.format(new Date(value));
}

export function DocumentManager<T>({
  className,
  categories,
  documents = [],
  upload,
  onUploaded,
  onDownload,
  onOpen,
  canOpen,
  onEdit,
  onRemove,
  accept = '',
  maxSize,
  concurrency = 3,
  disabled = false,
  truncated = false,
  ...props
}: DocumentManagerProps<T>) {
  const baseId = useId();
  const headingId = (category: DocumentCategory) => `${baseId}${category.id}`;
  const [query, setQuery] = useState('');
  const [rejected, setRejected] = useState<RejectedFile[]>([]);
  // o documento fica guardado depois de fechar: o título não some durante a animação de saída
  const [removal, setRemoval] = useState<{ document: DocumentItem; open: boolean } | null>(null);
  const [editing, setEditing] = useState<{ document: DocumentItem; open: boolean; opening: number } | null>(null);

  const queue = useUploadQueue<T, string>({
    // o dado de cada arquivo na fila é a categoria em que ele entra
    upload: (file, options, categoryId) => upload!(file, { ...options, categoryId }),
    concurrency,
    complete: (result, { file, payload: categoryId }) => onUploaded?.(result, { file, categoryId }),
  });

  // "Adicionar documentos": os arquivos primeiro, a categoria depois (no diálogo, se houver mais de uma ativa)
  const addInput = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const [choosing, setChoosing] = useState<{ files: File[]; open: boolean } | null>(null);
  const activeCategories = categories.filter((category) => category.active !== false);
  const canAdd = !!upload && activeCategories.length > 0;

  /** Triagem de tipo e tamanho: as recusas vão para a lista de recusados, o resto segue. */
  const screen = (files: File[]) => {
    const screened = screenFiles(files, { accept, maxSize });
    setRejected(screened.rejected);
    return screened.accepted;
  };
  const add = (category: DocumentCategory, files: File[]) => queue.add(screen(files), () => category.id);
  const addUncategorized = (files: File[]) => {
    const accepted = screen(files);
    if (accepted.length === 0) return;
    if (activeCategories.length === 1) queue.add(accepted, () => activeCategories[0]!.id);
    else setChoosing({ files: accepted, open: true });
  };

  // categoria inativa só aparece com documento (o documento nunca some da tela)
  const visibleCategories = categories.filter(
    (category) => category.active !== false || documents.some((item) => item.categoryId === category.id),
  );

  const groups = visibleCategories
    .map((category) => ({
      category,
      documents: documents.filter((item) => item.categoryId === category.id && matchesSearch(item.name, query)),
      entries: queue.entries.filter((entry) => entry.payload === category.id && matchesSearch(entry.file.name, query)),
    }))
    // só os grupos com documento ou envio: categoria vazia não repete o vazio (na busca, só os com resultado)
    .filter((group) => group.documents.length > 0 || group.entries.length > 0);
  const empty = documents.length === 0 && queue.entries.length === 0;
  // "Adicionar documentos" sai do vazio para a barra com o primeiro envio: o foco vai junto
  useFocusFollows(addButton, empty);

  // A barra (busca e "Adicionar documentos") só com algo na lista: sem documento, o vazio traz o botão.
  const searchable = documents.length > 0;
  const toolbar = visibleCategories.length > 0 && !empty && (searchable || canAdd);

  const addDocumentsButton = canAdd && (
    <Button
      ref={addButton}
      variant="secondary"
      icon="plus"
      disabled={disabled}
      className={cn(mobileTouchTarget.bar, 'max-mobile:w-full')}
      onClick={() => addInput.current?.click()}
    >
      Adicionar documentos
    </Button>
  );

  return (
    <div data-slot="document-manager" className={cn('flex flex-col gap-7', className)} {...props}>
      {toolbar && (
        <div className="flex flex-wrap items-center gap-4">
          {searchable && (
            <Input
              pill
              icon="search"
              type="search"
              placeholder="Buscar documentos"
              aria-label="Buscar documentos"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="min-w-[calc(4*var(--space-12))] flex-1"
            />
          )}
          {addDocumentsButton}
        </div>
      )}
      {canAdd && (
        <input
          ref={addInput}
          {...hiddenFileInput(addUncategorized)}
          accept={accept || undefined}
          disabled={disabled}
          aria-label="Selecionar documentos"
        />
      )}

      <RejectedFiles files={rejected} />

      {truncated && (
        <p role="status" className="m-0 text-sm text-text-muted">
          Mostrando os primeiros 1.000 documentos.
        </p>
      )}

      {visibleCategories.length === 0 ? (
        <EmptyState
          compact
          icon="file-text"
          title="Nenhuma categoria de documento"
          description="Cadastre as categorias da empresa para organizar os documentos."
        />
      ) : empty ? (
        <EmptyState
          compact
          icon="file-text"
          title="Nenhum documento"
          description="Matrícula, CAR, laudos e mapas da propriedade ficam aqui, separados por categoria."
          action={addDocumentsButton || undefined}
        />
      ) : groups.length === 0 ? (
        <EmptyState
          compact
          icon="search-x"
          title="Nenhum documento encontrado"
          description="Confira o nome digitado ou limpe a busca."
        />
      ) : (
        groups.map(({ category, documents: listed, entries }) => (
          <DocumentGroup
            key={category.id}
            category={category}
            headingId={headingId(category)}
            count={listed.length}
            accept={accept}
            disabled={disabled}
            onAdd={upload && category.active !== false ? (files) => add(category, files) : undefined}
          >
            {listed.map((item) => (
              <DocumentRow
                key={item.id}
                name={item.name}
                contentType={item.contentType}
                onOpen={onOpen && canOpen?.(item) ? () => onOpen(item) : undefined}
                disabled={disabled}
                meta={
                  <>
                    <span className="gv-num">{formatBytes(item.size)}</span> · {formatDate(item.uploadedAt)}
                  </>
                }
                notes={item.notes}
                actions={
                  <>
                    {onDownload && (
                      <RowAction
                        icon="download"
                        label={`Baixar ${item.name}`}
                        disabled={disabled}
                        onClick={() => onDownload(item)}
                      />
                    )}
                    {onEdit && (
                      <RowAction
                        icon="pencil"
                        label={`Editar ${item.name}`}
                        disabled={disabled}
                        onClick={() =>
                          setEditing((current) => ({ document: item, open: true, opening: (current?.opening ?? 0) + 1 }))
                        }
                      />
                    )}
                    {onRemove && (
                      <RowAction
                        icon="trash-2"
                        label={`Remover ${item.name}`}
                        disabled={disabled}
                        onClick={() => setRemoval({ document: item, open: true })}
                      />
                    )}
                  </>
                }
              />
            ))}
            {entries.map((entry) => (
              <QueueRow
                key={entry.key}
                entry={entry}
                disabled={disabled}
                onRemove={() => queue.remove(entry)}
                onRetry={() => queue.retry(entry)}
              />
            ))}
          </DocumentGroup>
        ))
      )}

      <ConfirmDialog
        open={removal?.open ?? false}
        onOpenChange={(open) => setRemoval((current) => current && { ...current, open })}
        title={`Remover ${removal?.document.name}?`}
        description={removalNotice(1)}
        confirmLabel="Remover"
        confirmIcon="trash-2"
        onConfirm={() => removal && onRemove?.(removal.document)}
        // o botão que abriu o diálogo saiu da lista com o documento: o foco vai para o título da categoria,
        // ou para "Adicionar documentos" se a categoria saiu junto (era o último documento dela)
        focusAfterConfirm={() => {
          const category = categories.find((item) => item.id === removal?.document.categoryId);
          return (category && document.getElementById(headingId(category))) || addButton.current;
        }}
      />

      <Dialog open={choosing?.open ?? false} onOpenChange={(open) => setChoosing((current) => current && { ...current, open })}>
        {choosing && (
          <ChooseCategoryDialog
            files={choosing.files}
            categories={activeCategories}
            returnFocus={addButton}
            onChoose={(category) => {
              queue.add(choosing.files, () => category.id);
              setChoosing({ ...choosing, open: false });
            }}
          />
        )}
      </Dialog>

      <Dialog open={editing?.open ?? false} onOpenChange={(open) => setEditing((current) => current && { ...current, open })}>
        {editing && (
          <EditDocumentDialog
            // cada abertura começa dos valores atuais, não do rascunho cancelado; o diálogo não desmonta ao fechar (animação de saída)
            key={`${editing.document.id}:${editing.opening}`}
            document={editing.document}
            categories={categories}
            onSave={(changes) => {
              onEdit?.(editing.document, changes);
              setEditing({ ...editing, open: false });
            }}
          />
        )}
      </Dialog>
    </div>
  );
}

type ChooseCategoryDialogProps = {
  files: File[];
  /** As categorias ativas, na ordem da empresa. */
  categories: DocumentCategory[];
  onChoose: (category: DocumentCategory) => void;
  /**
   * Para onde o foco volta ao fechar: o "Adicionar documentos". Com o primeiro envio ele sai do vazio para a
   * barra, e o gatilho que o Radix guardou já não está na tela.
   */
  returnFocus: RefObject<HTMLButtonElement | null>;
};

/** "Até três nomes" do que vai ser enviado: "laudo.pdf" ou "5 documentos: a.pdf, b.pdf, c.pdf e mais 2". */
function filesSummary(files: File[]) {
  if (files.length === 1) return files[0]!.name;
  const names = files
    .slice(0, 3)
    .map((file) => file.name)
    .join(', ');
  return `${files.length} documentos: ${names}${files.length > 3 ? ` e mais ${files.length - 3}` : ''}`;
}

/** Depois de escolher os arquivos, a categoria em que entram: um clique, sem confirmar. */
function ChooseCategoryDialog({ files, categories, onChoose, returnFocus }: ChooseCategoryDialogProps) {
  return (
    <DialogContent
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        returnFocus.current?.focus();
      }}
    >
      <DialogHeader>
        <DialogTitle>Em qual categoria?</DialogTitle>
        <DialogDescription className="wrap-anywhere">{filesSummary(files)}</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <ul aria-label="Categorias" className="flex flex-col gap-2">
          {categories.map((category) => (
            <li key={category.id}>
              <Button variant="secondary" block className="justify-start" onClick={() => onChoose(category)}>
                {category.name}
              </Button>
            </li>
          ))}
        </ul>
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="ghost">Cancelar</Button>
        </DialogClose>
      </DialogFooter>
    </DialogContent>
  );
}

type DocumentGroupProps = {
  category: DocumentCategory;
  headingId: string;
  /** Documentos enviados no grupo (os da busca, quando há busca). */
  count: number;
  accept: string;
  disabled: boolean;
  /** Arquivos escolhidos para a categoria; sem ela, não há "Adicionar". */
  onAdd?: (files: File[]) => void;
  /** Linhas de documento e de envio. */
  children: ReactNode[];
};

/** Uma categoria: título com a contagem, "Adicionar" e as linhas; sem linha, o vazio dela. */
function DocumentGroup({ category, headingId, count, accept, disabled, onAdd, children }: DocumentGroupProps) {
  const input = useRef<HTMLInputElement>(null);
  const nameId = `${headingId}-name`;
  const empty = children.flat().length === 0;
  return (
    <section aria-labelledby={nameId} className="flex flex-col gap-3">
      <header className="flex items-center justify-between gap-5">
        {/* alvo do foco quando o documento removido leva junto o botão que abriu a confirmação */}
        <h4 id={headingId} tabIndex={-1} className="text-sm font-semibold text-text-heading">
          <span id={nameId}>{category.name}</span>{' '}
          <span className="font-regular text-text-muted">
            · <span className="gv-num">{count}</span>
          </span>
        </h4>
        {onAdd && (
          <>
            <Button
              size="sm"
              variant="soft"
              icon="plus"
              aria-label={`Adicionar em ${category.name}`}
              disabled={disabled}
              onClick={() => input.current?.click()}
            >
              Adicionar
            </Button>
            <input
              ref={input}
              {...hiddenFileInput(onAdd)}
              accept={accept || undefined}
              disabled={disabled}
              aria-label={`Selecionar arquivos para ${category.name}`}
            />
          </>
        )}
      </header>
      <ul aria-label={`Documentos de ${category.name}`} className="flex flex-col">
        {children}
      </ul>
      {empty && <p className="m-0 py-4 text-sm text-text-muted">Nenhum documento nesta categoria.</p>}
    </section>
  );
}

type DocumentRowProps = {
  name: string;
  contentType?: string;
  /** Linha sob o nome: tamanho e data, ou a situação do envio. */
  meta: ReactNode;
  notes?: string;
  actions: ReactNode;
  /** Presente quando o documento abre no navegador: o nome vira o botão. */
  onOpen?: () => void;
  disabled?: boolean;
};

/** Linha da lista: ícone do tipo, nome, detalhes e as ações no fim. */
function DocumentRow({ name, contentType, meta, notes, actions, onOpen, disabled }: DocumentRowProps) {
  const kind = documentKind(name, contentType);
  return (
    <li aria-label={name} className="flex items-center gap-5 border-b border-border-subtle py-4 last:border-b-0">
      <span className="grid size-8 shrink-0 place-items-center rounded-sm bg-surface-sunken text-text-muted">
        <Icon name={kind.icon} size="sm" title={kind.label} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        {onOpen ? (
          <button
            type="button"
            aria-label={`Abrir ${name}`}
            disabled={disabled}
            onClick={onOpen}
            className={cn(quietLink, disabledControl, 'max-w-full justify-start text-left text-sm leading-snug')}
          >
            {/* até duas linhas no computador e inteiro no celular, quebrando em qualquer ponto: a extensão não some atrás das reticências */}
            <span className="line-clamp-2 wrap-anywhere max-mobile:line-clamp-none">{name}</span>
          </button>
        ) : (
          <span className="line-clamp-2 text-sm font-medium leading-snug wrap-anywhere text-text-body max-mobile:line-clamp-none">
            {name}
          </span>
        )}
        <span className="text-xs leading-snug text-text-muted">{meta}</span>
        {notes && <span className="text-xs leading-snug text-text-muted">{notes}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-1">{actions}</span>
    </li>
  );
}

type QueueRowProps = {
  entry: UploadEntry<string>;
  disabled: boolean;
  onRemove: () => void;
  onRetry: () => void;
};

/** Arquivo na fila de envio: o progresso ou a falha no lugar dos detalhes. */
function QueueRow({ entry, disabled, onRemove, onRetry }: QueueRowProps) {
  return (
    <DocumentRow
      name={entry.file.name}
      contentType={entry.file.type}
      meta={<UploadStatus entry={entry} disabled={disabled} onRetry={onRetry} className="pt-1" />}
      actions={
        // `finishing`: o arquivo já subiu e está sendo gravado; cancelar agora não desfaria nada
        <RowAction
          icon="x"
          label={uploadDismissLabel(entry)}
          disabled={disabled || entry.status === 'finishing'}
          onClick={onRemove}
        />
      }
    />
  );
}

/** Ação da linha: compacta no computador, alvo de toque de 48 no celular. */
function RowAction(props: Omit<IconButtonProps, 'size' | 'variant'>) {
  return <IconButton size="sm" variant="ghost" className={mobileTouchTarget.square} {...props} />;
}

type EditDocumentDialogProps = {
  document: DocumentItem;
  categories: DocumentCategory[];
  onSave: (changes: DocumentChanges) => void;
};

/** Separa o nome-base da extensão (com o ponto); sem extensão, ela é vazia. */
function splitExtension(name: string) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? { base: name.slice(0, dot), extension: name.slice(dot) } : { base: name, extension: '' };
}

/** Renomear (só o nome-base: a extensão é fixa), editar a nota e trocar a categoria; o nome não fica vazio. */
function EditDocumentDialog({ document, categories, onSave }: EditDocumentDialogProps) {
  const { base, extension } = splitExtension(document.name);
  const [name, setName] = useState(base);
  const [notes, setNotes] = useState(document.notes ?? '');
  const [categoryId, setCategoryId] = useState(document.categoryId);
  const [missingName, setMissingName] = useState(false);
  // só as ativas são oferecidas, mais a atual (mesmo inativa)
  const options = categories.filter((category) => category.active !== false || category.id === document.categoryId);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim()) {
      setMissingName(true);
      return;
    }
    onSave({ name: `${name.trim()}${extension}`, notes: notes.trim(), categoryId });
  };

  return (
    <DialogContent>
      <form noValidate onSubmit={submit} className="contents">
        <DialogHeader>
          <DialogTitle>Editar documento</DialogTitle>
          <DialogDescription>{document.name}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-6">
          <Field label="Nome" required error={missingName && 'Informe o nome do documento.'}>
            <Input
              value={name}
              suffix={extension || undefined}
              onChange={(event) => {
                setName(event.target.value);
                setMissingName(false);
              }}
            />
          </Field>
          <Field label="Categoria">
            <Select value={categoryId} onValueChange={setCategoryId}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {options.map((category) => (
                  <SelectItem key={category.id} value={category.id}>
                    {category.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Nota">
            <Input value={notes} onChange={(event) => setNotes(event.target.value)} />
          </Field>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost">Cancelar</Button>
          </DialogClose>
          <Button type="submit" icon="check">
            Salvar
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
