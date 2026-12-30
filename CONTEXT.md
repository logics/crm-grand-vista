# CRM Rural (Grand Vista)

CRM multi-tenant sob medida para corretagem de fazendas de alto valor: cadastro técnico de propriedades, relacionamento com compradores/investidores, funil comercial consultivo, cadeia de indicação em N níveis e comissão por grupo.

## Language

### Acesso e empresa

**Empresa**:
A corretora que usa o sistema — o tenant. Toda tabela de negócio pertence a exatamente uma empresa, e o isolamento é garantido pelo Row-Level Security do Postgres, não por filtro na consulta. A palavra visível ao usuário é sempre "empresa"; "tenant" aparece só em identificador de código (`tenant_id`, `tenants`).
_Avoid_: "organização", "cliente" no sentido de tenant (cliente, no domínio, é o comprador)

**Empresa ativa**:
A empresa sob a qual a requisição corrente é executada. Vem do slug na URL (`/e/<tenant>/...`), é validada contra o vínculo do usuário logado e aplicada via `SET LOCAL app.tenant_id` antes de qualquer consulta. É **contexto, nunca filtro**: não existe seletor de empresa dentro dos filtros de nenhum módulo. Ver ADR 0002.

**Empresa bloqueada**:
Empresa com `tenants.blocked = true` — em geral, assinatura não paga. Os dados ficam intactos, mas **ninguém da empresa entra nela** até o desbloqueio: quem tem vínculo recebe "acesso bloqueado"; quem não tem, o mesmo 404 de sempre. Só o super admin (e, quando existir, o AdminMaster) entra. Continua na lista de empresas do usuário, marcada como bloqueada, e não aparece como opção nos comboboxes de cadastro novo que dependem de empresa.
_Avoid_: empresa inativa; tratar como empresa excluída

**Vínculo**:
A ligação entre um usuário e uma empresa que ele pode acessar (`memberships`). É o que *define* a pertinência — por isso a tabela fica fora do RLS: filtrá-la por empresa seria circular. Um usuário com vários vínculos marca um como padrão, pré-selecionado no login.

**Permissão**:
Unidade granular de autorização identificada por `<modulo>.<acao>` (`fazendas.criar`, `comissao.ver_de_terceiros`). O catálogo é definido em código e sincronizado por migration — não é cadastrável pelo usuário. Cada permissão tem escopo de **empresa** ou de **plataforma**; perfil de acesso só compõe permissões de escopo de empresa, porque um perfil pertence a uma empresa e não pode conceder poder sobre outra.

**Escopo de dados**:
Para cada módulo, se um perfil de acesso enxerga apenas os próprios registros ou os de todos. "Próprios" significa ser o **corretor responsável** pelo registro — não ter o perfil de acesso Corretor. Os dois eixos são independentes.

**Permissão efetiva**:
A união das permissões de todos os perfis de acesso vinculados ao usuário. Não há subtração: um perfil nunca remove o que outro concede.

**Super admin**:
Usuário com a flag `is_super_admin`, que atravessa todas as verificações de permissão e escopo, inclusive entre empresas. Marcada exclusivamente por script de CLI, e **invisível por requisito**: removida de toda serialização, e o super admin aparece como usuário comum em qualquer listagem, seletor ou relatório.
_Avoid_: tratar como um perfil de acesso — não é, e não aparece em tela nenhuma

**AdminMaster**:
O papel **visível** de administrador da plataforma, que gere empresas pela interface. Distinto do super admin justamente por ser visível e normal. Adiado — hoje o dono do negócio e o desenvolvedor são a mesma pessoa —, mas a estrutura de permissões de escopo de plataforma já existe para recebê-lo sem reestruturação.

**Auditoria**:
O registro de alterações (`audit_log`), um mecanismo único que atende tanto o requisito geral de "logs de auditoria" quanto o campo "histórico de alterações" da ficha da fazenda. Alimentado por um wrapper de escrita, não por disciplina do desenvolvedor. Guarda campo, valor anterior, valor novo, autor e instante, mais um `change_id` que agrupa as linhas de um mesmo save; o rótulo legível e a formatação vêm dos metadados de campo.

