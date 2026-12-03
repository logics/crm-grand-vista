# storage

Arquivos no R2: o cliente S3, o registro de finalidades e o pedido de envio do navegador direto ao bucket. Não é módulo de negócio: galerias e documentos o consomem.

- **Spec:** `docs/specs/fase-1-r2.md`; ADR 0006; issues #202 e #204. Confirmação (#206), leitura (#207) e limpeza (#208) ainda por fazer.
- **Contraparte no front:** `apps/web/src/storage` (transporte XHR e `uploadFile`, #205).
- **Tabela que possui:** `storage_uploads` (**não auditada**) — colunas em `docs/specs/modelo-de-dados.md`
- **Depende de:** `@crm/db`, `@crm/shared` (`createUploadSchema`), `src/authorization`

## Convenções locais

- **Finalidade nova** é um `UploadPurpose` declarado pelo módulo dono e entregue a `createApp` por `uploadPurposes: createPurposeRegistry([...])`, sem estado global. `createPurposeRegistry` lança com finalidade inválida (acima de 5 GiB, tipo que o navegador executa, sem `original` obrigatória, nome repetido): o app não sobe. A dos testes é `test/support/upload-purposes.ts`.
- `POST /e/:tenant/uploads` resolve a finalidade (400) **antes** da permissão (403), porque é ela que a declara; as variantes vêm depois (400 com `variant` e o motivo).
- A chave sai só de `storageKey`, com o `tenant_id` da sessão e nomes do registro. Nada do cliente entra nela.
- Os headers do PUT saem de `signedPutHeaders`, de onde `presignPutUrl` tira o que assina (mais o `Content-Length`); header novo entra ali e no comando. Nunca POST assinado (o R2 recusa).
