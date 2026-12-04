# Hugin Flow — Status do Desenvolvimento do Recebimento de Importados

**Última atualização:** 29/11/2026  
**Versão:** 1.15 — Pacote 4.3.2.2-D3/D4 auditado no DEV, sem encerramento. Segurança de sessão e RLS passou. O disparo do bloqueio Atlas com caixa de empresa não Atlas não foi executado. TypeScript do pacote falhou. PROD não foi alterado.

---

## 1. Situação geral

O módulo possui parte significativa da infraestrutura de recebimento implementada.

O fluxo simples de confirmação e fechamento já foi executado no Supabase DEV, utilizando a função real de movimentação de estoque.

Entretanto, ainda não está concluído para a operação real de doca.

### Situação resumida

| Área | Situação |
|---|---|
| Estrutura básica de recebimento | Implementada |
| RPC de confirmação | Implementada |
| RPC de fechamento atômico | Implementada |
| Identificação de SKU | Implementada |
| OCR | Implementado |
| Aprendizado de de/para | Implementado |
| Normalização de códigos | Implementada |
| Conversão de unidades | Implementada |
| Numeração ENT- por trigger | Implementada |
| Homologação básica de movimentação | Executada no DEV |
| Importação de ordens Atlas por Excel | Pendente de implementação/validação |
| Modelo padrão Hugin para outros clientes | Pendente de implementação/validação |
| Classificação de locais | Pendente |
| Leitura unitária com popup de impressão | Pendente |
| Integração física Zebra QLn420 | Pendente |
| Encerramento manual da conferência | Pendente |
| Tratamento completo de divergências | Pendente |
| Correção de leituras | Pendente |
| Destinação por ordem ou SKU | No DEV, por caixa: locais padrão ou local temporário |
| Fechamento adaptado ao novo fluxo | Pacote 4.3.2.1 no DEV. A sobra física não depende de como as leituras foram agrupadas. Sem quantidade recebível, a caixa encerra e o pedido não baixa. |
| Simulação completa de doca | Pendente |

---

## 2. Funcionalidades já implementadas

### 2.1. Recebimento transacional

Migration:

`supabase/migrations/20261117183000_com_recebimento_importado_atomico.sql`

Funções existentes:

- `com_confirmar_leitura_importada`
- `com_fechar_recebimento_importado`
- `com_aprender_codigo_importado`
- `com_prever_etiquetas_importado`
- `est_registrar_movimento_atomico`

A migration consolidada foi registrada nos históricos de DEV e PROD, com registros adicionais de aplicação segmentada.

Não reaplicar migrations já instaladas.

### 2.2. Identificação de produtos

Arquivos principais:

- `src/lib/compras/codigo-etiqueta.mjs`
- `src/lib/compras/codigo-etiqueta.ts`
- `src/lib/compras/codigo-etiqueta.test.mjs`
- `src/app/(app)/cockpit/compras/importados/[pedidoId]/ConferenciaImportado.tsx`
- `src/app/(app)/cockpit/compras/importados/[pedidoId]/page.tsx`
- `src/app/(app)/cockpit/compras/importados/actions.ts`

Comportamentos existentes:

- Identificação pelo SKU.
- Identificação por código de barras.
- Identificação pelo de/para do fornecedor.
- OCR com Tesseract.js.
- Escolha manual.
- Aprendizado autorizado do código.
- Normalização de códigos.
- Validação de ambiguidade.

### 2.3. Conversão de unidades

A estrutura existente é:

- `cad_sku_unidade_conversao`
- `cad_skus.unidade_compra`
- `cad_skus.unidade_estoque`

A RPC de fechamento já consulta o fator de conversão e utiliza a quantidade convertida no movimento de estoque.

### 2.4. Numeração de entrada

Trigger existente:

`est_entrada_lotes_atribuir_numero`

Gera números no formato:

`ENT-YYYYMMDD-NNNN`

A numeração nasce no INSERT, utiliza data de São Paulo e trava transacional por empresa/dia.

O recebimento comum também utiliza esse mecanismo.

### 2.5. Transferências

Função existente:

`processarLoteTransferencia`

Utiliza os mecanismos de transferência de estoque já existentes.

Essa estrutura deverá ser aproveitada para movimentar mercadorias dos locais temporários aos definitivos.

---

## 3. Homologação já realizada

Foi realizado um cenário integrado no Supabase DEV.

Projeto:

`vujqukqsfwmoezwyuoum`

Empresa utilizada: Monte Sinai Atacado.

SKU: `CERV-001`.

Unidade: UN.

Local: Almoxarifado Central.

Resultado:

- Confirmação da leitura realizada.
- Recebimento registrado.
- Leitura persistida.
- Lote ENT- gerado.
- Movimento real de entrada criado.
- Kardex atualizado.
- Pedido atualizado para recebido.
- Segunda chamada de fechamento idempotente.
- Nenhum movimento duplicado.

Saldo observado:

446 → 448 unidades.

Esse teste comprovou o caminho simples de recebimento.

Não comprova todos os cenários de divergência, OCR, impressão, locais temporários ou concorrência no ambiente real.

---

## 4. Diagnóstico da interface atual

Arquivo principal:

`src/app/(app)/cockpit/compras/importados/[pedidoId]/ConferenciaImportado.tsx`

Problemas identificados:

1. O operador informa local ou texto temporário durante a leitura.
2. A tela não apresenta adequadamente pedido, conferido e pendente.
3. Não existe histórico operacional completo das leituras.
4. Não é possível corrigir livremente leituras já confirmadas.
5. Não existe encerramento manual da conferência.
6. Não existe revisão completa de divergências.
7. Produtos fora do pedido são bloqueados.
8. Quantidades acima do saldo previsto são bloqueadas.
9. A impressão utiliza `window.print()`.
10. Não existe comunicação física com a Zebra QLn420.
11. O popup de impressão individual ainda não foi implementado.

Esse diagnóstico deve ser utilizado como referência para a evolução da interface.

---

## 5. Pendências de desenvolvimento

### PRIORIDADE 1 — Importação de pedidos

Antes da simulação da doca, precisamos garantir que as ordens estejam corretamente cadastradas.

Entregas:

- Importador Excel exclusivo Atlas.
- Modelo padrão Hugin para outros clientes.
- Prévia da importação.
- Identificação da importação e das caixas.
- Validação de SKUs e quantidades.
- Reimportação sem duplicação.
- Persistência em `com_pedidos` e `com_pedido_itens`.

O modelo Atlas está documentado em `PLANEJAMENTO-MESTRE.md`.

Ainda é necessário confirmar a política de agrupamento por `External Shipment ID` e `Caixa`.

### PRIORIDADE 2 — Locais temporários e definitivos

Adicionar classificação em `cad_locais_estoque`.

Atualizar:

- Migration.
- Actions.
- `LocalForm.tsx`.
- Listagem de locais.
- Cadastro rápido.

Não reutilizar o campo `tipo`.

### PRIORIDADE 3 — Leitura unitária e etiquetagem

Implementar:

- Ciclo individual por saquinho.
- Identificação e aceite.
- Persistência.
- Popup de impressão simulada.
- Uma etiqueta por leitura.
- Controle de falha e reimpressão.

Investigar a Zebra QLn420 em paralelo.

### PRIORIDADE 4 — Encerramento e divergências

Implementar:

- Botão Terminar conferência.
- Persistência do encerramento.
- Apuração final.
- Faltas.
- Excedentes.
- SKUs não previstos.
- Cancelamento de leituras não movimentadas.
- Decisão do operador.

### PRIORIDADE 5 — Destinação

Implementar:

- Local temporário único por ordem.
- Endereço definitivo por SKU.
- Seleção de locais existentes.
- Cadastro rápido.
- Validação de empresa e permissões.

### PRIORIDADE 6 — Fechamento

Adaptar `com_fechar_recebimento_importado` para o novo fluxo.

Preservar:

- Atomicidade.
- Conversão de unidades.
- Idempotência.
- Numeração ENT-.
- Saldo e Kardex.
- Atualização do pedido.
- Integridade dos movimentos.

### PRIORIDADE 7 — Homologação operacional

Simular uma caixa real da Atlas do início ao fim.

---

## 6. Arquivos e estruturas que devem ser reutilizados

### Interface

- `src/app/(app)/cockpit/compras/importados/actions.ts`
- `src/app/(app)/cockpit/compras/importados/[pedidoId]/page.tsx`
- `src/app/(app)/cockpit/compras/importados/[pedidoId]/ConferenciaImportado.tsx`
- `src/app/(app)/cockpit/estoque/locais/actions.ts`
- `src/app/(app)/cockpit/estoque/locais/LocalForm.tsx`

### Bibliotecas

- `src/lib/compras/codigo-etiqueta.mjs`
- `src/lib/compras/codigo-etiqueta.ts`
- `src/lib/estoque/processar-entrada.ts`
- `src/lib/estoque/operacoes-avancadas.ts`

### Banco

- `com_pedidos`
- `com_pedido_itens`
- `com_recebimentos`
- `com_recebimento_itens`
- `com_importado_leituras`
- `cad_skus`
- `cad_sku_depara`
- `cad_locais_estoque`
- `cad_sku_unidade_conversao`
- `est_entrada_lotes`
- `est_entrada_itens`
- `est_movimentos`
- `est_saldos`

A lista serve como ponto de partida. O Cursor deve conferir a estrutura atual antes de modificar qualquer objeto.

---

## 7. Regras para continuidade

Ao iniciar uma nova sessão:

1. Ler `PLANEJAMENTO-MESTRE.md`.
2. Ler `DECISOES-ARQUITETURAIS.md`.
3. Ler este arquivo.
4. Identificar o primeiro pacote pendente.
5. Não reabrir diagnósticos já concluídos sem uma nova evidência.
6. Implementar somente o pacote solicitado.
7. Atualizar este status ao concluir o pacote.

Não executar auditorias completas repetidas a cada pacote.

