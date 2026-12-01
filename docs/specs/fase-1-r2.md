# Spec — R2: envio direto, leitura assinada e limpeza garantida

> **Leitura obrigatória:** `CLAUDE.md`, `CONTEXT.md`, `docs/adr/0006-banco-como-fonte-da-verdade-do-storage.md`, `docs/specs/modelo-de-dados.md` (convenções, seção 6 e a seção "Armazenamento de arquivos"), `docs/deploy.md`, `packages/shared/src/env.ts`, `packages/ui/src/lib/upload-queue.ts` e `packages/ui/src/components/media-uploader.tsx`. Esta spec é autossuficiente — não há histórico de conversa a recuperar.

## Objetivo

A infraestrutura de arquivos que galerias, vídeos e documentos de fazenda vão consumir, sem tela própria:

- **envio direto** do navegador ao R2 por URL PUT assinada, para uma chave montada só no servidor, com prefixo da empresa;
- **confirmação** do envio dentro do save do módulo consumidor, conferindo tipo e tamanho no R2;
- **leitura** por URL GET assinada, de vida limitada e estável dentro de uma janela, para o cache do navegador funcionar;
- **exclusão garantida** do objeto quando o registro some (inclusive por pedido de LGPD) e limpeza do envio abandonado, por uma tarefa periódica com nova tentativa até conseguir;
- o **executor de tarefas periódicas** da API, genérico, de que esta limpeza é a primeira tarefa;
- a função de envio do front, no contrato de `UploadOptions` que `MediaUploader` e `DocumentManager` já esperam;
- a infraestrutura humana da homologação via `/wizard` e um teste de fumaça contra o R2 real.

## Vocabulário

Termos técnicos desta spec — nenhum aparece ao usuário, por isso não estão no `CONTEXT.md`:

- **Envio** (`storage_uploads`): um arquivo lógico mandado ao R2, com uma ou mais variantes. Nasce `pending`, passa a `attached` quando um registro do módulo o adota, e a `deleting` quando o registro some ou o prazo vence.
- **Finalidade**: o uso declarado de um envio (`farm_photo`, `farm_document`…). Diz quem pode enviar, que variantes, tipos e tamanhos aceita, e quem pode ler.
- **Variante**: um arquivo físico de um envio (`original`, `thumb`, `display`…). Gerada pelo navegador; a `original` é obrigatória em toda finalidade.

## Decisões que governam

- `docs/adr/0006-banco-como-fonte-da-verdade-do-storage.md` — todo objeto do bucket tem linha em `storage_uploads`; sem prefixo temporário nem `CopyObject`; exclusão por fila no banco; tarefas periódicas dentro do processo da API com reivindicação por linha
- `docs/specs/modelo-de-dados.md` — `storage_uploads` é tabela de negócio (`tenant_id`, RLS, `FORCE`); `farm_media`/`farm_documents` referenciam `upload_id`
- Bucket **privado**, um por ambiente, token de API restrito a ele. Leitura só por URL assinada que a API entrega a quem pode ver o registro
- Multi-tenant: a tarefa periódica roda como `crm_app`, empresa por empresa, com o contexto de cada uma — nunca papel com `BYPASSRLS` nem função `SECURITY DEFINER`

## Modelo de dados

**`storage_uploads`** (tabela de negócio, RLS e `FORCE ROW LEVEL SECURITY`, **não auditada** — o histórico do registro mostra a linha do módulo, como `farm_media`):

| Coluna | Tipo | Nota |
|---|---|---|
| `id` | uuid PK (UUIDv7) | Também compõe a chave no bucket |
| `tenant_id` | uuid NOT NULL → `tenants` | |
| `purpose` | text NOT NULL | Nome de finalidade registrada; validado na aplicação, não por `CHECK` (finalidade nova não pede migration) |
| `status` | text NOT NULL CHECK `('pending','attached','deleting')` | |
| `variants` | jsonb NOT NULL | `[{ name, content_type, size_bytes, etag }]` — o declarado no pedido; `etag` preenchido no attach |
| `expires_at` | timestamptz NOT NULL | Pedido + 24 h. Só tem efeito em `pending` |
| `attempts` | integer NOT NULL DEFAULT 0 | Tentativas de exclusão falhas |
| `next_attempt_at` | timestamptz NULL | Aluguel e backoff da tarefa de limpeza |
| `last_error` | text NULL | Última falha de exclusão, para diagnóstico |
| `created_at`, `updated_at` | timestamptz | Convenção |

