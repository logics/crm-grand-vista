# Spec — Galerias e fotos da fazenda

> **Leitura obrigatória:** `CLAUDE.md`, `CONTEXT.md` (seção "Fazenda" — **Galeria**, **Foto da fazenda**, **Capa**, **Documento da fazenda**, **Fazenda desativada** —, **Escopo de dados**, **Histórico de alterações**), `docs/adr/0006-banco-como-fonte-da-verdade-do-storage.md`, `docs/specs/modelo-de-dados.md` (convenções, seção 6 e "Armazenamento de arquivos"), `docs/specs/fase-1-r2.md` (finalidades, `verifyUpload`/`attachUpload`, `readUrl`, gatilho de liberação, limpeza, `uploadFile`, recuperação de URL vencida), `docs/specs/fase-1-fazendas.md` (escopo `own`, `deleteFarm`, `farmSections`, listagem), `docs/specs/fase-1-fazendas-documentos.md` (o padrão de filho no histórico, a seção "Documentos", `isBrowserViewable`) e `docs/specs/fase-1-fundacao.md` (histórico com filhos declarados, metadados de campo). Esta spec é autossuficiente — não há histórico de conversa a recuperar.

## Objetivo

As **galerias** e as **fotos da fazenda**, e o visualizador em modal compartilhado. Entrega:

1. `farm_galleries` e as colunas de foto de `farm_media` (legenda, capa), com a finalidade de envio `farm_photo` — original, `thumb` e `display` gerados no navegador.
2. As rotas sob a fazenda: galerias (criar, renomear, reordenar, apagar), fotos (anexar uma a uma assim que sobem, legenda, reordenar, mover e remover em grupo) e a capa.
3. A seção **"Galerias"** na ficha: índice de galerias em cartões, grade da galeria aberta, envio em lote com a fila fora da árvore de componentes, seleção múltipla.
4. O **`FileViewer`** em `packages/ui`: visualizador em modal de fotos, que a seção "Documentos" passa a usar no lugar da aba nova para PDF e imagem.
5. A capa na lista de fazendas (miniatura no `DataTable`, foto no `FarmCard`) e as fotos no diálogo de exclusão da fazenda.

Vídeos ficam para `fase-1-fazendas-videos`, sem migration: `farm_media.kind` já aceita `video`.

## Vocabulário

`CONTEXT.md`: **Galeria**, **Foto da fazenda**, **Capa**, **Fazenda desativada**, **Escopo de dados**, **Histórico de alterações**.

Na tela: seção **"Galerias"**; ações **"Nova galeria"**, **"Adicionar fotos"**, **"Selecionar"**, **"Mover para…"**, **"Remover"**, **"Editar legenda"**, **"Usar como capa"**, **"Renomear"**, **"Apagar galeria"**; no visualizador, **"Baixar"**, **"Abrir em nova aba"**, **"Fechar"**, **"Próxima galeria"**. Selo **"Capa"**. Em código, `farmGallery`/`farm_galleries` e `farmPhoto` para a foto — `farm_media` é o nome da tabela, que também guardará vídeo; "mídia" não aparece ao usuário. A miniatura que representa uma galeria é a **`preview`** dela, nunca "capa", que é só da fazenda. Termos de storage (envio, finalidade, variante) são os de `fase-1-r2`.

## Decisões que governam

- `docs/adr/0006-banco-como-fonte-da-verdade-do-storage.md` — linha em `storage_uploads` antes do envio; liberação só pelo gatilho `release_storage_upload`; exclusão garantida pela `storage-cleanup`
- `fase-1-r2.md` — finalidade registrada pelo módulo dono; `verifyUpload` fora da transação e `attachUpload` dentro; leitura por URL assinada determinística (janela de 6 h, validade de 12 h), incluída nas listagens depois da checagem de acesso; `response-content-type` com o tipo gravado da variante; recuperação de URL vencida no front
- `fase-1-fazendas.md` — escopo `own` (`farmScopeOf`), fora dele **404**; `deleteFarm` apaga os filhos por `writes.delete(...)` num `change_id`, com o `CASCADE` como rede; `farmSections`
- `fase-1-fazendas-documentos.md` — filho declarado no histórico com `verbs` e `qualifier` por referência; schema do nome de arquivo; `isBrowserViewable` em `packages/shared`; fazenda desativada continua editável
- `fase-0-permissoes.md` — **sem entrada nova no catálogo**: `fazendas.editar` já cobre galerias; ver é `fazendas.ver`

## Modelo de dados

### `farm_galleries`

Tabela de negócio (`tenant_id`, RLS e `FORCE`), auditada, **filho declarado** no histórico da fazenda.