Não modificar DEV ou PROD sem autorização específica.

Não reaplicar migrations já instaladas.

Não iniciar o pacote seguinte sem registrar o resultado do anterior.

---

## 7.1. Pacote 3.2 — cadastro de caixas Atlas e pesquisa global

Concluído no código e no Supabase DEV (`vujqukqsfwmoezwyuoum`).

- A importação comercial de pedidos e itens não foi alterada.
- `complementarCaixasAtlas` continua o apêndice e grava em `com_caixas` via `com_registrar_caixas_fisicas`.
- Migration aplicada no DEV: histórico `com_registrar_caixas_fisicas` (versão `20261124213610`). Não aplicada em PROD.
- A listagem de pedidos tem o botão **Pesquisar caixa**, que abre a tela existente do pedido e destaca a caixa.
- Reimportação da planilha e bipagem real ficam com o operador. Este pacote não movimentou estoque.

## 7.2. Pacote 3.3 — composição das caixas e vínculo dos SKUs

Concluído no código e no Supabase DEV. A importação comercial (`parsePedidoAtlasLinhas`, laço de pedidos e itens) não foi alterada. Nenhum pedido foi reimportado por este pacote.

- `com_caixa_itens.quantidade` aceita nulo. Nulo é quantidade prevista desconhecida. O par `(empresa_id, caixa_id, pedido_item_id)` é único.
- Função `com_registrar_composicao_caixas` grava só vínculos ausentes e não sobrescreve caixa já usada em recebimento.
- Par Atlas `XXXXX-XXXXX` vira duas caixas. `UPP58-` continua uma. Célula ambígua não cria caixa.
- A pesquisa da caixa mostra a composição prevista da caixa destacada. Leituras individuais seguem fora deste pacote.
- Migration no DEV: `com_caixa_itens_qtd_prevista`. Não aplicada em PROD.
- A unicidade de `com_caixas.codigo` por empresa já existia (`com_caixas_empresa_codigo_uq`). Não foi preciso nova constraint de código.

## 7.3. Pacote 3.4 — correção da composição das caixas

Implementado no Supabase DEV (`vujqukqsfwmoezwyuoum`). Não aplicado em PROD. A importação comercial, o parser Atlas, a UX, o estoque e o recebimento convencional não foram alterados. Nenhum dado existente foi apagado.

### Causa raiz

A função `com_registrar_composicao_caixas` declara `pedido_item_id` no `RETURNS TABLE`. Esses nomes viram variáveis PL/pgSQL. A consulta que decide se o vínculo já existe lia `com_caixa_itens` com `pedido_item_id` sem alias. O PostgreSQL recusou a execução com `column reference "pedido_item_id" is ambiguous`. Pedidos, itens e caixas já tinham sido gravados; a composição não.

A reprodução no DEV, em transação com rollback, devolveu exatamente essa mensagem antes da correção.

### Correção

Migration nova `20261125123000_com_registrar_composicao_caixas_qualificar.sql`, aplicada no DEV como `com_registrar_composicao_caixas_qualificar` (versão registrada `20261125122945`). A migration anterior não foi editada.

A consulta passou a usar `ci.pedido_item_id`, `ci.quantidade`, `ci.empresa_id` e `ci.caixa_id`. As demais leituras SQL também ficaram com alias (`p`, `i`, `c`, `e`). Não foi usado `#variable_conflict`. Assinatura `(uuid, jsonb)`, `SECURITY DEFINER`, `search_path = public` e grants para `authenticated` e `service_role` permanecem. Quantidade nula continua significando distribuição desconhecida. Reprocessamento continua só inserindo vínculo ausente e não altera composição já gravada nem caixa com status diferente de `aberta` ou com `recebimento_id`.

### Testes

- Unitários `src/lib/compras/caixas-atlas.test.mjs`: 5 testes, 0 falhas. Cobrem o parser e o planejamento da composição; não exercitam a RPC.
- PostgreSQL DEV, uma transação com `ROLLBACK` (0 pedidos `P34-%` restantes):
  - uma caixa com quantidade 7: resultado `criada`, quantidade gravada `7.0000`;
  - duas caixas sem quantidade: duas linhas `criada` com quantidade nula;
  - reprocessamento: três resultados `reutilizada` e 3 linhas, sem duplicar;
  - composição já gravada com quantidade 2, chamada com 9: `conflito`, quantidade permanece `2.0000`;
  - usuário de outra empresa: `Pedido não encontrado` e 0 linhas na empresa B;
  - caixa com status `lida`: `conflito` e 0 linhas novas;
  - caixa de outro pedido: `conflito`;
  - 4 vínculos do pedido fecham com pedido, item e caixa da mesma empresa;
  - nenhuma execução devolveu ambiguidade de coluna.

### Decisões operacionais

As regras de importação em uma ação, pesquisa só por botão, conferência de saquinho com quantidade informada e fechamento por caixa foram registradas em `DECISOES-ARQUITETURAIS.md` e `PLANEJAMENTO-MESTRE.md`. Estão planejadas. Não foram implementadas neste pacote. A quantidade de etiquetas por saquinho continua sem definição.

## 7.4. Pacote 3.4.1 — pedido Atlas sem cards de workflow

Correção só na aplicação. Nenhuma migration. PROD não foi alterado. Nenhum pedido ou card existente foi apagado.

### Causa raiz

Em `importarPedidosPlanilha`, o status saía de `niveisExigidos` e, em seguida, `espelharPedidoFunil` rodava para todo pedido gravado. Com status `aprovado`, a RPC `com_espelhar_funil_pedido` cria o card de aprovação na etapa Aprovada e o card de recebimento na etapa A chegar, gravando `card_aprovacao_id` e `card_recebimento_id`.

Consulta somente leitura no Supabase DEV (`vujqukqsfwmoezwyuoum`): `com_pedidos` não tem trigger. Os cards não nascem no banco sozinhos.

### Correção

Quando `modelo === 'atlas'`, o pedido é inserido com status `aprovado` e `criador_usuario_id`. Não se grava aprovação interna. `espelharPedidoFunil` não é chamado, então os dois vínculos de card ficam nulos. Pedido, itens, caixas e composição seguem o caminho que já existia.

`hugin_padrao` continua usando a alçada e o espelhamento. `espelharPedidoFunil` não foi alterada.

O recebimento de importados não exige card. `fecharRecebimentoImportado` ainda chama o espelhamento depois do fechamento. Isso pode criar cards nesse momento. Ficou de fora deste pacote.

### Testes

`src/lib/compras/importacao-atlas-workflow.test.mjs` chama `importarPedidosPlanilha` com cliente falso. 5 testes, 0 falhas:

- Atlas com alçada que exigiria aprovação para o valor: status `aprovado`, sem `com_pedido_aprovacoes`, sem chamada de `espelharPedidoFunil`, cards nulos, item, caixa e composição gravados.
- Atlas com alçada desligada: status `aprovado` e cards nulos.
- Reimportação do mesmo embarque: pedido e itens não duplicam; caixa e composição voltam como vínculo já existente.
- Planilha padrão com alçada: status `aguardando_aprovacao` e uma chamada de espelhamento, que preenche os dois cards.
- Planilha padrão sem alçada: status `aprovado` e o espelhamento continua.

Homologação funcional no DEV, com planilha real e sessão autenticada, não foi executada. O teste não abre o browser nem grava no banco.

## 7.5. Pacote 3.5 — contadores, experiência, relatório e desempenho

Correção só na aplicação. Nenhuma migration, RPC ou índice novo. PROD não foi alterado.

### Causa da classificação incorreta

`montarImportacaoPlanilha` marcava como desta carga o pedido com `origem = planilha`, `criador_usuario_id` do usuário atual e `created_at` nos últimos dez minutos (`gravadoAgora`). `importarPedidosPlanilha` iniciava `criados` e `pedidosImportados` com essa lista, antes de inserir qualquer linha. Na reimportação feita dentro da janela, os 13 pedidos já gravados voltavam como “importados agora”. Caixas e composições continuavam saindo das RPCs como `vinculada` e `reutilizada`, então a tela dizia 13 pedidos novos e todas as caixas e vínculos como existentes.

A heurística foi removida. Existente é o número já gravado na empresa ou o conflito `com_pedidos_empresa_numero_uq`. Criado é só o insert desta execução cujo itens também gravaram. O resultado não depende do intervalo entre as execuções.

### Dois cliques

`onSubmit` chama `importarPedidosPlanilha` uma vez. Não há segunda chamada automática. A primeira execução já valida, grava pedido, itens, caixas e composição. Depois do retorno o botão voltava a “Importar pedidos” e ficava habilitado, o que permite uma nova submissão do mesmo arquivo. Um segundo clique muito rápido também podia passar, porque `disabled={loading}` só vale depois do render. O bloqueio agora é um ref síncrono, e o término bem-sucedido deixa o botão desabilitado em “Importação concluída”, com “Nova importação” explícita.

### Interface, cronômetro e relatório

Estados: inicial, importando (texto, spinner, cronômetro, arquivo travado), concluída, pendências cadastrais, incompleta com “Tentar novamente”. O cronômetro usa `performance.now()`. O intervalo só redesenha. A espera de SKU ou conversão fica fora do tempo de processamento. Resolvida a última pendência, a importação continua com o mesmo arquivo. O relatório lista pedidos, caixas, composição, avisos em âmbar e erros em vermelho, com detalhe expansível por pedido. Pedido sem caixa física identificada entra importado e com aviso. Quantidade desconhecida continua nula.

### Desempenho

A instrumentação devolve `diagnostico.etapas` com duração e chamadas por etapa. No teste com cliente falso, um pedido Atlas novo faz 1 chamada em `gravacao_pedidos` e 1 em `planejamento_composicao` (itens em lote). Configuração passou a uma leitura de `com_config`. SKU e de-para classificados na validação são reaproveitados; o laço do pedido e a composição não repetem essas leituras quando o mapa já existe.

