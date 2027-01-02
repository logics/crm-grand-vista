// Receitas de classe que mais de um primitivo usa. Um ajuste visual de foco,
// campo ou superfície flutuante muda aqui e vale para todos.

/** Anel dourado de foco do teclado (`--ring-focus`). */
export const focusRing = 'outline-none focus-visible:shadow-ring-focus';

/**
 * Botão com cara de link em texto (verde, dourado no hover, anel de foco):
 * ação secundária dentro de um conteúdo, como "Ver tudo". O glifo ao lado do
 * rótulo fica alinhado; o tamanho do texto é de quem usa.
 */
export const textLink = `inline-flex cursor-pointer items-center gap-1 rounded-xs font-medium text-text-link transition-control hover:text-text-link-hover ${focusRing}`;

/**
 * Botão sem moldura que herda a cor do texto em volta e escurece no hover,
 * com o anel de foco: o cabeçalho ordenável da `DataTable`.
 */
export const quietButton = `inline-flex cursor-pointer items-center gap-2 rounded-xs transition-control hover:text-text-body ${focusRing}`;

/**
 * Link discreto, numa lista onde só alguns itens abrem: o texto na cor do corpo, como os vizinhos que
 * não abrem, sublinhado em cinza discreto; no hover, o sublinhado e o texto ganham a cor de link.
 */
export const quietLink = `inline-flex cursor-pointer items-center gap-1 rounded-xs font-medium text-text-body underline decoration-text-faint underline-offset-2 transition-control hover:text-text-link hover:decoration-text-link ${focusRing}`;

/** Controle desabilitado: esmaecido e sem clique. */
export const disabledControl =
  'disabled:cursor-not-allowed disabled:opacity-45 data-disabled:cursor-not-allowed data-disabled:opacity-45';

/**
 * Superfície de campo de formulário: branca com filete em repouso (o filete a
 * separa do cartão branco; o afundado do export quase não se separava do fundo
 * da tela); contorno dourado e anel de foco quando focada ou aberta; contorno
 * vermelho quando `aria-invalid`; afundada e esmaecida quando desabilitada.
 */
export const fieldSurface = [
  'bg-surface-card text-text-body inset-ring inset-ring-border-default outline-none transition-control',
  'focus-visible:inset-ring-brand-accent focus-visible:shadow-ring-focus',
  'data-[state=open]:inset-ring-brand-accent data-[state=open]:shadow-ring-focus',
  'aria-invalid:inset-ring-status-danger-fg aria-invalid:focus-visible:shadow-ring-danger',
  'disabled:bg-surface-sunken data-disabled:bg-surface-sunken',
  disabledControl,
].join(' ');

/**
 * Campo de várias linhas (o `Textarea`): a superfície de `fieldSurface` no
 * próprio `<textarea>`, sem moldura. Redimensiona só na vertical, para não
 * estourar a largura da coluna do formulário.
 */
export const textareaField = [
  fieldSurface,
  'block w-full min-w-0 resize-y rounded-input px-5 py-4 text-sm leading-normal placeholder:text-text-faint',
].join(' ');

/**
 * A mesma superfície de `fieldSurface`, numa moldura em volta do campo (o
 * `Input` com ícone, prefixo e sufixo; o gatilho do `AsyncCombobox`): reage a
 * `focus-within`, ao `aria-expanded` (lista aberta), ao `aria-invalid` e ao
 * `disabled` do filho. As duas mudam juntas.
 */
export const fieldFrameSurface = [
  'bg-surface-card text-text-body inset-ring inset-ring-border-default transition-control',
  'focus-within:inset-ring-brand-accent focus-within:shadow-ring-focus',
  'has-[[aria-expanded=true]]:inset-ring-brand-accent has-[[aria-expanded=true]]:shadow-ring-focus',
  'has-[[aria-invalid=true]]:inset-ring-status-danger-fg has-[[aria-invalid=true]]:focus-within:shadow-ring-danger',
  'has-disabled:cursor-not-allowed has-disabled:bg-surface-sunken has-disabled:opacity-45',
].join(' ');

/**
 * O `<input>` dentro de uma moldura (`fieldFrameSurface`): sem fundo e sem o
 * anel global de `:focus-visible` (`base.css`), porque quem acende é a moldura.
 */
export const frameInput =
  'h-full min-w-0 flex-1 bg-transparent text-text-body outline-none focus-visible:shadow-none placeholder:text-text-faint disabled:cursor-not-allowed';