**Histórico de alterações**:
A vista da auditoria de **um registro**, aberta sob demanda pelo botão "Histórico" do cabeçalho da ficha (nunca seção sempre aberta): uma entrada por save, com o que mudou no registro e nos seus filhos (documento anexado, região de interesse trocada). Quem vê o registro vê o histórico dele — a permissão e o escopo de dados são os do módulo, não os da auditoria —, salvo campos que exigem permissão própria (como os dados financeiros do comprador): a alteração continua aparecendo, com o nome do campo, mas sem os valores antes e depois para quem não tem essa permissão.
_Avoid_: confundir com **logs de auditoria**

**Logs de auditoria**:
A vista da auditoria da **empresa inteira**, atravessando registros e módulos. Exige a permissão `auditoria.ver`.

**Papel do banco**:
Um dos dois papéis Postgres do projeto. `crm_owner` é dono do schema e roda as migrations; `crm_app` é o que a API usa e está sujeito às policies. A distinção não é organizacional: o Postgres **não aplica RLS ao dono da tabela**, então usar o papel errado na aplicação desliga o isolamento em silêncio.
_Avoid_: "usuário do banco" — em Postgres papel e usuário são a mesma coisa, mas "papel" é o termo que a documentação usa

### Configurações

**Cadastro auxiliar**:
Lista de opções que a própria empresa mantém — culturas, aptidões, praças, categorias de documento, status comercial — e que os cadastros principais referenciam em vez de texto livre. Cada item é uma **entrada**. A empresa cria, renomeia e desativa entradas; o nome é único na empresa sem distinguir caixa nem acento ("Soja" e "sôja" são a mesma entrada). As opções aparecem em ordem alfabética, salvo nos cadastros auxiliares cuja ordem expressa um fluxo (status comercial, etapas do funil), em que a empresa define a ordem.
_Avoid_: "vocabulário" em texto de UI ou conversa com o cliente — é só o identificador em código (`vocabulary`); "lista" e "tabela", que colidem com listagem e tabela de banco

**Entrada inativa**:
Entrada de cadastro auxiliar retirada de uso: some das opções de cadastro novo, mas continua aparecendo nos registros e no histórico que já a usam. É o destino de toda entrada em uso — só a que nunca foi usada pode ser excluída.
_Avoid_: entrada excluída, arquivada

**Significado de sistema**:
O sentido fixo, de uma lista fechada definida pelo sistema, a que cada entrada de certos cadastros auxiliares (status comercial, etapas do funil, status da venda) aponta — é o que permite calcular "vendido" ou "concluída" por mais que a empresa renomeie as entradas. É escolhido na criação da entrada e não muda depois; e cada significado mantém sempre ao menos uma entrada ativa. A primeira entrada ativa de um significado é a que um registro novo recebe por padrão (fazenda nova nasce com o primeiro status "disponível").

**Parâmetros da empresa**:
Os ajustes de comportamento que valem para a empresa inteira — tipo de alqueire padrão, unidade de exibição de área, limiares de inércia, comissão padrão. Um por empresa, sem lista.
_Avoid_: "configurações" para esta coisa específica — Configurações é o módulo, que contém parâmetros e cadastros auxiliares

### Território

**Município**:
Município brasileiro como o IBGE o define, identificado pelo código IBGE de 7 dígitos. É dado de referência público, o mesmo para todas as empresas, e nenhuma empresa o cadastra nem o edita. Nunca é excluído: o que o IBGE extingue fica inativo, some das opções de cadastro novo e continua aparecendo nos registros que já o usam. Exibido sempre com a UF ("Rio Verde — GO"), porque há nomes repetidos entre estados.
_Avoid_: "cidade" — sede municipal e município não são a mesma coisa, e o IBGE fala em município

### Fazenda

**Fazenda**:
O imóvel rural captado pela corretora. Existe independentemente de haver qualquer comprador interessado.

**Potencial de venda**:
Nota atribuída à fazenda na captação, indicando quão promissora ela é como ativo vendável. Não depende da existência de um comprador ou de uma oportunidade.
_Avoid_: Classificação da oportunidade, classificação (quando o assunto é a fazenda em si)