A planilha real de homologação não foi reexecutada no DEV nesta entrega. Não há tempo de parede antes/depois dessa planilha. O que permanece por pedido, e não foi paralelizado, são as RPCs `com_registrar_caixas_fisicas` e `com_registrar_composicao_caixas`. Nova RPC não foi criada.

### Testes

`importacao-atlas-workflow.test.mjs`, `caixas-atlas.test.mjs`, `planilha-pedido.test.mjs` e `duracao-importacao.test.mjs`: 23 testes, 0 falhas. Cobrem aprovação Atlas sem cards, reimportação imediata e com data antiga, pedido sem caixa, falha de itens e o modelo padrão Hugin. A tela autenticada e a planilha real não foram abertas no browser.

Homologação visual e de desempenho deste pacote continua pendente. Será feita junto com o pacote 4.1.

## 7.6. Pacote 4.1 — pesquisa global e navegação direta

Somente aplicação. Nenhuma migration. PROD não foi alterado. Importação, parser Atlas, RPCs, fechamento, estoque e o pacote 3.5 não foram modificados.

### Rotas e componentes

- Botão da listagem: `PesquisarCaixa.tsx` virou link para `/cockpit/compras/pedidos/pesquisar-caixa`.
- Tela: `pesquisar-caixa/page.tsx` e `PesquisarCaixaForm.tsx`. Um campo, foco automático, Enter, botão Pesquisar, trava síncrona e foco de volta após erro.
- Localização reutilizada: `GET /api/compras/caixas/localizar`.
- Destino: `/cockpit/compras/pedidos/[id]/caixas/[caixaId]`.
- Interface Atlas: `ConferenciaCaixaAtlas.tsx`, escolhida por `interfaceConferenciaCaixa` em `src/lib/compras/conferencia-caixa-atlas.mjs`.
- Interface convencional: `LerCaixaForm.tsx`, inclusive para código `CX-######` em empresa com modelo Atlas.
- Listagem `CaixasPainel` permanece no caminho do pedido.

### Regras

A empresa vem da sessão. A caixa precisa existir, pertencer ao pedido da URL e à empresa. Itens de outra empresa ou de outro pedido não entram na composição. Caixa cancelada ou já recebida (`lida`) e pedido fora de conferência não iniciam conferência. A leitura de saquinhos e Finalizar caixa ficam desabilitados. A pesquisa não grava card, leitura nem movimento.

### Testes

`conferencia-caixa-atlas.test.mjs`: 6 testes, 0 falhas. Cobrem normalização de máscara, rota direta, separação Atlas/convencional, quantidade nula, bloqueio de caixa cancelada ou recebida e rejeição de caixa de outro pedido.

Não executado em ambiente real: browser autenticado, leitor de código, caixa de outra empresa no banco, usuário sem permissão, código ambíguo persistido e a suíte dos pacotes 3.3–3.5 além da regressão unitária abaixo.

## 7.7. Pacote 4.1.1 — modelo pela configuração e código físico

Somente aplicação da escolha de interface. Nenhuma migration. PROD não foi alterado. Parser Atlas, RPCs, registros existentes, fechamento, estoque, pacote 3.5 e pacote 4.2 não foram modificados.

### Como o modelo era identificado

`interfaceConferenciaCaixa` exigia `planilha_pedido_modelo = atlas` e ainda rejeitava código que casasse com `^CX-\d+$`. Caixa `CX-000012` em empresa Atlas abria `LerCaixaForm`.

### Como passou a ser identificado

A única fonte é `com_config.planilha_pedido_modelo` da empresa da sessão, já lida na página de detalhe junto com `recebimento_por_caixa`. Valor `atlas` abre `ConferenciaCaixaAtlas`. Qualquer outro valor abre a interface convencional. Permissões, addon, empresa, pedido, caixa e a trava de recebimento por caixa permanecem na página.

### Código físico

Havia alteração na importação. `normalizarCodigoCaixa` remove hífen, ponto, espaço e qualquer caractere fora de `A–Z` e `0–9`, e põe o restante em maiúsculas. Zeros à esquerda não são removidos. Não há prefixo nem sufixo acrescentado no caminho Atlas. A pesquisa global e `buscarCaixa` comparam o código já normalizado com `com_caixas.codigo`.

Exemplos do comportamento atual, ainda vigente: `VRQ46` e `KM6OC` permanecem; `UWG30-UWG31` vira duas caixas; `CX-123456` informado como uma caixa vira `CX123456`.

Preservar o hífen desse identificador único muda o parser e os testes homologados (`IMP-100` → `IMP100`). Diagnóstico registrado em Decisões arquiteturais. A alteração de parser, RPC ou banco aguarda autorização. Nenhum código já gravado foi reescrito.

### Conflito com recebimento convencional

Pedido ou caixa `CX-######` criado pela rotina `com_abrir_caixa` numa empresa cujo modelo agora é Atlas abre a conferência Atlas. Não foi criada heurística para manter a tela antiga.

### Testes

`conferencia-caixa-atlas.test.mjs` cobre modelo Atlas com código `CX-`, modelo padrão e códigos físicos de exemplo na escolha da interface. `caixas-atlas.test.mjs` continua cobrindo separação de par, zeros à esquerda e a normalização atual. Isolamento por `empresa_id` permanece nas queries da página e de `localizar`.

### Pendências

- Autorizar, ou não, a mudança do parser para gravar o identificador único com hífen e demais sinais.
- Homologação visual autenticada continua pendente desde o pacote 4.1.
- Pacote 4.2 implementado no DEV. O fechamento exclusivo da caixa continua no pacote 4.3.

## 7.8. Pacote 4.2 — conferência por caixa

Migration `20261125150000_com_conferencia_caixa_atlas` no DEV `vujqukqsfwmoezwyuoum`. Colunas `caixa_id` e `requisicao_id` em `com_importado_leituras`, índice parcial da caixa, índice único parcial da requisição, exceção na constraint de destino e RPC `com_confirmar_leitura_caixa_importada`. `com_fechar_recebimento_importado` passa a recusar pedido com conferência de caixa ainda sem recebimento e sem movimento. `com_confirmar_leitura_importada` não foi alterada. PROD não foi alterado. Não houve backfill.

A tela Atlas lê o item por teclado ou digitação, consulta o de-para ativo do fornecedor do pedido e recusa SKU de fora da caixa. Código ausente pede foto, reutiliza Tesseract e `resolverCodigosEtiqueta`, e só então aprende o código bipado. A quantidade não vem preenchida. O popup da etiqueta não grava outra leitura. Finalizar caixa continua desligado.

## 8. Próxima entrega prevista

Não iniciar automaticamente. Fora deste pacote: vínculo de leituras, baixa por caixa, locais, popup de impressão e Zebra.

**Pacote 3.1 — Cadastro de locais temporários e definitivos.**

Preparar a estrutura para o recebimento posterior, sem exigir endereço durante a leitura.

Em paralelo, preparar a integração de impressão simulada por leitura individual.

A importação de pedidos Atlas e o modelo padrão Hugin também precisam ser desenvolvidos antes da simulação completa da doca.

---

## 9. Critério de conclusão do projeto

O módulo somente será considerado concluído quando um operador conseguir:

- Importar uma ordem de importação.
- Localizar a caixa.
- Ler produtos em qualquer sequência.
- Identificar cada SKU.
- Resolver códigos desconhecidos.
- Etiquetar cada saquinho individualmente.
- Encerrar a conferência manualmente.
- Apurar e validar divergências.
- Corrigir leituras.
- Escolher destinos.
- Efetivar o recebimento.
- Consultar os movimentos.
- Transferir posteriormente os produtos dos locais temporários.

**O sucesso do projeto será medido pela capacidade de executar a operação física completa, e não apenas pela existência de código, RPCs ou testes automatizados.**

---

## 10. Pacote 4.2.1

A quantidade da conferência Atlas abre em popup depois da identificação do SKU. A sugestão segue OCR explícito, AI GS1 30/37, saldo pendente ou campo vazio. Enter confirma; Esc cancela sem gravar. A etiqueta amarela abre em seguida e devolve o foco à leitura.

`cad_skus.local_padrao_id` é sugestão operacional, da mesma empresa, sem movimento de estoque. A seção Armazenagem do SKU seleciona o local existente. Na importação Atlas, `0STRGE_BIN` vazio vira BRANCO. Local inexistente é oferecido para cadastro. Divergência ou vários locais do mesmo SKU exigem decisão antes de gravar. Pedidos já importados não são reprocessados nem sofrem backfill.

A etiqueta mostra o código do local padrão, ou BRANCO se o SKU não tiver local, série fixa 1, a quantidade da leitura e o código oficial do SKU.

Saldos: `est_saldos` detalha por local, lote e série; `est_vw_saldos_consolidados` soma por SKU e conta os locais. O kardex `est_movimentos` guarda `local_id` e `local_destino_id`. O motor de estoque não foi alterado. O local efetivo do recebimento fica para o pacote 4.3.

`cad_skus` não tem a trigger genérica de auditoria. A decisão de local entra nos avisos do relatório da importação. Não houve backfill dos SKUs já importados.

Testes automatizados cobrem a sugestão de quantidade e o plano de locais. A conferência na tela, a importação com planilha real e o recebimento convencional não foram reexecutados nesta entrega.

## 11. Pacote 4.2.2

Consulta em `com_vw_conferencia_caixa` (`security_invoker`) e gravação na RPC `com_confirmar_leitura_caixa_importada`, que recusa quantidade acima do saldo da caixa e do item do pedido. A quantidade prevista nula não vira zero. O retry da mesma requisição responde antes dessa validação.

A identificação não carrega o de-para inteiro. Código de outra caixa não abre OCR. Item com prevista conhecida e conferida maior ou igual à prevista mostra "Item já conferido integralmente". A etiqueta fecha no Enter ou Esc seguinte à abertura e ignora a repetição automática da tecla. A confirmação devolve os indicadores; a tela deixa de chamar `router.refresh()` e `revalidatePath()` a cada leitura.

