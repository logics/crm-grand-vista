# farms (front)

Lista, ficha e formulário de fazendas (cadastro mínimo, #145; técnico e comercial, #147).

- **Spec:** `docs/specs/fase-1-fazendas.md`; cadeia de indicação (#187): `docs/specs/fase-1-cadeia-de-indicacao.md`
- **Depende de:** `@crm/shared`, `@crm/ui`, `src/listing`, `src/history`, `src/record-sections`, `src/shell`, `modules/settings` (`VocabularyField`, sugestão de praça, contexto de exibição de área), `modules/municipalities`, `modules/users`, `modules/referrals` (`ReferralChainField`, `FarmReferralSection`)

## Convenções locais

- Rotas: `farms`, `farms/new`, `farms/:id`, `farms/:id/edit`; menu "Fazendas" com `fazendas.ver`.
- A ficha é `RecordSections` sobre `farmSections` (`farm-sections.tsx`), o mesmo mecanismo da ficha do contato: quem pendura algo registra a seção ali. Dados é a desta issue; o histórico não é seção (abre pelo botão, ver #165).
- Formulário de uma página, em seções ancoradas (`identificacao`, `areas`, `comercial`, `tecnico`; índice de âncoras no topo): `farmFormSchema` de `@crm/shared`. Cada seção é uma constante em `farm-form-page.tsx`, compostas na lista `sections`; seção nova (proprietários, precificação) entra por inserção nessa lista, e na ficha por um bloco novo em `DataSection` (`farm-sections.tsx`), sem placeholder vazio. Área pelo `AreaInput` na unidade da empresa, entregando hectares. Na edição só vai ao `PATCH` o que mudou — a área não editada não é reenviada, para a exibição em alqueire não gerar deriva nem histórico.
- Exclusão na ficha (#150): botão "Excluir" com `fazendas.excluir`. Status de significado `inactive` abre o `ConfirmDialog` com confirmação digitada (o nome exato da fazenda habilita o botão); outro status abre só a explicação "Desative a fazenda antes de excluir.". Recusa da API (409) aparece na ficha, sem sair dela.
- Praça: sugerida pelo município (`fetchTradingPostSuggestion`) só enquanto a pessoa não a escolheu à mão nesta edição.
- Corretor responsável: com escopo `own` (`useDataScope('fazendas')`) o campo é somente leitura no próprio usuário; com `all`, `UserField` (equipe da empresa).
- **Precificação (#146):** seção "Precificação" do formulário depois de Áreas: `Select` do modo (Sem preço, Em reais, Em sacas); em reais, `MoneyInput`; em sacas, `DecimalInput` (quantidade), unidade, tipo do alqueire (só por alqueire, nasce com o padrão da empresa e é editável) e cultura (`VocabularyField crops`). Trocar de modo com valor preenchido abre `ConfirmDialog`; ao confirmar, os campos do modo anterior são limpos. Na edição a precificação vai ao `PATCH` como bloco inteiro, e só se algum dos seis valores mudou; a avaliação em sacas não passa pela conversão de área (a unidade vai junto, não há deriva).
- A ficha (Dados) mostra o preço pedido e os derivados em reais; a avaliação em sacas com sacas por hectare; ou "Preço não informado". Os rótulos dos derivados vêm de `PRICE_DERIVATIVE_LABELS` (não são colunas).
- No `PATCH` só vai o que mudou: aptidões e culturas só se o **conjunto** mudou (comparado ordenado); latitude e longitude sempre em par; distância e coordenada aceitam vírgula (viram ponto).
- Adota `useUnsavedChangesGuard`: `guard.release()` antes do `navigate` no save e no cancelar (o `EntityForm` já confirmou o descarte), `{guard.dialog}` no JSX.
- A ficha (aba Dados) mostra os mesmos blocos, na mesma ordem.
- Envio de fotos (#232): a fila de cada galeria mora em `gallery-uploads.ts` (fora da árvore, com o `batchId`), não na grade; a seção chama `retainFarmUploads` e `useUnsavedChangesGuard(pendentes, { pathnameOnly: true })`. A grade só liga o `MediaUploader` à fila (`queue`); o cartão lê o andamento por `useGalleryUploadStatus`.

## Proprietários (issue #148)

- `farm-owners-field.tsx`: lista de `ContactField` (papel `owner`) com marca de principal e retirar. O primeiro incluído vira principal; retirar o principal promove o próximo. Sem `contatos.ver` o seletor é somente leitura e não se inclui ninguém; retirar e trocar o principal continuam possíveis.
- O formulário só envia `owners` se o conjunto ou o principal mudou.
- `contact-farms-section.tsx` registra a seção "Fazendas" da ficha do contato (papel `owner` + `fazendas.ver`), importada por efeito em `routes.tsx`.
- A lista mostra o proprietário principal com "+N" (`primaryOwnerLabel`).
- Aviso de duplicata: `save` consulta `fetchFarmDuplicates` (nome + município; `excludeId` na edição) antes de gravar e mostra `FarmDuplicateWarning` (sobre o `DuplicateWarning` do DS) sem remontar o formulário. "Salvar mesmo assim" pula a consulta uma vez; consulta que falha não barra o cadastro.
- Textos longos (#164): `documentNotes`, `soil`, `topography`, `water`, `historicalProductivity`, `infrastructure`, `technicalSummary` e `differentials` usam o `Textarea` do DS (`@crm/ui`), não o `Input` de uma linha.
- Lista (#151): filtros em `farm-filters.tsx` (região por `MunicipalityPicker allowUf`, status, área e valor mín/máx, "Sem preço" à vista; praça, aptidões, culturas, níveis, situação documental, distâncias, proprietário e corretor responsável no painel "Mais filtros"), escritos na URL pelo `useListQuery` com o mesmo `farmListQuerySchema` da API; "Sem preço" e valor se desativam mutuamente. Corretor responsável só com escopo `all`; proprietário só com `contatos.ver` (ou vindo no link). Colunas finais com `farmPriceSummary` (reais, sacas ou "Preço não informado"); o mobile usa `FarmCard` (`priceUnit={null}`, status neutro).
- `FarmField` (`farm-field.tsx`): o `FarmPicker` ligado a `GET /farms/options` (`searchFarmOptions`/`resolveFarmOptions` em `farms-api.ts`). Sem cadastrar; ainda sem consumidor.
- Revisão de UX (#165): a seção Técnico do formulário nasce recolhida no cadastro (`collapsed` do `EntityFormSection`; na edição abre se já há dado técnico, e abre sozinha com erro de campo); a barra Cancelar/Salvar do `EntityForm` é fixa no rodapé da tela (`actionDock` de `styles.ts`: pedra com sombra flutuante, avisa "Alterações não salvas"); o histórico de alterações saiu da ficha e abre pelo botão "Histórico" (`RecordHistoryButton` de `src/history`, o padrão das fichas); na ficha, Proprietários mostra Principal e Outro/Demais em itens separados, e os textos técnicos longos só aparecem preenchidos; os filtros da lista ficam numa segunda linha, todos com rótulo, e o aviso de "Sem preço" só aparece com o filtro de valor em uso.

## Cadeia de indicação (issue #187)

- Seção `indicacao` ("Cadeia de indicação") do formulário, logo depois de Proprietários, com o `ReferralChainField`; `farmFormSchemaWithChain` estende o schema com os elos do editor e `save` converte com `referralChainInputOf`. Só envia `referralChain` se a seção foi tocada (`chainTouched`); o nome digitado encabeça o seletor (`typedName`).
- `fetchFarm`, `createFarm` e `updateFarm` devolvem `FarmDetail` (com a cadeia); `farmSections` é `createRecordSectionRegistry<FarmDetail>()`. A ficha registra a seção `referral-chain` (`order: 15`).
- Filtro "Indicado por" (#189): no "Mais filtros", depois de "Corretor responsável", "Indicado por (contato)" (`ContactField` múltiplo; só com `contatos.ver` ou valor vindo no link) e "Indicado por (interno)" (`UserField` múltiplo, sempre, inclusive no escopo `own`); os dois entram no contador do botão. `listParams` já repassa os parâmetros.

## Documentos da fazenda (issue #217)

- `farm-documents-section.tsx` registra a seção `documents` ("Documentos · N", `order: 20`, `fazendas.ver`) em `farm-sections.tsx`, sobre o `DocumentManager`. Só existe na ficha, nunca no formulário de nova fazenda. "Adicionar" só com `fazendas.editar`; baixar e listar valem para quem vê a fazenda.
- O arquivo sobe com `uploadFile({ purpose: 'farm_document' })` e o **tipo vem da extensão** (`farmDocumentTypeOf` do `shared`), regravado num `File` novo: o navegador manda `file.type` vazio para `.kml` e `.dwg`. `accept` (por extensão) e `maxSize` saem da mesma tabela; extensão fora dela é recusada pelo `DocumentManager` antes de qualquer pedido. O `POST /documents` roda dentro do `upload`, para a falha dele aparecer na fila (com a mensagem da API no alerta da seção).
- "Baixar" pede `GET /uploads/:id/url?disposition=attachment` só no clique. Categorias: as ativas de `GET /settings/vocabularies/document-categories/options` (leitura de apoio, sem `configuracoes.gerenciar`) mais as inativas que ainda têm documento. A falha da seção (404 inclusive) não derruba a ficha.
- **Editar documento (#218):** `onEdit` do `DocumentManager` só com `fazendas.editar`; `edit` (em `farm-documents-section.tsx`) manda ao `PATCH` só o que mudou (nome completo, nota, categoria) e não chama a API se nada mudou; a recusa da API aparece no alerta da seção; salvar invalida a lista de documentos e o histórico da fazenda. `categoriesOf` passa as ativas com `active: true` e as inativas que têm documento com o `active` que a API trouxe.
- **Abrir no navegador (#220):** "Abrir" (nome do documento vira o botão, via `onOpen`/`canOpen` do `DocumentManager`) só para o que `isBrowserViewable(contentType)` de `@crm/shared` aceita (PDF, imagem raster, vídeo; HEIC, JXL e o resto só "Baixar"). Onde não há modal (PDF no toque; GIF, AVIF e vídeo), a aba abre em branco já no clique (senão o navegador a barra como pop-up), pede `GET /uploads/:id/url?disposition=inline` e a leva até a URL; se o pedido falha, a aba fecha e a seção avisa. `fetchDocumentUrl` recebe a `disposition`.
- **Visualizador de documentos (#234):** `farm-document-viewer.tsx` liga o `FileViewer` aos documentos (`?document=<id>`, mesma regra de histórico do `?media=`). No toque (`useCoarsePointer`) o PDF segue para a aba nova e fica fora de ← →. A busca mora dentro do `DocumentManager`, que não a expõe: a seção lê os `li[aria-label]` da lista no clique. Spec: `docs/specs/fase-1-fazendas-galerias.md`.
- Remover (#219): `onRemove` do `DocumentManager` só com `fazendas.editar`; o diálogo de confirmação é o do componente. `deleteFarmDocument` chama o `DELETE`; a lista é recarregada no `finally` (também na recusa, que vai ao alerta da seção).
- **Exclusão com fotos e documentos (#221, #237):** o `ConfirmDialog` de exclusão acrescenta o aviso de `deletionWarning` (`farm-page.tsx`), uma frase só com as contagens maiores que zero de `FarmDetail.photoCount` e `documentCount` (concordância nos testes de `farm-page.test.tsx`). Abrir o diálogo reconsulta a ficha (`farm.refetch()`), porque anexar um documento invalida só a consulta dos documentos, não o detalhe.

## Galerias e fotos (issues #230 e #231)

- `farm-galleries-section.tsx` é a seção "Galerias · N" da ficha (`docs/specs/fase-1-fazendas-galerias.md`): o índice reordenável (`ReorderableList`) com criar, renomear e apagar (menu "⋯", `fazendas.editar`), e a grade da galeria aberta no lugar. A URL guarda o estado: `?gallery=<id>` abre a grade; com uma galeria só, o índice é pulado, e `?view=index` ("← Todas as galerias") o pede de volta. `patchParams` é a única escrita desses dois parâmetros.
- `farm-gallery-grid.tsx` é a grade sobre o `MediaUploader`. Sem galeria, é o "vazio num gesto": o campo "Nome da galeria" (nasce "Geral") acima da área de envio, e a primeira foto cria a galeria (`ensureGallery`, uma promessa só para o lote). É o mesmo elemento nos dois casos (`key="grid"`), e a seção põe a galeria criada na URL (`onCreated`) antes de a lista trazê-la, para a fila não ser desmontada.
- Cada foto: `generatePhotoVariants` (`photo-variants.ts`) gera `display` e `thumb`, `uploadFile({ purpose: 'farm_photo' })` envia as três, e o `POST …/photos` grava a foto assim que o envio dela termina. O tipo do original vem da extensão (`farmPhotoTypeOf`). HEIC é recusado antes da fila pelo `screen` do `MediaUploader`.
- Texto alternativo da miniatura: a legenda; sem ela, "Sede, foto 3" (`photoAlt`). O nome do arquivo continua embaixo da miniatura (`MediaItem.name`). "Nome · contagem" sai de `GalleryTitle`, no cartão e no cabeçalho da grade.
- URLs assinadas (`preview` do índice e `thumb` da grade) têm `staleTime` de `MEDIA_URL_STALE_TIME_MS`; a miniatura que falha pede a lista de novo uma vez só (`recoverMediaUrl`/`mediaLoaded` de `src/lib/media-url-recovery.ts`).
- Apagar galeria avisa quantas fotos saem junto (`deletionNotice`) e remove do cache as fotos da galeria apagada, para não relê-las (404).
- Falhas de ação vão ao `ErrorMessage` da casca com `messageOf` (`src/lib/error-message.ts`); falha de carga, ao `LoadFailedState inline`.

## Visualizador da galeria (issue #233)

- `farm-photo-viewer.tsx` liga o `FileViewer` do DS às fotos da galeria aberta, em `display`. Mora na seção, não na grade: a grade é remontada ao trocar de galeria, e o visualizador atravessa a troca ("Próxima galeria") sem fechar. `gallery-photos.ts` guarda a consulta de fotos que os dois compartilham.
- `?media=<id>` é escrito só por `patchParams`, que sempre remove `media` quando a chamada não a pede. A entrada que a abertura empilha leva `state.viewer`: Fechar a desfaz com `navigate(-1)`; aberto direto pela URL, só tira o parâmetro. Folhear usa `replace`.
- Ao cruzar para a galeria seguinte, a entrada atual é trocada por `?gallery=<seguinte>` e a primeira foto é empilhada à frente, para Fechar e o "voltar" pararem na grade da seguinte, não na da anterior. Seguinte sem fotos: abre só a grade. Falhas de "Baixar" e da troca vão ao rodapé do visualizador (`error`).
- "Baixar" pede o original com `disposition=attachment` no clique; "Abrir em nova aba" abre a própria `display`, sem pedido.

## Legenda e capa (issue #235)

- O menu "⋯" do ladrilho (`tileActions` do `MediaUploader`) só existe com `fazendas.editar` e tem "Editar legenda" e "Usar como capa" (a foto que já é a capa não oferece o segundo: não há "deixar de ser capa"). A capa é da fazenda, não da galeria: depois de `PUT /cover` a grade invalida as consultas de todas as galerias (`['farms', id, 'galleries']`, que cobre as listas de fotos) e a lista de fazendas, para o selo "Capa" mudar de foto mesmo entre galerias.
- `farm-photo-caption-dialog.tsx`: o diálogo da legenda (até 200 caracteres; vazia vai como `null`; a recusa da API fica no campo). Salvar relê a lista de fotos da galeria (a mesma do visualizador, que mostra a legenda) e o histórico da ficha.
- `farm-cover.tsx`: a capa na primeira coluna da lista de fazendas (48 × 36 px, decorativa, ou o espaço em areia); o `FarmCard` do celular recebe `cover.thumbUrl` em `image`. `fetchFarms` devolve `FarmListItem` (`cover: { thumbUrl } | null`).
- O diálogo da legenda abre de um item do menu "⋯", que fecha e desmonta o gatilho; por isso `FarmPhotoCaptionDialog` recebe `focusAfterClose` (a grade acha o "⋯" da foto pelo rótulo `Ações de <arquivo>`, o mesmo do `MediaUploader`) e o usa em `onCloseAutoFocus`. Mudar esse rótulo no `MediaUploader` quebra o retorno do foco (o teste de legenda pega).