**Status comercial**:
Situação da fazenda na carteira — disponível, em negociação, vendida, suspensa, desativada. Resume o conjunto de negociações da fazenda; uma fazenda "em negociação" pode ter várias oportunidades em etapas diferentes.

**Fazenda suspensa**:
Fora do mercado temporariamente — o proprietário pediu um tempo —, mas ainda na carteira e esperada de volta.

**Fazenda desativada**:
Saiu da carteira: captação perdida, proprietário desistiu, cadastro errado. Some da listagem por padrão, mas continua consultável com o histórico intacto. É o único estado a partir do qual uma fazenda pode ser excluída.
_Avoid_: confundir com **fazenda suspensa**; "arquivada", "inativa"

**Prioridade**:
Urgência com que a equipe deve trabalhar aquela captação.

**Aptidão**:
Vocação produtiva da fazenda — agricultura, pecuária, reflorestamento… Uma fazenda pode ter várias (a de dupla aptidão tem as duas), e uma demanda casa com ela quando a aptidão procurada está entre as da fazenda.
_Avoid_: "dupla aptidão" como entrada do cadastro — são duas aptidões

**Culturas da fazenda**:
As culturas que a fazenda produz ou comporta, das mesmas entradas que o comprador marca como culturas de interesse. Distintas da **cultura de referência** da avaliação, que é só a unidade em que a avaliação em sacas é expressa.

**Situação documental**:
Resumo do estado da documentação do imóvel — regular, com pendências ou irregular —, com o detalhe em texto. Não substitui os checklists da due diligence, que aprofundam a documentação dentro de uma oportunidade.

**Documento da fazenda**:
Arquivo anexado à fazenda (matrícula, CAR, laudo, mapa…), classificado em exatamente uma categoria de documento. Quem vê a fazenda vê todos os documentos dela. Não altera a situação documental, que é juízo do corretor.
_Avoid_: "documento" sozinho (colide com **documento do contato**, o CPF/CNPJ); "anexo" é aceitável em prosa, não como nome de entidade

**Categoria de documento**:
Cadastro auxiliar da empresa que organiza os documentos da fazenda (CAR, CCIR, Matrículas, Georreferenciamento…).

**Galeria**:
Conjunto nomeado e ordenado de fotos de uma fazenda ("Sede", "Lavoura", "Represa"), criado pelo corretor. Identificada só pelo nome, sem tipo. A fazenda nasce sem galeria nenhuma; toda foto está em exatamente uma galeria da mesma fazenda e pode ser movida para outra. Apagar a galeria apaga as fotos dela.
_Avoid_: álbum, pasta

**Foto da fazenda**:
Imagem numa galeria, com legenda opcional ("Represa vista da sede"). O arquivo original guarda a localização exata em que foi tirada, por isso nunca sai da corretora: o que se mostra ou envia a um comprador é sempre a versão de exibição, sem essa informação.
_Avoid_: mídia (termo de código, que também cobre vídeo), imagem, anexo

**Capa**:
A foto que representa a fazenda na lista e nos cartões, escolhida pelo corretor entre as fotos da própria fazenda. Sem capa escolhida, vale a primeira foto da primeira galeria; sem foto nenhuma, a fazenda aparece sem imagem — foto nunca é inventada.

### Oportunidade e funil

**Oportunidade**:
Uma negociação entre um comprador e uma ou mais fazendas. Só existe quando há um comprador; antes disso, o que existe é a fazenda com seu potencial de venda.
_Avoid_: Negociação (aceitável em prosa, mas não como nome de tabela/campo/rótulo de tela — usar "oportunidade")

**Etapa do funil**:
Posição de uma oportunidade específica nas 10 etapas do funil (qualificação, visita técnica, due diligence…). Pertence à oportunidade, não à fazenda.

**Probabilidade**:
Chance de fechamento estimada para uma oportunidade específica.

**Demanda**:
Os critérios de uma oportunidade específica — área alvo, região, cultura, faixa de valor. Nasce pré-preenchida a partir do perfil de compra do contato, mas é editável e vale só para aquela negociação. O mesmo comprador pode ter duas demandas simultâneas e diferentes (soja em Goiás numa, pecuária no Mato Grosso noutra).
_Avoid_: Perfil de compra (esse é o padrão permanente do contato, não a necessidade de uma negociação)