Componentes compartilhados passaram a `ConferenciaCaixaImportada`, `conferencia-caixa-importada.mjs` e `local-padrao-sku.mjs`. O valor persistido `planilha_pedido_modelo = atlas` e os adaptadores de planilha e de caixas continuam com o nome do formato.

Migrations no DEV `vujqukqsfwmoezwyuoum`: `com_vw_conferencia_caixa` e `com_vw_conferencia_caixa_grants`. PROD não foi alterado. Nenhum índice novo: o plano usa `idx_cad_sku_depara_sku` e a execução filtrada ficou na casa de poucos milissegundos. A meta de 500 ms da ação no navegador não foi medida nesta sessão.

Prévia, sem gravação, da planilha `docs/Atlas/Importação - 2026-11-18T153915.583.xlsx` na empresa das caixas do DEV: 478 SKUs, 477 encontrados, 0 ausentes, 0 com local já preenchido, 476 com local existente a preencher, 1 com local `AA1A12` inexistente, 1 ambíguo (`0196155298`: `AG3C04` e `BRANCO`). A regularização não foi executada.

Teste SQL com rollback: quantidade acima do saldo da caixa recusada; a mesma requisição repetida permaneceu idempotente com quantidade conferida 1; nova requisição recusada; `com_importado_leituras` seguiu com 2 linhas. Usuário autenticado sem JWT e usuário de outra empresa viram 0 linhas na view; o usuário da empresa dona viu 574 linhas, o mesmo total de `com_caixa_itens`. Não houve sessão concorrente real nem conferência no navegador.

## 12. Pacote 4.2.3

A identificação do código bipado é uma chamada, `com_identificar_codigo_caixa`. Ela resolve o de-para ativo do fornecedor e o código oficial ou de barras na empresa da sessão. Só com um SKU único lê `com_vw_conferencia_caixa` filtrando empresa, pedido e caixa. Código conhecido fora da caixa, ambiguidade e divergência entre de-para e código oficial não voltam como desconhecido e não abrem OCR. A view não carrega esse conflito: um EXISTS global em cada linha da listagem regrediria o pacote 4.2.2. A view passa a expor, no final, `codigo_sku_normalizado`, `codigo_barras` e `codigo_barras_normalizado`, para o OCR usar o código de barras cadastrado. Item integralmente conferido continua bloqueado. Código oficial não cria de-para.

Depois do gate e da caixa aberta, a identificação faz uma chamada ao Supabase. Não há três RPCs por código, nem carga do de-para inteiro, nem cache.

Código desconhecido abre popup com o código original, foto, envio de imagem, identificação manual e cancelar. A captura usa `input type=file` com `capture=environment` e outro input sem `capture`. A imagem fica só na memória do navegador. O Tesseract carrega no primeiro OCR e o worker permanece na sessão. Imagem acima de 1600 px no maior lado é redimensionada no canvas. Sem correspondência, a pesquisa manual abre sem nova foto. A descrição extraída só preenche a pesquisa.

A pesquisa manual usa a composição já carregada da caixa. Itens integrais ficam de fora. Previsto nulo não vira zero. A seleção é conferida de novo na VIEW pelo `pedido_item_id` da caixa. Não há criação de SKU, alteração de composição nem de pedido.

O aprendizado continua em `com_aprender_codigo_importado`, chamado pela RPC transacional só depois da confirmação da associação e da gravação da quantidade. Associação existente não é substituída. Falha de unicidade (`cad_sku_depara_pessoa_codigo_uq` ou `cad_sku_depara_sku_pessoa_uq`) desfaz a leitura e devolve mensagem explícita. A origem vai para `com_importado_leituras.origem`, que já aceita `sku`, `alternativo`, `ocr` e `manual`. Não houve tabela nova de ocorrência. Divergência de descrição segue o popup já existente.

Estruturas de divergência reaproveitáveis, sem tabela nova neste pacote: comparação de descrição na tela; `com_importado_leituras.origem`; avisos do relatório de importação de local. A auditoria futura de RLS e isolamento multi-tenant permanece pendente antes do Pacote 4.3.

Migration aplicada no DEV `vujqukqsfwmoezwyuoum` como `com_identificacao_assistida_caixa`, versão registrada `20261125200802`, a partir de `supabase/migrations/20261125200000_com_identificacao_assistida_caixa.sql`. PROD não foi alterado: a mesma versão não existe em `schema_migrations` de produção. Nenhuma outra migration pendente foi aplicada.

Antes e depois, as constraints seguem iguais: `cad_sku_depara_pessoa_codigo_uq` = `UNIQUE (empresa_id, pessoa_id, codigo_parceiro)` e `cad_sku_depara_sku_pessoa_uq` = `UNIQUE (empresa_id, sku_id, pessoa_id)`. O hash das 237 políticas RLS permaneceu `1869614aac154c18212f570602620df2`. `hugin_normalizar_codigo_etiqueta` continua IMMUTABLE. `com_importado_skus_do_codigo` já reconhecia código oficial, código de barras e de-para. `com_aprender_codigo_importado` devolve o vínculo existente quando o código já aponta para o mesmo SKU e recusa substituição.

Testes PostgreSQL no DEV, numa transação com `ROLLBACK`, papel `authenticated` e JWT de administrador da empresa das caixas. Os 17 casos passaram: de-para existente (`origem=alternativo`, previsto nulo); código oficial sem de-para daquele código (`origem=sku`); código de barras oficial; confirmação do código oficial sem criar de-para; código de outra caixa; divergência de-para versus código oficial; aprendizado manual (`depara=criado`); OCR com o código de barras no array e código lido novo; segundo de-para do mesmo SKU e fornecedor recusado; código já associado a outro SKU recusado; leitura desfeita quando o aprendizado falha (0 leituras e 0 de-para do código novo); quantidade acima do saldo da caixa; quantidade acima do saldo do pedido; segunda chamada da mesma requisição com `idempotente=true` e uma linha; pedido, caixa e item de outra empresa recusados com "Pedido não encontrado"; chamada sem JWT recusada com "Sessão sem autenticação"; quantidade prevista NULL preservada na resposta e na linha.

Depois do `ROLLBACK`: 0 leituras com as requisições de teste, de-paras de exemplo intactos (`039211004001` e `220075991001`), código de barras do SKU de teste nulo de novo, quantidade da caixa de volta a 2. Nenhum recebimento, card ou movimento foi gerado: a RPC não grava essas tabelas e a transação foi desfeita.

Aprendizado manual e OCR usaram, só dentro da transação, a remoção do de-para já existente daqueles SKUs, porque no DEV todo item da caixa já tinha vínculo. O conflito oficial/de-para alterou temporariamente o `codigo_parceiro` de um vínculo e o rollback restaurou o valor. Não há caixa na segunda empresa usada no teste; o isolamento foi a sessão dessa empresa contra os ids da primeira.

`EXPLAIN ANALYZE` da busca oficial/barras: BitmapOr em `cad_skus_empresa_codigo_norm_idx` e `cad_skus_empresa_barras_norm_idx`, execução 0,069 ms (4 buffers). A busca de de-para normalizado fez Seq Scan em `cad_sku_depara` (1100 linhas filtradas, execução 7,346 ms). Esse predicado não tem índice de expressão; a medição anterior do pacote 4.2.2 era outra consulta, em `idx_cad_sku_depara_sku`. Estes tempos são só SQL, não a ação no navegador. A meta de 500 ms da tela não foi medida. Não houve OCR com imagem, navegador nem TC22. Pacote 4.3, regularização de locais e auditoria geral de RLS não foram iniciados.

## 13. Correção da identificação sem `skus.view`

Causa: `com_identificar_codigo_caixa` era SECURITY INVOKER e lia `cad_sku_depara` e `cad_skus` sob a política de `skus.view`. Com papel `authenticated`, JWT de operador da empresa das caixas, `compras_conferencia` create/edit e sem `skus.view`, a função devolvia `{"status":"desconhecido"}` para o de-para real `007060021901`. A tela só abre a captura da etiqueta nesse status.

Correção: a mesma função passou a SECURITY DEFINER, `search_path = pg_catalog`, com `auth.uid()` e `com_importado_exigir_acesso()`. O `empresa_id` vem da sessão. O de-para ativo do fornecedor é a primeira pesquisa. Havendo um único SKU, o código oficial não é consultado. Sem de-para, a pesquisa usa `cad_skus.codigo` e `cad_skus.codigo_barras`, com a normalização já existente. A composição é lida em `com_caixa_itens`, filtrada por empresa, pedido, caixa, item, SKU e fornecedor. A view de composição não mudou. RLS e as duas constraints de de-para não foram alteradas. Execução revogada de PUBLIC, anon e service_role; concedida a authenticated. O dono `postgres` permanece.

`identificarItemCaixa` devolve a mensagem da RPC quando ela é a exceção de negócio. Detalhe interno do PostgreSQL continua na mensagem genérica. Só `status = desconhecido` segue para a captura da etiqueta.

Teste no DEV `vujqukqsfwmoezwyuoum`, transação com ROLLBACK, papel `authenticated` e JWT real. Operador sem `skus.view`: `check_permission('skus','view') = false`, `count` de `cad_skus` e `cad_sku_depara` = 0, e a RPC identificou o de-para.

