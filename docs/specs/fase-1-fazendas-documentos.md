# Spec — Documentos da fazenda

> **Leitura obrigatória:** `CLAUDE.md`, `CONTEXT.md` (seção "Fazenda" — **Documento da fazenda**, **Categoria de documento**, **Situação documental**, **Fazenda desativada** —, **Cadastro auxiliar**, **Entrada inativa**, **Escopo de dados**, **Histórico de alterações**), `docs/adr/0006-banco-como-fonte-da-verdade-do-storage.md`, `docs/specs/modelo-de-dados.md` (convenções, seção 6 e "Armazenamento de arquivos"), `docs/specs/fase-1-r2.md` (finalidades, `verifyUpload`/`attachUpload`, leitura assinada, gatilho de liberação, limpeza), `docs/specs/fase-1-fazendas.md` (escopo `own`, exclusão, seções registráveis), `docs/specs/fase-1-fundacao.md` (histórico com filhos declarados, metadados de campo) e `docs/specs/fase-1-configuracoes.md` (cadastros auxiliares, entrada inativa). Esta spec é autossuficiente — não há histórico de conversa a recuperar.

## Objetivo

Os **documentos da fazenda**: arquivos anexados à fazenda (matrícula, CAR, CCIR, laudo, mapa, georreferenciamento…), organizados pelas categorias de documento da empresa. Entrega:

1. `farm_documents` e a finalidade de envio `farm_document`, sobre a infraestrutura de `fase-1-r2`.
2. As rotas de documentos **sob a fazenda**: listar, anexar, editar (nome, nota, categoria) e remover — cada ação é um save próprio, com uma entrada própria no histórico da fazenda.
3. A seção **"Documentos"** na ficha da fazenda, sobre o `DocumentManager` de `packages/ui`, que ganha troca de categoria e extensão travada na edição, categoria inativa somente leitura e a ação de abrir.
4. A exclusão da fazenda levando os documentos junto, auditados e com o arquivo apagado do R2 pela limpeza.

## Vocabulário

`CONTEXT.md`: **Documento da fazenda**, **Categoria de documento**, **Situação documental**, **Fazenda desativada**, **Entrada inativa**, **Escopo de dados**, **Histórico de alterações**.

Na tela: seção **"Documentos"**; ações **"Adicionar"**, **"Abrir"**, **"Baixar"**, **"Editar"**, **"Remover"**. Em código, `farmDocument`/`farm_documents`; nunca `document` sozinho, que colide com o documento do contato (CPF/CNPJ). Termos técnicos de storage (envio, finalidade, variante) são os de `fase-1-r2` e não aparecem ao usuário.

## Decisões que governam

- `docs/adr/0006-banco-como-fonte-da-verdade-do-storage.md` — todo objeto do bucket tem linha em `storage_uploads`; liberação só pelo gatilho `release_storage_upload`; exclusão garantida pela tarefa `storage-cleanup`
- `fase-1-r2.md` — finalidade registrada pelo módulo dono e injetada em `createApp`; confirmação em dois passos (`verifyUpload` fora da transação, `attachUpload` dentro); leitura por `GET /uploads/:id/url` com `authorizeRead` da finalidade, 404 e nunca 403; `inline` só para tipo visualizável; `Content-Disposition` com o nome atual e `filename*` RFC 5987 (`contentDisposition` de `@crm/shared`)
- `fase-1-fazendas.md` — escopo `own` pelo corretor responsável (`farmScopeOf`), fora dele **404**; `deleteFarm` apaga as junções por `writes.delete(...)` antes da fazenda, num `change_id`, com o `CASCADE` como rede; seções registráveis (`farmSections`)
- `fase-1-configuracoes.md` — FK para cadastro auxiliar `ON DELETE RESTRICT`; referência que **muda** tem de apontar para entrada ativa, a já gravada que ficou inativa continua valendo; ordem alfabética pela collation `pt-BR-x-icu`
- `fase-0-permissoes.md` — **sem entrada nova no catálogo**: `fazendas.editar` já é descrita como "inclusive galerias, documentos e campos personalizados"

## Modelo de dados

### `farm_documents`