Índice `(tenant_id, status, next_attempt_at)`.

**Consumidores** referenciam por `upload_id uuid NOT NULL UNIQUE REFERENCES storage_uploads ON DELETE RESTRICT`. Esta spec entrega a **função de gatilho** `release_storage_upload()`, ligada na tabela consumidora em `AFTER DELETE OR UPDATE OF upload_id`: passa o envio de `OLD.upload_id` a `deleting` com `next_attempt_at = now()` — no `UPDATE`, só quando `OLD.upload_id IS DISTINCT FROM NEW.upload_id`. Cobre a exclusão em `CASCADE` (fazenda apagada leva `farm_media`, que libera os envios) e a **troca** do arquivo de um registro sem apagá-lo (o envio novo é adotado por `attachUpload`, o antigo é liberado) — a liberação é mecanismo, não disciplina. Um teste de varredura do schema exige o gatilho, **com os dois eventos**, em toda coluna que referencia `storage_uploads`.

**Chave no bucket:** `<tenant_id>/<purpose>/<upload_id>/<variant>`. Montada só no servidor; nada vindo do cliente (nome de arquivo inclusive) entra nela.

## Regras de negócio

### Registro de finalidades

Cada finalidade é registrada por código pelo módulo dono, no mesmo molde do motor de cadastros auxiliares: módulo novo só se registra, não toca o storage. Uma finalidade declara:

- `permission` — código do catálogo exigido para **enviar** (ex.: `fazendas.editar`);
- `variants` — por nome: obrigatória ou não, tipos aceitos (`content-type` exato) e tamanho máximo em bytes. `original` é obrigatória sempre;
- `authorizeRead(tx, uploadId, access)` — resolve, pelo registro consumidor e pelo escopo de dados do módulo, se quem pede pode ler, e devolve o **nome atual** do arquivo (que vive na linha do consumidor). `null` → 404.

Invariantes do registro, verificadas por teste de guarda sobre todas as finalidades registradas:

- tamanho máximo de qualquer variante ≤ **5 GiB** (limite do PUT único do R2; multipart fora de escopo);
- nenhum tipo aceito em `text/html`, `application/xhtml+xml`, `image/svg+xml`, `text/javascript`/`application/javascript`;
- `original` presente e obrigatória.

Os números (tipos e limites) são das specs consumidoras. Esta spec não registra finalidade em `src/`; os testes registram uma finalidade de teste pela mesma API pública, a partir de `test/support/`. O registro é **injetado** na montagem da aplicação, para que o teste registre sem estado global.

### Pedido de envio

`POST /e/:tenant/uploads` com `{ purpose, variants: [{ name, contentType, size }] }`:

1. Finalidade desconhecida → **400** "Finalidade de envio desconhecida." Sem a permissão da finalidade → **403**.
2. Variante não declarada, repetida, obrigatória ausente, tipo fora da lista ou tamanho acima do máximo (ou ≤ 0) → **400**, com a variante e o motivo.
3. Grava `storage_uploads` `pending`, `expires_at = now() + 24 h`.
4. Devolve uma URL PUT por variante, válida por **15 min** (ajustável pelo smoke, caso 5), com estes headers **assinados**, que o cliente envia exatamente:
   - `Content-Type` = o declarado;
   - `Content-Length` = o declarado;
   - `Cache-Control: private, max-age=21600, immutable` (sem `immutable` se o smoke caso 7 falhar);
   - `If-None-Match: *` — a URL só **cria**, nunca sobrescreve (sujeito ao smoke caso 7; ver "Riscos aceitos").

O cliente S3 que assina usa `requestChecksumCalculation: 'WHEN_REQUIRED'` (senão o SDK põe checksum CRC32 na URL e o PUT quebra) e `signableHeaders` com `content-type` (o presigner, por padrão, deixa o tipo **fora** da assinatura). Cada um tem teste que falha se a opção sair.

### Confirmação (attach)

O módulo consumidor confirma dentro do próprio save, em dois passos expostos pelo serviço:

1. **Fora da transação**, `verifyUpload(uploadId, purpose)`: lê a linha, e para cada variante declarada faz `HeadObject` e confere tipo e tamanho com o declarado. Variante obrigatória ausente, tipo ou tamanho divergente → **422** "O arquivo enviado não confere com o que foi informado." R2 indisponível → **503** "O armazenamento de arquivos não respondeu; tente de novo." — o formulário continua preenchido no navegador, nada do usuário se perde.
2. **Na transação do save**, `attachUpload(tx, verified)`: `SELECT … FOR UPDATE` do envio; exige `purpose` igual e `status = 'pending' AND expires_at > now()`, grava `attached` e os `etag`. Vencido ou já em `deleting` → **422** "O envio expirou; envie o arquivo de novo." Devolve tipo e tamanho da `original` para a linha do consumidor.

Idempotência: envio já `attached` passa sem erro — a restrição `UNIQUE (upload_id)` no consumidor é quem impede que dois registros adotem o mesmo envio. Envio de outra empresa não existe para o RLS → 422 de expirado, sem revelar nada.

### Leitura

`GET /e/:tenant/uploads/:id/url?variant=&disposition=inline|attachment` → `{ url, expiresAt }`:

- **404, nunca 403**, se o envio não existe, é de outra empresa (o RLS o esconde), está `pending` ou `deleting`, a variante não existe, ou `authorizeRead` devolve `null` — a resposta não confirma que o arquivo existe;
- `disposition=inline` só para tipo **visualizável no navegador**: imagem raster (`image/jpeg`, `image/png`, `image/webp`, `image/gif`, `image/avif`), vídeo (`video/mp4`, `video/webm`, `video/quicktime`) e `application/pdf`. Outro tipo com `inline` → servido como `attachment`;
- a URL leva `response-content-disposition` com o nome atual (caminho **A**, sujeito ao smoke caso 3) e `response-content-type` igual ao tipo gravado. O header tem fallback ASCII: `attachment; filename="Matricula 123.pdf"; filename*=UTF-8''Matr%C3%ADcula%20123.pdf` — função pura no `shared`, com teste unitário (acentos, aspas, barra, nome vazio, nome longo);
- **assinatura determinística**: data de assinatura arredondada para janelas de **6 h**, validade de **12 h**. Dentro da janela, a mesma variante gera a mesma URL e o navegador reaproveita o cache; toda URL recebida vale ao menos 6 h.

Os módulos consumidores também incluem URLs de leitura (miniaturas, `display`) nas próprias listagens, pela mesma função do serviço, depois da própria checagem de acesso.

**Caminho B** (se o smoke mostrar que o R2 ignora `response-content-disposition`): o objeto é servido com o tipo gravado e sem disposition; "baixar" no front faz `fetch` → blob → `<a download="nome atual">` (o CORS GET do bucket permite). Renomear continua sendo só UPDATE. Limite: memória do navegador — serve a documento e foto; vídeo grande no caminho B é decisão da spec de vídeos.

### Exclusão e limpeza

- **Exclusão do registro ou troca do arquivo**: o gatilho passa o envio antigo a `deleting` na mesma transação. O usuário deixa de ver na hora; o objeto some quando a tarefa rodar.
- **Abandono**: envio `pending` com `expires_at` vencido é reivindicado pela tarefa e passa a `deleting` antes de qualquer chamada ao R2. Os 24 h de prazo ficam muito acima dos 15 min do PUT: nunca se apaga envio em andamento.
- **Tarefa `storage-cleanup`**, a cada 1 min, por empresa:
  1. *Transação 1*: até 50 linhas `deleting` (ou `pending` vencidas) com `next_attempt_at IS NULL OR next_attempt_at <= now()`, `FOR UPDATE SKIP LOCKED`; passa `pending` a `deleting` e empurra `next_attempt_at` para `now() + 5 min` (aluguel — se o processo morrer, a linha volta sozinha).
  2. *Fora de transação*: `ListObjectsV2` paginado do prefixo `<tenant>/<purpose>/<id>/` e `DeleteObjects` em lotes de até 1000. O `DeleteObjects` responde 200 **mesmo com falha parcial**: o array `Errors` é conferido. A linha só é considerada limpa quando uma nova listagem do prefixo volta **vazia** — cobre o envio pela metade e variante que não chegou a ser declarada.
  3. *Transação 2*: limpo → `DELETE` da linha. Falha → `attempts + 1`, `last_error`, `next_attempt_at = now() + min(2^attempts min, 6 h)`. Sem limite de tentativas: a exclusão é garantida, não desistida. Falha com `attempts ≥ 10` loga em nível de erro.

### Executor de tarefas periódicas

