# Hugin Flow — Decisões Arquiteturais do Recebimento de Importados

**Versão:** 1.7  
**Data:** 28/11/2026

Pacote 4.3.2.2-B: a prévia devolve `assinatura_previa`, calculada no backend com SHA-256 sobre o plano ordenado. A efetivação exige essa assinatura e recusa o plano antigo quando o saldo, o destino, a unidade ou a conferência mudam. Não há tabela de prévias. `com_caixa_efetivacoes.assinatura` continua sendo a conferência física; `assinatura_previa` guarda a prévia confirmada e fica nula no histórico anterior. Totais incompatíveis não são somados.

Pacote 4.3.2.1: o encerramento físico da caixa não depende da conclusão comercial do pedido e não ocorre sozinho. A quantidade recebível respeita a física, a previsão da caixa quando conhecida e o saldo do item. O excedente fica na mesma leitura, sem segunda leitura e sem entrada no estoque. Aprovação de divergência não autoriza receber a sobra. Caixa sem quantidade recebível encerra com status `lida`, `recebimento_id` nulo e modalidade `nenhum`. Leitura excedente já classificada não é pendência do fechamento convencional. A efetivação só aceita a tentativa informada pelo operador.

Destino temporário da caixa: não foi criada coluna nova. `cad_locais_estoque` não tem classificação temporário/definitivo. A efetivação grava o `codigo` do local escolhido, único por empresa, em `com_importado_leituras.local_temporario` e deixa `local_id` nulo. Assim o recebimento comercial fica rastreável e o motor de saldo não recebe entrada. SKU com lote ou série obrigatórios interrompe só a quantidade que seria movimentada. A conferência não coleta esses dados e o fechamento não inventa número, validade ou série.  
**Status:** Decisões de negócio consolidadas. A identificação da caixa usa `com_identificar_codigo_caixa` em SECURITY DEFINER. O de-para ativo do fornecedor prevalece. O código oficial só é pesquisado se não houver de-para. Código desconhecido pede foto ou seleção manual antes de aprender o de-para.

## 0. Premissas permanentes

- Toda leitura e gravação empresarial usa o `empresa_id` da sessão autenticada. O identificador enviado pelo cliente não autoriza acesso.
- Tabelas, views, RPCs, componentes e bibliotecas compartilhados usam nome genérico. Nome de cliente fica no adaptador da integração e nos dados de homologação.
- O adaptador lê o formato da planilha. O motor compartilhado confere, valida saldo e grava.
- Consulta da conferência: `com_vw_conferencia_caixa`. Identificação do código bipado: `com_identificar_codigo_caixa`. Gravação transacional: `com_confirmar_leitura_caixa_importada`.
- A identificação não depende de `skus.view`. A função é SECURITY DEFINER, com `search_path = pg_catalog`, `auth.uid()` e `com_importado_exigir_acesso()`. O `empresa_id` sai só da sessão. A ordem é de-para ativo do fornecedor e, apenas se não houver, código oficial ou de barras. Um de-para único não é confrontado com o código oficial. A composição é validada em `com_caixa_itens`. As constraints `cad_sku_depara_pessoa_codigo_uq` e `cad_sku_depara_sku_pessoa_uq` permanecem.
- A auditoria de RLS e isolamento multi-tenant fica registrada como pendência antes do Pacote 4.3.



Qualquer mudança deve ser justificada tecnicamente e submetida à aprovação antes da implementação.

---

## 1. Importação de pedidos

### 1.1. Modelos por cliente

A Atlas terá um adaptador exclusivo para sua planilha.

Os demais clientes utilizarão o modelo padrão Hugin.

Não criar um formato único obrigatório que force todos os clientes a utilizar a estrutura Atlas.

Todos os adaptadores devem alimentar a mesma estrutura canônica de pedidos e itens.

### 1.2. Modelo Atlas

Aba: `Export`.

Cabeçalhos:

- `Plant`
- `External Shipment ID`
- `Caixa`
- `0MATERIAL`
- `0MATERIAL___T`
- `DeliveryQty`
- `0STRGE_BIN`
- `0STOR_LOC`
- `Delivery Number`

Regras:

- `External Shipment ID`: número da importação.
- `0MATERIAL`: código do produto na origem.
- `0MATERIAL___T`: descrição.
- `DeliveryQty`: quantidade prevista.
- `0STRGE_BIN`: localização/bin informada na origem. No pacote 4.2.1 é a sugestão de local padrão do SKU. Vazio significa BRANCO. Não sobrescreve um local padrão diferente sem decisão explícita do operador. Não movimenta estoque.
- `Delivery Number`: não utilizar na identificação do pedido de importação nem no agrupamento.
- `Plant` e `0STOR_LOC`: preservar até que seu uso seja definido.
- `Caixa`: identificador físico da caixa. Na leitura Atlas continua no campo transitório `codigoFornecedor` da linha (contrato homologado). O apêndice grava o código normalizado em `com_caixas.codigo`, vinculado ao pedido já criado. Não entra em `com_pedido_itens`.

### 1.2.1. Pacote 3.2 — caixas como apêndice

A criação de pedidos e itens da importação Atlas permanece a rotina homologada.

Depois dela, `complementarCaixasAtlas` localiza o pedido por empresa e External Shipment ID e chama `com_registrar_caixas_fisicas`.

A pesquisa global fica na listagem de pedidos (`Pesquisar caixa`). Ela normaliza o código com a mesma regra do cadastro, consulta `com_caixas` da empresa da sessão e abre a tela existente `compras/pedidos/[id]/caixas`, destacando a caixa. Não há segunda tela de gestão.

Normalização: maiúsculas, sem máscara (`KM6QC-A` → `KM6QCA`). Zeros à esquerda permanecem. Separadores inequívocos: `;`, `|`, `/` ou quebra de linha. Espaço não separa caixas.

Dois identificadores Atlas de cinco caracteres alfanuméricos separados por hífen são duas caixas (`UWG30-UWG31`). Máscara final de um identificador (`UPP58-`) continua uma caixa. Qualquer outro hífen permanece na máscara e não divide. Célula ambígua (três identificadores ou par incompleto) gera erro e não cria caixa.

### 1.2.2. Pacote 3.3 — composição em `com_caixa_itens`

Cada caixa do pedido recebe os SKUs previstos em `com_caixa_itens`, apontando para `com_pedido_itens`. Não há tabela paralela.

Linha com uma caixa: a quantidade da linha é a quantidade prevista daquela caixa. Linha com duas ou mais caixas: o mesmo item do pedido é vinculado a cada caixa com `quantidade` nula. Nulo significa distribuição física desconhecida. Zero não é usado. A quantidade total permanece em `com_pedido_itens`.

O par caixa + item do pedido é único por empresa. Reimportar reinsere só o que falta e não altera vínculo já gravado. Composição diferente em caixa já lida ou com recebimento gera conflito e mantém o registro.

A tela de caixas do pedido, ao destacar a caixa da pesquisa global, lista só a composição prevista daquela caixa e separa as leituras realizadas, que seguem vazias até a conferência individual.

Não presumir que `0MATERIAL` seja o SKU oficial do Hugin.

### 1.2.3. Pacote 3.4 — correção da RPC (implementado no DEV)

`com_registrar_composicao_caixas` falhava com `column reference "pedido_item_id" is ambiguous` porque a coluna de retorno tem o mesmo nome da coluna de `com_caixa_itens` e a leitura não usava alias.

A correção qualifica as colunas (`ci.pedido_item_id` e as demais leituras). Migration `20261125123000_com_registrar_composicao_caixas_qualificar.sql`, só no DEV. Contratos, idempotência e quantidade nula foram preservados. PROD não foi alterado.

### 1.2.4. Pacote 3.4.1 — Atlas aprovado na origem

Pedidos do layout Atlas entram com status `aprovado`, com `criador_usuario_id` de quem importou. Não há aprovador interno nem linha em `com_pedido_aprovacoes`. `card_aprovacao_id` e `card_recebimento_id` permanecem nulos porque `importarPedidosPlanilha` não chama `espelharPedidoFunil` quando `modelo === 'atlas'`.

