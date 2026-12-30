# settings (front)

Configurações: navegação lateral e a página de cada cadastro auxiliar.

- **Spec:** `docs/specs/fase-1-configuracoes.md`; issue #102
- **Depende de:** `@crm/shared` (registro `VOCABULARIES`), `@crm/ui`, `src/listing`, `src/shell`

## Convenções locais

- O menu lateral (`settings-layout.tsx`) e a página (`vocabulary-page.tsx`) leem o registro de `@crm/shared`: cadastro novo não muda a tela. No mobile o menu vira um `Select`.
- A página é a `ListPage` da fundação; o estado da lista vive na URL. Escrita pelas mutations de `vocabulary-api.ts`, que invalidam a lista do cadastro. A recusa da API (409) vira `VocabularyRequestError`, mostrada no diálogo sem fechá-lo.
- `VocabularyField` (`vocabulary-field.tsx`) é o `VocabularyPicker` ligado à API da empresa ativa, pelo adaptador `vocabulary-source.ts` (`/options`; `ids` hidrata o valor gravado, `includeInactive` só no modo filtro; a prop `tradedInBags` pede só as culturas negociadas em saca, e hoje só a cultura de referência da ficha a usa). Contatos e fazendas o usam; nenhum módulo escreve a sua busca. Sem tela própria que o consuma ainda.
- O item "Configurações" do menu principal exige `configuracoes.gerenciar`.
- Cadastro manual não usa a `ListPage`: `manual-entries.tsx` mostra o `ReorderableList` (`@crm/ui`: arrastar, alça de teclado e botões de mover) com a lista inteira, sem busca nem filtro (reordenar exige a lista completa). A nova ordem aparece de imediato (otimista) e `PUT /order` a grava; a recusa volta à ordem do servidor.
- **Praça:** o diálogo mostra o campo extra "Municípios atendidos" (`MunicipalityPicker` múltiplo, valor em códigos IBGE, `resolveMunicipalityItems`) quando o registro marca `servedMunicipalities`; a lista ganha a coluna de contagem. Nome e municípios vão num `PATCH`/`POST` só.
- **Cultura:** o diálogo mostra a caixa "Negociada em saca" (marcada na cultura nova) quando o registro marca `tradedInBags` e, com ela marcada, o "Peso da saca" (kg, 60 na nova); a lista ganha a coluna, que mostra "Sim, 60 kg". Na edição, o `PATCH` só leva a marcação se a caixa mudou e o peso se ele mudou; desmarcar não apaga o peso. A recusa da trava do peso (409, reconhecida pela mensagem de `@crm/shared`) aparece no próprio campo, completada com o peso gravado. O campo do peso é estrito (`dotAsDecimal`): com texto ilegível, `onUnreadableChange` faz o resolver barrar o envio, porque o formulário ainda guarda o último número. O `form` do diálogo é `contents`, para o corpo rolar em tela baixa. Nos cadastros com campo extra (Cultura e Praça) a ação é "Editar"; nos demais, "Renomear". No nome repetido, o erro da Praça leva junto a orientação de UF. **Praça:** o `nameHint` do registro orienta a incluir a UF no nome (nomes se repetem entre estados; não há campo de UF).
- **Parâmetros** (`parameters-page.tsx`, `/settings/parameters`) e contexto de exibição (`display-context.ts`): `useTenantSettings` carrega os parâmetros uma vez por empresa (chave com o slug); `useDisplayContext`/`useAreaFormatter` os entregam à formatação de área de `@crm/shared`. Todo módulo que exibe área usa `useAreaFormatter`; nenhum formata hectare/alqueire por conta própria.