Tabela de negócio (`tenant_id`, RLS e `FORCE`), auditada, **filho declarado** no histórico da fazenda.

| Coluna                     | Tipo                                                          | Nota                                                                      |
| -------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `id`                       | uuid PK (UUIDv7)                                              |                                                                           |
| `tenant_id`                | uuid NOT NULL → `tenants`                                     |                                                                           |
| `farm_id`                  | uuid NOT NULL → `farms` `ON DELETE CASCADE`                   | rede; o caminho normal é o `deleteFarm` auditado                          |
| `document_category_id`     | uuid NOT NULL → `document_categories` `ON DELETE RESTRICT`    |                                                                           |
| `upload_id`                | uuid NOT NULL UNIQUE → `storage_uploads` `ON DELETE RESTRICT` |                                                                           |
| `filename`                 | text NOT NULL                                                 | nome exibido e baixado; `CHECK (char_length(filename) BETWEEN 1 AND 255)` |
| `content_type`             | text NOT NULL                                                 | o da variante `original`, devolvido por `attachUpload`                    |
| `size_bytes`               | bigint NOT NULL                                               | idem                                                                      |
| `notes`                    | text NULL                                                     | até 2.000 caracteres                                                      |
| `created_at`, `updated_at` | timestamptz                                                   | convenção; `created_at` é a **data do envio** exibida                     |

- Gatilho `release_storage_upload` em `AFTER DELETE OR UPDATE OF upload_id` (a varredura de `packages/db` exige os dois eventos).
- Índice `(farm_id, filename collate "pt-BR-x-icu", created_at, id)` — a ordem da listagem, sem varrer a tabela.
- Índice em `document_category_id` (a FK `RESTRICT` consulta por ela ao excluir uma categoria).
- O `upload_id` nunca muda nesta spec (não há troca de arquivo), mas o gatilho cobre o evento de qualquer forma.

## Regras de negócio

### Finalidade `farm_document`

Registrada pelo módulo `farms` e entregue a `createApp` pelo registro de finalidades:

- `permission`: `fazendas.editar`;
- variantes: só `original`, obrigatória, até **200 MiB** (`200 * 1024 ** 2`), com os tipos da tabela abaixo;
- `authorizeRead(tx, uploadId, access)`: junta `farm_documents` → `farms` com `farmScopeOf(access)` e exige `fazendas.ver`; devolve o `filename` atual, ou `null` (→ 404).

**Tabela única de tipos**, em `packages/shared` (`FARM_DOCUMENT_TYPES`), usada pelo front (o `accept` e o tipo declarado no envio), pela finalidade (tipos aceitos) e pela validação do nome. Extensão comparada sem caixa:

| Extensões     | `content-type`                                                            |
| ------------- | ------------------------------------------------------------------------- |
| `pdf`         | `application/pdf`                                                         |
| `jpg`, `jpeg` | `image/jpeg`                                                              |
| `png`         | `image/png`                                                               |
| `webp`        | `image/webp`                                                              |
| `heic`        | `image/heic`                                                              |
| `jxl`         | `image/jxl`                                                               |
| `doc`         | `application/msword`                                                      |
| `docx`        | `application/vnd.openxmlformats-officedocument.wordprocessingml.document` |
| `xls`         | `application/vnd.ms-excel`                                                |
| `xlsx`        | `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`       |
| `odt`         | `application/vnd.oasis.opendocument.text`                                 |
| `ods`         | `application/vnd.oasis.opendocument.spreadsheet`                          |
| `csv`         | `text/csv`                                                                |
| `txt`         | `text/plain`                                                              |
| `kml`         | `application/vnd.google-earth.kml+xml`                                    |
| `kmz`         | `application/vnd.google-earth.kmz`                                        |
| `zip`         | `application/zip`                                                         |
| `dwg`         | `image/vnd.dwg`                                                           |

- **O tipo sai da extensão, nunca de `file.type`**: o navegador manda vazio para `.kml`, `.dwg` e outros, e a finalidade exige `content-type` exato. Arquivo sem extensão ou com extensão fora da tabela é recusado no `DocumentManager`, antes de qualquer pedido de envio.
- Nenhum tipo da tabela está entre os proibidos pela guarda do registro (`fase-1-r2`).

