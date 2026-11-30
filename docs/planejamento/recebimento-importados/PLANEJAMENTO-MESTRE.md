# Hugin Flow — Planejamento Mestre do Recebimento de Importados

**Versão:** 1.3  
**Data:** 28/11/2026  
**Status:** Pacote 4.3.2.2-D1 validado no DEV, sem correção aplicada. A leitura da caixa seguinte soma a quantidade física já classificada, inclusive o excedente não recebido, e recusa saldo comercial que ainda existe. Agrupamento, divergência, unidade e o recebimento convencional foram comprovados com rollback. PROD não foi alterado. D2 e 4.3.3 não foram iniciados.

Premissas permanentes: `empresa_id` da sessão em toda operação empresarial; nome genérico no motor compartilhado; adaptador de integração separado desse motor; view para consulta e RPC para gravação transacional.

---

## 1. Objetivo do módulo

Desenvolver um processo completo de recebimento de mercadorias importadas, desde a importação da ordem de compra até a entrada efetiva no estoque.

O problema operacional que o módulo deve resolver é específico:

Cada pedido de importação chega em uma ou mais caixas fechadas, contendo dezenas ou centenas de pequenos saquinhos com produtos misturados e etiquetas originais do fornecedor/importador.

O operador precisa:

1. Retirar um saquinho da caixa.
2. Identificar o produto.
3. Confirmar o SKU correspondente no Hugin Flow.
4. Imprimir imediatamente uma etiqueta com o código da Atlas.
5. Colar a etiqueta no próprio saquinho.
6. Continuar com o próximo produto.

Depois de terminar a leitura de todos os produtos, o operador confere as quantidades, valida divergências, define os destinos e efetiva a entrada no estoque.

**Objetivo central:** não obrigar o operador a terminar todas as leituras para depois procurar os produtos novamente e imprimir suas etiquetas.

A identificação e a reetiquetagem precisam acontecer individualmente, durante a própria conferência.

## 2. Princípios arquiteturais

### 2.1. Separação das etapas

O módulo deve distinguir quatro responsabilidades:

- Importação da ordem: trazer os dados do pedido para o Hugin.
- Conferência física: identificar e registrar os produtos encontrados.
- Revisão: apurar e validar divergências.
- Recebimento: movimentar os produtos autorizados para o estoque.

Não movimentar estoque durante a simples leitura.

### 2.2. Ordem aleatória de leitura

Os produtos chegam misturados.

A leitura não segue a sequência dos itens da ordem de importação.

O mesmo SKU pode aparecer diversas vezes, intercalado com outros SKUs.

Exemplo: uma ordem prevê dez unidades do SKU A, cinco do SKU B e três do SKU C. O operador poderá ler A, B, C, A, C, A, B etc.

O sistema acumula as quantidades por SKU e não encerra automaticamente a conferência quando as quantidades previstas forem atingidas.

### 2.3. Uma unidade física, uma etiqueta

Cada saquinho deve ser identificado individualmente.

Regra operacional:

**Uma leitura confirmada de um saquinho = uma unidade física conferida = uma etiqueta individual Atlas.**

Se houver 100 saquinhos, devem existir 100 registros de leitura e 100 etiquetas individuais.

Não agrupar várias leituras do mesmo SKU em uma única impressão.

### 2.4. Destino definido somente no fechamento

O operador não deve precisar escolher endereço de estoque durante a leitura.

O destino será escolhido depois do encerramento da conferência e da validação das divergências.

### 2.5. Reutilização da estrutura existente

Priorizar:

- `com_pedidos`
- `com_pedido_itens`
- `com_recebimentos`
- `com_recebimento_itens`
- `com_importado_leituras`
- `cad_skus`
- `cad_sku_depara`
- `cad_locais_estoque`
- `est_saldos`
- `est_movimentos`
- `est_entrada_lotes`

Reutilizar as RPCs e funções de estoque existentes sempre que compatível.

Não criar mecanismos paralelos de pedido, SKU, localização ou movimentação.

---

## 3. Importação das ordens de compra

Esta etapa antecede o recebimento físico.