| Coluna                     | Tipo                                        | Nota                                             |
| -------------------------- | ------------------------------------------- | ------------------------------------------------ |
| `id`                       | uuid PK (UUIDv7)                            |                                                  |
| `tenant_id`                | uuid NOT NULL → `tenants`                   |                                                  |
| `farm_id`                  | uuid NOT NULL → `farms` `ON DELETE CASCADE` | rede; o caminho normal é o `deleteFarm` auditado |
| `name`                     | text NOT NULL                               | `CHECK (char_length(name) BETWEEN 1 AND 80)`     |
| `display_order`            | integer NOT NULL DEFAULT 0                  | oculto no histórico                              |
| `created_at`, `updated_at` | timestamptz                                 | convenção                                        |

- `UNIQUE (farm_id, normalize_text(name))` — o 409 de nome repetido sai da violação deste índice, nunca de uma consulta antes do insert. `normalize_text` já é `IMMUTABLE` (migration `0020`).
- `UNIQUE (farm_id, id)` — alvo da FK composta de `farm_media`.
- Índice `(farm_id, display_order, id)` — a ordem do índice de galerias e a capa derivada.

### `farm_media` (colunas desta spec)

Já definida no `modelo-de-dados.md`; esta spec cria a tabela e acrescenta `caption` e `is_cover`. Tabela de negócio, auditada, **filho declarado** no histórico da fazenda.

| Coluna                       | Tipo                                                          | Nota                                                                                                                                                                        |
| ---------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                         | uuid PK (UUIDv7)                                              |                                                                                                                                                                             |
| `tenant_id`                  | uuid NOT NULL → `tenants`                                     |                                                                                                                                                                             |
| `farm_id`                    | uuid NOT NULL → `farms` `ON DELETE CASCADE`                   | rede                                                                                                                                                                        |
| `gallery_id`                 | uuid NOT NULL                                                 | FK composta `(farm_id, gallery_id)` → `farm_galleries (farm_id, id)` `ON DELETE CASCADE`: **a galeria é sempre da mesma fazenda**, garantido pelo banco, inclusive ao mover |
| `kind`                       | text NOT NULL CHECK `('photo','video')`                       | só `photo` nesta spec                                                                                                                                                       |
| `upload_id`                  | uuid NOT NULL UNIQUE → `storage_uploads` `ON DELETE RESTRICT` |                                                                                                                                                                             |
| `filename`                   | text NOT NULL                                                 | nome do original, para "Baixar"; `CHECK (char_length(filename) BETWEEN 1 AND 255)`; oculto no histórico salvo no título                                                     |
| `content_type`, `size_bytes` | text, bigint NOT NULL                                         | os da variante `original`, devolvidos por `attachUpload`                                                                                                                    |
| `width`, `height`            | integer NULL                                                  | do original, lidos pela prévia no navegador; `CHECK` entre 1 e 100.000                                                                                                      |
| `duration_seconds`           | integer NULL                                                  | só vídeo                                                                                                                                                                    |
| `caption`                    | text NULL                                                     | **nova**; até 200 caracteres; vazio vira nulo                                                                                                                               |
| `is_cover`                   | boolean NOT NULL DEFAULT false                                | **nova**; `CHECK (NOT is_cover OR kind = 'photo')`; oculto no histórico                                                                                                     |
| `display_order`              | integer NOT NULL DEFAULT 0                                    | oculto no histórico                                                                                                                                                         |
| `created_at`, `updated_at`   | timestamptz                                                   | `created_at` é a data do envio                                                                                                                                              |

- Índice único parcial `(farm_id) WHERE is_cover` — no máximo uma capa por fazenda.
- Índice `(gallery_id, display_order, id)` — a ordem da grade, a `preview` e a capa derivada.
- Gatilho `release_storage_upload` em `AFTER DELETE OR UPDATE OF upload_id`.

**A capa** é a foto com `is_cover`; sem ela, a primeira foto (por `display_order`, `id`) da primeira galeria que tem foto (por `display_order`, `id`); sem foto, nenhuma. Nunca é coluna em `farms`: a foto ser da mesma fazenda é garantido por construção, e apagar a foto apaga a capa.

## Regras de negócio

### Finalidade `farm_photo`

Registrada pelo módulo `farms`:

- `permission`: `fazendas.editar`;
- variantes, todas obrigatórias:

| Variante   | Tipos aceitos                                        | Máximo | Origem                                  |
| ---------- | ---------------------------------------------------- | ------ | --------------------------------------- |
| `original` | `image/jpeg`, `image/png`, `image/webp`, `image/jxl` | 50 MiB | o arquivo escolhido, intocado           |
| `display`  | `image/webp`, `image/jpeg`                           | 8 MiB  | lado maior 2048 px, gerada no navegador |
| `thumb`    | `image/webp`, `image/jpeg`                           | 1 MiB  | lado maior 640 px, gerada no navegador  |