**Fazenda candidata**:
Fazenda colocada em consideração dentro de uma oportunidade. É mutável e descartável — entra e sai conforme o corretor apresenta alternativas ao comprador, sem carga comercial nenhuma.
_Rótulo na tela_: "opção" / "opções apresentadas", o termo que o funil já usa na etapa 4

**Venda**:
Fazenda efetivamente vendida a um comprador dentro de uma oportunidade. Ao contrário da candidatura, é um fato fechado com peso contratual: tem valor, data e os termos de precificação congelados no fechamento. Uma oportunidade pode gerar várias vendas — o comprador que precisa de 1.000 ha pode fechar cinco fazendas de 200 ha para completar a área.
_Avoid_: Fechamento (é a etapa 9 do funil, não a transação)

### Contato

**Contato**:
Pessoa física ou jurídica com quem a corretora se relaciona, cadastrada uma única vez e com um ou mais papéis acumuláveis. A base de contatos é compartilhada pela empresa: não tem corretor responsável, e a posse comercial fica na oportunidade e na fazenda.
_Avoid_: cliente, lead, pessoa (como nome de entidade)

**Papel do contato**:
A função que um contato exerce para a corretora — comprador, proprietário ou corretor externo. Todo contato tem ao menos um; os papéis se acumulam no mesmo cadastro.
_Avoid_: tipo de contato; confundir com **perfil de acesso**

**Comprador**:
Contato com o papel de comprador. O escopo fala em "compradores e investidores"; investidor é um **perfil de compra** de comprador, não um papel à parte. "Cliente", no domínio, é o comprador.
_Avoid_: investidor (como papel), lead

**Proprietário**:
Contato com o papel de proprietário: o dono de uma ou mais fazendas captadas. Uma fazenda pode ter vários (herdeiros, irmãos, sócios) ou nenhum ainda identificado.
_Avoid_: vendedor

**Proprietário principal**:
Entre os proprietários de uma fazenda, aquele com quem a corretora conversa — exatamente um sempre que a fazenda tem algum proprietário.
_Avoid_: "responsável" para o proprietário — responsável é o corretor responsável

**Documento do contato**:
CPF para pessoa física, CNPJ (numérico ou alfanumérico) para pessoa jurídica. Opcional — muitos contatos ainda não o informaram, e o comprador estrangeiro não tem.

### Corretores

Três conceitos distintos compartilham a palavra "corretor" — nunca usar a palavra sozinha em código ou texto de UI; usar sempre um dos termos abaixo.

**Corretor interno**:
Pessoa da equipe da corretora, com login no sistema.
_Avoid_: Corretor (sozinho, sem qualificação)

**Corretor responsável**:
O corretor interno dono de uma fazenda ou de uma oportunidade específica. É o nome de um papel/atribuição, não de uma entidade própria.

**Corretor externo**:
Parceiro sem acesso ao sistema que traz uma fazenda ou um comprador — corretor de profissão ou não: o fazendeiro vizinho que indicou alguém também é corretor externo. É um contato com esse papel — não aparece em seletor de responsável, e pode acumular outros papéis (ex.: virar comprador depois).

**Perfil de acesso Corretor**:
Um dos perfis de acesso (RBAC) semeados por tenant — apenas um pacote de permissões. Independente de responsabilidade: um Gestor pode ser corretor responsável por fazendas, e alguém com o perfil de acesso Corretor pode não responder por nenhuma.

### Indicação e comissão

**Cadeia de indicação**:
O caminho que um contato ou uma fazenda percorreu até chegar à corretora, como lista ordenada de indicadores: na posição 1, quem trouxe direto; na 2, de quem esse soube; e assim por diante ("o Pedro veio pelo João, que pegou com o Sebastião"). Cada registro tem a própria cadeia, e uma não se liga à outra: a cadeia do Pedro não é montada a partir da do João. Independente da comissão e da origem do lead.
_Avoid_: árvore de indicação, rede de indicação