| Caso | Resultado |
| --- | --- |
| De-para existente | `unico`, origem `alternativo` |
| Código oficial sem de-para daquele código | `unico`, origem `sku` |
| Código de barras oficial | `unico`, origem `sku` |
| De-para com espaço e hífen | `unico`, origem `alternativo` |
| Código com zeros à esquerda | `unico`, origem `sku` |
| O mesmo código sem os zeros | `desconhecido` |
| De-para único com o código também no código de barras de outro SKU | `unico` do SKU do de-para, origem `alternativo` |
| Dois de-paras que normalizam igual | `ambiguo` |
| Código de outra caixa do pedido | `outra_caixa` |
| SKU do pedido com o vínculo da caixa removido na transação | `fora` |
| Código inexistente | `desconhecido` |
| Sem permissão de conferência | `Sem permissão para conferir recebimento.` |
| Addon Compras desligado na transação | `Addon Compras não está ativo nesta empresa.` |
| Papel authenticated sem `auth.uid()` | `Sessão sem autenticação.` |
| Papel anon | permissão de execução negada |
| Usuário de outra empresa, com conferência | `Pedido não encontrado.` |
| Leitura que completa a quantidade, só na transação | `integral` |

Constraints depois do teste: `cad_sku_depara_pessoa_codigo_uq` = `UNIQUE (empresa_id, pessoa_id, codigo_parceiro)` e `cad_sku_depara_sku_pessoa_uq` = `UNIQUE (empresa_id, sku_id, pessoa_id)`. A migration não contém `CREATE`, `ALTER` nem `DROP POLICY`. O schema public ficou com 232 políticas; o hash desta leitura é `2504e30f7de33cb2a2785bedbe20b2e4`. O hash de 237 políticas do pacote 4.2.3.1 não foi reconstituído: a contagem já era outra antes desta correção.

Desempenho, só SQL. Antes, o de-para real terminava em `desconhecido`. O plano do de-para continua Seq Scan, 1100 linhas filtradas, execução 7,043 ms. O plano oficial/barras continua BitmapOr nos índices `cad_skus_empresa_codigo_norm_idx` e `cad_skus_empresa_barras_norm_idx`, execução 0,067 ms, e não roda quando o de-para é único. A função inteira, no papel authenticated sem `skus.view`, levou 12,0 ms para o de-para `007060021901` e devolveu `unico`. A server action continua com uma chamada à RPC depois do gate e da caixa aberta; esse trecho não foi medido de novo no processo do Next. O navegador e o TC22 não foram executados.

Migrations no DEV: `com_identificar_codigo_caixa_definer` (`20261126182453`, registro vazio), `com_identificar_codigo_caixa_security_definer` (`20261126182523`, função) e `com_identificar_codigo_caixa_revoke_service` (`20261126182951`, revogação de service_role). Arquivo local: `supabase/migrations/20261126153000_com_identificar_codigo_caixa_definer.sql`. PROD não foi alterado. Nenhum recebimento, card ou movimento foi gerado. Pacote 4.3 não foi iniciado.

## Pacote 4.3.2.1

Arquivo local: `supabase/migrations/20261128193000_com_caixa_fechamento_consolidacao.sql`. No DEV a aplicação ficou registrada em partes: `com_caixa_fechamento_consolidacao_a` (`20261128192554`), `b1` (`20261128192633`), `b2` (`20261128192740`), `b3` (`20261128192746`) e `b4` (`20261128192751`). Não havia caixa `lida` nem linha em `com_caixa_efetivacoes`, então não houve backfill.

A assinatura antiga de prévia e efetivação foi removida. A nova exige `p_tentativa_id`. `com_caixa_plano_fechamento` é a conta compartilhada e não tem EXECUTE para authenticated. Colunas `quantidade_recebida` e `quantidade_excedente` em `com_importado_leituras`, obrigatórias juntas só em leitura de caixa já classificada. Modalidade `nenhum` em `com_caixa_efetivacoes` quando não há recebimento.

RLS segue habilitada nas tabelas do fluxo. `com_caixa_fechamentos`, `com_caixa_fechamento_itens` e `com_caixa_efetivacoes` têm só política de SELECT. A gravação continua nas RPCs SECURITY DEFINER, com `search_path = pg_catalog` e empresa da sessão. Políticas existentes não foram alteradas. Não houve teste com usuário real de conferência: `execute_sql` não abre sessão autenticada.

Não executados neste pacote: cenários funcionais de agrupamento, divergência, destino e pedido; falha no meio da movimentação; sessões concorrentes; navegador e coletor. A homologação operacional continua para o Pacote 4.3.4. O Pacote 4.3.3 não foi iniciado.

## Pacote 4.3.2.2

Correção de unidade na conferência de caixas Atlas. O arquivo não traz unidade; a quantidade prevista, a física e a recebível já são a unidade de estoque do SKU. `com_caixa_plano_fechamento` não consulta `cad_sku_unidade_conversao` e grava fator 1. A efetivação movimenta a quantidade recebida, com origem e destino iguais à unidade de estoque. A prévia mostra essa unidade. Migration local `20261128200000_com_caixa_atlas_unidade_estoque.sql`, aplicada no DEV como `com_caixa_atlas_unidade_estoque` (`20261128194202`). O motor de estoque, as migrations anteriores, as constraints de de-para e o PROD não foram alterados. Ainda sem caixa real para efetivar com rollback, sem navegador e sem coletor. O Pacote 4.3.3 não foi iniciado.

## Pacote 4.3.2.2-B

Assinatura da prévia e totais por unidade. Arquivos `20261128223000_com_caixa_assinatura_previa.sql`, `20261128224500_com_caixa_efetivar_destino_plano.sql` e `20261128225000_com_prever_fechamento_caixa_linhas.sql`, aplicados no DEV. A coluna `com_caixa_efetivacoes.assinatura_previa` nasceu nula; não havia efetivação anterior para preencher. A assinatura antiga da efetivação, sem esse argumento, foi removida. O painel confirma a prévia exibida, não a seleção corrente. PROD, motor de estoque, RLS, de-para, importador e recebimento convencional não foram alterados. O Pacote 4.3.3 não foi iniciado.

## Pacote 4.3.2.2-D1 — correção

Correção aplicada no DEV `vujqukqsfwmoezwyuoum` em 29/11/2026. A causa era o limite comercial de `com_confirmar_leitura_caixa_importada`, que somava `l.quantidade` de todas as leituras do item. Leitura classificada passa a entrar por `quantidade_recebida`; leitura ainda sem classificação continua pela quantidade física, porque `quantidade_recebida` fica nula. A soma física da própria caixa, os indicadores, a view e a identificação não mudaram.

Migration local `supabase/migrations/20261129120000_com_caixa_saldo_comercial_leitura.sql`. No DEV: `com_caixa_saldo_comercial_leitura` (`20261129145129`).

Fórmula do limite do pedido:

```sql
COALESCE(SUM(COALESCE(l.quantidade_recebida, l.quantidade)), 0)
```

mais os recebimentos do item que não têm leitura correspondente. A quantidade física gravada na leitura não muda.

Os oito cenários rodaram pelas RPCs com papel `authenticated` e terminaram em exceção, então a transação voltou. Depois disso: 0 pedidos `D1C-%`, 0 caixas, 0 leituras e 0 lotes dessas fixtures. O `nextval` do lote da entrada de teste não volta com o rollback; a linha do lote não permaneceu.

| Cenário | Resultado |
| --- | --- |
| A — caixa seguinte depois do excedente | PASS. Física 22, recebida 20, excedente 2, movimento 20, duas caixas `lida`, pedido `recebido`, 2 leituras e 2 recebimentos |
| B — recebida zero | PASS. Leitura de 3 com `quantidade_recebida` 0; a caixa seguinte aceitou 6 |
| C — pendentes | PASS. 8 pendentes reservam o saldo: 3 recusados pelo saldo do pedido e 2 aceitos. Física pendente 10, em 2 leituras |
| D — recebimentos | PASS. Avulso de 5 mais leitura classificada de 5: 11 recusados pelo saldo do pedido e 10 aceitos. Itens de recebimento 2, soma 10. Nenhuma leitura no recebimento avulso |
| E — destino temporário | PASS. Recebida 10, modalidade `temporario`, 0 movimentos. A leitura seguinte foi recusada pelo saldo do pedido |
| F — saldo esgotado | PASS. Sem a flag, recusa pelo saldo do pedido. Com a flag, o fechamento ficou `nenhum`, sem recebimento. Recebida e itens de recebimento permaneceram 10 |
| G — identificação e indicadores | PASS. Depois da caixa A: identificação da B com prevista 10 e conferida 0. Indicadores da A: física 12 em prevista 10. Indicadores da B: conferida 0 |
| H — idempotência | PASS. A segunda chamada da mesma requisição voltou `idempotente` e o pedido ficou com 2 leituras |

Direto, OCR e seleção manual caem na mesma soma, depois da resolução da origem. O teste executou o caminho do código oficial. OCR e seleção manual não foram repetidos. Navegador e coletor não foram executados. PROD, RLS, de-para, importador, motor de estoque e o recebimento convencional não foram alterados. D3, D4 e 4.3.3 não foram iniciados.

## Pacote 4.3.2.2-D2 — atomicidade e concorrência

Validação no DEV `vujqukqsfwmoezwyuoum`, em 29/11/2026. Papel `authenticated`. Sessões `87da7f9c-0e11-43ac-a34c-a5b2c76883c3` e `b680be45-506b-40de-8fa1-380db58ff1dd`, empresa Atlas `4bba8dd8-2a45-4ab8-815c-9f8357483c98`. Duas chamadas `execute_sql` em paralelo são dois backends. `lock_timeout` 12 s e `statement_timeout` 20 s. Nenhuma função de negócio foi alterada. Um trigger `AFTER INSERT` em `est_movimentos`, restrito a documento `D2ATOM%` ou `D2C%`, segurou a primeira entrada por 4–8 s ou falhou a segunda. O trigger e a função `_d2_atom_guard` foram removidos. Conferência: 0 triggers, 0 pedidos `D2%`, 0 caixas, 0 movimentos, 0 lotes e 0 saldos dos SKUs `0070600219` e `0070908533`. Esses saldos não existiam antes da fixture. D3, D4 e 4.3.3 não foram iniciados.

### Locks vigentes

