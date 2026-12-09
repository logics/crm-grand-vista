# storage

Arquivos no R2: o cliente S3, o registro de finalidades e o pedido de envio do navegador direto ao bucket. Não é módulo de negócio: galerias e documentos o consomem.

- **Spec:** `docs/specs/fase-1-r2.md`; ADR 0006; issues #202, #204, #206, #207 e #208.
- **Contraparte no front:** `apps/web/src/storage` (transporte XHR e `uploadFile`, #205).
- **Tabela que possui:** `storage_uploads` (**não auditada**) — colunas em `docs/specs/modelo-de-dados.md`
- **Depende de:** `@crm/db`, `@crm/shared` (`createUploadSchema`), `src/authorization`

## Convenções locais

- **Finalidade nova** é um `UploadPurpose` declarado pelo módulo dono e entregue a `createApp` por `uploadPurposes: createPurposeRegistry([...])`, sem estado global. `createPurposeRegistry` lança com finalidade inválida (acima de 5 GiB, tipo que o navegador executa, sem `original` obrigatória, nome repetido): o app não sobe. A dos testes é `test/support/upload-purposes.ts`.
- `POST /e/:tenant/uploads` resolve a finalidade (400) **antes** da permissão (403), porque é ela que a declara; as variantes vêm depois (400 com `variant` e o motivo).
- A chave sai só de `storageKey`, com o `tenant_id` da sessão e nomes do registro. Nada do cliente entra nela.
- Os headers do PUT saem de `signedPutHeaders`, de onde `presignPutUrl` tira o que assina (mais o `Content-Length`); header novo entra ali e no comando. Nunca POST assinado (o R2 recusa).
- **Confirmação** (`attach.ts`): o consumidor chama `verifyUpload(deps, uploadId, purpose)` **fora** da transação (faz `HeadObject`; 422 se não confere ou expirou, 503 se o R2 não respondeu) e `attachUpload(tx, verified)` **dentro** da transação do save (trava a linha, decide prazo e estado, grava `attached` e os `etag`). A rota traduz `UploadRejectedError` com `uploadErrorResponse`.
- **Liberação é só gatilho.** A tabela consumidora tem a coluna `upload_id` (FK para `storage_uploads`, `UNIQUE`, `ON DELETE RESTRICT`) e o gatilho `release_storage_upload` **nos dois eventos**: `AFTER DELETE OR UPDATE OF upload_id … FOR EACH ROW`. Nenhum código de aplicação libera envio; a varredura de `packages/db` (`findStorageReleaseViolations`) falha o CI se faltar um evento ou a FK estiver em outra coluna.
- **Leitura** (`GET /:id/url`, `readUrl` em `service.ts`): a rota é `noPermissionRequired` porque quem decide é o `authorizeRead` da finalidade. Todo "não posso ler" (outra empresa, `pending`, `deleting`, variante inexistente ou opcional nunca enviada, `authorizeRead` nulo, finalidade fora do registro, id malformado) é o **mesmo 404 com o mesmo corpo**; nunca 403. A URL é determinística: data de assinatura no início da janela de 6 h, validade de 12 h, sem header assinado além do `host` (o navegador a abre como está). O disposition (caminho A da #203) vem de `contentDisposition` em `@crm/shared`; `inline` só vale para o que `isBrowserViewable` (`@crm/shared`, a mesma lista que o front usa para mostrar "Abrir") aceita, o resto sai `attachment`. Módulo consumidor que lista mídia chama `readUrl(storage, linha, { variant, disposition, filename })` **depois** da própria checagem de acesso; ele não decide acesso.
- **Limpeza** (`cleanup.ts`): tarefa `storage-cleanup` do executor genérico (`src/periodic-tasks/executor.ts`). O executor inicia **só** em `src/index.ts` (nunca no `createApp`; guard em `test/periodic-tasks/no-executor-in-app.test.ts`) e os testes chamam `runForTenant`/`runOnce`, sem timers. A tarefa reivindica com `FOR UPDATE SKIP LOCKED` e aluguel de 5 min, apaga o prefixo conferindo `Errors` do `DeleteObjects` e só apaga a linha quando uma nova listagem volta vazia. Backoff `2^attempts` min (expoente limitado a 9), teto de 6 h, sem desistir.
- **Primeira finalidade de produção** (#217): `farm_document`, do módulo `farms` (`modules/farms/documents.ts`), é o padrão de `uploadPurposes` no `createApp`; o `index.ts` não precisa passar nada. Finalidade nova de produção entra nesse padrão; os testes de storage seguem passando o registro próprio.