### Visualizável no navegador

A lista de tipos que abrem `inline` (imagem raster, vídeo, PDF — `fase-1-r2`) hoje vive em `apps/api/src/storage/service.ts`. Esta spec a **move para `packages/shared`** (`isBrowserViewable(contentType)`), consumida pela API (que continua rebaixando `inline` para `attachment`) e pelo front (que decide se mostra "Abrir"). Uma lista, dois consumidores.

Consequência: PDF, JPEG, PNG e WebP têm **"Abrir"** (aba nova, `disposition=inline`) e **"Baixar"** (`disposition=attachment`); HEIC, JXL e os demais só **"Baixar"**.

### Nome do arquivo

Validado igual no anexar e no renomear (schema Zod em `packages/shared`, mesma função no front e na API):

- espaços das pontas removidos; vazio depois disso → **400** "Informe o nome do arquivo.";
- 1 a 255 caracteres;
- sem caracteres de controle, sem `/` nem `\` → **400** "O nome do arquivo não pode conter barras nem caracteres de controle.";
- a extensão tem de estar na tabela de tipos **e** corresponder ao `content_type` do envio (no anexar) ou ao `content_type` gravado (no renomear).

**Extensão travada no renomear:** a extensão nova tem de ser a mesma da atual, sem distinguir caixa; outra → **400** "A extensão do arquivo não pode mudar." Na tela, o usuário edita só o nome-base, com a extensão exibida fixa ao lado.

**Renomear muda o nome do download.** O `authorizeRead` devolve o `filename` atual, que vira o `Content-Disposition` da URL assinada pela `contentDisposition` de `@crm/shared` (`filename` ASCII de fallback + `filename*=UTF-8''…` RFC 5987). Uma URL emitida antes do renomear e ainda na janela de cache pode baixar com o nome antigo — risco aceito, a mesma janela de 6 h da `fase-1-r2`.

**Nome repetido é permitido**, na mesma categoria inclusive: duas `matricula.pdf` de glebas diferentes são um caso real. Sem unicidade e sem aviso.

### Categoria

- Anexar e trocar de categoria exigem entrada **ativa** de `document_categories` da empresa; inexistente ou de outra empresa → **400** no campo `categoryId` (a FK não passa pelo RLS, o serviço confere antes); inativa → **400** "Esta categoria está inativa."
- Editar nome ou nota de documento cuja categoria ficou inativa, sem trocá-la, continua valendo.
- Excluir categoria em uso: a FK `RESTRICT` dá o 409 "em uso" que `fase-1-configuracoes` já entrega. Nada novo.

### Anexar

`POST /farms/:id/documents` com `{ uploadId, categoryId, filename }`:

1. `fazendas.editar` (403 antes do banco); fazenda fora do escopo ou inexistente → **404**.
2. Valida nome e categoria.
3. `verifyUpload(uploadId, 'farm_document')` **fora** da transação (422 divergente, 503 R2 indisponível).
4. Na transação: lê a fazenda no escopo (`FOR KEY SHARE`, para a exclusão concorrente não passar no meio); `attachUpload(tx, verified)` (422 expirado); confere a extensão do nome contra o `content_type` devolvido; insere por `auditedWrites`.
5. `UNIQUE (upload_id)` violado (o mesmo envio anexado duas vezes) → **409** "Este arquivo já foi anexado."

Vários arquivos escolhidos de uma vez viram um `POST` cada — e uma entrada de histórico cada. A nota não entra no envio: é opcional, pela edição.

### Editar

`PATCH /farms/:id/documents/:documentId` com qualquer subconjunto de `{ filename, notes, categoryId }`: `fazendas.editar`; fazenda fora do escopo, documento inexistente ou de outra fazenda → **404**. `notes` vazio vira nulo. Grava só o que mudou, por `auditedWrites`; corpo sem mudança efetiva → 200 sem entrada no histórico.

### Remover

`DELETE /farms/:id/documents/:documentId` → **204**: `fazendas.editar` (o Corretor remove; não precisa de `fazendas.excluir`, que protege a fazenda inteira); mesmos 404. Exclusão física por `auditedWrites`; o gatilho passa o envio a `deleting` na mesma transação, o documento some da lista na hora e o arquivo some do R2 quando a `storage-cleanup` rodar.

Não há troca de arquivo nem versões: o arquivo atualizado é um documento novo, e o antigo é removido.

### Fazenda desativada

Desativada continua editável: anexar, editar e remover funcionam com as mesmas regras (alguém pode anexar o distrato antes de excluir). Há teste dedicado para que ninguém bloqueie isso sem querer.

### Excluir a fazenda

- `deleteFarm` apaga os documentos por `writes.delete(...)` antes da fazenda, na mesma instância de `auditedWrites` (um `change_id`) — saem auditados como filhos, como as demais junções. O gatilho libera cada envio na mesma transação.
- O `CASCADE` fica como rede: uma exclusão de `farms` fora do `deleteFarm` também leva as linhas, e o gatilho de linha dispara na exclusão em cascata. Ambos os caminhos têm teste de integração.
- O detalhe da fazenda (`FarmDetail`) passa a trazer `documentCount`, usado pelo diálogo de exclusão.

### Listar

`GET /farms/:id/documents`: `fazendas.ver` + escopo (fora → 404). Todos os documentos da fazenda, ordenados por `filename collate "pt-BR-x-icu"`, depois `created_at`, depois `id` — a mesma collation de toda ordem alfabética do sistema, com desempate estável para nomes iguais.

**Teto de 1.000 itens**, sem paginação: a resposta traz `truncated: true` quando há mais, e a seção mostra o aviso. Paginar vira issue própria só se o caso aparecer. A listagem **não** gera URL de leitura: abrir e baixar pedem a URL ao clicar, pela rota de leitura existente.

Cada item traz a categoria com `{ id, name, active }`, hidratada com o nome de hoje — é como a tela sabe quais categorias inativas ainda têm documento.

### Histórico

`farm_documents` entra em `children` da rota de histórico da fazenda e nos metadados de campo, na ordem do diálogo de edição: `filename` ("Nome"), `document_category_id` ("Categoria", referência pelo nome), `notes` ("Nota"). `content_type`, `size_bytes` e `upload_id` ficam ocultos.

- Títulos: "Documento anexado: Matrícula 123.pdf (Matrículas)", "Documento alterado: Matrícula 123.pdf" com as linhas do que mudou ("Categoria: CAR → CCIR"), "Documento removido: Matrícula 123.pdf". O complemento é o **nome** da categoria, não o id — se `qualifier` da declaração de filho só formata valor cru, ele passa a aceitar referência.
- O histórico **não** oferece download: documento removido não tem mais arquivo.

### O que fica de fora da regra

- **Situação documental** não é afetada por documentos anexados: é juízo do corretor. Sem filtro de documentos na lista de fazendas.
- **Visibilidade:** quem vê a fazenda vê todos os documentos dela. Sem permissão por categoria ou por documento.

## Contratos de API

Sob `/e/:tenant/farms`, registradas no módulo `farms`:

```
GET    /:id/documents                → 200 { items: FarmDocument[], truncated: boolean }         (fazendas.ver + escopo)
POST   /:id/documents                → 201 FarmDocument                                           (fazendas.editar + escopo)
         { uploadId, categoryId, filename }