| Função | Ordem |
| --- | --- |
| `com_confirmar_leitura_caixa_importada` | advisory `caixa-leitura` da requisição; leitura da requisição; pedido; caixa; advisory `pedido-item`; item da caixa; item do pedido |
| `com_solicitar_fechamento_caixa` | advisory `caixa-fechamento`; caixa |
| `com_decidir_fechamento_caixa` | fechamento; depois advisory `caixa-fechamento` |
| `com_anotar_divergencia_caixa` | fechamento, sem advisory |
| `com_registrar_produto_diferente_caixa` | fechamento, sem advisory |
| `com_registrar_composicao_caixas` | lê a caixa sem `FOR UPDATE` e insere item novo |
| `com_efetivar_fechamento_caixa` | advisory da requisição; advisory `caixa-fechamento`; efetivação; pedido; itens do pedido por `id`; SKUs por `id`; locais por `id`; `com_config`; caixa; leituras por `id`; fechamento; depois `est_registrar_movimento_atomico` |
| `com_fechar_recebimento_importado` | pedido; leituras sem alocação; sem advisory de caixa |
| `est_registrar_movimento_atomico` na entrada | `INSERT` em `est_saldos` com `ON CONFLICT DO UPDATE`, sem `SELECT FOR UPDATE` prévio |

Inversão: decisão e anotação travam o fechamento antes do advisory que a efetivação e a solicitação tomam primeiro. A leitura trava a caixa antes do item do pedido; a efetivação trava os itens antes da caixa. As duas passam pelo pedido antes disso, então esse par não forma ciclo enquanto o pedido for o primeiro row lock. A composição não entra nessa fila. Nenhum deadlock apareceu nos cenários executados.

### Resultados

| Cenário | Resultado |
| --- | --- |
| Atomicidade | PASS. Pedido `D2ATOM-001`, caixa `D2ATOM-CX1`, dois SKUs de 5 no local BRANCO. A primeira entrada segurou o backend 964159, xid 24730, em `PgSleep`, com `RowExclusiveLock` em `est_movimentos`, `est_saldos`, `est_entrada_lotes`, `com_recebimentos` e `com_importado_leituras` e três advisory exclusive. A segunda entrada levantou `P0001` `D2_INJECTED_AFTER_FIRST`. Depois: caixa `aberta`, pedido `aprovado`, fechamento `aprovada`, 0 efetivação, 0 recebimento, 0 movimento, 0 lote, 0 saldo, leituras sem classificação. A mesma assinatura `e65384c7…` fechou em seguida: 2 movimentos, 1 recebimento, pedido `recebido`, sem duplicata |
| C1 | PASS. Pid 964228 dormiu no fechamento; pid 964229 esperou advisory. Um fechamento, 1 recebimento, 1 movimento de 4. O segundo operador recebeu `P0001` `Este pedido não está em conferência.` |
| C2 | PASS. Pid 964232 esperou advisory enquanto 964233 fechava. Uma chamada `idempotente=false`, a outra `true`, o mesmo recebimento `c3277713-209b-40c4-9a8e-772334dc6cda` |
| C3 | PASS. Uma caixa recebeu 5 e o pedido ficou `recebido_parcial`. A outra esperou `transactionid` e recebeu `P0001` `A prévia mudou. Consulte a prévia de novo antes de confirmar.` Saldo comercial não passou de 5 |
| C4 | PASS nesta ordem. A leitura esperou `transactionid` durante o sono da efetivação e, ao seguir, recebeu `P0001` `Esta caixa não está aberta para conferência.` O fechamento usou a assinatura anterior e gravou 4. A leitura não ficou persistida. A ordem inversa, leitura ganhando a assinatura, não foi forçada |
| C5 | FAIL. A composição esperou o fechamento e, depois do commit, gravou `criada` para o segundo item. A caixa permaneceu `lida`, com 1 recebimento e 1 movimento. O item novo ficou na caixa sem recebimento. A função lê o status sem lock e só confere de novo se o item já existe |
| C6 | NÃO COMPROVADO. A aprovação ficou `aprovada` e a anotação recebeu `P0001` `Esta análise não está mais em aberto.` A observação permaneceu nula. O observador não viu espera; as duas chamadas podem ter corrido sem sobreposição |
| C7 | PASS nesta ordem. O fechamento convencional esperou `transactionid` da caixa. A caixa movimentou 4 do SKU A em `ENT-20261129-0007`. O convencional movimentou 3 do SKU B em `ENT-20261129-0008`. Um recebimento, sem segunda entrada do item da caixa e sem deadlock. A ordem inversa não foi forçada |
| C8 | PASS. Saldo do SKU B no BRANCO: 8 antes, 12 depois, as duas entradas de 2. Os dois backends estavam ativos. O instantâneo não mostrou lock negado |

Nenhum `40P01` nem `55P03`. Lacuna de numeração dos lotes `ENT-20261129-*` ficou no DEV por causa dos rollbacks e da limpeza; as linhas não permaneceram. PROD, RLS, importador, motor de estoque, constraints de de-para e migrations históricas não foram alterados. O FAIL de C5 foi corrigido na etapa seguinte.

## Pacote 4.3.2.2-D2 — correção de concorrência

Correção no DEV `vujqukqsfwmoezwyuoum`, em 29/11/2026. Papel `authenticated`, sessões `87da7f9c-0e11-43ac-a34c-a5b2c76883c3` e `b680be45-506b-40de-8fa1-380db58ff1dd`. Empresa resolvida por `com_config.planilha_pedido_modelo = atlas`. `lock_timeout` 15 s e `statement_timeout` 25 s. Duas chamadas `execute_sql` em paralelo. D3, D4 e 4.3.3 não foram iniciados.

Funções redefinidas: `com_registrar_composicao_caixas`, `com_decidir_fechamento_caixa`, `com_anotar_divergencia_caixa`, `com_registrar_produto_diferente_caixa`.

Ordem final, alinhada à efetivação: advisory `caixa-fechamento` por id de caixa; pedido; itens do pedido por `id`; caixas por `id`; só então o status. Decisão, anotação e produto diferente tomam o mesmo advisory antes da linha de `com_caixa_fechamentos`. A inclusão em caixa aberta chama `com_caixa_invalidar_fechamento_desatualizado`. Caixa encerrada devolve conflito e não grava item novo.

Migration local `supabase/migrations/20261129150000_com_caixa_locks_composicao_decisao.sql`. No DEV o registro ficou em três versões: `20261129153534` `com_caixa_locks_composicao_decisao`, `20261129153638` `com_caixa_locks_composicao_definicao` e `20261129153707` `com_caixa_locks_decisao_anotacao`. A primeira só registrou o nome; as definições estão nas duas seguintes e no arquivo local.

| Cenário | Resultado |
| --- | --- |
| C5 fechamento primeiro | PASS. Pids 966613 e 966614. A composição devolveu conflito `A caixa já entrou em recebimento. A composição não foi alterada.` Caixa `lida`, 1 item, 1 recebimento, 1 movimento |
| C5 composição primeiro | PASS. Pid 966621 segurou a inclusão. A efetivação da prévia antiga recebeu `P0001` `A tentativa informada não está aprovada.` Caixa `aberta`, 2 itens, fechamento `invalidada`, 0 recebimento, 0 movimento |
| C6 aprovação primeiro | PASS. A anotação recebeu `P0001` `Esta análise não está mais em aberto.` Status `aprovada`, observação nula |
| C6 anotação primeiro | PASS. Pids 966653 e 966654. Observação `nota primeiro`, status `aprovada`, uma análise |
| C4 leitura primeiro | PASS. Pid 967352 gravou a segunda leitura. A efetivação da prévia anterior recebeu `P0001` `A tentativa informada não está aprovada.` Caixa `aberta`, 2 leituras, fechamento `invalidada`, 0 movimento |
| C7 convencional primeiro | PASS. O convencional segurou o pedido e recebeu `P0001` `O pedido possui conferências por caixa pendentes.` A caixa, pid 967386, efetivou `ok`. O convencional seguinte movimentou só o item sem caixa: 4 do `0070600219` na caixa e 3 do `0070908533` fora dela, o mesmo documento `D2C7-001`, sem segunda entrada |

Nenhum `40P01` nem `55P03`. Isolamento pela empresa da sessão e pelo modelo Atlas já exigido na efetivação; a correção não introduziu UUID de empresa. Limpeza: 0 pedidos `D2C%`, 0 caixas, 0 movimentos, 0 lotes, 0 recebimentos e 0 saldos dos SKUs `0070600219` e `0070908533`. PROD, RLS, importador, motor de estoque, constraints de de-para e migrations históricas não foram alterados. Etapa D2 encerrada.

## Pacote 4.3.2.2-D3/D4 — auditoria

Auditoria diagnóstica no DEV `vujqukqsfwmoezwyuoum`, em 29/11/2026. Nenhuma migration foi reaplicada ou reparada. RLS, grants, funções, importador, motor de estoque, constraints de de-para e PROD não foram alterados. A transação de teste terminou em exceção; `com_config.planilha_pedido_modelo` da empresa Atlas permanece `atlas` e o grupo `cb98dd61-f864-4945-acb9-1db7b09517b2` permanece sem `compras_conferencia`. 4.3.3 não foi iniciado. D3 e D4 não foram encerrados.