A causa era o uso de `niveisExigidos` e a chamada incondicional de `espelharPedidoFunil` dentro de `importarPedidosPlanilha`. Não existe trigger em `com_pedidos` no DEV que crie card. A RPC `com_espelhar_funil_pedido` é quem grava os dois cards, e só roda se a aplicação a chamar.

O layout `hugin_padrao` segue a alçada e o funil. Conferência e fechamento de importados não consultam os cards. `fecharRecebimentoImportado` ainda espelha o funil ao terminar; essa chamada não foi alterada.

### 1.2.5. Pacote 3.5 — contadores e relatório da importação

Pedido criado é o registro inserido naquela execução, com itens gravados. Pedido existente é o número já encontrado em `com_pedidos` da empresa, ou o conflito de unicidade `com_pedidos_empresa_numero_uq`. Não se usa janela de `created_at`, origem ou criador para chamar um pedido antigo de importado agora.

Falha de itens deixa o pedido como parcial. Falha de pedido deixa o número como rejeitado. Caixa e composição seguem o `resultado` devolvido pela RPC, sem reclassificar. Quantidade nula continua distribuição desconhecida. Pedido cujas células de caixa não trazem código entra importado, com aviso, sem código de embarque fixo.

A tela mede o tempo com `performance.now()`, separa a espera de pendência cadastral e não reimporta o mesmo arquivo ao terminar. A importação padrão Hugin mantém alçada e funil. O pacote 3.5 continua aguardando homologação visual e de desempenho.

### 1.2.6. Pacote 4.1 — pesquisa global e detalhe da caixa

O botão Pesquisar caixa na listagem de pedidos só abre `/cockpit/compras/pedidos/pesquisar-caixa`. A localização continua em `GET /api/compras/caixas/localizar`: sessão, addon Compras, permissão `compras_pedidos` ou `compras_conferencia` (view), `empresa_id` da sessão e `normalizarCodigoCaixa`. Código ausente, duplicado na empresa ou de outra empresa não escolhe uma caixa.

Depois da localização o navegador vai para `/cockpit/compras/pedidos/[id]/caixas/[caixaId]`. A listagem administrativa `/caixas` permanece para quem entra pelo pedido.

A interface Atlas aparece somente quando `planilha_pedido_modelo` da empresa autenticada é `atlas`. O pacote 4.1.1 removeu a condição que tratava `CX-` seguido de dígitos como caixa convencional. Não se usa prefixo, sufixo, expressão regular sobre o código, nome da empresa nem UUID fixo. A tela convencional `LerCaixaForm` não foi adaptada para a Atlas. Empresa no modelo padrão continua nela, qualquer que seja o código.

Conflito documentado, sem heurística nova: caixa aberta antes pela rotina convencional (`com_abrir_caixa`) numa empresa que depois ficou com modelo Atlas passa a abrir a interface Atlas.

O código gravado para caixa Atlas deve ser o identificador físico da planilha. A leitura da célula mantém o texto bruto em `codigoFornecedor`. Em seguida `normalizarCodigoCaixa` converte para maiúsculas e remove tudo que não é `A–Z` ou `0–9` (hífen, ponto, espaço e demais sinais). Zeros à esquerda permanecem. O par de cinco caracteres `UWG30-UWG31` continua virando duas caixas `UWG30` e `UWG31`. Um identificador único `CX-123456` hoje é gravado como `CX123456`; `IMP-100` como `IMP100`; `KM6QC-A` como `KM6QCA`. A pesquisa compara com o mesmo texto já normalizado. Corrigir isso altera o parser homologado nos pacotes 3.2–3.4. Parser, RPC e banco não foram alterados no 4.1.1; a correção aguarda autorização. Códigos já gravados não são atualizados. A geração convencional de `CX-` + sequencial permanece.

A composição é a de `com_caixa_itens` da caixa, com item do mesmo pedido e da mesma empresa. Quantidade nula é “Não informada”. Leitura de saquinho, quantidade, OCR, impressão, fechamento, estoque e card não entram neste pacote. Caixa `cancelada` ou `lida`, ou pedido fora de `aprovado` / `recebido_parcial`, abre em consulta e não inicia conferência.

### 1.3. Reimportação

A importação deve ter uma política explícita de identificação e idempotência.

Não criar pedidos duplicados silenciosamente.