Genérico, em `apps/api`, reaproveitado pela Fase 4:

- uma tarefa se registra com `{ name, intervalMs, runForTenant(ctx) }`;
- o executor inicia **só pelo ponto de entrada do processo** (não pela montagem da aplicação, para que os testes de integração não tenham timers); para no desligamento, esperando a rodada em curso;
- uma rodada por vez por tarefa dentro do processo; a rodada percorre as empresas lendo `tenants` (fora do RLS) — **inclusive bloqueadas**, porque a exclusão é obrigação — e chama `runForTenant` com o contexto de tenant de cada uma;
- falha numa empresa é logada e não interrompe as outras;
- **sem advisory lock**: a segurança contra concorrência (várias instâncias) é da tarefa, por `SKIP LOCKED` e aluguel. Lock de sessão não serve com pool.

Caminho de evolução (ADR 0006): dentro da API → processo separado (outro ponto de entrada, mesmo código) → fila (pg-boss), cada degrau só quando o anterior não servir.

### Variáveis de ambiente

Em `apiEnvSchema`:

| Variável | Obrigatória | Padrão | Nota |
|---|---|---|---|
| `R2_ENDPOINT` | sim | — | `https://<conta>.r2.cloudflarestorage.com`; no emulador, `http://localhost:<porta>` |
| `R2_ACCESS_KEY_ID` | sim | — | Token restrito ao bucket do ambiente |
| `R2_SECRET_ACCESS_KEY` | sim | — | |
| `R2_BUCKET` | sim | — | |
| `R2_REGION` | não | `auto` | Emulador: `us-east-1` |
| `R2_FORCE_PATH_STYLE` | não | `false` | Emulador: `true` |

Sem elas a API não sobe — inclusive em dev e no CI, que apontam para o emulador. Nenhum `if` de ambiente no código. `.env.example` documenta os valores do emulador.

### Emulador

**Silo** (`pgsty/silo`, fork comunitário do MinIO), **pinado por digest**, no `docker-compose.yml` (que o CI já usa). Um serviço de inicialização cria os buckets `crm-dev` e `crm-test` e aplica o CORS das origens de dev e do E2E. **Plano B** nomeado: SeaweedFS. Contexto da escolha: desde outubro de 2025 a MinIO distribui só código-fonte e o repositório foi arquivado; não há imagem oficial mantida.

O que o Silo **não** reproduz igual ao R2, e por isso fica no smoke:

- região `auto` × `us-east-1` + path style;
- aceita POST com policy (o R2 recusa) — **regra: nunca usar POST assinado**;
- aceita tagging, ACL, versionamento e combinações de checksum que o R2 restringe;
- propagação de CORS (até 30 s no R2) e o 403 de URL vencida sem headers CORS;
- modelo de credencial (IAM × token por bucket); limites do R2 (5 GiB por PUT, 1 escrita/s por chave);
- comportamentos não documentados do R2: `Content-Length` assinado imposto, `response-content-disposition`, `If-None-Match` em URL assinada, validade durante upload longo.

### Teste de fumaça contra o R2 real

`pnpm test:r2-smoke`, fora do CI (o CI não guarda credencial de R2), rodado pelo `/wizard` e à mão contra o bucket de homologação, com as `R2_*` do ambiente. Escreve e apaga só sob o prefixo `smoke/`. Casos:

1. PUT com `Content-Length` divergente do assinado → recusado;
2. PUT com `Content-Type` divergente do assinado → recusado;
3. GET com `response-content-disposition` → header respeitado (decide caminho **A** ou **B**);
4. GET com URL vencida → 403, e sem headers CORS;
5. PUT que começa antes do vencimento e termina depois → aceito (calibra os 15 min);
6. `Cache-Control` assinado no PUT volta no GET;
7. segundo PUT na mesma URL com `If-None-Match: *` → 412 (decide `immutable` e o risco de sobrescrita);
8. **opcional** (`--slow`): PUT de 1 GB, para calibrar o teto de vídeo.

O resultado de cada execução, com data e versão do SDK, é registrado em `docs/deploy.md` (seção R2). Os casos 3, 5 e 7 ajustam esta spec **antes** da primeira consumidora: o ajuste é parte da entrega.

### Front

Em `apps/web`, sem componente visual novo:

- **transporte** `putToSignedUrl(url, headers, body, { onProgress, signal })` por `XMLHttpRequest` (o `fetch` não reporta progresso de envio); `abort` no `signal`;
- **orquestração** `uploadFile({ purpose, variants: { original: File, thumb?: Blob, … } }, { onProgress, signal })` → `{ uploadId }`: chama `POST /uploads`, envia as variantes, agrega o progresso **por bytes** de todas elas. Cancelado → nenhuma chamada nova; o envio `pending` fica para a limpeza. Tem a forma de `UploadOptions`, pronta para `useUploadQueue`;
- **recuperação de URL vencida**: um utilitário compartilhado que, no primeiro erro de carga de uma mídia, invalida **uma vez** a consulta que trouxe a URL; se a URL nova também falhar, fica a falha. O `<img onError>` não informa o status, por isso a regra é "erro de carga", não "403". A consulta de listagem com URLs usa `staleTime` abaixo de 6 h.

### Infraestrutura via `/wizard`

Nesta spec, **só homologação** (conta Cloudflare da Logics), e opcionalmente um bucket de dev para testes manuais contra o R2:

1. bucket privado `crmgv-homolog`;
2. CORS: origem = `WEB_URL` da homologação; métodos `PUT`, `GET`, `HEAD`; headers `content-type`, `content-length`, `cache-control`, `if-none-match`; expõe `ETag`. O Netlify só publica produção, então há uma origem por bucket;
3. token **Object Read & Write** restrito ao bucket;
4. `R2_*` no `shared/.env` do servidor e reinício pelo webhook;
5. `pnpm test:r2-smoke` contra o bucket, com o resultado registrado.

Sem regra de ciclo de vida: a limpeza é da tarefa. A conta Cloudflare **no nome da Grand Vista** e o bucket de produção entram em `fase-1-homologacao`, junto do resto da produção nova. `docs/deploy.md` ganha a seção R2: buckets, tokens, rotação do token (é também o "derrubar já" o acesso por links emitidos) e o registro do smoke.

## Contratos de API

| Método e rota | Permissão | Corpo / query | Resposta |
|---|---|---|---|
| `POST /e/:tenant/uploads` | a da finalidade | `{ purpose, variants: [{ name, contentType, size }] }` | 201 `{ uploadId, expiresAt, variants: [{ name, url, headers }] }` · 400 · 403 |
| `GET /e/:tenant/uploads/:id/url` | `authorizeRead` da finalidade | `variant`, `disposition` | 200 `{ url, expiresAt }` · 404 (nunca 403) |

Serviço para os módulos (não é rota): `verifyUpload`, `attachUpload`, `readUrl`. Liberação é pelo gatilho, não por chamada.

Erros com as mensagens desta spec: 400 de finalidade e variantes, 422 de expirado e de divergência, 503 de R2 indisponível.

## Critérios de aceite