| Item | Resultado |
| --- | --- |
| RLS e políticas das tabelas do fluxo | PASS. RLS ligada em `com_caixas`, `com_caixa_itens`, `com_caixa_fechamentos`, `com_caixa_fechamento_itens`, `com_caixa_efetivacoes`, `com_importado_leituras`, `com_pedidos`, `com_pedido_itens`, `com_recebimentos` e `com_config`. Fechamento, itens de fechamento e efetivações só têm política de SELECT. |
| Isolamento por `empresa_id` | PASS. Políticas filtram a empresa da sessão. As RPCs de conferência usam a empresa devolvida por `com_importado_exigir_acesso()`. A composição usa `current_user_empresa_id()` no pedido, na caixa e no insert. |
| View `com_vw_conferencia_caixa` | PASS. `security_invoker=true`. |
| `com_registrar_composicao_caixas` para `service_role` | PASS. EXECUTE para `authenticated` e `service_role`. A função não chama `com_importado_exigir_acesso()`; exige empresa da sessão e `compras_pedidos.create` ou superadmin. |
| Funções que chamam `com_importado_exigir_acesso()` | PASS. `anon` e `service_role` não executam `com_importado_exigir_acesso`, leitura, prévia, efetivação, identificação nem o fechamento convencional. `service_role` ainda executa solicitar, decidir, anotar, produto diferente e obter; essas funções recusam sessão sem `auth.uid()`. |
| Grant residual de `anon` na composição | PASS no bloqueio. `anon` ainda tem EXECUTE, porque o `REVOKE` local é `FROM public` e não retira o grant explícito anterior. A chamada devolve `Sessão sem empresa`. |
| Escrita direta em fechamento | PASS. INSERT em `com_caixa_fechamentos` recusado por RLS para o operador sem conferência e para o mesmo operador com só `compras_conferencia` view/create/edit. |
| Operador só com conferência | PASS. `8ccea876-fa0a-4e26-9b61-47ab2584d01e`, permissão aplicada só na transação. `com_importado_exigir_acesso()` devolveu a empresa Atlas. Prévia de caixa inexistente: `Caixa não encontrada.` |
| Sem permissão | PASS. O mesmo operador, sem a permissão: `Sem permissão para conferir recebimento.` |
| Outra empresa | PASS. Admin Atlas `87da7f9c-0e11-43ac-a34c-a5b2c76883c3` em pedido inexistente: `Pedido não encontrado.` Operador da empresa `hugin_padrao` `c24102ef-1668-4d1b-9e0e-11e7b8c30126` na caixa Atlas: `Caixa não encontrada.` |
| Empresa com modelo diferente de Atlas | NÃO EXECUTADO no disparo da mensagem. A empresa `415854c0-84a4-489f-a357-2cc0142b6b65` está `hugin_padrao`, com importados ligados e 0 caixas. Prévia, leitura e solicitação pararam em caixa ou pedido inexistente, antes do `RAISE` do modelo. O corpo instalado de `com_caixa_plano_fechamento` e de `com_confirmar_leitura_caixa_importada` exige `planilha_pedido_modelo = atlas` depois de achar a caixa ou o pedido. Solicitar, decidir, anotar, produto diferente, obter e identificar não consultam o modelo. |
| Sessão sem autenticação | PASS. Papel `authenticated` sem `auth.uid()`: `Sessão sem empresa.` Papel `anon` em `com_importado_exigir_acesso` e na leitura: permissão de execução negada. |
| Migrations locais e DEV | PASS. Uma sobrecarga por função. Os cortes remotos continuam os já registrados: consolidação `a`–`b4`, identificação em três versões e locks em `20261129153534`, `20261129153638` e `20261129153707`. Os arquivos locais correspondentes contêm a definição final. |
| Assinaturas das Server Actions | PASS. Leitura, prévia, efetivação, solicitar, decidir, anotar, produto diferente, obter e identificar usam os argumentos vigentes. |
| Testes unitários | PASS. 20 testes, 0 falhas, em `caixas-atlas.test.mjs` e `conferencia-caixa-importada.test.mjs`. |
| ESLint nos arquivos do fluxo | PASS com avisos. 0 erros. 5 avisos em `ConferenciaCaixaImportada.tsx`: duas variáveis sem uso, dois `useEffect` e um `<img>`. |
| TypeScript | FAIL. `tsc --noEmit` terminou com 63 erros, todos em compras. 55 em `ConferenciaCaixaImportada.tsx`, 2 em `conferencia-caixa-actions.ts`, 1 em `FechamentoCaixaPainel.tsx` e 3 em `compras/actions.ts`. O estreitamento da união de identificação não chega às propriedades usadas depois do `return`. |

Navegador e coletor não foram executados. D1 e D2 não foram repetidos.

## Pacote 4.3.2.2-D3/D4 — correção

Correção no DEV `vujqukqsfwmoezwyuoum`, em 29/11/2026. PROD, RLS, importador, motor de estoque, constraints de de-para e migrations históricas não foram alterados. 4.3.3 não foi iniciado.

A exigência `planilha_pedido_modelo = atlas` das RPCs exclusivas ficou em `com_caixa_exigir_modelo_atlas`. A chamada ocorre depois de a caixa, a análise ou a divergência existir na empresa da sessão. Caixa de outra empresa continua com o erro de inexistência. A leitura exige o modelo com e sem `p_excedente_fisico`. Prévia e efetivação continuam na validação já existente de `com_caixa_plano_fechamento`, também depois da caixa. `com_registrar_composicao_caixas` não recebeu a restrição Atlas. O único consumidor da composição é a server action autenticada de `compras/actions.ts`.

O helper nasceu `SECURITY INVOKER` na primeira migration e passou a `SECURITY DEFINER` na seguinte: como invocador, a RLS de `com_config` poderia esconder a linha da própria empresa Atlas. EXECUTE do helper foi revogado de `PUBLIC`, `anon`, `authenticated` e `service_role`.

Migrations locais: `supabase/migrations/20261129160000_com_caixa_atlas_rpcs_exclusivas.sql` e `supabase/migrations/20261129161000_com_caixa_exigir_modelo_atlas_definer.sql`. No DEV: `20261129161111` `com_caixa_atlas_rpcs_exclusivas` e `20261129161508` `com_caixa_exigir_modelo_atlas_definer`.

Funções redefinidas: `com_caixa_exigir_modelo_atlas`, `com_identificar_codigo_caixa`, `com_confirmar_leitura_caixa_importada`, `com_obter_fechamento_caixa`, `com_solicitar_fechamento_caixa`, `com_registrar_produto_diferente_caixa`, `com_anotar_divergencia_caixa`, `com_decidir_fechamento_caixa`. Grants revogados de `anon` e `service_role`, com EXECUTE só para `authenticated`: essas funções e também `com_prever_fechamento_caixa` e `com_efetivar_fechamento_caixa`. Composição: EXECUTE só para `authenticated`.

A transação de teste terminou em `D34_REPORT` e foi desfeita. Conferência posterior: 0 pedidos `D34-NA-001`, 0 caixas `D34NA1`, 0 fechamentos recentes na caixa Atlas usada, `compras_conferencia` do grupo `cb98dd61-f864-4945-acb9-1db7b09517b2` permanece nulo e o modelo da empresa Atlas permanece `atlas`.

| Cenário | Resultado |
| --- | --- |
| Empresa `hugin_padrao` com caixa, análise e divergência criadas na transação | PASS. Identificar, leitura sem flag, leitura com flag, solicitar, decidir, anotar, produto diferente e obter: `Esta conferência de caixa só está disponível quando o modelo de planilha da empresa é Atlas.` Prévia e efetivação: `Esta conferência de caixa só encerra quando o modelo de planilha da empresa é Atlas.` |
| Operador Atlas `8ccea876-fa0a-4e26-9b61-47ab2584d01e` sem conferência | PASS. `Sem permissão para conferir recebimento.` |
| O mesmo operador, com `compras_conferencia` view/create só na transação, na caixa aberta `bf525458-9961-41a8-b2b8-205e69cfcf5b` | PASS. Identificar e solicitar concluíram sem a recusa de modelo. A solicitação gravou análise apenas dentro da transação revertida. |
| Acesso cruzado | PASS. Operador da empresa padrão na caixa Atlas e admin Atlas na caixa da fixture: `Caixa não encontrada.` |
| `anon` e `service_role` | PASS. `permission denied` em solicitar, obter e composição. `has_function_privilege` falso para anon e service_role nas RPCs exclusivas, no helper e na composição. `authenticated` mantém composição, fechamento convencional e leitura convencional. |
| Recebimento convencional | PASS. `com_fechar_recebimento_importado` devolveu `Pedido não encontrado.` A composição autenticada devolveu `Pedido não encontrado`. A leitura convencional devolveu a exigência de local, sem recusa de modelo. |
| TypeScript | PASS. `tsc --noEmit` com 0 erros. A auditoria contou 63 erros e discriminou 61: 55 em `ConferenciaCaixaImportada.tsx`, 2 em `conferencia-caixa-actions.ts`, 1 em `FechamentoCaixaPainel.tsx` e 3 em `compras/actions.ts`. Os 2 restantes estavam em `assistido-actions.ts` e `ImportPedidosForm.tsx`. |
| ESLint | PASS com avisos. 0 erros. Os 5 avisos anteriores de `ConferenciaCaixaImportada.tsx` permanecem. |
| Testes unitários | PASS. 20 testes, 0 falhas, em `caixas-atlas.test.mjs` e `conferencia-caixa-importada.test.mjs`. |

D3 e D4 encerrados. Navegador e coletor não foram executados. D1 e D2 não foram repetidos.

## Pacote 4.3.2.2-D1 — validação anterior

Validação funcional no DEV `vujqukqsfwmoezwyuoum`, em 28/11/2026. Papel `authenticated`, JWT do administrador da empresa Atlas `4bba8dd8-2a45-4ab8-815c-9f8357483c98`. Cada cenário terminou com exceção depois do relatório, então a transação inteira voltou. Conferência posterior: nenhum pedido, caixa ou leitura com prefixo `D1`, e nenhum movimento com documento `D1`. Nenhuma função, migration, constraint, RLS, importador ou PROD foi alterado. D2, D3, D4 e 4.3.3 não foram iniciados.

Inconsistência comprovada, sem correção. `com_confirmar_leitura_caixa_importada` soma `l.quantidade` de todas as leituras do item, inclusive o excedente físico já classificado e não recebido. Pedido de 20 UN, caixa A e caixa B com 10 UN previstas. A caixa A registrou 12, foi aprovada e efetivada: recebida 10, excedente 2, movimento 10, caixa `lida`, pedido `recebido_parcial`. A leitura de 10 na caixa B, sem autorização de excedente, foi recusada com `A quantidade supera o saldo do item no pedido.` A conta usada foi 12 + 10 contra o pedido de 20. A caixa B não chegou a gerar leitura, recebimento ou movimento.