A chave definitiva de reimportação deve ser definida após verificar a estrutura existente de `com_pedidos`, o fornecedor e os identificadores da origem.

---

## 2. Identificação dos produtos

### 2.1. Identidade do produto

A identidade interna é o SKU cadastrado no Hugin Flow.

O código impresso pelo fornecedor pode ser diferente do código oficial do SKU.

O sistema não deve assumir que códigos externos são códigos internos.

### 2.2. Ordem de identificação

Priorizar:

1. Código oficial do SKU.
2. Código de barras cadastrado.
3. De/para do fornecedor do pedido.
4. OCR e escolha do operador.
5. Confirmação manual autorizada.

A identificação automática só pode ocorrer quando existir correspondência inequívoca.

Código desconhecido ou ambíguo não deve confirmar SKU incorreto.

### 2.3. Aprendizado do código

Quando o código externo ainda não estiver cadastrado:

- O operador poderá identificar o SKU correto.
- O sistema solicitará autorização/aceite para aprender o código.
- O vínculo será gravado em `cad_sku_depara`.
- O vínculo será específico do fornecedor do pedido.
- A relação é 1:1 por empresa e fornecedor. As constraints `cad_sku_depara_pessoa_codigo_uq` e `cad_sku_depara_sku_pessoa_uq` são invioláveis: não se removem, não se alteram e não se flexibilizam.
- O mesmo SKU e fornecedor não recebe um segundo código alternativo.
- O mesmo código alternativo não aponta para SKUs diferentes do mesmo fornecedor.
- Associação já gravada não é sobrescrita.
- Código oficial de outro SKU, de-para de outro SKU, conflito entre código oficial e de-para, e ambiguidade recusam a leitura. A identificação manual não contorna essas recusas.
- Código oficial do SKU escolhido não cria de-para.
- Código desconhecido só é aprendido com confirmação explícita do operador.
- Conflito de unicidade desfaz a leitura e o vínculo na mesma transação.
- O código será armazenado normalizado, sem caracteres de máscara. Zeros à esquerda permanecem.

A identificação futura deve utilizar o de/para aprendido.

Não substituir automaticamente um vínculo existente por outro SKU.

### 2.4. OCR

O OCR é uma alternativa quando o código de barras não identifica corretamente o produto.

O OCR fornece candidatos, não identidade definitiva.

O operador precisa confirmar o SKU antes de registrar a leitura.

Se houver vários números na foto, o sistema deve permitir selecionar o código correto.

A falha de OCR não pode impedir a continuidade: o operador poderá digitar o código e selecionar o produto manualmente.

---

## 3. Conferência física

### 3.1. Unidade de leitura

Cada saquinho é uma unidade física independente de conferência.

Uma leitura confirmada representa um saquinho.

A quantidade padrão da leitura é uma unidade física.

Não agrupar automaticamente leituras de saquinhos diferentes.

### 3.2. Ordem de leitura

Os SKUs podem aparecer em qualquer ordem.

Não exigir que o operador leia todas as unidades de um SKU antes de iniciar outro.

Acumular quantidades por SKU.

### 3.3. Encerramento

A conferência não pode ser encerrada automaticamente.

O operador precisa declarar explicitamente que terminou de examinar a caixa.

Atingir as quantidades previstas não significa que a caixa foi completamente conferida.

### 3.4. Persistência

As leituras devem permanecer disponíveis depois de atualizar a página ou retomar a operação.

Não depender apenas do estado local do navegador.

A conferência deve ter estados persistentes que permitam distinguir leitura em andamento, encerrada, revisada e recebida.

---

## 4. Etiquetagem

### 4.1. Regra obrigatória

Uma leitura confirmada de um saquinho deve gerar uma etiqueta individual Atlas.

Cem saquinhos significam cem etiquetas.

Não aguardar o fechamento da ordem para etiquetar.

Não imprimir etiquetas em lote para depois procurar os saquinhos correspondentes.

### 4.2. Momento da impressão

A sequência obrigatória é:

1. Identificar.
2. Confirmar SKU.
3. Persistir leitura.
4. Preparar e solicitar impressão.
5. Colar etiqueta.
6. Prosseguir para o próximo saquinho.

