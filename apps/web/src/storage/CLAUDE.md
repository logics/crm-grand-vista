# storage (front)

Envio de arquivos do navegador direto ao bucket. Não é módulo de negócio: galerias e documentos o consomem pela fila `useUploadQueue`. Contraparte de `apps/api/src/storage`.

- **Spec:** `docs/specs/fase-1-r2.md` (Front); ADR 0006; issue #205. Confirmação (#206), leitura assinada (#207) e limpeza (#208) ficam fora.
- **Depende de:** `src/lib/api.ts` (cliente RPC) e `@crm/ui` (só o tipo `UploadOptions`).

## Convenções locais

- `putToSignedUrl` é o transporte (XHR, porque o `fetch` não reporta progresso de envio). Manda os headers como a API os devolveu e nunca `Content-Length`.
- `uploadFile(slug, { purpose, variants }, options)` pede as URLs (`POST /e/:tenant/uploads`) e envia as variantes **em sequência, `original` primeiro**, com progresso único calculado por bytes. `createUploadFile(put)` recebe o transporte: é como os testes o trocam, sem `vi.mock` de módulo.
- Cancelado, não faz nenhuma chamada nova; o envio fica `pending` para a limpeza (#208). Falha num PUT rejeita a promessa, sem compensação nem nova tentativa (a fila tem o "tentar de novo").
- Uso numa consumidora: `upload: (file, options, payload) => uploadFile(slug, { purpose: 'farm_photo', variants: { original: file, thumb: payload.thumb } }, options)`.
- O E2E (`e2e/storage-upload.spec.ts`) importa `put-to-signed-url.ts` pelo servidor do Vite; por isso o módulo não pode depender de nada que só exista no bundle.