**Indicador**:
Quem ocupa uma posição numa cadeia de indicação. Campo polimórfico: pode ser um corretor interno ou um contato. Um contato que aparece em qualquer posição de qualquer cadeia é, por isso, corretor externo.

**Indicações feitas**:
A visão inversa da cadeia na ficha de um contato: os contatos e as fazendas em cujas cadeias ele aparece, em qualquer posição. Respeita o escopo de dados de quem está olhando.

**Participante da comissão**:
Quem recebe parte da comissão de uma venda. Campo polimórfico como o indicador (interno ou externo). Independente do indicador: quem indica não necessariamente recebe comissão, e vice-versa.

**Parcela da venda**:
Uma das prestações em que o pagamento da fazenda foi fechado (entrada + 3x, por exemplo), com vencimento e valor. É o cronograma que as parcelas da comissão referenciam.

**Parcela da comissão**:
Uma das prestações em que a comissão será paga. Carrega dois valores distintos: o **previsto** (o que foi acordado) e o **recebido** (o que de fato entrou, congelado na baixa). Os dois divergem quando o pagamento real foi feito em sacas, permuta ou bens — a forma efetiva fica registrada em observação, em texto livre.

**Valor previsto**:
Valor acordado de uma parcela, enquanto ela não é paga.

**Valor recebido**:
Valor efetivamente pago em uma parcela, congelado na data da baixa junto com a observação de como foi pago.

### Cliente/comprador

**Classificação do cliente**:
Nota atribuída a um contato na condição de comprador.

**Grau de qualificação**:
Maturidade do comprador dentro do processo consultivo de venda, numa escala fixa: frio, morno, quente, qualificado. Distinto da **classificação do cliente**, que é configurável pela empresa.

**Ticket médio / ticket máximo**:
Quanto o comprador costuma pagar e quanto aceita pagar **por negócio**. O médio nunca passa do máximo.

**Capacidade de investimento**:
Quanto o comprador consegue aplicar **no total**, inclusive somando várias fazendas. Distinta do ticket máximo, que é o teto de um negócio só.

**Patrimônio estimado**:
Avaliação, feita pela corretora, do patrimônio do comprador. Junto com a capacidade de investimento forma os **dados financeiros do comprador**: dado pessoal sensível, visível só a quem tem permissão própria, e não a todo mundo que vê o contato.

**Região de interesse**:
Onde o comprador quer comprar: um município ou uma UF inteira. Interessar-se pela UF é interessar-se por todos os municípios dela.

**Perfil de compra**:
Comportamento comercial de um contato como comprador — ticket, urgência, formas de pagamento, capacidade. Guardado em `buyer_profiles`, que também contém a coluna `purchase_profile` (investidor, produtor, especulador…) — a mesma etiqueta "Perfil de compra" cobre a tabela inteira e essa coluna específica, porque na tela é uma única seção da ficha.
_Avoid_: "Perfil" sozinho — sempre qualificar como "perfil de compra" ou "perfil de acesso" (ver abaixo), nunca deixar ambíguo em nome de tabela, rota, componente ou rótulo.

**Perfil de acesso**:
Pacote de permissões (RBAC) atribuível a um usuário. Sem relação alguma com perfil de compra, apesar de compartilharem a palavra "perfil".
_Avoid_: "Perfil" sozinho

### Área e unidades

**Hectare**:
Unidade única de área no banco. Toda área é armazenada em hectares (`numeric`), sem exceção — é o que mantém matching por faixa de área, relatórios e agregações regionais comparáveis entre si.

**Alqueire**:
Unidade de entrada e exibição, nunca de armazenamento. Não é uma medida única — o goiano/mineiro (geométrico) tem 4,84 ha, o paulista 2,42 ha, o do norte 2,72 ha — então informar área em alqueires exige dizer qual. O corretor digita em alqueires, o sistema converte e guarda hectares. O tipo de alqueire padrão da empresa é só o **pré-preenchimento** da entrada e a referência de exibição: todo valor gravado *por alqueire* (como uma avaliação em sacas por alqueire) congela o próprio tipo, e trocar o padrão nunca reinterpreta o que já foi gravado.