// Disposição da moldura que leva o `<input>` e os botões de limpar e abrir (DatePicker, DateRangePicker).
export const frameWithActions = 'flex items-center gap-4 rounded-input pl-5 pr-2';

/** Botão dentro da moldura: desabilitado, quem apaga é a moldura; somar as duas transparências some com o glifo. */
export const frameAction = 'disabled:opacity-100';

/** Título do mês no calendário, que abre a lista de anos, e o título das listas que volta dela. */
export const calendarTitle = `relative inline-flex h-control-height-sm cursor-pointer items-center gap-2 rounded-pill px-4 text-sm font-medium capitalize text-text-heading transition-control hover:bg-surface-hover ${focusRing}`;

/** Ano ou mês na grade do calendário: a mesma pílula do dia, na largura da coluna. */
export const calendarCell = `inline-flex h-control-height-sm w-full cursor-pointer items-center justify-center rounded-pill text-sm capitalize transition-control hover:bg-surface-hover ${disabledControl} ${focusRing}`;

/** O mês no toque, com o alvo de 44 px: são quatro linhas, e há altura de sobra para elas. */
export const calendarMonthCell = 'pointer-coarse:h-hit-target';

/** O ano ou o mês marcado, com o preenchimento do dia escolhido. */
export const calendarCellMarked = 'bg-brand-primary text-brand-on-primary hover:bg-brand-primary-hover';

/** Painel do calendário: não passa da altura livre da janela (celular deitado), rola dentro. */
export const calendarPanel = 'max-h-(--radix-popover-content-available-height) overflow-y-auto';

/** Altura e texto de campo, por tamanho. */
export const fieldSize = {
  sm: 'h-control-height-sm text-sm',
  md: 'h-control-height text-sm',
  lg: 'h-control-height-lg text-body',
} as const;

export type FieldSize = keyof typeof fieldSize;

/** Altura mínima, por tamanho, do campo que cresce com o conteúdo (os chips do `AsyncCombobox`). */
export const fieldMinHeight = {
  sm: 'min-h-control-height-sm',
  md: 'min-h-control-height',
  lg: 'min-h-control-height-lg',
} as const satisfies Record<FieldSize, string>;

/** Distância, em px, entre o gatilho e o painel flutuante (prop `sideOffset` do Radix, que não lê token). */
export const floatingOffset = 6;

/** Painel flutuante sobre a página: lista do select, popover, paleta de comandos. */
export const floatingSurface = [
  'z-50 overflow-hidden rounded-md bg-surface-raised text-text-body shadow-lg',
  'motion-safe:data-[state=open]:animate-pop-in motion-safe:data-[state=closed]:animate-pop-out',
].join(' ');

/**
 * Item de lista em painel flutuante. O destaque é só o fundo: o item recebe o
 * foco ao navegar por setas, e o anel global de `:focus-visible` (`base.css`)
 * fica de fora. Destaque e desabilitado ficam com cada primitivo: o Radix marca
 * `data-highlighted`/`data-disabled` só quando verdadeiros, o cmdk grava
 * `data-selected`/`data-disabled` como "true"/"false".
 */
export const listItem =
  'relative flex w-full cursor-default select-none items-center gap-4 rounded-xs px-4 py-3 text-sm text-text-body outline-none focus-visible:shadow-none';

/** Rótulo de grupo em lista de painel flutuante (sobretítulo `.gv-eyebrow`). */
export const listLabel = 'gv-eyebrow block px-4 py-2';

/** Filete entre grupos de uma lista em painel flutuante. */
export const listSeparator = '-mx-2 my-2 h-px bg-border-subtle';

/** Fundo e texto dos botões, com o hover; `Button` e `IconButton` compartilham as que coincidem. */
export const controlTone = {
  primary: 'bg-brand-primary text-brand-on-primary shadow-primary enabled:hover:bg-brand-primary-hover',
  soft: 'bg-surface-sunken text-text-body enabled:hover:bg-surface-muted',
  ghost: 'bg-transparent text-text-muted enabled:hover:bg-surface-sunken enabled:hover:text-text-body',
} as const;

/** Destaque ou prioridade: anel dourado fino por dentro (1px no lugar do 1,5px do export, sem meio pixel). */
export const accentRing = 'inset-ring inset-ring-brand-accent/55';

/**
 * Cartão que leva a algum lugar: sobe um pixel ao passar o mouse. A sombra do
 * hover fica com cada cartão, porque depende do tom da superfície.
 */
export const liftOnHover = 'cursor-pointer transition-[box-shadow,translate] duration-normal ease-standard hover:-translate-y-px';

