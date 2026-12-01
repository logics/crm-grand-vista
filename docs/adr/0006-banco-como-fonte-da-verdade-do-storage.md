# O banco é a fonte da verdade dos arquivos no R2, e a limpeza é uma tarefa periódica na própria API

Todo objeto do bucket tem uma linha em `storage_uploads`, gravada antes do envio. O navegador envia direto para a chave definitiva, a confirmação só confere com HEAD e marca a linha, e a exclusão de um registro passa o envio a `deleting` por gatilho, na mesma transação. Uma tarefa periódica, rodando dentro do processo da API, apaga do R2 e remove a linha, tentando de novo até conseguir.

## Por que

A exclusão precisa ser **garantida**: pode vir de um pedido de LGPD para remover um documento com dado sensível, e o bucket pode um dia deixar de ser privado. "Objeto órfão custa centavos" não basta.

- **Prefixo temporário com ciclo de vida e `CopyObject` na confirmação** foi descartado: a cópia antes do commit deixa objeto sem linha se a transação falhar, e a cópia depois do commit deixa linha apontando para objeto que não existe. Com a linha nascendo no pedido, não há cópia nem janela de inconsistência.
- **Exclusão sem garantia depois do commit** foi descartada pelo mesmo motivo da LGPD.
- **Liberação pelo gatilho** (`DELETE` e troca do `upload_id`), não por chamada do módulo: a fazenda apagada em `CASCADE` leva `farm_media` sem passar por código de aplicação.

## Tarefas periódicas

O projeto não tinha nenhuma. Ficam **dentro do processo da API**, num executor genérico que a Fase 4 reaproveita (alertas de inércia):

- Processo separado e fila (pg-boss) foram descartados por ora: o volume é de dezenas de exclusões por dia, e cada um acrescenta peça de deploy e rollback.
- A concorrência é resolvida **por linha** (`FOR UPDATE SKIP LOCKED` + `next_attempt_at` como aluguel e backoff), não por advisory lock: o lock de sessão se perde no pool, e o de transação não cobre uma rodada que abre uma transação por empresa.
- A tarefa roda como `crm_app`, empresa por empresa, com o contexto de tenant de cada uma — nunca com papel que ignore o RLS.

## Consequences

- **Evolução:** dentro da API → processo separado (outro ponto de entrada, mesmo código, quando a tarefa pesar nas requisições) → fila (quando houver muitos tipos de tarefa com agendamento fino). Cada degrau só quando o anterior não servir; as tarefas não são reescritas.
- Tabela consumidora nova precisa do gatilho `release_storage_upload`; um teste de varredura do schema garante.
- O R2 não precisa de regra de ciclo de vida, o que tira do ambiente um comportamento que o emulador não reproduz.