- `authorizeRead(tx, uploadId, access)`: junta `farm_media` → `farms` com `farmScopeOf(access)` e exige `fazendas.ver`; devolve o `filename`, ou `null` (→ 404).
- Tabela de tipos do original em `packages/shared` (`FARM_PHOTO_TYPES`, extensão → tipo: `jpg`/`jpeg`, `png`, `webp`, `jxl`), usada pelo `accept`, pelo tipo declarado (que **sai da extensão**, nunca de `file.type`) e pelo schema do nome. **HEIC não está nela**: com o `accept` sem HEIC, o Safari do iPhone converte para JPEG ao escolher da fototeca; no computador, HEIC é recusado na fila com "Fotos HEIC não são aceitas; exporte como JPEG."
- O nome do arquivo usa o mesmo schema do nome de documento (`fase-1-fazendas-documentos`), com a extensão conferida contra o `content_type` do original. Não há renomear.
- **Assinatura de arquivo:** a confirmação da `fase-1-r2` confere tipo e tamanho por `HEAD`, não os bytes. Se um dia passar a conferir assinatura, o JPEG XL tem **duas** válidas: codestream nu (`FF 0A`) e contêiner ISOBMFF (`00 00 00 0C 4A 58 4C 20 0D 0A 87 0A`).
- **A localização exata não sai da corretora:** o original guarda o EXIF com GPS; `display` e `thumb`, gerados em canvas, saem sem metadado nenhum. Tudo que for mostrado ou enviado a comprador (Fase 2) usa `display`; o original só sai por "Baixar", para quem vê a fazenda.

### Geração das variantes no navegador

Um caminho único para todos os navegadores, sem detectar navegador:

1. Decodifica com `createImageBitmap(file, { imageOrientation: 'from-image' })`, **sem** as opções de redimensionar (histórico irregular no Safari); onde falhar, pelo `<img>` com `decode()`. A orientação do EXIF é aplicada: foto em retrato vira variante em pé.
2. Reduz por passos de no máximo metade, em canvas intermediários todos abaixo do limite de área do Safari no iOS (~16,7 Mpx): de uma foto de 48 MP (8064 × 6048) o primeiro passo já é 4032 × 3024 (~12 Mpx). Nenhum canvas do tamanho cheio é montado.
3. Codifica com `toBlob(…, 'image/webp', 0.82)` e **confere o `blob.type` devolvido**: o Safari historicamente devolve PNG quando se pede WebP. Se não veio `image/webp`, codifica em `image/jpeg` com qualidade 0,85. O tipo declarado da variante é o do blob final — sem extensão na chave do bucket, o `Content-Type` gravado é o que o navegador usa.
4. **Uma foto por vez** é decodificada (a fila envia em paralelo, mas processa em série), para 40 fotos de 48 MP não estourarem a memória do celular. A fila guarda **referências** aos `File`s, nunca cópias.
5. Falha em qualquer passo (arquivo corrompido, JXL num navegador que não decodifica, memória) recusa a foto na fila com "Não foi possível processar esta foto." e "Tentar de novo"; para JXL, "Este navegador não abre fotos JXL. Envie pelo Chrome ou Safari, ou exporte como JPEG." **Nunca** se sobe só o original sem `thumb` e `display`.

Função pura de cálculo dos passos e das dimensões de destino em `packages/ui/src/lib/`, com teste unitário; a codificação fica atrás de uma interface para o teste trocar.

### Galerias