O Hugin deverá permitir importar as ordens de importação por planilha Excel.

### 3.1. Modelo Atlas

A Atlas possui um modelo próprio de exportação Excel.

Arquivo de referência: `Importação - 2026-11-18T153915.583.xlsx`.

A planilha contém uma aba chamada `Export`.

Cabeçalhos reais:

| Coluna | Cabeçalho | Significado |
|---|---|---|
| A | Plant | Identificação da planta |
| B | External Shipment ID | Número da importação |
| C | Caixa | Identificação da caixa |
| D | 0MATERIAL | Código do produto na origem |
| E | 0MATERIAL___T | Descrição do produto |
| F | DeliveryQty | Quantidade prevista |
| G | 0STRGE_BIN | Localização/bin informado na origem |
| H | 0STOR_LOC | Campo de localização da origem, ainda sem regra de utilização definida |
| I | Delivery Number | Número do pedido atendido; não é relevante para o relatório de importação |

Regras confirmadas:

- `External Shipment ID` identifica a importação.
- A coluna D identifica o produto na origem.
- A coluna E contém a descrição.
- `DeliveryQty` representa a quantidade prevista.
- `0STRGE_BIN` contém a localização/bin de origem.
- `Delivery Number` não participa da identificação ou agrupamento do recebimento.
- `Plant` e `0STOR_LOC` devem ser preservados na leitura da planilha até que seu uso seja definido.

A coluna C, `Caixa`, é o identificador físico gravado em `com_caixas.codigo` pelo apêndice da importação Atlas (pacote 3.2). O pedido continua sendo o External Shipment ID. A pesquisa global (pacote 4.1) fica em `/cockpit/compras/pedidos/pesquisar-caixa`. O botão da listagem só navega para essa tela. A API `/api/compras/caixas/localizar` devolve o pedido e a caixa; o cliente abre `/cockpit/compras/pedidos/[id]/caixas/[caixaId]`. Não passa pela listagem de caixas do pedido.

A tela individual usa a conferência Atlas quando `com_config.planilha_pedido_modelo` da empresa autenticada é `atlas`. O código da caixa não escolhe a interface. A composição vem de `com_caixa_itens`. Quantidade nula aparece como “Não informada”.

O pacote 4.2 grava a leitura do item em `com_importado_leituras` com `caixa_id` e `requisicao_id`, sem recebimento, lote, movimento ou card. O código pesquisado no de-para ativo do fornecedor do pedido identifica o SKU. Código desconhecido pede a foto da etiqueta, usa o OCR já existente e, depois da quantidade, aprende o código bipado. A descrição do item do pedido, quando diverge da descrição oficial do SKU, pede confirmação. A etiqueta amarela é só um popup. O fechamento da caixa continua desligado. `com_fechar_recebimento_importado` recusa o fechamento convencional enquanto existirem conferências de caixa sem recebimento e sem movimento.

O pacote 4.2.1 tira a quantidade da tela principal e a confirma em popup. `0STRGE_BIN` passa a sugerir `cad_skus.local_padrao_id`: vazio usa BRANCO, local novo é cadastrado pelo fluxo de locais, e local diferente do já gravado espera decisão do operador. A etiqueta usa esse local, a quantidade confirmada, série fixa 1 e o código oficial. Não há backfill nem movimento de estoque.

O pacote 4.2.3.1 pesquisa o código bipado numa chamada: de-para ativo do fornecedor e, se não houver, código oficial ou de barras da empresa. A regressão em que o operador sem `skus.view` recebia código desconhecido foi corrigida: `com_identificar_codigo_caixa` executa como SECURITY DEFINER, exige a sessão e a permissão de conferência, e não consulta o código oficial quando o de-para do fornecedor já aponta um único SKU. Código conhecido fora da caixa não abre OCR. Código desconhecido abre identificação assistida: foto pela câmera traseira, envio de imagem, pesquisa manual só na caixa ou cancelamento sem gravação. O de-para novo só é gravado depois da confirmação da associação e da quantidade, e nunca substitui vínculo existente nem duplica código ou SKU do mesmo fornecedor. A auditoria de RLS e isolamento multi-tenant continua pendente antes do Pacote 4.3.