A impressão nunca deve anteceder a confirmação da leitura.

No pacote 4.2 a etiqueta é um popup amarelo em paisagem, com o código de barras do SKU oficial. Não há impressão do navegador nem integração com a Zebra. Não há número de série nem localização padrão por SKU no cadastro; os dois aparecem como não informados.

### 4.3. Simulação inicial

Antes da integração física, mostrar um popup com a etiqueta preparada.

O popup deve informar que a impressão está simulada e que não houve impressão física.

O operador deve visualizar o conteúdo que futuramente será enviado à Zebra.

### 4.4. Integração física

Equipamento previsto: Zebra QLn420.

Conexão ainda não definida: Bluetooth ou Wi-Fi/rede.

Não implementar um protocolo de comunicação definitivo antes de verificar o equipamento, o dispositivo cliente e a compatibilidade real.

### 4.5. Reimpressão

A impressão deve ter rastreabilidade própria.

Uma falha de impressão não pode gerar nova leitura ou nova entrada de estoque.

A reimpressão deve referenciar a leitura original.

O sistema deve diferenciar comando enviado de impressão fisicamente confirmada.

### 4.6. Conteúdo da etiqueta

A etiqueta deverá conter:

- Código oficial Atlas/Hugin do SKU.
- Descrição do produto.
- Código de barras correspondente ao código oficial.
- Identificação adicional de rastreio, caso necessária e aprovada.

O código de barras da etiqueta Atlas deve permitir identificar o SKU nas próximas operações.

O layout, dimensões e simbologia serão homologados com a impressora física.

---

## 5. Divergências

A quantidade encontrada não é automaticamente a quantidade autorizada para recebimento.

A conferência física deve registrar o que foi encontrado, mesmo quando houver divergência.

Tipos de ocorrência:

- Falta de quantidade.
- Excesso de quantidade.
- SKU não previsto.
- SKU previsto não encontrado.
- Identificação incorreta.

A revisão é realizada depois do encerramento manual das leituras.

O operador deverá registrar a decisão permitida para cada ocorrência.

Produtos excedentes ou não previstos não podem gerar movimentação automaticamente.

Não remover o bloqueio de quantidade excedente sem implementar o registro da ocorrência e a decisão de recebimento correspondente.

### Correção de leituras

Permitir cancelar qualquer leitura ainda não movimentada, não apenas a última.

O cancelamento deve:

- Verificar empresa e permissões.
- Verificar que não houve movimentação.
- Atualizar corretamente a quantidade conferida.
- Preservar histórico e auditoria.
- Evitar inconsistência em `com_recebimentos` e `com_recebimento_itens`.

---

## 6. Conversão de unidades

A tabela existente é `cad_sku_unidade_conversao`.

Regras:

- Origem: unidade de compra do pedido.
- Destino: unidade de estoque do SKU.
- Unidades iguais: fator 1.
- Unidades diferentes: procurar fator específico do SKU.
- Sem fator específico: procurar fator genérico.
- A regra específica não se multiplica pela genérica.
- Fator ausente, nulo, zero, negativo ou duplicado deve bloquear o fechamento.

Exemplo:

- FARDO para SKU A: 12 unidades.
- FARDO para SKU B: 6 unidades.
- LITRO para MILILITRO: 1.000.

A quantidade de compra e conferência deve permanecer rastreável na unidade de origem.

A movimentação deve utilizar a quantidade convertida.

Não inventar fatores de conversão.

---

## 7. Locais temporários e definitivos

Utilizar `cad_locais_estoque`.

Adicionar a classificação operacional:

- `temporario`
- `definitivo`

Não reutilizar o campo `tipo`, que representa o tipo físico do local.

Ambos os tipos são locais reais de estoque.

Ambos recebem saldo e geram movimentações.

BRANCO e TERCEIROS continuam como locais definitivos de sistema.

### Destino

A escolha ocorre somente após a conferência e revisão.

Alternativa A: um único local temporário selecionado para todos os SKUs aceitos da ordem.

Alternativa B: um local definitivo por SKU.

Quando não existir local definitivo, o operador poderá selecionar ou cadastrar um local imediatamente.

### Transferência

