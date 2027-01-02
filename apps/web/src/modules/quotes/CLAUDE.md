# apps/web/src/modules/quotes

Cotações: o preço da saca por cultura, praça e dia (`/e/:tenant/quotes`).

- **Spec:** `docs/specs/fase-1-cotacoes.md`; API em `apps/api/src/modules/quotes`
- **Testes:** `apps/web/test/modules/quotes/`

## Convenções locais

- A página e o item do menu não exigem permissão; "Lançar cotação" só aparece com `configuracoes.gerenciar`.
- O dia sugerido, o limite da data e os atalhos do filtro de período partem do dia de Brasília (`businessDateOf`), não do aparelho.
- Nada antes de `QUOTE_MIN_DATE` (`@crm/shared`), no diálogo e no filtro; na URL, data anterior é ignorada.
- O preço sai sempre com o peso da saca da cultura (`bagLabel`, em `bag-label.ts`).
- Enquanto envia, os campos ficam desabilitados, e a resposta que chega depois de o diálogo fechar só relê a lista.
- No diálogo, a recusa da data vem do `DatePicker` (`onInvalid`): ele entrega `null`, o schema barra o envio e a mensagem é a do motivo.
- "Salvar e lançar outra" mantém praça e data e limpa cultura e preço. Na repetição (409), o diálogo mostra o preço já lançado; corrigir e excluir são da #253.