O código físico da caixa Atlas é o identificador da coluna Caixa, sem prefixo, sufixo, sequencial ou máscara acrescentados pelo sistema. A geração convencional `com_abrir_caixa` continua gerando `CX-` + sequencial e não foi alterada. A normalização atual de importação ainda remove todo caractere que não é letra ou dígito antes de gravar. Preservar hífen em identificador de caixa única (por exemplo `CX-123456` e `KM6QC-A`) exige alteração do parser já homologado. Essa alteração não foi feita neste pacote e aguarda autorização. Registros já gravados não são reescritos.

Dois códigos de cinco caracteres separados por hífen na mesma célula são duas caixas. `UPP58-` é uma. A composição prevista vai para `com_caixa_itens`. Se a linha cita mais de uma caixa, a quantidade prevista do vínculo fica nula: a planilha não distribui as unidades. A quantidade da linha continua só em `com_pedido_itens`.

Mapeamento preservado:

| Origem | Destino |
|---|---|
| External Shipment ID | `com_pedidos.numero` |
| 0MATERIAL | código externo do produto (`item` da linha; SKU ou de/para) |
| Caixa | `com_caixas.codigo` (normalizado). Na linha parseada permanece em `codigoFornecedor`. O SKU da linha entra em `com_caixa_itens` |
| DeliveryQty | `com_pedido_itens.quantidade`. Em `com_caixa_itens.quantidade` só quando a linha tem uma caixa; nulo quando há várias |

A gravação dessa composição é a RPC `com_registrar_composicao_caixas`. No pacote 3.4 (25/11/2026) a leitura de `com_caixa_itens` passou a qualificar `pedido_item_id`, corrigindo a ambiguidade que impedia gravar a composição. Isso está implementado no DEV. A migration é `20261125123000_com_registrar_composicao_caixas_qualificar.sql`.

### 3.2. Outros clientes

O modelo Atlas é exclusivo da Atlas.

Outros clientes não devem ser obrigados a utilizar esse formato.

A arquitetura terá:

- Adaptador específico Atlas.
- Modelo padrão Hugin para os demais clientes.

Os adaptadores devem converter os dados para uma estrutura canônica comum.

O módulo de recebimento não deve depender das colunas originais da planilha.

### 3.3. Identificação do SKU

O código da coluna `0MATERIAL` não deve ser presumido como código oficial do Hugin.

A identificação deve utilizar o mecanismo de de/para do fornecedor.

Quando não existir vínculo, o processo deverá permitir o aprendizado autorizado durante a conferência física, conforme as regras já implementadas.

### 3.4. Validações da importação

A importação deverá verificar:

- Formato e cabeçalhos.
- Número da importação.
- Caixa.
- Produtos e descrições.
- Quantidades.
- Fornecedor associado.
- Identificação dos SKUs.
- Duplicidade de importação.
- Reimportação idempotente.

Antes de efetivar, mostrar uma prévia com os dados que serão importados.

Não criar pedido incompleto ou parcialmente inconsistente.

---

## 4. Fluxo operacional completo

### Etapa 1 — Importar a ordem

O usuário seleciona o cliente/modelo de planilha, importa o Excel e visualiza a prévia.

O sistema cria ou atualiza o pedido de importação conforme a política de identificação e reimportação definida.

### Etapa 2 — Abrir a caixa

O operador localiza a importação e seleciona a caixa que será conferida.

A tela apresenta os produtos previstos e suas quantidades.

### Etapa 3 — Conferir e etiquetar individualmente

Para cada saquinho:

1. Capturar o código do fornecedor pelo scanner.
2. Normalizar o código.
3. Procurar correspondência no SKU, código de barras e de/para do fornecedor.
4. Se necessário, executar OCR.
5. Se necessário, apresentar escolha manual.
6. Mostrar o SKU identificado.
7. Solicitar aceite do operador quando houver identificação manual ou OCR.
8. Registrar a leitura individual.
9. Preparar a etiqueta Atlas.
10. Exibir o popup de impressão.
11. Liberar a próxima leitura após a conclusão do ciclo operacional.