1. **Integração (API + Postgres + Silo):** pedido com a finalidade de teste devolve uma URL por variante; o PUT real com os headers devolvidos é aceito; PUT com `Content-Type` ou `Content-Length` diferentes é recusado pelo emulador.
2. **Integração:** finalidade desconhecida 400; sem permissão 403; variante não declarada, repetida, obrigatória ausente, tipo fora da lista e tamanho acima do máximo, 400 com o motivo.
3. **Integração:** a chave gravada é `<tenant>/<purpose>/<id>/<variant>`, com o `tenant_id` da sessão; nenhum dado do cliente na chave.
4. **Integração:** `verifyUpload` + `attachUpload` numa tabela consumidora de teste → `attached` com `etag`; retry idempotente; variante obrigatória não enviada 422; vencido 422; finalidade diferente 422; envio de outra empresa 422.
5. **Integração:** R2 inalcançável (endpoint fechado) → 503 no `verifyUpload`, nenhuma linha alterada.
6. **Integração:** `DELETE` da linha consumidora — direto e por `CASCADE` — deixa o envio em `deleting` na mesma transação. **Troca**: `UPDATE` do `upload_id` para um envio novo deixa o antigo em `deleting` e o novo `attached`; `UPDATE` de outra coluna, ou com o mesmo `upload_id`, não mexe no envio.
7. **Integração (tarefa, por `runOnce`):** `deleting` apaga todas as variantes e a linha; envio pela metade (só `original` de três) apaga o que existe; `pending` vencido é apagado; `pending` dentro do prazo e `attached` ficam intocados.
8. **Integração:** `DeleteObjects` com falha parcial (dublê do cliente S3 que devolve `Errors`) mantém a linha, com `attempts`, `last_error` e `next_attempt_at` em backoff; a rodada seguinte, sem falha, conclui.
9. **Integração:** duas rodadas concorrentes não processam a mesma linha (`SKIP LOCKED`); attach concorrente com a reivindicação de um `pending` no limite do prazo — um vence, o outro recebe o resultado coerente, nenhum quebra.
10. **Integração:** a tarefa percorre duas empresas com o contexto de cada uma; falha forçada numa não impede a outra; empresa bloqueada também é limpa.
11. **Integração:** URL de leitura — **404, e não 403**, para envio de outra empresa, envio `pending`, envio `deleting`, variante inexistente e `authorizeRead` nulo; duas chamadas na mesma janela devolvem a **mesma** URL; `inline` para tipo não visualizável sai `attachment`; o GET no Silo devolve o disposition com o nome atual.
12. **Integração (schema):** RLS e `FORCE` em `storage_uploads` (entra no teste de varredura); toda FK para `storage_uploads` tem o gatilho `release_storage_upload` em `DELETE` **e** em `UPDATE OF upload_id` (varredura nova, que falha com um só dos dois eventos).
13. **Unitário:** guarda do registro (5 GiB, tipos proibidos, `original` obrigatória); header de `Content-Disposition` com fallback ASCII; `requestChecksumCalculation` e `content-type` assinável no cliente (a URL gerada não tem `x-amz-checksum-*` e tem `content-type` em `X-Amz-SignedHeaders`); env com `R2_REGION`/`R2_FORCE_PATH_STYLE` padrão e as quatro obrigatórias nomeadas no erro.
14. **Unitário (front, transporte falso):** `uploadFile` agrega progresso por bytes de duas variantes; cancelamento aborta o PUT em curso e não inicia o seguinte; falha num PUT rejeita a promessa.
15. **E2E (Playwright, contra o Silo):** no navegador, `putToSignedUrl` com URL assinada pelo suporte do teste envia um arquivo de alguns MB com progresso crescente até 100; um segundo envio cancelado no meio rejeita com abort e não deixa objeto completo. Exercita o CORS do bucket.
16. Smoke executado pelo `/wizard` na homologação, resultado registrado em `docs/deploy.md`, e esta spec ajustada pelos casos 3, 5 e 7.
17. `tsc --noEmit`, `pnpm lint`, migrations de banco zerado e a suíte inteira verdes; a API sobe em dev com o Silo do compose.

## Fora de escopo

- Tela: nenhuma. Visualizador em modal, galerias e documentos são das specs consumidoras.
- Multipart e retomada de envio. **Aviso à spec de vídeos:** um PUT único de 2 GB no 4G cai fácil, e cancelar com retomada só existe com multipart; no caminho B, vídeo grande não baixa com o nome atual.
- Geração de variantes. **Aviso à spec de galerias:** Chrome e Android não decodificam HEIC em canvas, e o `sharp` pré-compilado também não; foto HEIC do iPhone precisa de resposta lá. Sugestão de tamanhos para ela: `thumb` 640 px, `display` 2048 px em WebP, `original` intocado.
- Image Transformations / geração sob demanda: pedem leitura pública ou um Worker que autentique.
- Checksum de integridade no PUT: TLS cobre o transporte, HEAD cobre o tamanho.
- Apagar todos os objetos de uma empresa (`<tenant>/`).
- Bucket e conta de produção: `fase-1-homologacao`.
- Leitura pública e compartilhamento por link externo (Fase 2 decide).

## Riscos aceitos

- **Link de quem perdeu o acesso:** uma URL de leitura já emitida funciona por até 12 h. Arquivo apagado dá 404 assim que a tarefa roda (LGPD coberta); para derrubar tudo na hora, rotação do token.
- **Sobrescrita depois do attach** (só se o smoke caso 7 mostrar que o R2 ignora `If-None-Match` em URL assinada): quem tem a URL PUT pode, por até 15 min, trocar o arquivo por outro **do mesmo tipo e do mesmo tamanho exato**. O autor é da própria empresa. O `etag` gravado no attach serve à investigação; não há checagem na leitura (um HEAD por miniatura não compensa).
- **Objeto residual:** nenhum. Toda falha de exclusão é retentada até conseguir.

## Depende de

Nada de código (pode começar já). Bloqueia `fase-1-fazendas-galerias` e `fase-1-fazendas-documentos`.