### Valores e impostos

**Preço pedido**:
Valor em reais que o proprietário pede pela fazenda. É estático: só muda quando alguém edita o cadastro.

**Avaliação**:
Precificação da fazenda em sacas por unidade de área (ex.: 7.000 sacas por alqueire), com cultura de referência e **base da avaliação**. Diferente do preço pedido, é um valor **móvel** — o equivalente em reais muda junto com a cotação, sem ninguém tocar no cadastro. O histórico de alterações registra mudança na quantidade de sacas, não a variação diária da cotação.

**Base da avaliação**:
A área sobre a qual a avaliação vale: a **área total** ou a **área útil** da fazenda. O corretor escolhe em cada fazenda; o padrão é a área total.

**Saca**:
Unidade em que a avaliação e a cotação são expressas. O peso é da **cultura**: 60 kg por padrão, editável enquanto a cultura não está em uso; com ela em uso, trava.
_Avoid_: "saca" para arroba ou tonelada

**Cultura negociada em saca**:
Cultura que a empresa marca como negociada em sacas (soja, milho, café), com o peso da saca dela. Só ela serve de cultura de referência e recebe cotação; as demais (pecuária, cana, algodão) seguem valendo como culturas da fazenda e de interesse do comprador.

**Modo de precificação**:
Qual das duas naturezas acima a fazenda usa — reais ou sacas. Determina o que é digitado e o que é calculado; o equivalente na outra natureza — reais de uma avaliação, sacas de um preço pedido — é calculado pela cotação vigente e nunca é persistido. A fazenda só aparece em sacas quando o cadastro dela define isso e a cultura; não há cultura padrão da empresa. A fazenda pode não ter modo nenhum: captada antes de o proprietário dizer quanto quer, ela fica **sem preço** até alguém informar.

**Praça**:
Praça de comercialização que serve de referência para a cotação. Não existe cotação nacional única, então cultura + praça + data é o que identifica uma cotação. Cada praça atende uma lista de municípios, e a fazenda recebe como sugestão a praça que atende o seu município — sobrescrevível, porque a praça de comercialização nem sempre é a do município onde a fazenda está. A sugestão vale só no momento da escolha: depois de salva, a praça é dado da fazenda, e mudar os municípios que uma praça atende não reatribui fazendas existentes. Um município é atendido por no máximo uma praça da empresa. O nome leva a UF ("Sorriso — MT"), porque há nomes repetidos entre estados. A fazenda tem uma praça só, usada para todas as culturas.

**Cotação**:
Preço em reais da saca de uma cultura, numa praça e numa data.

**Cotação vigente**:
A cotação mais recente de uma cultura numa praça, com data até hoje. Não vence: vale, por antiga que seja, até existir outra mais recente.

**Cotação do dia**:
A cotação com a data de hoje. É a que se quer sempre ter; na falta dela vale a cotação vigente, com alerta só quando esta é anterior ao **último dia útil**. "Hoje" é o dia no horário de Brasília, em todo o país.

**Último dia útil**:
O dia útil mais recente antes de hoje; hoje nunca conta. Dia útil é segunda a sexta que não seja feriado nacional: Carnaval, Corpus Christi e feriado estadual ou municipal contam como dia útil.

**Imposto**:
Tributo incidente sobre a venda, cadastrado por tenant com nome e alíquota vigente. Hoje o caso real é o Funrural, mas o catálogo é genérico de propósito: o governo pode criar outros, alterar alíquotas ou extinguir o atual, como já fez. Cada venda congela os impostos e as alíquotas que valiam no fechamento.

**Valor bruto**:
Valor da venda antes de descontar os impostos.

**Valor líquido**:
Valor da venda após descontar os impostos. **É a base de cálculo da comissão.**

**Valor da venda**:
Valor efetivo pelo qual a fazenda foi vendida, registrado no fechamento. Distinto do preço pedido (o que se pedia) e do valor potencial da oportunidade (estimativa durante a negociação).

### Matching

**Compatibilidade**:
Aderência calculada (0–100%) entre uma fazenda e um comprador, a partir das regras de matching configuráveis do tenant. Não é persistida — é sempre recalculada.