A impressão física será integrada à Zebra QLn420 posteriormente, sem alterar o contrato da conferência.

### Etapa 4 — Terminar conferência

O operador declara explicitamente que terminou de examinar a caixa.

O sistema não deve concluir automaticamente.

### Etapa 5 — Apurar divergências

Comparar quantidades previstas e encontradas.

Identificar:

- Quantidade correta.
- Falta.
- Excesso no SKU previsto.
- SKU não previsto.
- SKU previsto não encontrado.

### Etapa 6 — Revisar e decidir

O operador analisa as ocorrências e registra as decisões permitidas.

Produtos excedentes ou não previstos não podem ser movimentados automaticamente como produtos autorizados pelo pedido.

### Etapa 7 — Definir destino

O operador escolhe:

**Alternativa A — Local temporário**

Um único local temporário para todos os SKUs aceitos daquela ordem.

Se houver mais de um local temporário ativo, a escolha é obrigatória.

**Alternativa B — Locais definitivos**

Cada SKU é direcionado ao seu endereço definitivo.

Quando não existir endereço, o operador pode escolher um local existente ou cadastrar um novo local imediatamente.

### Etapa 8 — Confirmar recebimento

Executar o fechamento transacional.

Somente quantidades aceitas e com destino definido podem gerar entrada no estoque.

Atualizar o pedido e registrar todos os vínculos necessários.

### Etapa 9 — Transferência posterior

Quando as mercadorias estiverem em locais temporários, poderão ser transferidas para os locais definitivos utilizando o fluxo existente de transferência.

A transferência não pode gerar uma segunda entrada de compra.

---

## 5. Impressão de etiquetas

A impressão faz parte do ciclo individual de leitura.

Não é uma etapa posterior de etiquetagem em lote.

### 5.1. Simulação inicial

Antes da homologação física da Zebra, utilizar um popup de impressão simulado.

O popup deve apresentar:

- Código oficial do SKU Atlas.
- Descrição.
- Código de barras correspondente.
- Identificação da etiqueta.
- Quantidade física representada: uma unidade.

O sistema deve deixar claro que a etiqueta está preparada, mas não impressa fisicamente.

### 5.2. Integração física

Equipamento previsto: Zebra QLn420.

Conexão física ainda precisa ser confirmada: Bluetooth ou Wi-Fi/rede, conforme o dispositivo que executará o Hugin.

Investigar a compatibilidade de comunicação, comandos de impressão e opções oficiais de integração Zebra.

### 5.3. Rastreabilidade

Cada etiqueta deve estar vinculada à leitura que a originou.

Prever:

- Estado da impressão.
- Falha de impressão.
- Reimpressão.
- Identificação da leitura original.
- Prevenção de duplicação da conferência.

Enviar um comando à impressora não equivale a comprovar que a etiqueta foi fisicamente impressa.

---

## 6. Locais de estoque

A classificação dos locais será feita na tabela existente `cad_locais_estoque`.

Nova classificação prevista:

- `temporario`
- `definitivo`

O campo atual `tipo` continuará representando o papel físico do local, como depósito, almoxarifado, loja ou outro.

Ambos os tipos serão locais reais de estoque, com saldo e movimentações.

BRANCO e TERCEIROS permanecem locais definitivos de sistema.

A transferência posterior deve utilizar `processarLoteTransferencia` ou o mecanismo equivalente existente.

Não utilizar o campo texto livre `local_temporario` como destino definitivo da nova operação.

---

## 7. Arquitetura de banco e movimentação

### Estruturas existentes

O projeto já possui:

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

### RPCs existentes

- `com_confirmar_leitura_importada`
- `com_fechar_recebimento_importado`
- `com_aprender_codigo_importado`
- `com_prever_etiquetas_importado`

Função de estoque:

- `est_registrar_movimento_atomico`

### Regras transacionais

O fechamento deve preservar atomicidade.

Falha em qualquer movimento obrigatório deve desfazer toda a operação.

