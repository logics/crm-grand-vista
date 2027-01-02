# Spec — Cotações

> **Estado: confirmada pelo Romeu em 29/12/2026.** Pronta para implementar. Em 30/12/2026 o Romeu trocou a saca fixa de 60 kg pelo peso por cultura (P33).

> **Leitura obrigatória:** `CLAUDE.md`, `CONTEXT.md` (seções "Área e unidades" e "Valores e impostos"; **Escopo de dados**, **Corretor responsável**), `docs/specs/modelo-de-dados.md` (convenções e seções 3 e 6), `docs/specs/fase-1-fundacao.md` (metadados de campo, histórico, padrão de listagem), `docs/specs/fase-1-configuracoes.md` (cadastros auxiliares, campos extras, semente, praça) e `docs/specs/fase-1-fazendas.md` (precificação, lista, ficha). Onde esta spec e a `fase-1-fazendas.md` divergirem sobre equivalente, filtro e ordenação por valor, vale esta (ver "O que muda em fazendas"). Esta spec é autossuficiente — não há histórico de conversa a recuperar.

## Decisões confirmadas (P1 a P33)

No corpo, **(P#)** aponta para a decisão que sustenta a regra. As demais decisões do Romeu estão em "Decisões que governam". O número 32 já foi usado (decisão 14): item novo começa em P34.

**Alerta**

- **P1. "Último dia útil" é o dia útil anterior a hoje**, nunca hoje. Na terça, a cotação de segunda não gera ícone.
- **P2. Contam como feriado só os dez nacionais.** Carnaval, Corpus Christi e feriado estadual ou municipal contam como dia útil, em qualquer estado.
- **P3. O prazo de 30 dias da mensagem é igual para todas as empresas.**

**Como a fazenda aparece em sacas**

- **P4. Fazenda em reais continua em reais**, e o cadastro ganha a opção de mostrar também em sacas, com a cultura.
- **P5. Ver em outra cultura é só visualização**, nada é gravado.
- **P6. A troca de cultura fica na ficha**, nas fazendas em sacas e nas em reais que mostram sacas, e oferece só culturas negociadas em saca.
- **P7. Quem pode editar a fazenda ativa a opção e escolhe a cultura:** Admin, Gestor e o corretor responsável.
- **P8. "Cotações" é item do menu principal; todos consultam; só Admin e Gestor lançam, corrigem e excluem.**

**Lançamento**

- **P9. Data futura é recusada; "hoje" é o dia no horário de Brasília** (P30).
- **P10. Repetir cultura, praça e data é recusado, e a tela oferece editar a existente.**
- **P11. A correção muda só o preço;** erro em cultura, praça ou data exige excluir e relançar.
- **P12. Uma cotação por vez; a tela mantém praça e data para o próximo lançamento.**
- **P13. A lista de cotações tem filtros de cultura, praça e período.**
- **P14. Praça ou cultura desativada segue valendo para a fazenda que já a usa, sem receber cotação nova.**

**Cálculo**

- **P15. O cálculo usa a praça da própria fazenda, nos dois sentidos**, uma só para todas as culturas.
- **P16. Sem praça ou sem cotação aparece um aviso,** sem sugerir outra praça nem usar média.
- **P17. Avaliação pela área útil pode ser salva sem a área útil,** com aviso no lugar do valor.
- **P18. Arredonda só no fim; reais em centavos.**

**Ficha, lista e filtro**

- **P19. A ficha mostra total, por hectare e por hectare útil,** e por alqueire se a empresa exibe áreas assim.
- **P20. Junto do valor calculado vão cultura, praça, data e preço da saca; o valor informado fica em destaque.**
- **P21. Na lista e no cartão, fazenda em sacas mostra também o total em reais; fazenda em reais mostra sacas só na ficha.**
- **P22. O ícone acompanha o valor calculado na ficha, na lista e no cartão; a mensagem dos 30 dias fica só na ficha.**
- **P23. Filtro e ordenação comparam em reais;** sem valor calculável, a fazenda sai do filtro (com aviso) e vai ao fim da ordenação.

**Dados existentes e limites**

- **P24. Avaliações já gravadas valem sobre a área total.**
- **P25. Fazendas em reais existentes começam sem mostrar sacas.**
- **P26. Avaliações em Pecuária, Cana ou Algodão são mantidas,** com aviso no lugar do valor em reais.
- **P27. Culturas criadas pela empresa vêm marcadas como negociadas em saca,** com 60 kg, e podem ser desmarcadas.
- **P28. Gráfico, valor em data passada e importação de planilha ficam fora.**

**Brasil inteiro**

- **P29. A UF da praça vai no nome** ("Rio Verde — GO", "Sorriso — MT"), por orientação na tela, sem campo novo.
- **P30. Vale o horário de Brasília, em todo o país.**
- **P31. Ficam os três tipos de alqueire atuais** (goiano ou mineiro 4,84 ha; paulista 2,42; do norte 2,72). Limites conhecidos em "Alqueire e saca pelo Brasil".

**Peso da saca**

- **P33. O peso da saca é definido por cultura: 60 kg por padrão, editável.** Depois que a cultura estiver em uso, o peso trava (ver "Peso da saca").

**Abertas com a Grand Vista, sem travar a spec:** quais praças ela usa, em cada estado onde vende; se o preço lançado é o "disponível" ou o "balcão".

## Objetivo

O preço da saca por cultura, praça e data, para fazendas do Brasil inteiro, e o que ele permite calcular. Entrega:

1. **Cadastro de cotações** com lançamento manual, em tela própria fora de Configurações, e a marcação das culturas negociadas em saca.
2. **Cálculo nos dois sentidos** — sacas para reais e reais para sacas — na ficha da fazenda, com a base da avaliação, a troca de cultura e os alertas de cotação antiga.
3. **Lista, cartão, filtro e ordenação** de fazendas considerando o equivalente em reais das avaliações em sacas.

O objetivo é ter sempre a cotação do dia por busca automática diária. Ela é o ticket 12, bloqueado até haver fornecedor contratado e com spec própria (ver "Fora de escopo"); a Grand Vista paga. O lançamento manual é o caminho desta entrega e continua depois como reserva.

## Vocabulário

`CONTEXT.md`: **Avaliação**, **Base da avaliação**, **Saca**, **Cultura negociada em saca**, **Modo de precificação**, **Preço pedido**, **Praça**, **Cotação**, **Cotação vigente**, **Cotação do dia**, **Último dia útil**, **Hectare**, **Alqueire**, **Corretor responsável**, **Escopo de dados**.

Só nesta spec:

- **Equivalente:** o valor calculado na outra natureza (reais de uma avaliação, sacas de um preço pedido). Nunca é persistido.
- **Cultura de exibição:** a cultura em que uma fazenda em reais mostra o equivalente em sacas (P4).

Na tela: "Cotações", "Preço da saca", "Base da avaliação", "Mostrar também em sacas".

## Decisões que governam

**Do Romeu, confirmadas:**

1. A base da avaliação, área total ou útil, é escolhida por fazenda; o padrão é a total.
2. Vale a cotação mais recente até hoje, da mesma cultura e praça, sempre com a data à vista. Não vence.
3. Ícone de alerta só se a cotação for anterior ao último dia útil, que é o dia útil anterior a hoje (P1); mensagem se tiver mais de 30 dias.
4. O peso da saca é da cultura: 60 kg por padrão, e trava com a cultura em uso (P33; substitui, em 30/12/2026, "só sacas de 60 kg").
5. Cálculo nos dois sentidos já nesta entrega.
6. A fazenda só aparece em sacas se o cadastro dela definir isso e a cultura. Sem cultura padrão da empresa.
7. O corretor escolhe a cultura que quiser e também pode visualizar em outras.
8. Cada cultura é marcada como negociada em saca ou não, e só as marcadas entram na avaliação e na cotação. Soja, Milho e Café vêm marcadas; Pecuária, Cana-de-açúcar e Algodão, não.
9. Entram cadastro, ficha, filtro, lista, cartão e ordenação.
10. Admin e Gestor lançam, com a permissão existente `configuracoes.gerenciar`.
11. A tela não fica em Configurações.
12. Lançamento manual agora; busca automática diária depois (ticket 12), com cobertura nacional, paga pela Grand Vista e bloqueada até haver fornecedor. O manual continua como reserva.
13. As cotações atendem fazendas do Brasil inteiro, não só as praças de Goiás.
14. O escopo é só de fazendas no Brasil, em reais; o comprador pode ser estrangeiro. Fazenda no exterior está fora do escopo atual: a Grand Vista deve querê-la no futuro, e será etapa futura, com spec própria. Moeda, unidade e regras estrangeiras não foram definidas.
15. As praças ainda são poucas, mas o sistema já fica pronto para muitas (ver "Muitas praças").

**Do repositório:**

- `modelo-de-dados.md` — `crop_quotes` e a sua unicidade; dinheiro `numeric(16,2)`; sem soft delete; equivalente derivado, nunca coluna
- `fase-0-permissoes.md` — registro fora do escopo `own` é **404**
- `fase-1-configuracoes.md` — FK para cadastro auxiliar `ON DELETE RESTRICT`; campos extras declarados no registro; semente aplicada uma vez por empresa
- `packages/db/CLAUDE.md` — a migration precisa funcionar com o código do release anterior
- ADR 0001 — a venda congela a cotação usada; ADR 0002 — empresa é contexto, não filtro

## Modelo de dados

### `crop_quotes` (nova, ticket 3)

| Coluna                                        | Tipo                                       | Regra                                                 |
| --------------------------------------------- | ------------------------------------------ | ----------------------------------------------------- |
| `id`, `tenant_id`, `created_at`, `updated_at` | convenções                                 |                                                       |
| `crop_id`                                     | uuid NOT NULL → `crops` `RESTRICT`         |                                                       |
| `trading_post_id`                             | uuid NOT NULL → `trading_posts` `RESTRICT` |                                                       |
| `quote_date`                                  | date NOT NULL                              | dia civil, sem hora                                   |
| `price_per_bag`                               | numeric(16,2) NOT NULL                     | reais por saca, no peso da cultura (P33); `CHECK > 0` |

- `UNIQUE (tenant_id, crop_id, trading_post_id, quote_date)`.
- Índice `(tenant_id, crop_id, trading_post_id, quote_date DESC)` para a vigente e `(tenant_id, quote_date DESC, id)` para a lista.
- RLS por `tenant_id` com `tenantIsolationPolicy()`. `FORCE ROW LEVEL SECURITY` e os grants do `crm_app` são acrescentados à mão no fim da migration.
- Sem coluna de origem (manual ou automática): ela nasce com o ticket 12, com default, sem retrabalho.

### `crops` (colunas novas, ticket 1)

| Coluna           | Tipo                                     | Regra                                       |
| ---------------- | ---------------------------------------- | ------------------------------------------- |
| `traded_in_bags` | boolean NOT NULL DEFAULT `true` (P27)    | cultura negociada em saca                   |
| `bag_weight_kg`  | numeric(6,2) NOT NULL DEFAULT `60` (P33) | peso da saca da cultura, em kg; `CHECK > 0` |

A migration (uma só) cria as colunas e põe `false` em Pecuária, Cana-de-açúcar e Algodão nas empresas existentes. Compara por `normalize_text`, em laço por empresa com `set_config('app.tenant_id', …)`, porque o RLS é forçado também para o dono (padrão de `0019_contacts_seed.sql`). Empresa que renomeou a cultura não é alcançada: ela fica marcada, e se desmarca na tela.

`TENANT_SEED.crops` deixa de ser lista de nomes e passa a `{ name, tradedInBags }`; `apps/api/src/provisioning/tenant-seed.ts` acompanha. O peso não vai na semente: toda cultura nasce com o default do banco.

### `farms` (colunas novas, tickets 5 e 8)

| Coluna                 | Tipo                                  | Regra                                                                  |
| ---------------------- | ------------------------------------- | ---------------------------------------------------------------------- |
| `valuation_area_basis` | text nulo, CHECK `('total','usable')` | base da avaliação; só no modo `bags`                                   |
| `bags_display_crop_id` | uuid nulo → `crops` `RESTRICT`        | cultura de exibição; só no modo `brl` (P4); nula = não mostra em sacas |

- Cada coluna tem a sua migration. A de `valuation_area_basis` (ticket 5) grava `total` nas avaliações existentes (P24), em laço por empresa. A de `bags_display_crop_id` (ticket 8) a deixa nula (P25).
- **`farms_pricing_check` não muda.** Ele exige `valuation_crop_id` nula no modo `brl`, e por isso a cultura de exibição tem coluna própria.
- **A coerência das duas colunas com o modo é do schema Zod e do serviço, não do `CHECK`.** O release anterior não conhece as colunas: num rollback, um `CHECK` cruzado o faria falhar ao gravar avaliação ou trocar o modo. Pela mesma razão, a leitura trata avaliação com base nula como `total` e ignora a coluna que não pertence ao modo. Endurecer em `CHECK` é uma migration posterior.

### Metadados de campo

`crop_quotes` entra inteira em `FIELD_REGISTRY` ("Cotação", feminino): "Cultura", "Praça", "Data" (`date`) e "Preço da saca" (`money`). `crops.traded_in_bags`: "Negociada em saca" (`boolean`, feminino). `crops.bag_weight_kg`: "Peso da saca" (`number`). `farms.valuation_area_basis`: "Base da avaliação" (Área total / Área útil). `farms.bags_display_crop_id`: "Mostrar em sacas de".

### Divergências encontradas entre o que existe e esta entrega

| Hoje                                                                                              | O que esta spec faz                                                            |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `farms_pricing_check` proíbe cultura no modo reais                                                | coluna própria para a cultura de exibição                                      |
| Não há base da avaliação; a avaliação não diz sobre qual área vale                                | `valuation_area_basis`                                                         |
| `crops` não tem sinalizador, e a semente é lista de nomes                                         | `traded_in_bags`, `bag_weight_kg` e semente com a marcação                     |
| `checkPricing` e `pricingColumns` só conhecem os campos atuais de preço                           | passam a conhecer os dois campos novos                                         |
| Filtro e ordenação por valor só enxergam o modo `brl`                                             | expressão comparável em reais (ticket 11)                                      |
| Descrição de `configuracoes.gerenciar` não cita cotações                                          | descrição atualizada; a sincronização do catálogo a leva ao banco              |
| `fase-1-fazendas.md` e `apps/api/src/modules/farms/CLAUDE.md` dizem que sacas não têm equivalente | atualizar junto da implementação dos tickets 6 a 11, cada um na parte que muda |
| O nome da praça é único na empresa e nada pede a UF; nomes repetidos entre estados colidem        | orientação para pôr a UF no nome (P29)                                         |

**O que já é nacional no código:** os municípios do IBGE dos 26 estados e do Distrito Federal, exibidos com a UF; a praça, que nasce sem semente e atende municípios de qualquer UF, inclusive de várias; a sugestão de praça pelo município; as opções de praça, com busca e páginas de 30; o alqueire congelado em cada avaliação. O alqueire goiano é só o padrão inicial de uma empresa nova, trocável em Parâmetros. Uma praça atende até 500 municípios, o que basta para uma praça regional, mas não para uma única praça cobrindo Minas Gerais ou São Paulo inteiros.

## Regras de negócio

### Praças do Brasil inteiro

- Não há lista de praças no código nem estado privilegiado. A empresa cadastra as que usa, em Configurações, em qualquer UF.
- A mesma cultura, na mesma data, tem um preço em cada praça. Nenhum cálculo cruza praças (P15, P16): fazenda em Sorriso sem cotação de Sorriso mostra o aviso, mesmo havendo a de Rio Verde.
- O nome leva a UF (P29). O sistema recusa duas praças com o mesmo nome na empresa, então as "Bom Jesus" de dois estados só convivem assim. Praça já cadastrada sem ela continua válida; renomear não mexe em cotações nem em fazendas.
- Um município pertence a no máximo uma praça da empresa, regra que já existe e vale entre estados. Fazenda em município sem praça não recebe sugestão, e o corretor escolhe.

### Muitas praças

A empresa pode ter centenas de praças sem mudar de tela nem de rota (decisão 15).

**Já existe e se aproveita, sem mudança:**

- A lista de praças em Configurações busca pelo nome, filtra por situação e pagina no servidor (25, 50 ou 100). Como a UF vai no nome (P29), buscar "MT" ajuda a achar as de Mato Grosso.
- O `VocabularyField` busca no servidor, traz 30 opções por vez e mostra a praça já escolhida mesmo que ela esteja fora da primeira página. Já serve o formulário e o filtro de fazendas; o lançamento e o filtro de cotações usam o mesmo.
- A sugestão de praça consulta só o município da fazenda, por índice único.

**O que falta, só na lista de cotações, que é nova:**

- Paginação, filtros e ordenação no servidor, pelo `paginatedQuery`. Ele lê de uma tabela só: ordenar por cultura ou praça usa subconsulta correlata do nome, na collation pt-BR, com desempate por `id`.
- Os nomes de cultura e praça da página vêm em uma consulta por cadastro, não uma por linha.
- A caixa de busca, que toda `ListPage` tem, procura no nome da praça e no da cultura, sem diferenciar acento nem maiúsculas, por `searchAlso`, e soma-se aos filtros.

**O que não aguenta, e fica assim nesta entrega:**

- Mais de 100 praças marcadas ao mesmo tempo num filtro: a rota de opções aceita até 100 ids por pedido, e ao recarregar a tela o seletor não mostraria os nomes.
- Marcar de uma vez todas as praças de um estado: não há filtro por UF da praça.
- Uma praça com mais de 500 municípios.
- O lançamento, que é de uma cotação por vez (P12): o trabalho diário cresce com o número de praças. O lançamento em lote é etapa futura, sem ticket; a busca automática é o ticket 12.

### Peso da saca

- Cada cultura tem o seu (P33). Nasce com 60 kg, o padrão de soja, milho e café; arroz no Sul, por exemplo, se cadastra com 50. É maior que zero, com até duas casas.
- **Em uso** é a cultura da avaliação de alguma fazenda da empresa. Conta toda fazenda, em qualquer status, inclusive a que está fora do escopo de quem edita. Com `crop_quotes` (#252), ter cotação também é uso, conferida no mesmo ponto (`modules/settings/crop-bag-weight.ts`).
- Mudar o peso de cultura em uso é **409**, com o motivo na mensagem. Enviar o mesmo peso passa, e nome e marcação seguem editáveis. Desmarcar não apaga o peso.
- O que conta é o uso atual: se nenhuma fazenda (nem cotação) usa mais a cultura, o peso volta a poder mudar. Não há histórico de peso; a mudança fica no `audit_log`.
- A conferência do uso vem depois do bloqueio da linha da cultura (`FOR UPDATE`), que conflita com o bloqueio que a FK toma ao gravar fazenda ou cotação. Assim, um salvamento em curso é contado.
- A cultura de exibição (P4) não trava por si: sem cotação não há número que o peso mude, e com cotação a trava já vale.
- No diálogo, a dica do campo é "Não muda enquanto houver fazenda avaliada ou cotação desta cultura.", e a recusa completa a mensagem com o peso gravado ("Volte para 60 kg para salvar o resto.").
- O campo aceita ponto ou vírgula como decimal e não arredonda: texto que não é um peso de até duas casas ("50 kg", "49..5", "1.000", "50.555") fica no campo, com "Peso da saca inválido.", e nada é enviado.

Para os próximos tickets:

- **A cotação é o preço da saca no peso da cultura.** As fórmulas de "Cálculo" não mudam: avaliação e cotação usam a mesma saca.
- **As telas de cotação e de equivalente escrevem o peso** junto do preço ("saca de 60 kg", "saca de 50 kg").
- **A trava passa a contar cotações** (#252).
- **A busca automática (#261) converte o preço da fonte para o peso da cultura:** preço da fonte × peso da cultura ÷ peso da saca da fonte.

### Cotação

- Cultura e praça precisam existir na empresa. O serviço confere, porque FK não passa pelo RLS. Referência inexistente, de outra empresa ou inativa (P14) é 400, assim como cultura não negociada em saca. Entrada excluída entre a conferência e a gravação também é 400, no campo.
- `quoteDate` posterior a hoje (P9) ou anterior a 01/01/1900 é 400. `pricePerBag` é maior que zero, com até duas casas.
- Repetição de cultura, praça e data é 409 com a cotação existente (P10). O índice único cobre a corrida, com a mesma resposta.
- A edição aceita só `pricePerBag` (P11).
- A exclusão é física e auditada. A vigente passa a ser a anterior, se houver.
- Desmarcar uma cultura não apaga cotações nem avaliações (P26): elas deixam de ser usadas no cálculo e voltam a valer se a cultura for remarcada.

### Cotação vigente

De uma cultura numa praça: a de maior `quote_date` menor ou igual a hoje. Não há prazo de validade. A inatividade da cultura ou da praça não a afasta (P14).

"Hoje" é o dia civil no horário de Brasília: `BUSINESS_TIME_ZONE` (no código, `America/Sao_Paulo`, já em `packages/shared/src/listing.ts`). A API o calcula uma vez por requisição e o passa às funções puras e ao SQL. Nunca `current_date` do banco, que segue o fuso da conexão, nem o relógio do aparelho.

**O horário de Brasília vale para o Brasil inteiro (P30).** "Hoje" serve para comparar datas, não horas, e um horário único faz a mesma fazenda ter o mesmo valor e o mesmo ícone para todos que a olham. O custo aparece só no fim da noite:

| Onde está o usuário                                                                            | O dia do sistema vira às | Efeito até a meia-noite local |
| ---------------------------------------------------------------------------------------------- | ------------------------ | ----------------------------- |
| Goiás, São Paulo, Bahia, Pará, Sul (UTC−3)                                                     | 0h                       | nenhum                        |
| Mato Grosso, Mato Grosso do Sul, Rondônia, Roraima, Manaus e a maior parte do Amazonas (UTC−4) | 23h                      | uma hora                      |
| Acre e extremo oeste do Amazonas (UTC−5)                                                       | 22h                      | duas horas                    |

Nessa janela: a data sugerida no lançamento já é a do dia seguinte; a cotação com a data local de amanhã é aceita; e, na noite de um dia útil sem cotação lançada, a cotação do dia útil anterior ganha o ícone uma ou duas horas antes da meia-noite local. Exemplo: segunda, 04/01/2027, às 22h30 no Acre, já é terça no sistema; o último dia útil passa a ser a própria segunda, e a cotação de quinta, 31/12, mostra o ícone. Na noite de sábado, domingo ou feriado nacional nada se antecipa, porque o último dia útil não muda na virada. O valor em reais não muda, salvo se já houver cotação do novo dia. Ninguém nesses estados tem a data de hoje recusada como futura, porque o horário de Brasília está sempre adiantado em relação ao deles. A exceção é Fernando de Noronha (UTC−2), entre 0h e 1h.

O histórico continua no fuso de quem lê, como hoje: um lançamento das 23h30 em Cuiabá aparece no dia 4 e pode ter a cotação datada do dia 5.

### Último dia útil

**Dia útil** é segunda a sexta que não seja feriado nacional. **Último dia útil** é o dia útil mais recente **antes de hoje** (P1). Hoje nunca conta, seja dia útil ou não.

**Por quê.** A cotação do dia é o objetivo, mas ela só existe depois de lançada. Contar hoje faria o ícone aparecer toda manhã de dia útil, em quase todas as fazendas, até alguém lançar, e um alerta que está sempre aceso deixa de ser lido. Assim, o ícone aponta a cotação que ficou para trás: passou um dia útil inteiro sem lançamento. O custo é que a falta da cotação de hoje não gera alerta no próprio dia; a data, sempre à vista, a revela.

| Hoje                                            | Último dia útil   | Cotação vigente | Ícone |
| ----------------------------------------------- | ----------------- | --------------- | ----- |
| Terça, 05/01/2027                               | segunda, 04/01    | terça, 05/01    | não   |
| Terça, 05/01/2027                               | segunda, 04/01    | segunda, 04/01  | não   |
| Terça, 05/01/2027                               | segunda, 04/01    | quinta, 31/12   | sim   |
| Segunda, 11/01/2027                             | sexta, 08/01      | sexta, 08/01    | não   |
| Segunda, 11/01/2027                             | sexta, 08/01      | quinta, 07/01   | sim   |
| Segunda, 04/01/2027 (sexta, 01/01, foi feriado) | quinta, 31/12     | quinta, 31/12   | não   |
| Sábado, 09/01/2027                              | sexta, 08/01      | sexta, 08/01    | não   |
| Sábado, 09/01/2027                              | sexta, 08/01      | quinta, 07/01   | sim   |
| Segunda, 07/09/2026 (Independência)             | sexta, 04/09      | sexta, 04/09    | não   |
| Terça, 08/09/2026                               | sexta, 04/09      | sexta, 04/09    | não   |
| Terça, 08/09/2026                               | sexta, 04/09      | quinta, 03/09   | sim   |
| Sexta-feira Santa, 26/03/2027                   | quinta, 25/03     | quinta, 25/03   | não   |
| Segunda, 29/03/2027                             | quinta, 25/03     | quinta, 25/03   | não   |
| Terça de Carnaval, 09/02/2027                   | segunda, 08/02    | segunda, 08/02  | não   |
| Quarta-feira de Cinzas, 10/02/2027              | terça, 09/02 (P2) | segunda, 08/02  | sim   |

**Feriados nacionais, sem dependência nova (P2):**

- Fixos: 01/01, 21/04, 01/05, 07/09, 12/10, 02/11, 15/11, 20/11 e 25/12, numa constante.
- Móvel: Sexta-feira Santa, dois dias antes da Páscoa, calculada pelo algoritmo gregoriano (Meeus/Jones/Butcher), só com aritmética inteira.

Nada é buscado na internet nem guardado no banco. Feriado nacional novo é uma linha na constante. A regra só avalia o dia de hoje, então a lista não precisa saber desde quando cada feriado existe.

**Feriado estadual ou municipal da praça conta como dia útil (P2).** Exemplo: 09/07/2027, sexta, é feriado só em São Paulo. Numa praça paulista sem cotação nesse dia, a de quinta, 08/07, não mostra o ícone na própria sexta, mas mostra no sábado, no domingo e na segunda, 12/07, até sair a de segunda. É um aviso a mais, nunca um valor errado nem um aviso a menos. A alternativa pediria manter os feriados de cada estado e dos municípios das praças, trabalho desproporcional ao ganho.

**Funções puras**, em `packages/shared/src/business-day.ts`, sobre datas `YYYY-MM-DD`: `businessDateOf(instant)`, `easterSunday(year)`, `isNationalHoliday(date)`, `isBusinessDay(date)` e `previousBusinessDay(date)`, que devolve o dia útil estritamente anterior à data recebida, nunca ela própria. A soma de dias é feita sobre o dia civil, sem depender do fuso do processo.

### Alertas

- **Ícone:** `quoteDate < previousBusinessDay(today)` (P1).
- **Mensagem:** cotação com mais de 30 dias corridos, isto é, a partir do 31º dia (P3). Cotação de 01/12/2026: em 31/12 (30 dias) não há mensagem; em 01/01/2027 (31 dias) há.
- A mensagem soma ao ícone, não o substitui. Nenhum dos dois bloqueia o cálculo.
- Conversão que usa duas cotações (fazenda em sacas vista em outra cultura) avalia cada uma: o alerta diz de qual cultura fala.

### Cálculo

Funções puras em `packages/shared`, sobre a aritmética `bigint` de `decimal.ts` (`divRound`: meio para longe do zero, como o `round` do Postgres).

**Sacas para reais:**

```
total em reais = sacas × preço da saca × área da base ÷ hectares do alqueire
```

- O preço da saca é o da cotação vigente na praça da própria fazenda, nos dois sentidos (P15).
- A área da base é `total_area_ha` ou `usable_area_ha`, conforme `valuation_area_basis`.
- O divisor só existe na unidade por alqueire e é o do tipo **congelado na avaliação** (4,84, 2,42 ou 2,72), nunca o padrão atual da empresa.
- Por hectare = total ÷ área total; por hectare útil = total ÷ área útil.

**Reais para sacas:** total em sacas = preço pedido ÷ preço da saca da cultura de exibição (P4). As medidas por área dividem esse total pela área correspondente.

**Por alqueire, nos dois sentidos (P19):** o total dividido pela área total convertida em alqueires, só quando a empresa exibe áreas em alqueire; senão, nulo. O alqueire de exibição é o padrão da empresa, mesmo em fazenda de outro estado, e não altera o total; por isso o tipo aparece sempre escrito ("por alqueire goiano"), nunca só "por alqueire".

```
por alqueire = total ÷ (área total ÷ hectares do alqueire de exibição)
             = total × hectares do alqueire de exibição ÷ área total
```

São dois alqueires com papéis diferentes: o congelado na avaliação entra no total, e o de exibição, só nesta divisão. A área daqui é sempre a total, mesmo com a avaliação sobre a área útil. Pela regra do arredondamento, abaixo, o total entra na conta exato, não o já arredondado.

Exemplo, em sacas: 1.000 ha, dos quais 800 úteis; 7.000 sacas por alqueire goiano sobre a área útil; soja a R$ 130,00; empresa que exibe em alqueire paulista.

```
total        = 7.000 × 130 × 800 ÷ 4,84                  = R$ 150.413.223,14
por alqueire = 7.000 × 130 × 800 × 2,42 ÷ (4,84 × 1.000) = R$ 364.000,00 por alqueire paulista
```

Exemplo, em reais: R$ 48.000.000,00, 1.000 ha, soja a R$ 120,00, empresa que exibe em alqueire goiano.

```
total        = 48.000.000 ÷ 120                  = 400.000 sacas
por alqueire = 48.000.000 × 4,84 ÷ (120 × 1.000) = 1.936,00 sacas por alqueire goiano
```

**Sacas de uma cultura para sacas de outra** (P5, P6): total em reais pela cultura da avaliação ÷ preço da saca da outra cultura. Exige as duas cotações, na mesma praça. O resultado é em sacas da outra cultura, no peso dela.

**Arredondamento (P18).** Cada número sai de uma única divisão, com numerador e denominador exatos, e arredonda só no fim: reais em 2 casas, total de sacas em 0, sacas por área em 2. Nenhum número parte de outro já arredondado, em especial de `bagsPerHectare`.

| Caso                                                    | Resultado                                                                         |
| ------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 7.000 sacas/alq. goiano, área total 1.000 ha, R$ 130,00 | R$ 188.016.528,93 (partindo de `bagsPerHectare` daria, errado, R$ 188.016.530,00) |
| A mesma, sobre 800 ha de área útil                      | R$ 150.413.223,14                                                                 |
| R$ 48.000.000,00, 1.000 ha, soja a R$ 120,00            | 400.000 sacas; 400,00 por hectare                                                 |
| A mesma em milho a R$ 60,00                             | 800.000 sacas; 800,00 por hectare                                                 |

**Quando não dá para calcular**, o equivalente vem nulo com um motivo, e a tela mostra o aviso no lugar do valor. O primeiro que se aplicar, nesta ordem:

| Motivo             | Quando                        | Aviso                                                 |
| ------------------ | ----------------------------- | ----------------------------------------------------- |
| `crop_not_in_bags` | cultura desmarcada (P26)      | "{Cultura} não é negociada em saca."                  |
| `no_usable_area`   | base útil sem área útil (P17) | "Informe a área útil para calcular o valor em reais." |
| `no_trading_post`  | fazenda sem praça (P16)       | "Informe a praça da fazenda para calcular."           |
| `no_quote`         | sem cotação até hoje (P16)    | "Sem cotação de {cultura} em {praça}."                |

Falta de área útil só anula o total quando ela é a base; fora disso, some apenas a linha "por hectare útil".

### Alqueire e saca pelo Brasil

O código aceita três alqueires, e esta spec não cria outro (P31). As medidas abaixo que não estão no código são de uso corrente e precisam ser conferidas em fonte oficial antes de qualquer mudança.

| Alqueire                   | Uso mais comum                 | No código                      |
| -------------------------- | ------------------------------ | ------------------------------ |
| Goiano ou mineiro, 4,84 ha | Goiás, Minas Gerais e vizinhos | sim                            |
| Paulista, 2,42 ha          | São Paulo, Paraná e vizinhos   | sim                            |
| Do norte, 2,7225 ha        | Pará e outros estados do Norte | sim, **arredondado para 2,72** |
| Baiano, 9,68 ha            | Bahia                          | **não**                        |

- **Do norte:** dividir por 2,72 em vez de 2,7225 aumenta o total em cerca de 0,09%, perto de R$ 92 mil em R$ 100 milhões. A medida já serve à conversão de áreas, então corrigi-la afeta mais que as cotações.
- **Baiano:** até existir o tipo, a avaliação se lança em sacas **por hectare**, que vale em qualquer estado. Lançar como goiano dobraria o valor.
- O pré-preenchimento é o padrão da empresa, não o do estado da fazenda. O corretor confere o tipo no formulário.
- **Saca:** o peso é da cultura (P33). Soja, milho e café usam 60 kg no país todo; cultura vendida em outro peso, como o arroz no Sul (em geral 50 kg), se cadastra com o dela. Toda cultura nasce com 60 kg: o peso se confere antes do uso, porque depois trava.

### Vender fora do Brasil

São dois casos, e só o primeiro está no escopo atual (decisão 14).

**Comprador estrangeiro de fazenda no Brasil não muda cotações:** a fazenda, a praça e os valores são brasileiros. O contato já aceita ficar sem documento e ter telefone internacional. Guardar documento estrangeiro ou país no contato é assunto da `fase-1-contatos.md`, não desta spec.

**Fazenda no exterior está fora do escopo atual: é etapa futura, com spec própria.** A tabela é referência para a spec dela: mostra o que hoje é só brasileiro, sem definir a regra estrangeira.

| Tema                              | Hoje                                                                                            | Na etapa futura                                |
| --------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Município e região                | a fazenda exige município do IBGE; filtros, regiões do comprador e matching usam município e UF | definir como localizar a fazenda               |
| Moeda                             | todo valor é em reais, sem dizer a moeda                                                        | definir a moeda e como comparar valores        |
| Unidades                          | hectare no banco, alqueire na entrada, saca da cultura                                          | o hectare continua servindo; definir as demais |
| Praça e cotação                   | a praça só atende municípios do IBGE                                                            | definir a praça e a fonte de cotação           |
| Feriados e fuso                   | feriados nacionais e horário de Brasília                                                        | definir os que valem                           |
| Documentos e impostos             | categorias como CAR e CCIR, impostos brasileiros                                                | definir os que valem                           |
| Isolamento, permissões, histórico | valem para toda fazenda                                                                         | não mudam                                      |

**O que fica preparado: nada extra precisa entrar nesta entrega.** O que ela já faz não fecha a porta: datas sem hora, funções que recebem "hoje" como parâmetro, área em hectares e praça como cadastro da empresa. O que a etapa futura pedir pode vir em migration própria.

**O que não se antecipa:** país, moeda, câmbio, unidades e feriados estrangeiros. Nada disso foi definido, e cada um atravessa fazendas, matching, venda e relatórios. A coluna `tenant_settings.currency`, prevista no modelo, é por empresa: não diz a moeda de uma fazenda.

### Fazenda

- `valuationAreaBasis` só é aceito com `pricingMode: 'bags'`; omitido, vale `total`. `bagsDisplayCropId` só é aceito com `pricingMode: 'brl'` (P4). Fora do seu modo, 400.
- Os dois pertencem ao bloco de preço: no `PATCH`, enviá-los sem `pricingMode` é 400, e trocar de modo limpa os do modo antigo.
- Cultura da avaliação ou de exibição que **muda** precisa ser ativa e negociada em saca; a já gravada continua aceita.
- Quem edita é quem já pode editar a fazenda: `fazendas.editar` dentro do escopo (P7).

### Valor comparável (ticket 11)

O valor em reais que serve a filtro e ordenação (P23): `asking_price` no modo `brl`, o total calculado no modo `bags`, nulo sem preço ou sem cálculo possível.

- Em SQL, é uma expressão sobre `farms` com subconsulta correlata da vigente, sem `join`: o `paginatedQuery` lê de uma tabela só, e itens e total usam o mesmo `where`.
- A divisão usa o divisor com 20 casas de escala antes do `round(…, 2)`, para não arredondar duas vezes.
- **Função pura e SQL dão o mesmo número**, garantido por teste de paridade.
- `priceMin`/`priceMax` comparam com ele; nulo fica fora. `noPrice` continua significando fazenda **sem modo**, e segue incompatível com os outros dois. Fazenda em sacas sem cotação não é "sem preço".
- A ordenação `askingPrice` mantém a chave pública e passa a usar esse valor, com nulos no fim nos dois sentidos.

### Acesso, auditoria e isolamento

- Ler cotações: qualquer usuário com vínculo na empresa (P8). Lançar, corrigir e excluir: `configuracoes.gerenciar`. Nenhuma permissão nova.
- O equivalente de uma fazenda segue o acesso da ficha: `fazendas.ver` e escopo.
- Toda escrita passa por `auditedWrites`. Exclusão registra os valores antigos. A variação diária do equivalente nunca gera histórico.
- As linhas de `farms` mostram as colunas novas no histórico da ficha.
- `crop_quotes` entra na varredura de schema, no teste de isolamento e na varredura de respostas.

## Contratos de API

Módulo novo `apps/api/src/modules/quotes`, registrado em `tenantRoutes`. Sob `/e/:tenant/quotes`:

```
GET    /              → 200 { items: Quote[], total, page, pageSize }   (vínculo, P8)
         ?page&pageSize&q&sort=quoteDate|-quoteDate|cropName|-cropName|tradingPostName|-tradingPostName|pricePerBag|-pricePerBag
         &cropId=<ids>&tradingPostId=<ids>&dateFrom&dateTo                (P13; padrão -quoteDate, desempate por id)
POST   /              → 201 Quote   (configuracoes.gerenciar)
         { cropId, tradingPostId, quoteDate, pricePerBag }
PATCH  /:id           → 200 Quote   (configuracoes.gerenciar; { pricePerBag })
DELETE /:id           → 204         (configuracoes.gerenciar)
GET    /:id/history   → 200 histórico padrão   (vínculo, P8)
```

`Quote = { id, crop: { id, name, bagWeightKg }, tradingPost: { id, name }, quoteDate, pricePerBag, createdAt, updatedAt }`. Data em `YYYY-MM-DD`; preço em texto decimal.

O 409 da repetição traz `existing: { id, pricePerBag }` (P10), na forma já usada no documento repetido de contato. `dateFrom` maior que `dateTo` é 400, assim como data do filtro anterior a 01/01/1900. O corpo do `PATCH` com outro campo é 400, não ignorado em silêncio.

**Configurações** (`/e/:tenant/settings`, ticket 1): entradas de `crops` ganham `tradedInBags` e `bagWeightKg` (texto decimal, maior que zero, até duas casas; omitido, 60 na criação e o gravado na edição), aceitos no `POST` e no `PATCH`; em outro cadastro são 400. Mudar o peso de cultura em uso é 409 (P33). `GET /vocabularies/crops/options` aceita `tradedInBags=true`; `ids` continua hidratando qualquer entrada gravada. A FK de `crop_quotes` ganha o rótulo "cotações" na mensagem de cadastro em uso, junto com a tabela (ticket 3).

**Fazendas** (`/e/:tenant/farms`): `valuationAreaBasis` no ticket 5, `priceEquivalent` no 6, os sinais do alerta no 7, `bagsDisplayCropId` no 8 e `/equivalent` no 9.

```
GET    /:id                         → 200 detalhe, com valuationAreaBasis, bagsDisplayCrop e priceEquivalent
GET    /:id/equivalent?cropId=<id>  → 200 PriceEquivalent na cultura pedida   (fazendas.ver, escopo; P5, P6)
POST   /, PATCH /:id                → aceitam valuationAreaBasis e bagsDisplayCropId
```

```
PriceEquivalent = {
  brl:  { total, perHectare, perUsableHectare | null, perAlqueire | null } | null      // modo bags
  bags: { crop: { id, name }, total, perHectare, perUsableHectare | null, perAlqueire | null } | null
  quotes: [{ crop: { id, name, bagWeightKg }, tradingPost, quoteDate, pricePerBag, beforePreviousBusinessDay, ageInDays }]
  unavailable: { reason, crop | null, tradingPost | null } | null
} | null
```

`priceEquivalent` é nulo quando a fazenda não tem preço, ou está em reais sem cultura de exibição. No modo `bags`, o detalhe traz `brl`; `bags` só aparece em `/equivalent` com cultura diferente da avaliação. No modo `brl` com cultura de exibição, o detalhe traz `bags`. `perAlqueire` é nulo quando a empresa exibe áreas em hectare (P19). A API devolve os sinais do alerta prontos, para o front não recalcular dia útil com o relógio do aparelho.

Em `/equivalent`: 404 para fazenda fora do escopo ou de outra empresa; 400 para cultura inexistente ou não negociada em saca, e para fazenda que não aparece em sacas (P6).

**Lista de fazendas** (ticket 10): o item ganha `priceEquivalent` no modo `bags` e nulo no `brl` (P21). As vigentes da página são buscadas numa consulta só, pelos pares de cultura e praça.

## Telas e componentes

**`apps/web`, `modules/quotes`** (ticket 3; correção, exclusão, histórico e "Editar a existente" no ticket 4):

- Item **Cotações** em `NAVIGATION`, depois de Fazendas, ícone `trending-up`, sem permissão exigida (P8). Página em `/e/<tenant>/quotes`, filha de `TENANT_PAGES_ROUTE_ID`, com `useTenantQuery`.
- Lista com `DataTable` e `Pagination`: Data, Cultura, Praça, Preço da saca. O preço vem com o peso da cultura (P33). Filtros de cultura, praça e período na URL (P13), com `VocabularyField` no modo filtro e `DateRangePicker` (atalhos pelo dia de Brasília, nada antes de 1900), mais a busca "Buscar praça ou cultura". O seletor de praça busca no servidor e pagina; nunca carrega todas de uma vez. A coluna e as opções mostram o nome completo, com a UF que ele traz (P29).
- "Lançar cotação" abre o diálogo com cultura (só negociadas em saca), praça, data (hoje por padrão, por `businessDateOf`, não pelo fuso do aparelho; P30) e preço (`MoneyInput`), com o peso da saca da cultura escolhida escrito junto (P33). Depois de salvar, "Salvar e lançar outra" mantém praça e data e limpa cultura e preço (P12), e a confirmação diz cultura, praça, data e preço.
- No 409, o diálogo mostra o preço já lançado e o botão "Editar a existente", que abre a edição dela (P10).
- Editar mostra cultura, praça e data sem edição (P11). Excluir usa `ConfirmDialog`. Os botões se escondem com `useCan('configuracoes.gerenciar')`.
- Vazio: "Nenhuma cotação lançada" para quem lança, com o botão; sem o botão para os demais.

**`modules/settings`** (ticket 1): o diálogo de Cultura ganha a caixa "Negociada em saca" e, com ela marcada, o campo "Peso da saca" (sufixo kg, 60 na cultura nova); a recusa da trava aparece no campo. A tabela ganha a coluna "Negociada em saca", que na cultura marcada mostra o peso ("Sim, 60 kg") (P33). No diálogo de Praça, o nome ganha a orientação "Inclua a UF, como em Sorriso — MT. Há nomes repetidos entre estados." (P29).

**`modules/farms`, formulário e ficha** (tickets 5 a 9):

- **Formulário, seção Precificação.** Em sacas: "Base da avaliação" (Área total / Área útil), com a total escolhida. Em reais: "Mostrar também em sacas" e, ligada, a cultura, obrigatória (P4). Os seletores oferecem só culturas negociadas em saca. A confirmação de troca de modo já existente cobre os campos novos. O formulário não calcula equivalente.
- **Ficha.** O valor informado em destaque e, abaixo, o equivalente com cultura, praça, data e preço da saca (P19, P20), com o peso da saca (P33). A avaliação diz a base: "7.000 sacas por alqueire goiano, sobre a área total".
- **Ver em outra cultura** (P5, P6): seletor junto do equivalente. A escolha fica só no estado da tela, com o rótulo "Visualizando em Milho" e a volta para a cultura do cadastro.
- **Alertas** (P22): ícone `alert-triangle` com texto acessível "Atenção: a cotação mais recente de Soja em Rio Verde — GO é de 03/09/2026." O texto traz a data e não fala em dia útil: num feriado local (P2) ou no fim da noite em outro fuso (P30), a frase "anterior ao último dia útil" poderia não ser verdade para quem lê. Acima de 30 dias, a mensagem "Cotação de {cultura} de {data}, com mais de 30 dias. O valor pode estar desatualizado."

**`modules/farms`, lista:** coluna de valor e `FarmCard` mostram a avaliação e, abaixo, o total em reais com o ícone (P21, P22; ticket 10). O aviso do filtro passa a "Fazendas sem valor em reais calculável não entram neste filtro." (P23; ticket 11).

**`packages/ui`:** `DatePicker` (ticket 2), campo de uma data só, que o Design System ainda não tem (há só o `DateRangePicker`). A Fase 2 e a Fase 3 o reaproveitam. `QuoteAlert` (ticket 7), o ícone com texto acessível e a mensagem opcional, usado na ficha, na lista e no cartão. Os dois com story.

### O que muda em fazendas

Substitui, na `fase-1-fazendas.md`: a ficha sem equivalente para sacas; o filtro de valor restrito ao modo reais; as avaliações sempre no fim da ordenação; e o aviso "Fazendas avaliadas em sacas não entram neste filtro."

## Divisão em issues

Doze tickets, divisão aprovada pelo Romeu. "Parte" marca o critério que se completa em mais de um ticket; o que cabe a cada um está abaixo da tabela.

| Ticket                                                                | Fatia                                                                                                                                                                               | Bloqueado por                   | Critérios                                                                                                              |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **1. Marcar as culturas negociadas em saca e orientar a UF na praça** | `crops.traded_in_bags` e `bag_weight_kg`, migration e semente; marcação, peso, trava e orientação da UF em Configurações; opções só com as marcadas; avaliação nova restrita a elas | nenhum                          | 11, 12, 30 (parte), 50, 51 (parte), 56, 64 a 66                                                                        |
| **2. Preparação: campo de data única no Design System**               | `DatePicker` em `packages/ui`, com story                                                                                                                                            | nenhum                          | só os gerais; o uso é provado no 3                                                                                     |
| **3. Lançar e consultar cotações**                                    | `crop_quotes`, módulo `quotes` com leitura e lançamento, `businessDateOf`, menu, lista com filtros, busca e ordenação, diálogo de lançamento                                        | 1, 2                            | 1 (parte), 2, 3, 4, 6 (parte), 7 (parte), 8, 9 (parte), 10, 13, 14 (parte), 15 (parte), 20, 49, 51 (parte), 57, 58, 67 |
| **4. Corrigir e excluir cotação, com histórico**                      | `PATCH`, `DELETE` e histórico; edição só do preço, exclusão com confirmação e "Editar a existente"                                                                                  | 3                               | 1 (parte), 5, 6 (parte), 7 (parte), 9 (parte), 14 (parte), 15 (parte)                                                  |
| **5. Base da avaliação: área total ou útil**                          | `valuation_area_basis` e migration; campo no formulário e base escrita na ficha                                                                                                     | nenhum                          | 29 (parte), 32 (parte), 34 (parte), 35 (parte)                                                                         |
| **6. Valor em reais na ficha da fazenda em sacas**                    | cálculo puro de sacas para reais, cotação vigente, `priceEquivalent` no detalhe, valores e avisos na ficha                                                                          | 1, 4, 5                         | 16 (parte), 17, 19, 26, 27, 28, 31, 36 (parte), 52, 59, 60, 63 (parte)                                                 |
| **7. Alerta de cotação antiga na ficha**                              | feriados e último dia útil, sinais do alerta na API, `QuoteAlert` com story, ícone e mensagem na ficha                                                                              | 6                               | 21 a 25, 36 (parte), 53, 54                                                                                            |
| **8. Fazenda em reais também em sacas**                               | `bags_display_crop_id` e migration; opção no formulário; cálculo puro de reais para sacas; valores na ficha                                                                         | 6                               | 16 (parte), 29 (parte), 30 (parte), 32 (parte), 34 (parte), 35 (parte), 61, 62, 63 (parte)                             |
| **9. Ver a fazenda em outra cultura**                                 | `/equivalent`, conversão entre culturas e seletor na ficha                                                                                                                          | 7, 8                            | 16 (parte), 18, 33, 36 (parte)                                                                                         |
| **10. Valor em reais na lista e no cartão**                           | vigentes da página numa consulta só, `priceEquivalent` no item, coluna e `FarmCard` com o ícone                                                                                     | 7                               | 43, 44                                                                                                                 |
| **11. Filtrar e ordenar fazendas pelo valor em reais**                | valor comparável em SQL, filtro, ordenação e aviso                                                                                                                                  | 10                              | 37 a 42, 45, 48 (caminho completo), 55                                                                                 |
| **12. Busca automática diária das cotações**                          | cotação do dia trazida por tarefa diária, com cobertura nacional; o lançamento manual continua como reserva                                                                         | 4 e a contratação do fornecedor | nenhum numerado aqui: precisa de spec própria antes do código                                                          |

**O que cabe a cada ticket nos critérios em parte:**

| Critério        | Divisão                                                                                 |
| --------------- | --------------------------------------------------------------------------------------- |
| 1               | criar e listar no 3; corrigir e excluir no 4                                            |
| 6, 7 e 9        | leitura e criação no 3; correção, exclusão e histórico no 4                             |
| 14              | menu e botão de lançar no 3; botões de editar e excluir no 4                            |
| 15              | "Salvar e lançar outra" e o preço existente no 409 no 3; "Editar a existente" no 4      |
| 16              | os dois casos em sacas no 6; o preço em reais visto em soja no 8; o mesmo em milho no 9 |
| 29, 32, 34 e 35 | base da avaliação no 5; cultura de exibição no 8                                        |
| 30              | cultura da avaliação no 1; cultura de exibição no 8                                     |
| 36              | cotação usada e avisos no 6; ícone e mensagem no 7; troca de cultura no 9               |
| 51              | orientação da UF no 1; data sugerida no 3                                               |
| 63              | fazenda em sacas no 6; fazenda em reais no 8                                            |

Os critérios 46 a 48 valem para os tickets 1 a 11; o caminho completo do 48 só existe no 11. Cada um vai ao ar sozinho, respeitados os bloqueios. O 6 vai ao ar antes do 7: nesse intervalo a ficha mostra o valor com a data da cotação à vista, ainda sem ícone nem mensagem. Depois do 3, as cotações podem ser lançadas antes de a ficha usá-las.

O 12 está bloqueado porque ainda não há fornecedor contratado; a Grand Vista paga. Lançamento em lote e fazenda no exterior (decisão 14) são etapas futuras, sem ticket.

## Critérios de aceite

**Costuras de teste.** Três, todas já existentes — nenhuma nova: as rotas HTTP contra Postgres real (mais os testes de schema de `packages/db`), as funções puras de `packages/shared`, e as telas com API falsa, com stories para o que nasce em `packages/ui`. O relógio é fixado no teste; nenhum critério depende do dia em que roda. Numeração estável: critério retirado não renumera os demais.

O ticket de cada critério está na tabela de "Divisão em issues"; os títulos abaixo agrupam por assunto.

### Culturas e cadastro de cotações (tickets 1, 3 e 4)

1. **Integração:** criar, listar, corrigir o preço e excluir uma cotação; a exclusão é 204 e o registro some da lista.
2. **Integração:** repetir cultura, praça e data é 409 com `existing`; duas criações simultâneas deixam uma linha e devolvem um 409 (P10).
3. **Integração:** data de amanhã é 400; às 23h30 no horário de Brasília, já o dia seguinte em UTC, a data de hoje é aceita e a de amanhã, recusada (P9).
4. **Integração:** cultura ou praça inexistente, de outra empresa ou inativa é 400 (P14), assim como cultura não negociada em saca; preço zero, negativo ou com três casas é 400.
5. **Integração:** `PATCH` com cultura, praça ou data é 400 e nada muda (P11).
6. **Integração:** sem `configuracoes.gerenciar`, a leitura é 200 e toda escrita é 403 (P8); sem vínculo, 404.
7. **Integração:** cotação de outra empresa é 404 em toda rota e não aparece na lista; duas empresas têm a mesma cultura, praça e data sem conflito.
8. **Integração:** filtros de cultura, praça e período combinam, com `total` correto; período invertido é 400; ordenação padrão da mais recente para a mais antiga (P13).
9. **Integração:** criação, correção e exclusão são auditadas com autor; o histórico da cotação mostra o preço antigo e o novo formatados.
10. **Integração:** excluir cultura ou praça com cotação é 409 dizendo "cotações".
11. **Integração:** `tradedInBags` cria e edita em Cultura, é 400 em outro cadastro, e o filtro de opções traz só as marcadas; `ids` hidrata a desmarcada.
12. **Integração:** a empresa provisionada nasce com Soja, Milho e Café marcadas e Pecuária, Cana-de-açúcar e Algodão desmarcadas; a migration deixa igual uma empresa existente e mantém marcada a cultura criada por ela (P27). **Unitário:** migration e constante trazem os mesmos nomes.
13. **Teste de schema:** `crop_quotes` tem policy, `FORCE`, unicidade e FKs `RESTRICT`, passa no isolamento e está inteira nos metadados de campo.
14. **Front (API falsa):** "Cotações" aparece no menu de todos (P8); os botões de escrita, só para quem tem a permissão.
15. **Front (API falsa):** "Salvar e lançar outra" mantém praça e data (P12); o 409 mostra o preço existente e abre a edição dele (P10).

### Cálculo e ficha (tickets 5 a 9; o 20 no ticket 3 e parte do 30 no ticket 1)

16. **Unitário:** os quatro casos da tabela de cálculo dão exatamente os valores escritos.
17. **Unitário:** a conversão usa o alqueire congelado nos três tipos; mudar o padrão da empresa não muda o total em reais.
18. **Unitário:** fazenda em sacas de soja vista em milho passa pelo total em reais e não arredonda no meio.
19. **Unitário:** cada motivo de indisponibilidade, e a precedência entre eles.
20. **Unitário (ticket 3, que já usa a função):** `businessDateOf` dá o dia no horário de Brasília às 02h59 e às 03h00 UTC, com o processo em qualquer fuso.
21. **Unitário:** `easterSunday` acerta 2024 (31/03), 2025 (20/04), 2026 (05/04) e 2027 (28/03).
22. **Unitário:** os dez feriados nacionais são reconhecidos em 2026 e 2027; Carnaval e Corpus Christi não, e por isso `previousBusinessDay` de 10/02/2027 é 09/02/2027 (P2).
23. **Unitário:** `previousBusinessDay` nunca devolve a própria data, mesmo útil: a de 05/01/2027 é 04/01/2027. Recua por fim de semana emendado em feriado: a de 07/09/2026 e a de 08/09/2026 são 04/09/2026, e a de 04/01/2027, virando o ano, é 31/12/2026 (P1).
24. **Unitário:** cada linha da tabela de último dia útil dá o último dia útil e o ícone indicados (P1).
25. **Unitário:** 30 dias não dão mensagem e 31 dão.
26. **Integração:** a vigente é a mais recente até hoje; cotação de outra praça ou cultura não entra; uma cotação com data futura, inserida direto no banco, é ignorada.
27. **Integração:** excluir a vigente faz a ficha usar a anterior; corrigir o preço muda o equivalente sem criar histórico na fazenda.
28. **Integração:** praça e cultura desativadas continuam calculando (P14); cultura desmarcada devolve `crop_not_in_bags` e a avaliação fica como está (P26).
29. **Integração:** base omitida grava `total`; base fora do modo sacas e cultura de exibição fora do modo reais são 400; trocar de modo limpa os campos do anterior.
30. **Integração:** cultura nova não negociada em saca é 400; salvar a fazenda sem mexer na cultura já gravada passa.
31. **Integração:** avaliação pela área útil sem área útil é salva e devolve `no_usable_area` (P17).
32. **Integração:** a migration deixa as avaliações existentes sobre a área total (P24) e as fazendas em reais sem cultura de exibição (P25); a gravação como a do release anterior, sem as colunas novas, continua aceita nos dois modos.
33. **Integração:** `/equivalent` respeita o escopo `own` (404 na fazenda de outro corretor) e nada grava (P5); cultura não negociada em saca é 400.
34. **Integração:** o corretor responsável altera base e cultura; o corretor de outra fazenda recebe 404 (P7).
35. **Front (API falsa):** o formulário mostra a base só em sacas e "Mostrar também em sacas" só em reais (P4), sem cultura pré-escolhida.
36. **Front (API falsa):** a ficha mostra cultura, praça, data e preço (P20), o ícone e a mensagem conforme a API (P22), o aviso no lugar do valor em cada motivo, e a troca de cultura com volta à do cadastro (P5).

### Lista, cartão, filtro e ordenação (tickets 10 e 11)

37. **Integração (paridade):** para um conjunto com os três alqueires, as duas bases, os dois modos e valores que caem no meio do centavo, o valor em SQL é idêntico ao da função pura.
38. **Integração:** `priceMin`/`priceMax` incluem a avaliação cujo total está na faixa, inclusive no limite exato, e excluem a incalculável (P23).
39. **Integração:** a ordenação intercala reais e sacas pelo total em reais, com os incalculáveis e os sem preço no fim nos dois sentidos (P23).
40. **Integração:** `total` bate com os itens somados de todas as páginas, com filtro e ordenação por valor.
41. **Integração:** `noPrice` traz só fazendas sem modo; com `priceMin` ou `priceMax` segue sendo 400.
42. **Integração:** o escopo `own` vale para itens e `total` com o filtro de valor.
43. **Integração:** o número de consultas da lista não cresce com o número de fazendas da página.
44. **Front (API falsa):** a coluna e o cartão mostram o total em reais e o ícone nas fazendas em sacas; nas fazendas em reais, nada de sacas (P21).
45. **Front (API falsa):** o filtro de valor mostra o aviso novo.

### Gerais (tickets 1 a 11)

46. `tsc` e lint limpos; suíte completa verde.
47. Migrations aplicam do zero e sobre um banco com dados; a guarda de contração passa sem marcação.
48. Exercitado no navegador via `pnpm dev`. Ao fim do ticket 11: marcar a cultura, lançar a cotação, avaliar a fazenda em sacas, conferir o valor na ficha e achá-la na lista pelo filtro de valor.

### Brasil inteiro

Acrescentados depois; cada um pertence ao ticket indicado.

49. **Integração (ticket 3):** "Rio Verde — GO", "Sorriso — MT" e "Luís Eduardo Magalhães — BA" recebem cotação da mesma cultura na mesma data, com preços diferentes e sem conflito; o filtro por duas delas traz as duas e não a terceira.
50. **Integração (ticket 1):** "Bom Jesus — GO" e "Bom Jesus — PI" convivem, e a busca "bom jesus" traz as duas com o nome completo; com mais de 30 praças, as opções paginam sem repetir nem omitir, e a busca acha uma que está fora da primeira página (P29).
51. **Front (API falsa; a data no ticket 3, a orientação no ticket 1):** com o aparelho no fuso do Acre às 22h30 de 04/01/2027 (05/01 no horário de Brasília), o lançamento sugere 05/01/2027 (P30); o diálogo de Praça mostra a orientação da UF (P29).
52. **Integração (ticket 6):** duas fazendas de 1.000 ha avaliadas em 7.000 sacas de soja por alqueire goiano, uma na praça de Rio Verde a R$ 130,00 e outra na de Sorriso a R$ 117,00, dão R$ 188.016.528,93 e R$ 169.214.876,03; sem a cotação de Sorriso, a segunda devolve `no_quote` e não usa a de Rio Verde (P15, P16).
53. **Unitário (ticket 7):** no instante 2027-01-05T03:30Z, `businessDateOf` é 05/01/2027 com o processo no horário do Acre, de Cuiabá ou de Brasília, e nos três a cotação de 04/01 não dá ícone e a de 31/12/2026 dá; pela data local do Acre, 04/01, a de 31/12 não daria (P1, P30).
54. **Unitário (ticket 7):** 09/07/2027, feriado só em São Paulo, é dia útil; a cotação de 08/07 não dá ícone em 09/07 e dá em 10/07, 11/07 e 12/07 (P1, P2).
55. **Integração (ticket 11):** com fazendas em praças de Goiás, Mato Grosso e Bahia na mesma página, filtro e ordenação usam a cotação da praça de cada uma, e o total de itens está certo.

### Muitas praças (critérios)

Acrescentados depois; o 56 é do ticket 1, o 57 e o 58, do ticket 3.

56. **Integração:** com 120 praças, a lista de Configurações percorre todas as páginas sem repetir nem omitir, com `total` correto, e a busca acha uma praça que está fora da primeira página.
57. **Integração:** com cotações em 120 praças, a lista de cotações percorre todas as páginas sem repetir nem omitir, em cada ordenação e nos dois sentidos; `q` acha pelo nome da praça e pelo da cultura, sem diferenciar acento nem maiúsculas, e combina com os filtros, com `total` correto; o número de consultas não cresce com o número de linhas da página.
58. **Front (API falsa):** no lançamento e no filtro de cotações, abrir o seletor de praça pede só a primeira página, rolar pede a seguinte e digitar busca no servidor; ao recarregar a tela, o filtro mostra o nome da praça escolhida, mesmo fora da primeira página.

### Valor por alqueire (critérios)

Acrescentados depois; cada um pertence ao ticket indicado. A conta está em "Cálculo".

59. **Unitário (ticket 6):** fazenda de 1.000 ha, 800 úteis, avaliada em 7.000 sacas de soja por alqueire **goiano** sobre a área **útil**, a R$ 130,00: com exibição em alqueire paulista, o valor por alqueire é 7.000 × 130 × 800 × 2,42 ÷ (4,84 × 1.000) = R$ 364.000,00; com exibição em goiano, R$ 728.000,00. A mesma avaliação sobre a área total, com exibição em paulista, dá R$ 455.000,00. O total é o mesmo nas duas exibições: R$ 150.413.223,14 sobre a área útil (P19).
60. **Integração (ticket 6):** na fazenda do 59, o detalhe devolve `brl.perAlqueire` pelo alqueire padrão da empresa, e trocar esse padrão muda só `perAlqueire`; quando a empresa exibe em hectare, `perAlqueire` é nulo e os demais valores não mudam (P19).
61. **Unitário (ticket 8):** fazenda de R$ 48.000.000,00 e 1.000 ha, com soja a R$ 120,00: com exibição em alqueire goiano, são 48.000.000 × 4,84 ÷ (120 × 1.000) = 1.936,00 sacas por alqueire; em paulista, 968,00. O total segue em 400.000 sacas, e informar área útil de 800 ha não muda nenhum desses números (P19).
62. **Integração (ticket 8):** na fazenda do 61, o detalhe devolve `bags.perAlqueire` pelo alqueire padrão da empresa; quando ela exibe em hectare, `perAlqueire` é nulo e os demais valores não mudam (P19).
63. **Front (API falsa; em sacas no ticket 6, em reais no ticket 8):** a ficha escreve o tipo do alqueire de exibição ("por alqueire paulista"), mesmo com a avaliação em goiano; com `perAlqueire` nulo, a linha não aparece (P19).

### Peso da saca (critérios)

Acrescentados depois (P33); 64 a 66 são do ticket 1, e 67, do ticket 3.

64. **Integração:** `bagWeightKg` cria e edita em Cultura, com o histórico no `audit_log`; omitido, a cultura nasce com 60; zero, negativo ou três casas é 400; em outro cadastro é 400. A migration deixa 60 nas culturas existentes e o banco recusa zero e negativo.
65. **Integração:** mudar o peso de cultura usada na avaliação de qualquer fazenda é 409 e nada é gravado; o mesmo peso, o nome e a marcação passam; na corrida entre trocar o peso e salvar uma fazenda, uma transação espera a outra.
66. **Front (API falsa):** o peso aparece só com "Negociada em saca" marcada, com 60 na cultura nova; o `PATCH` só o leva se mudou; a recusa da trava aparece no campo, com o peso gravado; o texto que o campo não lê barra o envio, por clique ou Enter; a lista mostra o peso das marcadas.
67. **Integração (ticket 3):** mudar o peso de cultura com cotação é 409.

## Fora de escopo

- **Busca automática diária (ticket 12) — só esboço.** Bloqueada até haver fornecedor contratado, e precisa de spec própria antes do código. Uma tarefa periódica da API (ADR 0006), empresa por empresa, traria a cotação do dia das culturas marcadas e das praças em uso. O preço da fonte é convertido para o peso da saca de cada cultura (P33). O custo é da Grand Vista. A cobertura precisa ser **nacional**, e a fonte pode ser **mais de uma**, se nenhuma cobrir sozinha as praças e culturas em uso. **Em aberto:** o fornecedor ou fornecedores; a cobertura de cada um por estado e por cultura; o contrato e o que ele permite; a correspondência entre as praças da empresa e as de cada fonte, inclusive nomes repetidos entre estados; qual fonte vale quando duas divergem, e se todas informam o mesmo tipo de preço (disponível ou balcão); a praça que nenhuma fonte cobre; o horário (o executor atual roda por intervalo, não por hora marcada); e o que prevalece quando já há lançamento manual. O manual continua como reserva quando a busca falhar. Depende também do ticket 4.
- **Lançamento de cotações em lote**, várias de uma vez: etapa futura. Nesta entrega lança-se uma por vez (P12)
- **Fazenda no exterior**, com moeda, unidades e regras de fora: etapa futura, com spec própria (decisão 14)
- Gráfico de evolução, valor da fazenda em data passada e importação por planilha (P28)
- Arroba e tonelada como unidade
- Peso de saca diferente por praça ou por fazenda, e histórico de peso (P33)
- Cotação sugerida de outra praça ou média entre praças (P16)
- Cadastro de feriados estaduais e municipais (P2)
- Fuso por praça ou por usuário (P30)
- Tipo novo de alqueire e correção da medida do alqueire do norte (P31)
- Documento estrangeiro e país no contato: assunto da `fase-1-contatos.md`
- Congelar a cotação na venda: `sales.quote_*`, na Fase 2
- Tela dos registros já excluídos: a exclusão fica no `audit_log`, sem tela nesta entrega

## Depende de

- `fase-1-fazendas.md` — precificação, lista e ficha
- `fase-1-configuracoes.md` — culturas, praças e campos extras
- `fase-1-fundacao.md` — listagem, histórico e metadados