PATCH  /:id/documents/:documentId    → 200 FarmDocument                                           (fazendas.editar + escopo)
         { filename?, notes?, categoryId? }
DELETE /:id/documents/:documentId    → 204                                                        (fazendas.editar + escopo)
GET    /:id/history                  → filhos ganham farm_documents
GET    /:id                          → FarmDetail ganha documentCount
```

`FarmDocument = { id, uploadId, category: { id, name, active }, filename, contentType, sizeBytes, notes, uploadedAt }`.

Leitura do arquivo: `GET /e/:tenant/uploads/:uploadId/url?disposition=inline|attachment` (`fase-1-r2`), sem rota nova.

Erros: 400 nome, extensão, categoria; 403 sem permissão; 404 fazenda fora do escopo, documento inexistente ou de outra fazenda; 409 envio já anexado; 422 envio divergente ou expirado; 503 R2 indisponível.

## Telas e componentes

### `DocumentManager` (`packages/ui`)

Extensões do componente que já existe, com stories e testes:

- **Troca de categoria na edição:** `DocumentChanges` ganha `categoryId`; o diálogo de edição tem um seletor com as categorias **ativas** (a atual inativa aparece selecionada, sem outras inativas na lista).
- **Extensão travada:** o diálogo edita o nome-base, com a extensão fixa ao lado; o `onEdit` recebe o nome completo.
- **Categoria inativa:** `DocumentCategory` ganha `active?: boolean`. Inativa aparece só se tem documento, sem "Adicionar". Quem usa passa as categorias ativas mais as inativas que vêm nos documentos.
- **Abrir:** prop `onOpen?(document)` e `canOpen?(document)`; o nome do documento vira o botão de abrir quando os dois permitem. "Baixar" continua no `onDownload`.
- **Aviso de teto:** prop `truncated?: boolean` exibe "Mostrando os primeiros 1.000 documentos."

### Seção "Documentos" na ficha

Registrada em `farmSections` depois de "Dados" e da cadeia de indicação, com a contagem no título ("Documentos · 12"):

- visível com `fazendas.ver`; "Adicionar", editar e remover só com `fazendas.editar`;
- estado vazio: contagem 0, os grupos das categorias ativas com "Nenhum documento nesta categoria." e "Adicionar" para quem pode editar. Sem categoria ativa na empresa, o vazio do `DocumentManager` ("Cadastre as categorias da empresa…");
- envio: `uploadFile({ purpose: 'farm_document', variants: { original } })` do front de `fase-1-r2`, com o `content-type` vindo de `FARM_DOCUMENT_TYPES` pela extensão; depois, `POST /documents`. `accept` e `maxSize` saem da mesma tabela;
- abrir e baixar pedem a URL (`disposition` `inline` ou `attachment`) ao clicar; abrir usa aba nova;
- não aparece em "nova fazenda": só existe na ficha de fazenda já salva.

### Diálogo de exclusão da fazenda

Com `documentCount > 0`, o diálogo de confirmação digitada acrescenta: "O documento da fazenda também será apagado, sem possibilidade de recuperação." (1) ou "Os 12 documentos da fazenda também serão apagados, sem possibilidade de recuperação." (2 ou mais).

## Critérios de aceite

**Anexar e tipos**

1. **Integração (API + Postgres + Silo):** pedido de envio `farm_document`, PUT, `POST /documents` → 201, envio `attached`, entrada "Documento anexado" no histórico da fazenda.
2. **Integração:** tipo fora da tabela é 400 no pedido de envio; acima de 200 MiB é 400; extensão do nome que não corresponde ao tipo do envio é 400; `.kml` com o tipo da tabela é aceito.
3. **Integração:** sem `fazendas.editar` 403; Corretor `own` em fazenda alheia 404 em todas as rotas de documento; categoria inativa 400; categoria de outra empresa 400; mesmo envio anexado duas vezes 409.
4. **Unitário:** `FARM_DOCUMENT_TYPES` — toda extensão tem tipo, nenhum tipo é proibido pela guarda do registro, a busca por extensão ignora caixa; `isBrowserViewable` com a lista da `fase-1-r2`.

**Nome**

5. **Unitário:** o schema do nome recusa vazio depois de tirar os espaços, mais de 255, controle, `/` e `\`; aceita acento e caracteres especiais.
6. **Integração:** renomear para "Matrícula nº 4.512.pdf" grava o nome; o GET da URL assinada no Silo devolve `Content-Disposition` com `filename*=UTF-8''Matr%C3%ADcula%20n%C2%BA%204.512.pdf`; renomear trocando a extensão é 400.
7. **Integração:** dois documentos com o mesmo nome na mesma categoria são aceitos.

**Editar, remover e listar**

8. **Integração:** trocar a categoria registra "Categoria: CAR → CCIR"; `PATCH` sem mudança efetiva não cria entrada; editar nome de documento em categoria que ficou inativa, sem trocá-la, passa.
9. **Integração:** remover → 204, envio em `deleting` na mesma transação, "Documento removido" no histórico; `runOnce('storage-cleanup')` apaga o objeto e a linha.
10. **Integração:** a listagem ordena pela collation `pt-BR-x-icu` ("Água" junto de "A") e desempata nomes iguais por `created_at` e `id`, estável entre chamadas; com 1.001 documentos devolve 1.000 e `truncated: true`; o plano da consulta usa o índice `(farm_id, filename …)`.
11. **Integração:** leitura de envio `farm_document` — 404 para Corretor `own` em fazenda alheia; `inline` para PDF, `attachment` para HEIC mesmo pedindo `inline`.

**Fazenda desativada e exclusão**

12. **Integração:** em fazenda desativada, anexar, editar e remover documento funcionam.
13. **Integração:** `DELETE /farms/:id` de fazenda desativada com documentos → os documentos saem auditados no mesmo `change_id` e os envios ficam em `deleting`; `runOnce('storage-cleanup')` apaga os objetos.
14. **Integração (rede):** `DELETE FROM farms` direto, como `crm_app` no contexto da empresa → as linhas de `farm_documents` somem pelo `CASCADE` e os envios ficam em `deleting` (o gatilho de linha dispara na cascata).
15. **Integração (schema):** `farm_documents` com RLS e `FORCE`; gatilho de liberação nos dois eventos (varreduras existentes).

**Front**

16. **Unitário (`packages/ui`):** `DocumentManager` — troca de categoria só oferece ativas; extensão fixa no diálogo e `onEdit` com o nome completo; categoria inativa sem documento não aparece, com documento aparece sem "Adicionar"; "Abrir" só com `canOpen`; aviso com `truncated`.
17. **Front (API falsa):** seção sem `fazendas.editar` sem "Adicionar", editar e remover; estado vazio com contagem 0; arquivo com extensão fora da tabela recusado antes do envio; HEIC só com "Baixar"; diálogo de exclusão no singular e no plural.
18. No navegador (`pnpm dev`, com o Silo): anexar um PDF e um KML em categorias diferentes, abrir o PDF em aba nova, baixar o KML, renomear com acento e baixar de novo, mudar de categoria, remover, conferir o histórico; desativar e excluir a fazenda com documentos.
19. `tsc --noEmit`, `pnpm lint`, migrations de banco zerado e a suíte inteira verdes.

## Fora de escopo

- Troca de arquivo e versões de documento.
- Visualizador em modal: adiado para o grill de `fase-1-fazendas-galerias`, que entrega um visualizador único em `packages/ui` para fotos (e vídeos depois) **e** para estes documentos, que passam a abrir nele em vez da aba nova. Pauta que ficou levantada para aquele grill:
  - PDF pelo visualizador nativo num `<iframe>` × pdf.js (o Chrome no Android não mostra PDF em iframe; o Safari no iOS mostra mal); no celular, cair para aba nova;
  - o que dispara o modal (clicar no nome) e o que fica na linha ("Baixar") e no cabeçalho do modal ("Baixar", "Abrir em nova aba", "Fechar"; editar e remover não entram);
  - navegação ← → entre os itens visualizáveis, na ordem da seção e respeitando a busca, com "3 de 8";
  - estado na URL (`?document=<id>`), com o "voltar" fechando o modal;
  - zoom próprio da imagem × ajuste à tela com o pinça nativo.
- Pré-visualização de DOCX, planilha, KML.
- Nota no momento do envio; envio de documento no formulário de nova fazenda.
- Paginação da seção (só se o teto aparecer).
- Filtro de fazendas por documento ou por categoria; vínculo com a situação documental; checklist da due diligence (Fase 3).
- Permissão por categoria ou por documento.
- Documentos de contato, de oportunidade ou de due diligence.
- Multipart (arquivos acima de 200 MiB).

## Depende de

`fase-1-fazendas` (`farms`, `farmScopeOf`, `deleteFarm`, `farmSections`, diálogo de exclusão), `fase-1-r2` (finalidades, attach, leitura, gatilho, limpeza, `uploadFile`) e `fase-1-configuracoes` (`document_categories`, semente).