Utilizar o mecanismo existente de transferência entre locais.

A transferência do temporário para o definitivo não deve gerar nova entrada de compra.

---

## 8. Estoque e transações

`est_registrar_movimento_atomico` permanece como motor de movimentação.

`com_fechar_recebimento_importado` é responsável pelo fechamento atômico da ordem.

Não dividir o fechamento em múltiplas chamadas independentes de processamento.

Falha em qualquer movimentação obrigatória deve provocar rollback da transação inteira.

A idempotência deve impedir duplicação de movimentos.

Não alterar o contrato geral da função de movimento sem avaliar todos os consumidores.

Não movimentar estoque durante a leitura física.

---

## 9. Segurança e isolamento

Todas as operações devem respeitar:

- `auth.uid()`.
- Empresa da sessão.
- Usuário ativo.
- Permissões existentes.
- RLS.
- Ownership das funções SECURITY DEFINER.
- Grants específicos.

Nunca receber `empresa_id` ou `usuario_id` do cliente quando a função deve derivá-los da sessão.

Não expor funções internas ao `anon` ou a papéis não autorizados.

---

## 10. Regra de preservação

O recebimento comum de compras e a entrada direta de NF-e devem continuar funcionando.

Não alterar esses fluxos apenas para simplificar o recebimento de importados.

Reutilizar estruturas compartilhadas somente preservando os contratos existentes.

---

## 11. Condição para considerar concluído

O operador deve conseguir importar a ordem, identificar e reetiquetar individualmente os saquinhos, encerrar a conferência, resolver divergências, escolher destinos e efetivar a entrada sem intervenção técnica.

A experiência operacional é critério de conclusão, não apenas a existência de código, RPCs ou testes automatizados.

---

## 12. Decisões operacionais de 25/11/2026 (planejadas)

Confirmadas pelo responsável. Não fazem parte do pacote 3.4. A implementação fica para os pacotes seguintes. Onde divergirem das seções 1.2.1, 3 e 4, estas regras prevalecem na implementação futura. A quantidade de etiquetas impressas por saquinho ainda não foi definida e não deve ser implementada até essa confirmação.

### 12.1. Importação Atlas

- Validação e importação ocorrem na mesma ação do operador.
- Registros válidos são importados. Rejeitados e parcialmente importados aparecem em detalhe.
- O relatório consolidado identifica o pedido, a linha da planilha e o motivo.
- Gargalos de desempenho são medidos antes de qualquer otimização.
- Quantidade cuja distribuição entre caixas é desconhecida não é erro de importação.

### 12.2. Pesquisa global de caixas

- Na listagem de pedidos existe só o botão Pesquisar caixa, sem campo de leitura ao lado.
- O botão abre uma tela dedicada à leitura do código de barras.
- Depois da leitura, o sistema identifica o pedido e abre a caixa correspondente.
- Não há listagem intermediária de todas as caixas do pedido.

A tela atual, que abre `compras/pedidos/[id]/caixas` e destaca a caixa, está implementada e permanece até o pacote que aplicar esta regra.

### 12.3. Conferência dos saquinhos

- Campo de leitura com foco automático.
- O SKU é identificado pelo código da etiqueta do saquinho.
- O SKU precisa pertencer à composição da caixa selecionada. Leitura de SKU de fora da caixa é rejeitada.
- Depois da validação, o operador informa a quantidade do saquinho. O sistema não assume uma unidade.
- A conferência só é registrada depois da confirmação da quantidade.
- As quantidades confirmadas acumulam por SKU e caixa.
- A etiqueta individual do SKU é gerada depois dessa confirmação. A simulação inicial é um popup. A impressora prevista depois é a Zebra QLn420.
- O foco volta ao campo de leitura.
- Não há impressão da etiqueta da caixa.
- Não há campos de quantidade para todos os SKUs ao mesmo tempo.
- A composição prevista continua disponível para consulta sem atrapalhar a leitura.

### 12.4. Fechamento

- O estoque só se movimenta no fechamento da caixa.
- As caixas de um mesmo pedido podem ser recebidas de forma independente.
- O pedido fecha automaticamente quando as caixas estiverem concluídas e as quantidades conciliadas.