/** Texto de ação que destrói (Remover, Apagar galeria) num menu de ações. */
export const dangerText = 'text-status-danger-fg';

/** Moldura de foto: areia de fundo, cantos de mídia; sem foto, o rótulo fica no centro. */
export const mediaFrame = 'relative grid place-items-center overflow-hidden rounded-media bg-surface-muted';

/** Foto ou vídeo cobrindo toda a moldura (`mediaFrame`). */
export const mediaFill = 'absolute inset-0 size-full object-cover';

/**
 * Controle compacto (32) que, no mobile, cresce para o alvo de toque de 48:
 * `square` no `IconButton`, `bar` no `Button`. Nas listas editáveis, onde o
 * compacto cabe no desktop e o dedo erra no celular. `overlay` é o botão sobre
 * a foto: o desenho fica em 32 e só a área de toque cresce (um pseudo-elemento
 * de 8 de cada lado), para o botão não cobrir a foto.
 */
export const mobileTouchTarget = {
  square: 'max-mobile:size-control-height-lg',
  bar: 'max-mobile:h-control-height-lg',
  overlay: 'relative max-mobile:after:absolute max-mobile:after:-inset-4',
} as const;

/**
 * Menu de ações num popover (o "⋯" do ladrilho da foto e o da galeria): coluna de botões fantasma
 * alinhados à esquerda, com o alvo de toque do celular. A largura mínima de 160 (4 × espaço 10) é para
 * o rótulo mais longo não quebrar. A ação que destrói soma `dangerText` ao item.
 */
export const actionMenu = {
  panel: 'flex w-auto min-w-[calc(4*var(--space-10))] flex-col gap-1 p-2',
  item: `justify-start ${mobileTouchTarget.bar}`,
} as const;

/**
 * Área que recebe arquivos soltos (o `MediaUploader`). `field` é a área tracejada da galeria vazia, com os
 * estados de campo: branca com filete em repouso, contorno dourado e anel de foco durante o arrasto
 * (`data-dragging`), afundada quando desabilitada. `overlay` é o mesmo convite por cima da grade com
 * mídia, que só existe durante o arrasto: já nasce dourado, sobre o branco translúcido.
 */
export const dropSurface = {
  field: [
    'rounded-media border border-dashed border-border-default bg-surface-card transition-control',
    'data-dragging:border-brand-accent data-dragging:shadow-ring-focus',
    'data-disabled:cursor-not-allowed data-disabled:bg-surface-sunken',
  ].join(' '),
  overlay: 'rounded-media border border-dashed border-brand-accent bg-surface-card/85 shadow-ring-focus',
} as const;

/**
 * Linha de lista reordenável: filete embaixo (sem ele na última) e fundo de
 * pedra na que está sendo movida (`data-moving`). Layout interno é de cada lista.
 */
export const reorderableRow =
  'border-b border-border-subtle py-4 transition-control last:border-b-0 data-moving:bg-surface-sunken';

/** Faixa de aviso (não bloqueia): fundo e texto do status de atenção, com o respiro dos avisos de formulário. */
export const warningBanner = 'flex flex-col gap-4 rounded-input bg-status-warning-bg px-6 py-5 text-sm text-status-warning-fg';

/** Faixa da recusa de um envio, no alto de um diálogo. */
export const dangerBanner = 'rounded-input bg-status-danger-bg px-6 py-5 text-sm text-status-danger-fg';

/**
 * Faixa do que acabou de dar certo, quando a tela continua aberta. O texto é o do corpo: o verde
 * do status sobre o próprio fundo dá 4,47:1, abaixo dos 4,5:1 que o texto pequeno pede.
 */
export const successBanner = 'rounded-input bg-status-success-bg px-6 py-5 text-sm text-text-body';

/**
 * Barra de ações que acompanha a rolagem (o rodapé do `EntityForm`): areia,
 * não branca, com a sombra de painel flutuante, para não se confundir com os
 * cartões das seções que passam por baixo. Sem margem negativa: dentro da área
 * que rola, ela estouraria a largura e criaria rolagem lateral.
 */
export const actionDock =
  'sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-x-6 gap-y-3 rounded-card bg-surface-muted px-6 py-4 shadow-lg max-mobile:rounded-card-mobile max-mobile:px-5';

/** Aviso de alterações não salvas na `actionDock`: texto à esquerda dos botões (linha própria no mobile) e ponto dourado. */
export const unsavedNotice = {
  text: 'mr-auto flex items-center gap-3 text-sm text-text-body max-mobile:w-full',
  dot: 'size-2 shrink-0 rounded-pill bg-brand-accent',
} as const;