- **Criar** `POST /farms/:id/galleries { name }`: nome com espaços das pontas removidos, 1 a 80 caracteres, sem controle nem `/` e `\` (400). Repetido na fazenda, sem distinguir caixa nem acento → **409** "Já existe uma galeria com este nome nesta fazenda." (da violação do índice). Entra **no fim**. Teto de **50 galerias** por fazenda → 400 "Esta fazenda chegou a 50 galerias."
- **Renomear** `PATCH …/galleries/:galleryId { name }`: mesmas regras; sem mudança efetiva → 200 sem entrada no histórico.
- **Reordenar** `PUT …/galleries/order { ids }`: a lista completa na nova ordem; diferente do conjunto atual → 400. Regrava `display_order` só do que mudou. **Não aparece no histórico.**
- **Apagar** `DELETE …/galleries/:galleryId` → 204: apaga as fotos por `writes.delete(...)` e depois a galeria, no mesmo `change_id`; o gatilho libera cada envio. Se a capa estava entre elas, a fazenda cai na capa derivada.
- A fazenda nasce sem galeria. Nada é criado automaticamente.

### Fotos

- **Anexar** `POST …/galleries/:galleryId/photos { uploadId, filename, width, height, batchId? }` → 201, **uma foto por pedido, assim que o envio dela termina**:
  1. `fazendas.editar` (403); fazenda fora do escopo, galeria inexistente ou de outra fazenda → 404.
  2. `verifyUpload(uploadId, 'farm_photo')` **fora** da transação (422, 503).
  3. Na transação: travas (abaixo); conta as fotos da galeria — 300 → **400** "Esta galeria chegou a 300 fotos."; `attachUpload` (422 expirado); confere extensão × tipo do original; insere no fim da galeria.
  4. `UNIQUE (upload_id)` violado → 409 "Este arquivo já foi anexado."
- **Legenda** `PATCH /farms/:id/photos/:photoId { caption }`: até 200 caracteres; vazio vira nulo.
- **Reordenar** `PUT …/galleries/:galleryId/photos/order { ids }`: como as galerias; **não aparece no histórico**.
- **Mover** `POST /farms/:id/photos/move { ids, galleryId }` → 200 `{ moved }`:
  - `ids` deduplicados, de 1 a 300 depois da deduplicação (400 fora disso);
  - galeria de destino de outra fazenda ou inexistente → **404**; qualquer id que não seja foto desta fazenda → **404** no pedido inteiro;
  - as que já estão no destino são ignoradas (nem movidas, nem contadas); as demais vão para o fim do destino, na ordem em que estavam (galeria de origem por `display_order`, depois `display_order` da foto, depois `id`);
  - **tudo ou nada**: fotos do destino + fotos a mover > 300 → **400** "A galeria Represa comporta mais 12 fotos." (com o número que cabe);
  - um pedido = um `auditedWrites` = um `change_id`. "Mover para…" de uma foto só pelo menu é o mesmo pedido com um id.
- **Remover** `POST /farms/:id/photos/remove { ids }` → 204: mesma deduplicação, limite e 404 do mover; exclusão física por `auditedWrites`, um `change_id`; o gatilho libera os envios. Remover a capa a zera — vale a derivada.
- **Capa** `PUT /farms/:id/cover { photoId }` → 204: foto desta fazenda (senão 404); desmarca a atual e marca a nova. **Não aparece no histórico** (é escolha de vitrine, como a ordem). Não há "deixar de ser capa": troca-se por outra, ou remove-se a foto.
- **Fazenda desativada** continua editável em tudo desta seção, como nos documentos.

### Travas e concorrência

Ordem fixa em **todo** caminho de escrita: **fazenda → galeria(s) → fotos**. Sem exceção, inclusive no `deleteFarm`, que já trava a fazenda primeiro (`FOR UPDATE`, pela regra de status).

| Operação                                   | Fazenda             | Galeria                         | Fotos                     |
| ------------------------------------------ | ------------------- | ------------------------------- | ------------------------- |
| Anexar                                     | `FOR KEY SHARE`     | a de destino `FOR UPDATE`       | —                         |
| Mover                                      | `FOR NO KEY UPDATE` | a de destino `FOR UPDATE`       | as do pedido `FOR UPDATE` |
| Remover, remover em grupo                  | `FOR NO KEY UPDATE` | —                               | as do pedido `FOR UPDATE` |
| Capa                                       | `FOR NO KEY UPDATE` | —                               | atual e nova              |
| Criar, renomear, reordenar, apagar galeria | `FOR NO KEY UPDATE` | a afetada `FOR UPDATE` (apagar) | as dela (apagar)          |
| Legenda, reordenar fotos                   | `FOR NO KEY UPDATE` | —                               | as afetadas               |
| `deleteFarm`                               | `FOR UPDATE`        | todas                           | todas                     |

- O anexar usa `FOR KEY SHARE` na fazenda para não bloquear a edição dos dados dela; a contagem do teto é protegida pela trava da galeria, a mesma que o mover pega no destino — anexar e mover em paralelo não furam os 300.
- A troca de capa serializa pela trava da fazenda: duas trocas simultâneas terminam com **exatamente uma** capa, a do último save; nunca zero, nunca duas (o índice parcial seria violado sem a trava, porque índice único não é adiável).
- Trocar a capa e remover fotos ao mesmo tempo não dão deadlock: a ordem é a mesma.

### Histórico

`farm_galleries` e `farm_media` entram em `children` da rota de histórico da fazenda e nos metadados de campo.

- Galeria: `name` ("Nome"); títulos "Galeria criada: Sede", "Galeria renomeada" com "Nome: Sede → Casa sede", "Galeria apagada: Sede". `display_order` oculto.
- Foto: `caption` ("Legenda"), `gallery_id` ("Galeria", referência pelo nome); `filename` entra no título; `display_order`, `is_cover`, `upload_id`, `content_type`, `size_bytes`, `width`, `height` ocultos. Títulos com o `qualifier` da galeria: "Foto adicionada em Sede: IMG_4821.jpg", "Legenda alterada: IMG_4821.jpg", "Foto removida de Sede: IMG_4821.jpg".
- **Nome da galeria no complemento:** o atual; para galeria já apagada, o último `name` registrado dela na auditoria — a referência não pode virar id cru.
- **Agrupamento:** dentro de um mesmo `change_id`, filhos de foto do mesmo tipo e mesma galeria (e, no mover, mesma origem e destino) colapsam numa linha: "12 fotos adicionadas em Sede", "8 fotos movidas de Sede para Represa", "8 fotos removidas de Sede". Com uma, o título singular. É uma extensão da declaração de filho no montador (`collapse`), pura e testada sem banco.
- **Entrada sem mudança visível** (só colunas ocultas — reordenar, capa) não aparece: se o montador ainda emite entrada vazia, passa a omiti-la.

### Lote de envio no histórico

A fila de cada galeria gera um `batchId` (UUID) ao nascer e o manda em cada anexar. O servidor **não** usa o valor como `change_id`: deriva

```
change_id = uuidv5(JSON.stringify([tenantId, userId, farmId, galleryId, batchId]), GALLERY_BATCH_NAMESPACE)
```

com `GALLERY_BATCH_NAMESPACE` uma constante UUID do módulo. O array serializado evita que combinações diferentes de ids produzam a mesma string; o usuário no hash impede que alguém enxerte fotos num save alheio (o `change_id` é exposto pela rota de histórico). Um `batchId` repetido de propósito só agrupa fotos do próprio usuário na mesma galeria.

- `auditedWrites` ganha `changeId` opcional; **só** este caminho o usa, e um teste varre `src/` garantindo que nenhuma outra chamada o passa.
- Sem `batchId`, a foto grava com o `change_id` normal.
- Cada foto é gravada assim que sobe: fechar a aba ou perder a rede no meio do lote não deixa foto enviada sem registro nem sem auditoria. O grupo reaberto (fila retomada na mesma ficha) continua no mesmo `change_id`, datado pela foto mais recente.

### Listagens

- `GET /farms/:id/galleries`: `fazendas.ver` + escopo. Galerias por `display_order`, `id`, com `photoCount` e a `preview` (a `thumb` assinada da primeira foto). **Não** traz fotos: no máximo 50 URLs na primeira carga.
- `GET /farms/:id/galleries/:galleryId/photos`: as fotos da galeria (teto de 300), por `display_order`, `id`, cada uma com as URLs de `thumb` **e** `display` (assinatura determinística, sem rede; o visualizador não pede URL ao abrir). O original é pedido ao clicar em "Baixar", pela rota de leitura (`disposition=attachment`).
- `GET /farms` (lista) ganha `cover: { thumbUrl } | null` por item, resolvido por `LATERAL` sobre os índices acima, depois do escopo.
- `GET /farms/:id` (`FarmDetail`, também a resposta de `POST` e `PATCH`) ganha `photoCount` e `cover: FarmCover | null`, a mesma escolha da lista (uma consulta só serve as duas), com o que a ficha precisa para mostrá-la grande e abri-la no visualizador.

### Excluir a fazenda

- `deleteFarm` apaga fotos e galerias por `writes.delete(...)` antes da fazenda, na mesma instância de `auditedWrites` (um `change_id`); o gatilho libera cada envio. O `CASCADE` fica como rede, com teste.
- O diálogo de confirmação digitada junta numa frase só as contagens maiores que zero: "As 230 fotos e os 12 documentos da fazenda também serão apagados, sem possibilidade de recuperação." (singular e plural de cada parte).

## Contratos de API

Sob `/e/:tenant/farms`, registradas no módulo `farms`:

```
GET    /:id/galleries                          → 200 { items: FarmGallery[] }                       (fazendas.ver + escopo)
POST   /:id/galleries                          → 201 FarmGallery        { name }                    (fazendas.editar + escopo)
PATCH  /:id/galleries/:galleryId               → 200 FarmGallery        { name }
PUT    /:id/galleries/order                    → 204                    { ids }
DELETE /:id/galleries/:galleryId               → 204
GET    /:id/galleries/:galleryId/photos        → 200 { items: FarmPhoto[] }                         (fazendas.ver + escopo)
POST   /:id/galleries/:galleryId/photos        → 201 FarmPhoto          { uploadId, filename, width, height, batchId? }
PUT    /:id/galleries/:galleryId/photos/order  → 204                    { ids }
PATCH  /:id/photos/:photoId                    → 200 FarmPhoto          { caption }
POST   /:id/photos/move                        → 200 { moved }          { ids, galleryId }
POST   /:id/photos/remove                      → 204                    { ids }
PUT    /:id/cover                              → 204                    { photoId }
GET    /                                       → itens ganham cover: { thumbUrl } | null
GET    /:id                                    → FarmDetail ganha photoCount e cover: FarmCover | null
GET    /:id/history                            → filhos ganham farm_galleries e farm_media
```

Todas as de escrita: `fazendas.editar` + escopo.

`FarmGallery = { id, name, photoCount, preview: { thumbUrl } | null }`.
`FarmPhoto = { id, galleryId, uploadId, filename, caption, contentType, sizeBytes, width, height, isCover, thumbUrl, displayUrl, uploadedAt }`.
`FarmCover = { photoId, galleryId, caption, thumbUrl, displayUrl }`.

Erros: 400 nome, teto de galerias, teto de fotos, margem do mover, `ids` vazios/acima de 300, lista de ordem divergente; 403 sem permissão; 404 fazenda fora do escopo, galeria ou foto inexistente ou de outra fazenda; 409 nome de galeria repetido, envio já anexado; 422 envio divergente ou expirado; 503 R2 indisponível.

## Telas e componentes

### `FileViewer` (`packages/ui`, novo)

Visualizador em modal, sem conhecer API: recebe itens já com URL.

- Itens `{ id, kind: 'image' | 'pdf', src, title, subtitle?, caption? }`, índice atual, `onIndexChange`, `onClose`, `onDownload(item)`, `onOpenInNewTab(item)` e um slot `end` (o "Próxima galeria").
- Fundo escuro, imagem ajustada à tela (sem zoom próprio; no celular, a pinça nativa); PDF num `<iframe>`; legenda abaixo da imagem.
- Cabeçalho: título (a legenda ou "Sede, foto 3"), subtítulo (o nome do arquivo, como metadado; com legenda, "Sede · IMG_4821.jpg"), "3 de 8", "Baixar", "Abrir em nova aba", "Fechar". **Sem editar nem remover.**
- ← → no teclado e deslize no toque; `Esc` fecha; foco preso no modal e devolvido ao gatilho ao fechar.
- No fim dos itens, o slot `end` aparece no lugar do "→".
- Stories (foto, retrato, PDF, legenda longa, último item com "Próxima galeria") e testes.

### `MediaUploader` (`packages/ui`, extensões)

- **Fila de fora:** aceita uma fila criada fora do componente (`queue` por prop), além da interna de hoje. `useUploadQueue` passa a poder viver num _store_ fora da árvore de componentes.
- **Menu do ladrilho:** a alça de arrastar continua visível; o resto vai para um menu "⋯" com itens passados por quem usa (`tileActions(item)`).
- **Selo:** `MediaItem` ganha `badge?` ("Capa" sobre a foto).
- **Seleção múltipla:** `selectable` + `selectedIds` + `onSelectionChange`; no modo, cada ladrilho ganha caixa de seleção e a alça some.
- **Abrir:** `onOpen?(item)` no clique da miniatura.
- Stories e testes de cada uma.

### Seção "Galerias" na ficha

Registrada em `farmSections` **antes** de "Documentos", com as contagens de galerias e de fotos no título ("Galerias · 2 · 230 fotos"). Visível com `fazendas.ver`; toda ação de escrita só com `fazendas.editar`. Não aparece em "nova fazenda".

- **Índice em cartões:** um cartão por galeria com a `preview` (ou o espaço em areia com o nome, nunca imagem inventada), nome e contagem ("Sede · 23"). Clicar abre a grade **no lugar**, com "← Todas as galerias" e `?gallery=<id>` na URL. Com **uma galeria só**, o índice é pulado e a grade aparece direto. Reordenar galerias pelo `ReorderableList` (arrastar e teclado); "Renomear" e "Apagar galeria" no "⋯" do cartão. Apagar com `ConfirmDialog`: "As 23 fotos desta galeria também serão apagadas, sem possibilidade de recuperação."
- **Vazio num gesto:** sem galeria nenhuma, a seção é a área de envio com o campo "Nome da galeria" acima, pré-preenchido "Geral". Soltar ou escolher as fotos cria a galeria com o nome do campo e começa o envio. Sem `fazendas.editar`, o vazio é o `EmptyState` "Nenhuma foto cadastrada", sem controle de envio.
- **Grade:** `MediaUploader` com `accept` e `maxSize` de `FARM_PHOTO_TYPES`, `onReorder`, o menu "⋯" (Editar legenda, Mover para…, Usar como capa, Remover), selo "Capa" na capa escolhida. Só imagens: a legenda aparece no visualizador e é o `alt` da miniatura (sem legenda, o nome da galeria e a posição).
- **Seleção:** botão "Selecionar" liga o modo; barra fixa com "8 selecionadas · Selecionar todas · Limpar" e "Mover para… · Remover · Cancelar"; Shift + clique marca o intervalo; `Esc` sai. "Mover para…" abre a lista das outras galerias da fazenda.
- **Visualizador:** clicar na miniatura abre o `FileViewer` com as fotos **da galeria**, em `display`; `?media=<id>` na URL, e o "voltar" fecha. No fim, "Próxima galeria: Lavoura →" abre a seguinte na primeira foto (carregando a lista dela). "Baixar" pede a URL do original com `attachment`; "Abrir em nova aba" abre a `display`.
- **Fila de envio:** num _store_ do módulo, fora da árvore de componentes, uma fila por galeria com o seu `batchId`, guardando referências aos `File`s. A seção só assina o estado: trocar de galeria **não** interrompe o envio, e o cartão da galeria mostra "Enviando 12 de 40". Cada foto concluída faz o seu `POST` na hora. Sair da ficha com envio em curso dispara o aviso de alteração não salva que já existe; recarregar ou fechar a aba, o `beforeunload`.
- Miniaturas com `loading="lazy"` e a recuperação de URL vencida da `fase-1-r2`; a consulta das fotos com `staleTime` abaixo de 6 h.

### Seção "Documentos" (mudança)

"Abrir" de PDF, JPEG, PNG e WebP (`isBrowserViewable`) passa a abrir o `FileViewer` em vez da aba nova, com ← → entre os documentos visualizáveis **na ordem exibida e respeitando a busca** da seção, `?document=<id>` na URL. **No celular** (ponteiro grosso, `(pointer: coarse)`), PDF continua indo direto para a aba nova — o Chrome no Android não mostra PDF em `<iframe>` e o Safari no iOS mostra mal. O cabeçalho do modal tem "Baixar" e "Abrir em nova aba"; a linha continua com "Baixar". O `DocumentManager` não muda: o `onOpen` que já existe é quem abre o modal.

### Resumo no topo da ficha

Entre o status e a seção Dados, um cartão com a capa grande ao lado do que decide a leitura: o preço como a lista o mostra ("Preço pedido", `farmPriceSummary`) e área total em destaque (`SpecItem.emphasis`), município e corretor responsável. Os quatro seguem completos em Dados.

- **Com capa:** foto 3:2 no computador e 4:3 no celular (embaixo vão os dados), em `display`, recortada para preencher a moldura. O texto alternativo é a legenda; sem ela, "Foto de capa: Fazenda X". Clicar abre o `FileViewer` da galeria da capa, na própria foto (`?gallery=&media=`, a mesma escrita da seção); Fechar e o "voltar" desfazem a entrada e devolvem o foco à capa, no topo. Com mais de uma foto, "Ver as 11 fotos" leva à seção Galerias.
- **Sem foto:** nada de moldura vazia; os quatro dados ocupam a largura. Quem edita ganha "Ir para Galerias", onde o envio acontece (o rótulo não repete o "Adicionar fotos" da seção, que faz outra coisa).
- A ficha é relida sempre que a capa pode mudar: trocar a capa, enviar, legendar, reordenar, mover e remover fotos, criar, apagar e reordenar galerias.

### Lista de fazendas

- `DataTable`: primeira coluna com a miniatura da capa, 48 px, ou o espaço em areia.
- `FarmCard` (celular): `image` = a `thumb` da capa.

### Diálogo de exclusão da fazenda

A frase combinada de fotos e documentos (ver "Excluir a fazenda").

## Critérios de aceite

**Envio e finalidade**

1. **Integração (API + Postgres + Silo):** pedido `farm_photo` com as três variantes, PUTs, `POST …/photos` → 201, envio `attached`, foto no fim da galeria, "Foto adicionada em Sede" no histórico.
2. **Integração:** original fora dos quatro tipos ou acima de 50 MiB é 400; `thumb` ou `display` ausente é 400 no pedido; `display` em `image/jpeg` e em `image/webp` aceitos; `.jxl` com `image/jxl` aceito.
3. **Integração:** sem `fazendas.editar` 403; Corretor `own` em fazenda alheia 404 em todas as rotas desta spec, inclusive na leitura do envio; galeria de outra fazenda 404 no anexar.
4. **Integração:** a 301ª foto da galeria é 400; a 51ª galeria é 400.
5. **Unitário:** `FARM_PHOTO_TYPES` (extensão → tipo, sem caixa, sem HEIC, nenhum proibido pela guarda); cálculo dos passos de redução (48 MP → primeiro passo 4032 × 3024, nenhum passo acima de ~16,7 Mpx, destino de 2048 e 640 no lado maior, retrato preservado); escolha WebP → JPEG pelo `blob.type` devolvido.

**Lote e histórico**

6. **Integração:** três anexos com o mesmo `batchId` → um `change_id`, uma entrada "3 fotos adicionadas em Sede"; o mesmo `batchId` por **outro usuário** gera outro `change_id`; sem `batchId`, uma entrada por foto.
7. **Unitário:** a derivação do `change_id` é estável e distingue `[a, bc]` de `[ab, c]`; o montador colapsa adicionadas, movidas (mesma origem e destino) e removidas por galeria, e não colapsa galerias diferentes.
8. **Unitário (varredura):** só o caminho de anexar foto passa `changeId` ao `auditedWrites`.
9. **Integração:** reordenar galerias, reordenar fotos e trocar a capa não criam entrada visível no histórico; renomear galeria e editar legenda criam; foto de galeria já apagada aparece com o nome que a galeria tinha.

**Galerias, mover e remover**

10. **Integração:** "Sede" e "sede " e "Séde" na mesma fazenda → o segundo e o terceiro dão 409 vindo do índice (o teste confirma que não há `SELECT` prévio: dois inserts concorrentes, um 201 e um 409); o mesmo nome em outra fazenda passa.
11. **Integração:** apagar galeria com fotos → fotos e galeria auditadas num `change_id`, envios em `deleting`; `runOnce('storage-cleanup')` apaga os objetos.
12. **Integração:** mover com ids repetidos deduplica; galeria de destino de outra fazenda 404; foto de outra fazenda no meio 404 e nada muda; fotos já no destino não contam na margem; destino com 295 + 8 a mover → 400 "comporta mais 5 fotos" e nada muda; movidas vão para o fim na ordem de origem; uma entrada "8 fotos movidas de Sede para Represa".
13. **Integração (banco):** `UPDATE` direto de `farm_media.gallery_id` para uma galeria de outra fazenda falha pela FK composta.
14. **Integração:** remover em grupo → 204, uma entrada "8 fotos removidas de Sede", envios em `deleting`; remover a capa faz a lista devolver a capa derivada.

**Capa e concorrência**

15. **Integração:** `PUT /cover` com foto de outra fazenda 404; troca mantém uma capa só; a lista de fazendas devolve a capa escolhida, depois a derivada, depois `null`.
16. **Integração (concorrência):** duas trocas de capa em paralelo → exatamente uma capa, a do último commit; troca de capa e remoção da capa em paralelo → sem deadlock, zero ou uma capa; anexar e mover para a mesma galeria em paralelo, perto do teto → nunca passa de 300.

**Exclusão da fazenda**

17. **Integração:** `DELETE /farms/:id` de fazenda desativada com galerias e fotos → tudo auditado no mesmo `change_id`, envios em `deleting`; `DELETE FROM farms` direto (rede) → linhas somem pelo `CASCADE` e os envios ficam em `deleting`.
18. **Integração:** em fazenda desativada, criar galeria, anexar, mover e remover funcionam.
19. **Integração (schema):** RLS e `FORCE` nas duas tabelas; gatilho de liberação nos dois eventos em `farm_media` (varreduras existentes).

**Front**

20. **Unitário (`packages/ui`):** `FileViewer` — navegação por teclado, `Esc`, foco devolvido, contador, slot `end` no último item, PDF em `iframe`; `MediaUploader` — fila externa sobrevive à desmontagem, menu "⋯", selo, modo de seleção.
21. **Front (API falsa):** sem `fazendas.editar` nada de escrita aparece; uma galeria só pula o índice; vazio num gesto cria a galeria e envia; trocar de galeria no meio do envio não interrompe a fila e o cartão mostra o progresso; HEIC recusado antes do envio; diálogo de exclusão com fotos e documentos no singular e no plural; documento PDF abre no modal no computador e em aba nova com `(pointer: coarse)`.
22. **Manual, em aparelho real:** num iPhone, enviar da fototeca (inclusive uma foto de 48 MP e uma em retrato) — miniaturas em pé, tipo das variantes conferido; no Firefox, um `.jxl` é recusado com a mensagem.
23. No navegador (`pnpm dev`, com o Silo): criar a primeira galeria pelo vazio, enviar 20 fotos e trocar de galeria no meio, legendar, usar como capa e ver na lista, selecionar e mover, apagar uma galeria, navegar no visualizador até "Próxima galeria", abrir um PDF da seção Documentos no modal, conferir o histórico; desativar e excluir a fazenda.
24. `tsc --noEmit`, `pnpm lint`, migrations de banco zerado e a suíte inteira verdes.

## Fora de escopo

- **Vídeos** (`fase-1-fazendas-videos`).
- **Envio em segundo plano entre módulos.** O lote hoje para ao sair da ficha (com aviso). Desenho já previsto: a fila e o `batchId` vivem num _store_ fora da árvore; a evolução leva o store para o shell do app, com um indicador fixo ("Enviando 12 de 40 · Fazenda Santa Rita · Sede") que volta à galeria e permite cancelar e tentar de novo, e o aviso passa a ser só o `beforeunload`. Fatia própria, sem reescrever a fila.
- **HEIC no computador** por decodificador WASM (libheif) carregado sob demanda, se a recusa aparecer na homologação.
- **JXL nas variantes**, quando houver codificação nativa no canvas.
- pdf.js e zoom próprio no visualizador; atravessar galerias no visualizador.
- Legenda no momento do envio; renomear foto; "deixar de ser capa" sem escolher outra.
- Baixar a galeria inteira (zip); galeria em "nova fazenda".
- Compartilhamento externo de fotos (Fase 2), que herda a regra: só `display`, nunca o original.
- Multipart e retomada de envio.

## Depende de

`fase-1-fazendas` (`farms`, `farmScopeOf`, `deleteFarm`, `farmSections`, lista, diálogo de exclusão), `fase-1-r2` (finalidades, attach, `readUrl`, gatilho, limpeza, `uploadFile`, recuperação de URL vencida) e `fase-1-fazendas-documentos` (seção "Documentos", `isBrowserViewable`, schema do nome, `qualifier` por referência no histórico).
