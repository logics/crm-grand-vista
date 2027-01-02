# quotes

Cotações: o preço da saca de uma cultura numa praça e numa data.

- **Spec:** `docs/specs/fase-1-cotacoes.md`; issue #252
- **Tabelas que possui:** `crop_quotes` (única por empresa, cultura, praça e data; preço maior que zero; FKs `RESTRICT` para `crops` e `trading_posts`)
- **Depende de:** `@crm/db`, `@crm/shared` (`quote.ts`), os cadastros de cultura e praça (`modules/settings`)

## Convenções locais

- Rotas sob `/e/:tenant/quotes`: `GET /` (`noPermissionRequired`) e `POST /` (`configuracoes.gerenciar`). Corrigir, excluir e histórico são da #253.
- "Hoje" é o dia de negócio (`businessDateOf`, horário de Brasília), calculado na rota e passado ao serviço: nem o fuso do servidor nem o `current_date` do banco decidem o que é futuro.
- O `POST` exige cultura e praça da empresa ativa (a FK não passa pelo RLS: a consulta é que recorta), ativas, e cultura negociada em saca. A recusa é 400 com `field`, para a tela mostrar sob o campo. As duas leituras travam a linha (`for share`) na transação do `insert`: desativar, desmarcar de saca ou excluir espera o lançamento, ou é esperado por ele.
- Cultura, praça e data já lançadas são 409 com `existing` (`id` e `pricePerBag`); a pré-checagem cobre o comum e o índice único cobre a corrida.
- Lista: ordena por `quoteDate` (padrão, decrescente), `cropName`, `tradingPostName` (pt-BR) ou `pricePerBag`; filtra por `cropId`, `tradingPostId`, `dateFrom` e `dateTo`; `q` procura nos nomes de praça e cultura. Cultura e praça das linhas vêm em uma consulta por cadastro.
- Cada linha traz o `bagWeightKg` da cultura: o peso não muda depois da primeira cotação (`modules/settings/crop-bag-weight.ts`), então o preço antigo não muda de sentido.
- Escritas passam por `auditedWrites`.