A leitura já alocada não pode gerar um segundo movimento.

A transferência posterior deve movimentar saldo entre locais, sem duplicar a entrada de compra.

Não modificar a assinatura ou o contrato da função geral de movimentação sem justificativa e análise dos demais consumidores.

---

## 7.1. Regras operacionais confirmadas em 25/11/2026 (planejadas)

Estas regras ainda não foram implementadas. O pacote 3.4 só as documentou. A numeração 3.1–3.8 da seção 8 é o roteiro original e não coincide com os pacotes 3.2–3.4 já entregues no status (caixas, composição e correção da RPC).

### Importação Atlas

Uma ação do operador valida e importa. O que estiver válido entra. O relatório lista pedido, linha da planilha e motivo do que foi rejeitado ou importado em parte. Desempenho só é otimizado depois de medir o gargalo. Várias caixas na mesma linha, com quantidade não distribuída, não são erro.

A prévia obrigatória e a regra de não gravar pedido parcialmente inconsistente, descritas na seção 3.4, ficam substituídas por esta regra quando a importação for implementada.

### Pesquisa global de caixas

Somente o botão Pesquisar caixa na listagem de pedidos. Ele abre a tela de leitura do código de barras, identifica o pedido e abre a caixa. Não mostra a lista de todas as caixas do pedido. A navegação atual para a tela de caixas do pedido, com destaque, continua no ar até esse pacote.

### Conferência dos saquinhos

Leitura com foco automático. O código da etiqueta identifica o SKU e precisa existir na composição da caixa; caso contrário a leitura é rejeitada. O operador informa a quantidade do saquinho. Nada é gravado antes dessa confirmação. As quantidades somam por SKU e caixa. A etiqueta individual do SKU sai depois da confirmação: primeiro popup simulado, depois Zebra QLn420. O foco volta à leitura. Não se imprime etiqueta da caixa e não se digitam quantidades de todos os SKUs de uma vez. A composição prevista permanece consultável. Quantas etiquetas saem por saquinho ainda não foi decidido.

Isso substitui, na implementação futura, a regra de uma unidade e uma etiqueta por leitura descrita nas seções 2.3 e 4.

### Fechamento

Estoque somente ao fechar a caixa. Caixas do mesmo pedido podem ser recebidas separadamente. O pedido fecha sozinho quando as caixas terminarem e as quantidades estiverem conciliadas.

## 8. Plano de implementação

### Pacote 3.1 — Cadastro de locais

- Adicionar classificação temporário/definitivo.
- Atualizar formulário e listagem.
- Preservar regras dos locais de sistema.
- Preparar cadastro rápido.
- Criar migration e testes necessários.

### Pacote 3.2 — Importação de pedidos

- Adaptador Atlas.
- Modelo padrão Hugin.
- Prévia e validação.
- Identificação da importação e da caixa.
- Conversão para estrutura canônica.
- Reimportação idempotente.
- Persistência do pedido e itens.

### Pacote 3.4.1 — Pedido Atlas sem workflow de compras

Pedido importado pelo modelo Atlas nasce `aprovado`. A alçada da empresa não se aplica: a aprovação já ocorreu na origem. A importação não grava `com_pedido_aprovacoes`, não chama `espelharPedidoFunil` e deixa `card_aprovacao_id` e `card_recebimento_id` nulos.

O modelo padrão Hugin continua calculando alçada e espelhando o funil. `espelharPedidoFunil` não muda. Não há migration.

O recebimento de importados não lê esses cards. O fechamento (`fecharRecebimentoImportado`) ainda chama o espelhamento depois de confirmar a entrada. Isso não bloqueia a importação; fica fora deste pacote.

### Pacote 3.3 — Conferência unitária e etiquetas

- Leitura individual.
- Identificação e OCR.
- Aceite do operador.
- Registro de uma unidade física por leitura.
- Popup de impressão por saquinho.
- Preparação da integração Zebra.
- Reimpressão e controle de falha.

### Pacote 3.4 — Encerramento manual