Proposta, não aplicada: no limite comercial da leitura, usar `quantidade_recebida` das leituras já classificadas e `quantidade` só das leituras ainda sem classificação. O trecho não recebido de uma caixa encerrada deixa de consumir o saldo das caixas seguintes. Leituras em aberto continuam reservando a quantidade física até o fechamento.

| Cenário | Resultado |
| --- | --- |
| Saldo físico da caixa A contra o comercial da caixa B | FAIL |
| Agrupamento A: uma leitura de 12 | PASS. Física 12, recebida 10, excedente 2, movimento 10, original 12. Antes do fechamento, 0 recebimentos e 0 movimentos |
| Agrupamento B: 8 e 4 | PASS nos totais. Física 12, recebida 10, excedente 2, movimento 10. Originais 8 e 4. A segunda leitura precisou da autorização de excedente |
| Agrupamento C: 8, 2 e 2 | PASS. Split 8/8/0, 2/2/0 e 2/0/2. A última leitura precisou da autorização |
| Excedente de 12 sem autorização | PASS. Recusa `A quantidade supera o saldo pendente desta caixa.` e 0 leituras |
| Falta parcial de 6 em 10 | PASS. Caixa permaneceu aberta na solicitação. Depois da efetivação: recebida 6, faltante 4, caixa `lida`, pedido `recebido_parcial` |
| Caixa vazia | PASS. Falta 10, modalidade `nenhum`, sem recebimento e sem movimento. Pedido permaneceu `aprovado` |
| Produto diferente | PASS. Falta e produto diferente na análise. Uma leitura, recebida 8, pedido `recebido_parcial` |
| Previsão nula | PASS. Solicitação aprovada sem divergência. Faltante nulo. Recebida 5, fator 1, unidade de estoque UN, pedido `recebido_parcial` |
| Rejeição | PASS. Status `rejeitada`, caixa aberta, pedido `aprovado`, 0 recebimentos. Efetivação recusada |
| Nova tentativa depois da rejeição | PASS. Novo id, histórico `rejeitada` e `aprovada`, recebida 6, caixa `lida`, pedido `recebido_parcial` |
| Conferência alterada depois da aprovação | PASS. Tentativa `invalidada`, efetivação recusada, caixa aberta, 0 recebimentos |
| Quantidade inteira não recebível | PASS no fechamento, com ressalva. Sem a flag, a leitura de 4 foi recusada pelo mesmo limite comercial. Com a flag, a prévia deu recebível 0, não recebida por saldo 4 e excedente físico 0. Efetivação sem recebimento. Movimento total permaneceu 10. Pedido `recebido` |
| Todas as caixas lidas com saldo comercial | PASS. Recebida 10 de 20, as duas caixas `lida`, pedido `recebido_parcial` |
| Unidade NULL | PASS. A coluna rejeita NULL |
| Unidade vazia | PASS. A coluna aceita vazio. Prévia sem bloqueio, fator 1, origem e destino UN, movimento 10 |
| Convencional com caixa pendente | PASS. Recusa e 0 recebimentos. Caixa aberta, pedido `aprovado` |
| Convencional depois de leitura classificada, com excedente 2 | PASS. Recebimento e movimento permaneceram 10. Pedido foi a `recebido` |
| Conversão convencional CX para UN, sem fator cadastrado | PASS. Fechamento recusado. 0 movimentos. A leitura convencional já havia gravado o recebimento comercial, como o fluxo atual faz antes do fechamento |
| Mesma unidade UN no convencional | PASS. Fator 1, origem UN, destino UN, quantidade 3 |

A empresa não tem linha em `cad_sku_unidade_conversao`. O importador grava `unidade || 'UN'` em `src/app/(app)/cockpit/compras/actions.ts`, então a planilha vazia vira UN antes do insert. O banco, sozinho, recusa NULL e aceita string vazia. Não houve teste de navegador nem coletor.

## Pacote 4.3.3

Consulta e relatório das divergências do recebimento por caixa. A lista fica em Relatórios de Compras, slug `divergencias-caixa`, e só aparece quando `com_config.planilha_pedido_modelo` é `atlas`. A exportação é a barra já usada nos outros relatórios. Os indicadores contam ocorrências e não somam quantidade.

A função `com_rpc_relatorio_divergencias_caixa` é `SECURITY INVOKER`. Lê o fechamento `aprovada` ligado em `com_caixa_efetivacoes.fechamento_id`. Tentativa `rejeitada` ou `invalidada` não entra. A sobra e a falta vêm de `com_caixa_fechamento_itens`. A quantidade física e a recebida vêm das leituras já classificadas. A parte de `quantidade_excedente` que supera a sobra gravada aparece como não recebida por saldo comercial. Quantidade prevista nula continua nula. O resumo não soma quantidades.

Migration local `supabase/migrations/20261129180000_com_relatorio_divergencias_caixa.sql`. No DEV `vujqukqsfwmoezwyuoum` a definição final está em `com_relatorio_divergencias_caixa_fn2`. O registro `com_relatorio_divergencias_caixa` só gravou o nome. PROD, RLS, importador, motor de estoque, constraints de de-para, conferência e fechamento não foram alterados. Nenhuma tabela ou coluna nova.

Validação no DEV em 29/11/2026, transação desfeita por exceção. Conferência posterior: 0 pedidos `D433-EMB`.

| Cenário | Resultado |
| --- | --- |
| Sobra física | PASS. Prevista 10, física 12, recebida 10, divergente 2. Sem linha de saldo |
| Falta | PASS. Prevista 10, física 6, recebida 6, divergente 4 |
| Produto diferente | PASS. Prevista nula, recebida nula, divergente 3 |
| Prevista desconhecida | PASS. A linha de saldo manteve prevista nula. Física 4, recebida 0, divergente 4 |
| Não recebida por saldo | PASS. A mesma caixa tem falta 6 e saldo comercial 4 |
| Caixa encerrada sem recebimento | PASS. Falta 10, recebida 0, modalidade `nenhum` |
| Tentativas anteriores | PASS. A sobra rejeitada e o produto da tentativa invalidada não apareceram. Ficou a falta 1 da tentativa efetivada |
| Filtros | PASS. Falta da caixa `FALTA` devolveu uma linha. SKU `LIDO-9` com fornecedor Atlas devolveu o produto diferente. Período em 2020 devolveu zero |
| Outro modelo | PASS. Empresa `hugin_padrao` recebeu a recusa do modelo Atlas |
| Grants | PASS. EXECUTE para `authenticated`. `anon` e `service_role` sem EXECUTE |
| TypeScript | PASS. `tsc --noEmit` com 0 erros |
| ESLint | PASS. 0 erros nos arquivos do relatório |
| Teste unitário | PASS. `format.test.mjs`, 1 teste |

O navegador não foi aberto. O Pacote 4.3.4 não foi iniciado.

## Pacote 4.3.3 — adequação à view

A consolidação saiu das CTEs da RPC e foi para `com_vw_relatorio_divergencias_caixa`, com `security_invoker = true`. A view só devolve a empresa de `current_empresa_id()`, exige `com_config.planilha_pedido_modelo = atlas` e `check_permission('compras_relatorios', 'view')`, e permanece sujeita ao RLS das tabelas. Data de fechamento é `timestamptz`. Quantidades são `numeric`. `SELECT` apenas para `authenticated`.

`com_rpc_relatorio_divergencias_caixa` continua no contrato da tela: filtros, indicadores, paginação e a data formatada na resposta. Ela lê somente a view. O `empresa_id` informado tem de ser o da sessão; a exceção de superadmin nessa comparação foi removida. O superadmin continua passando em `check_permission` pela regra já existente dessa função.

Migration local `supabase/migrations/20261130120000_com_vw_relatorio_divergencias_caixa.sql`, aplicada no DEV `vujqukqsfwmoezwyuoum`. O ajuste de grant (`SELECT` somente) também foi aplicado no DEV. PROD, RLS, conferência, fechamento, importador, motor de estoque, constraints de de-para e migrations históricas não foram alterados. Nenhuma tabela ou coluna nova. A tela de relatórios não mudou.

Validação no DEV em 30/11/2026. Fixture `D433V` na empresa Atlas, transação desfeita por exceção. Conferência posterior: 0 pedidos `D433V-001`, 0 caixas `D433V-CX`, 0 SKUs `D433V-SKU`.

| Cenário | Resultado |
| --- | --- |
| View contra a consolidação anterior | PASS. Falta 10/6/6/4, produto diferente nulo/3/nulo/3, sobra 10/14/10/2, saldo comercial 10/14/10/2. A sobra da tentativa rejeitada não entrou |
| Indicadores | PASS. Total 4, uma ocorrência de cada tipo. O resumo não soma quantidade |
| Filtro de falta e período em 2020 | PASS. A falta devolveu uma linha. O período devolveu zero |
| Usuário autorizado | PASS. O administrador Atlas leu a view |
| Sem permissão | PASS. A view devolveu 0 linhas. A RPC recusou com `sem permissão para relatórios de compras` |
| Outra empresa | PASS. A view não devolveu o pedido da fixture. A RPC com o id Atlas recusou `usuário fora do tenant` |
| Modelo não Atlas | PASS. A RPC da empresa `hugin_padrao` devolveu a recusa do modelo Atlas |
| Superadmin com empresa_id de outro tenant | PASS. Recusa `usuário fora do tenant` |
| TypeScript | PASS. `tsc --noEmit` com 0 erros |
| ESLint | PASS. 0 erros nos arquivos de relatórios de compras |

Não há teste unitário do relatório no repositório. O navegador não foi aberto. O Pacote 4.3.4 não foi iniciado.