- Botão Terminar conferência.
- Estado da conferência.
- Persistência e retomada.
- Bloqueio de novas leituras após encerramento, até eventual reabertura autorizada.

### Pacote 3.5 — Contadores, relatório e desempenho da importação (entregue no DEV)

A homologação mostrou 13 pedidos gravados classificados de novo como importados agora, com caixas e composições contadas como existentes. A causa era a janela de dez minutos em `gravadoAgora`, somada ao botão que voltava a permitir o mesmo arquivo. A correção está em `STATUS-DESENVOLVIMENTO.md` §7.5. Não houve migration. A planilha real não foi reexecutada aqui; a instrumentação fica no retorno `diagnostico`.

O escopo antigo deste número, divergências de conferência (faltas, excedentes, SKU não previsto), não foi implementado.

### Pacote 3.5a — Divergências e correções da conferência

- Faltas.
- Excedentes.
- SKUs não previstos.
- Cancelamento de leituras não movimentadas.
- Decisões e autorização do operador.
- Histórico de ocorrências.

### Pacote 3.6 — Destinação

- Local temporário único por ordem.
- Destino definitivo por SKU.
- Cadastro rápido de locais.
- Validação de empresa e permissões.

### Pacote 3.7 — Fechamento transacional

- Adaptar RPC de fechamento.
- Movimentar apenas quantidades autorizadas.
- Entrada em locais temporários e definitivos.
- Conversões de unidades.
- Lote ENT-.
- Atualização de pedido.
- Idempotência e rollback.
- Transferência posterior.

### Pacote 3.8 — Homologação operacional

Simular uma caixa real da Atlas:

- Importar a planilha.
- Abrir a ordem.
- Ler saquinhos misturados.
- Identificar SKUs.
- Fazer OCR quando necessário.
- Aceitar identificações.
- Emitir etiquetas simuladas ou reais.
- Terminar a conferência.
- Resolver divergências.
- Definir destinos.
- Fechar a ordem.
- Conferir estoque e Kardex.

A homologação física da Zebra deve ocorrer em paralelo ao Pacote 3.3, não apenas no final.

---

## 9. Critérios de conclusão do MVP

O MVP estará concluído quando o operador conseguir executar o processo completo sem intervenção técnica:

1. Importar uma ordem de importação.
2. Localizar a caixa.
3. Ler produtos misturados em qualquer sequência.
4. Identificar corretamente cada SKU.
5. Resolver códigos desconhecidos com OCR ou escolha manual.
6. Gerar uma etiqueta individual por saquinho.
7. Terminar explicitamente a conferência.
8. Apurar e validar divergências.
9. Corrigir leituras incorretas.
10. Escolher os locais de destino.
11. Cadastrar locais ausentes quando necessário.
12. Confirmar a entrada de estoque.
13. Consultar movimentos, lotes e saldos.
14. Transferir posteriormente mercadorias de locais temporários para definitivos.

O processo precisa manter rastreabilidade, segurança multi-tenant e integridade transacional.

---

## 10. Orientações permanentes ao Cursor

- Não reimplementar funcionalidades que já existem.
- Não criar estruturas paralelas sem necessidade comprovada.
- Não modificar o recebimento comum de compras ou NF-e sem necessidade.
- Não aplicar migrations em PROD sem autorização específica.
- Não alterar dados de produção durante testes.
- Não considerar o texto livre `local_temporario` equivalente a um local de estoque.
- Não movimentar estoque durante a leitura.
- Não encerrar a conferência automaticamente.
- Não agrupar etiquetas de saquinhos diferentes.
- Não imprimir antes de a leitura estar confirmada.
- Não duplicar leitura quando houver falha de impressão.
- Não permitir entrada de SKU excedente sem decisão registrada.
- Não confundir quantidade encontrada com quantidade autorizada para recebimento.
- Preservar as RPCs e mecanismos transacionais já homologados, adaptando-os somente quando necessário.

Trabalhar por pacotes incrementais. Ao concluir cada pacote, atualizar `STATUS-DESENVOLVIMENTO.md`.

O planejamento mestre deve orientar todas as implementações seguintes.
