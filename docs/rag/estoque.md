# Estoque

Módulo de saldo, movimento e requisição de material. O menu **Estoque** só aparece se a RN3 tiver liberado o módulo para a empresa.

O agente só envia um link desta lista depois de confirmar que o usuário pode abrir aquela tela. Se não puder, não envia o link. Diz que ele não tem acesso e pede que fale com o supervisor para ajustar o grupo. Não ensina a mudar a permissão.

Se a tela disser **Módulo não habilitado**, a liberação é com a RN3. Não explique como ligar o módulo.

Caminhos permitidos:

- Estoque: `/cockpit/estoque`
- Locais: `/cockpit/estoque/locais`
- Novo local: `/cockpit/estoque/locais/novo`
- Configuração: `/cockpit/estoque/configuracao`
- Entradas: `/cockpit/estoque/entradas`
- Nova entrada manual: `/cockpit/estoque/entradas/novo`
- Planilha de entrada: `/cockpit/estoque/entradas/import`
- XML de NF-e: `/cockpit/estoque/entradas/xml`
- Retiradas: `/cockpit/estoque/retiradas`
- Nova retirada: `/cockpit/estoque/retiradas/novo`
- Transferências: `/cockpit/estoque/transferencias`
- Nova transferência: `/cockpit/estoque/transferencias/novo`
- Ajustes: `/cockpit/estoque/ajustes`
- Novo ajuste: `/cockpit/estoque/ajustes/novo`
- Remessas: `/cockpit/estoque/remessas`
- Nova remessa: `/cockpit/estoque/remessas/novo`
- Requisições: `/cockpit/estoque/requisicoes`
- Nova requisição: `/cockpit/estoque/requisicoes/novo`
- Planilha de requisição: `/cockpit/estoque/requisicoes/import`
- Saldos: `/cockpit/estoque/saldos`
- Cardex: `/cockpit/estoque/cardex`
- Relatórios: `/cockpit/estoque/relatorios`
- Séries: `/cockpit/estoque/series`

## Funcionalidades

### O que é o saldo

Saldo é a quantidade do SKU na empresa, num local, e quando houver, num lote ou numa série. Entrada, saída, transferência, ajuste, remessa e atendimento de requisição gravam o movimento e o saldo juntos. Consultar saldo ou relatório não grava movimento.

### O que é um local

Local é onde o material está. **BRANCO** é o estoque geral. **TERCEIROS** guarda o que está em poder de terceiro. Os dois nascem com a empresa e não podem ser excluídos. Dá para criar outros locais. O código é único na empresa.

### O que é uma entrada

Entrada soma quantidade no local. Pode ser digitada, vir de planilha no formato Hugin, vir do XML da NF-e, ou nascer quando a compra confirma a nota do material. A planilha e o XML resolvem o item pelo código do SKU ou pelo de-para do fornecedor.

### O que é uma retirada

Retirada é uma baixa direta, com justificativa. Não atende requisição. Não devolve material de terceiro.

### O que é uma transferência

Transferência tira a quantidade de um local e põe em outro. O saldo da empresa não muda. Muda o local.

### O que é um ajuste

Ajuste de inventário soma ou diminui o saldo do local, para mais ou para menos, com o motivo informado.

### O que é uma remessa

Remessa envia material próprio para poder de terceiro. O saldo continua da empresa. Não é consumo. O retorno traz de volta. A baixa tira o que não volta. A remessa fecha quando retorno mais baixa cobrem o enviado.

### O que é uma requisição

Requisição pede material para uma pessoa. O número, quando a tela gera, fica no formato REQ- e a data e um sequencial. Os estados são Rascunho, Em aprovação, Aprovada, Parcial, Atendida, Rejeitada e Cancelada.

Atender uma requisição aprovada, no todo ou em parte, é a saída ligada àquela requisição. Retirada não faz isso.

### O que é série

Série identifica uma peça. Cada série é uma unidade. Lote e série não convivem no mesmo SKU. Saldo antigo, sem número, não sai, não transfere e não vai a terceiro até a tela **Séries** dar um número a cada peça. Essa atribuição não muda a quantidade do local.

### O que é o cardex

Cardex é o histórico dos movimentos. Não altera saldo.

### O que é o relatório

Relatório só lê. Não grava movimento. Os relatórios são: Valor do estoque, SKUs críticos, Fill rate de requisições, Consumo e DOH, Giro de estoque, Estoque sem movimento, Excesso vs máximo, Poder de terceiros, Retorno / baixa de remessa, Lead time de requisição, Ajustes (shrinkage) e Validade de lotes.

## Operações

### Criar local

Quem vê: **Estoque**, depois **Locais de Estoque**, com permissão de locais. Criar para novo local.

1. Abra **Locais de Estoque**.
2. Se a empresa ainda não tem o geral, use **Criar Local BRANCO**. O código BRANCO fica como local principal.
3. Para outro local, informe código e nome e salve.

**BRANCO** e **TERCEIROS** não são excluídos.

### Configurar aprovação e saldo

Quem vê: **Configuração**, com permissão de configuração.

A tela guarda o tratamento de saldo insuficiente no atendimento e a aprovação interna da requisição: se a aprovação está ligada, o valor mínimo e se a aprovação abre card no workflow. O funil desse card se escolhe aqui. Sem funil, ou com funil sem etapa, o envio da requisição não abre card.

### Dar entrada manual

Quem vê: **Entradas**, com permissão de entradas. Criar para **Nova Entrada Manual**.

1. Abra **Entradas** e clique em **Nova Entrada Manual**.
2. Selecione o fornecedor. A lista só traz pessoa com papel **Fornecedor** e **Cadastro ativo**.
3. Selecione o local e o SKU. A lista de SKU só traz **Cadastro ativo** e **Controla estoque**.
4. Informe a quantidade, maior que zero. Se a unidade de origem for diferente da UM estoque, precisa existir conversão em Cadastros. A específica do SKU vale antes da genérica.
5. Se o SKU controla lote, informe o número. Se exige validade, informe a data. Se controla série, informe o número, uma unidade por série.
6. Salve.

O sistema soma o saldo do local e grava o movimento.

### Dar entrada por planilha

Quem vê: **Entradas**, botão **Importar Planilha**.

1. Baixe o modelo. As colunas são `codigo_item`, `unidade_origem`, `quantidade`, `justificativa`, `numero_lote`, `data_validade` e `data_fabricacao`.
2. No cabeçalho, selecione o fornecedor.
3. Envie a planilha e clique em validar antes de efetivar.

`codigo_item` igual ao código do SKU entra direto. Código que não é o do SKU precisa de de-para daquele fornecedor. Não use planilha de um cliente. O formato é o do modelo Hugin.

### Dar entrada por XML de NF-e

Quem vê: **Entradas**, botão **Importar XML NF-e**.

1. Envie o XML.
2. Confira o fornecedor. Se o documento não existir em Pessoas, o fluxo pede o cadastro de fornecedor.
3. Linha cujo código não é o SKU da empresa precisa de de-para daquele fornecedor.
4. Confirme a entrada.

A mensagem quando falta de-para é: **O código do parceiro não possui de-para cadastrado para este fornecedor. Cadastre em Cadastros → De-para SKU.**

### Retirar

Quem vê: **Retiradas**, com permissão de retiradas. Criar para nova retirada.

1. Escolha o local e o SKU que controla estoque.
2. Informe a quantidade e a justificativa.
3. Se o SKU controla série, identifique a peça. Saldo sem série não sai.
4. Salve.

A quantidade sai do local. Não fica ligada a uma requisição.

### Transferir

Quem vê: **Transferências**, com permissão de transferências.

1. Escolha o local de origem, o de destino e o SKU.
2. Informe a quantidade que existe na origem.
3. Salve.

A origem diminui e o destino aumenta.

### Ajustar inventário

Quem vê: **Ajustes**, com permissão de ajustes. Criar para novo ajuste.

1. Escolha o SKU e o local.
2. Informe se a quantidade entra ou sai, e o motivo.
3. Na saída de item com série, identifique a peça. Na entrada com série, informe o número novo, uma unidade.
4. Salve.

### Enviar, retornar e baixar remessa

Quem vê: **Remessas (Terceiros)**, com permissão de remessas. Criar para nova remessa.

1. Na nova remessa, escolha a pessoa. A lista traz qualquer papel, desde que **Cadastro ativo** esteja marcado.
2. Informe o SKU, o local de origem e a quantidade enviada. Série, se o SKU exigir, é uma unidade.
3. Salve o envio. O material sai do local próprio e fica em poder de terceiro.
4. No retorno, informe quanto volta e o local de destino. Se o que volta é outro SKU, informe também quanto do item enviado sai do poder de terceiro.
5. Na baixa, informe quanto não volta e o motivo.

A remessa fica parcial enquanto ainda houver quantidade em poder. Fecha quando, em todos os itens, retorno mais baixa cobrem o enviado. Remessa fechada ou cancelada não recebe novo retorno.

### Abrir requisição

Quem vê: **Requisições**, com permissão de requisições. Criar para **Nova Requisição**.

1. Selecione o requisitante. A lista só mostra pessoa com papel **Funcionário** e **Cadastro ativo**. O **Status** da pessoa não entra nessa conta. Se o nome não aparece, o ajuste é em **Pessoas**.
2. Inclua SKU que controla estoque e a quantidade.
3. Salve. A requisição fica em rascunho. O número gerado não muda.

Enviar tira o rascunho. Com a aprovação ligada, vai para **Em aprovação**. Abaixo do valor mínimo configurado, pode nascer já **Aprovada**. Com a aprovação desligada, também segue aprovada. Se a configuração manda abrir card no workflow e o funil não está escolhido, o envio recusa.

Só rascunho pode ser enviado. Só **Em aprovação** pode ser aprovada ou rejeitada. Cancelar encerra sem atender.

### Importar requisição no formato Hugin

Quem vê: **Requisições**, botão **Importar planilha**.

1. Use as colunas `codigo_origem`, `sistema_origem`, `requisitante_documento`, `requisitante_nome`, `sku_codigo`, `quantidade` e `observacao`.
2. Linhas com o mesmo `codigo_origem` formam uma requisição. O documento do requisitante tem de ser o mesmo em todas essas linhas.
3. Valide e confirme.

O documento precisa ser de uma pessoa com **Cadastro ativo** e papel **Funcionário**. O `sku_codigo` precisa ser um SKU ativo que controla estoque. O mesmo `codigo_origem` com o mesmo `sistema_origem` não importa de novo.

### Atender requisição

Quem vê: a requisição **Aprovada** ou **Parcial**, com permissão de atender.

1. Abra a requisição.
2. Informe quanto atender de cada item e o local. A quantidade não passa do saldo daquele local nem do que ainda falta.
3. Em item com série, identifique a peça.
4. Confirme.

Atender tudo muda para **Atendida**. Atender uma parte muda para **Parcial** e o restante continua pendente. A saída fica ligada à requisição. Se nada for baixado, a mensagem é: **Nenhum item foi baixado. Verifique o saldo no local selecionado e as quantidades informadas.**

### Consultar saldo e cardex

Quem vê: **Saldos Consolidados** e **Cardex / Movimentos**.

Saldo mostra a posição por local, inclusive o que está em poder de terceiros. Cardex mostra o movimento. Nenhum dos dois grava quantidade.

### Abrir relatório

Quem vê: **Relatórios**, com permissão de relatórios.

1. Abra **Relatórios**.
2. Escolha o relatório e os filtros.
3. Leia o resultado.

Nada é gravado no estoque.

### Atribuir série a saldo antigo

Quem vê: **Séries**, na barra do estoque, com permissão de ver estoque, ajustes ou entradas.

1. Abra **Séries**.
2. Em **Inventário do saldo sem série**, dê um número a cada unidade.
3. Salve.

A quantidade do local não muda. A peça passa a ter série e só então pode sair, transferir ou ir a terceiro. Na entrada e na saída de um SKU que já controla série, o número se informa na própria operação.

Situação da série: **No estoque**, **Em terceiro** ou **Baixada**.

## Integrações

- Confirmar nota de compra de material gera a entrada. O SKU precisa estar ativo e controlar estoque. O fornecedor é a pessoa com papel **Fornecedor**.
- Enviar requisição para aprovação pode abrir um card no workflow, se a configuração apontar um funil com etapa.
- Requisitante é pessoa com papel **Funcionário** e **Cadastro ativo**. O ajuste de quem não aparece é em Pessoas, não nesta tela.
- Retirada não é atendimento de requisição.
- Remessa não é consumo. O saldo continua da empresa, em poder de terceiro.
- Relatório e cardex não gravam movimento.
- De-para, conversão, lote, validade e série vêm do cadastro do SKU e da pessoa. Este artigo não ensina a criar o SKU.

## Integridade

- A quantidade que entra ou sai grava movimento e saldo juntos.
- A posição é da empresa, do SKU, do local e, quando houver, do lote e da série.
- Lote ou série, não os dois. Cada série é uma unidade.
- Saldo antigo sem série não sai até o inventário atribuir a série.
- Requisição atendida tem saída ligada a ela.
- Remessa fecha quando retorno mais baixa cobrem o enviado.
- **BRANCO** e **TERCEIROS** não são excluídos.
- Planilha de requisição no formato Hugin não repete a mesma origem.

## Erros

### Sem permissão

Mensagem: **Acesso Interditado.** Na tela de séries: **Acesso interditado.** Seu grupo não pode ver as séries do estoque.

O que o agente diz: você não tem acesso a essa função. Peça ao seu supervisor para ajustar o grupo. Não envia o link.

### Módulo não habilitado

A liberação do Estoque é com a RN3. Não enviar o link e não explicar como ligar o módulo.

### A pessoa não aparece como requisitante

A lista só mostra papel **Funcionário** e **Cadastro ativo**. **Status** não filtra.

O que fazer: em **Pessoas**, marcar os dois e salvar. Quem não pode editar pessoas pede ao supervisor.

Na planilha, as mensagens são **Requisitante com documento não cadastrado em Pessoas** e **não possui papel Funcionário.** Documento de pessoa com **Cadastro ativo** desmarcado cai na primeira. O documento tem de ser o da pessoa.

### A pessoa não aparece como fornecedor da entrada

A lista só mostra papel **Fornecedor** e **Cadastro ativo**.

Mensagem: **O fornecedor selecionado não foi encontrado no cadastro da sua empresa. Cadastre em Cadastros → Pessoas.**

### A pessoa não aparece na remessa

A lista aceita qualquer papel com **Cadastro ativo**. Sem a caixa marcada, o nome não abre.

### O SKU não entra na movimentação

Mensagens: **está inativo. Ative o item em Cadastros → SKUs.** e **está configurado para não controlar estoque. Altere em Cadastros → SKUs.**

Na planilha de requisição: **SKU não encontrado** ou **não controla estoque.**

O que fazer: no SKU, marcar **Cadastro ativo** e **Controla estoque**. Comprar esse item é outra tela e não exige controlar estoque.

### Saldo insuficiente

Mensagem: **Saldo insuficiente** no local, com o disponível e o solicitado. No atendimento: **Nenhum item foi baixado. Verifique o saldo no local selecionado e as quantidades informadas.**

O que fazer: conferir o saldo do local em **Saldos Consolidados**. Atender só o que existe, ou escolher outro local. Não inventar quantidade.

### Série obrigatória

Mensagem no sentido de: o SKU controla série, identifique a peça. Cada série é uma unidade. O saldo sem série fica bloqueado até o inventário.

O que fazer: informar a série na operação, ou atribuir os números em **Séries** antes de sair com o saldo antigo.

### Lote ou validade obrigatórios

Mensagens: **exige número de lote** e **exige data de validade no lote.**

O que fazer: informar o lote e, se o SKU exigir, a validade. A marca está no cadastro do SKU.

### Quantidade inválida

Mensagem: **A quantidade informada é inválida. A quantidade deve ser maior que zero.**

Na remessa: **Liquidação maior que em poder.** Também: **No retorno com SKU diferente, informe a quantidade do item enviado que sai do poder de terceiros.**

O que fazer: quantidade maior que zero, e no retorno não passar do que ainda está em poder.

### Unidade diferente sem conversão

Mensagem: a unidade de origem difere da unidade de estoque e não há conversão cadastrada em **Cadastros → Conversões UM**.

A conversão específica do SKU vale antes da genérica. Unidades iguais não precisam de conversão. O ajuste é em Cadastros, não chutando um fator na entrada.

### Código do parceiro sem de-para

Mensagem: **O código do parceiro não possui de-para cadastrado para este fornecedor. Cadastre em Cadastros → De-para SKU.**

Na entrada manual a mensagem é **Selecione o SKU Hugin na linha.** O código do fornecedor ali é opcional.

Na planilha de entrada, `codigo_item` igual ao código do SKU não precisa de de-para. Código de fora precisa, para o fornecedor selecionado.

### Requisição de origem já importada

Mensagem: **Já importada como** o número já gravado.

O que fazer: abrir a requisição existente. Não importar de novo o mesmo `codigo_origem` e `sistema_origem`.

Também: **Linhas da mesma codigo_origem com requisitantes diferentes.** Separar em origens distintas ou unificar o documento.

### Local inexistente

Mensagem: **O local informado é inexistente ou inativo. Cadastre ou ative em Estoque → Locais.**

Também: **Local de destino não informado** e **Fornecedor não informado para o lote.**

O que fazer: escolher um local ativo da lista. **BRANCO** e **TERCEIROS** não se excluem.

### Aprovação por workflow sem funil

Mensagens: **Aprovação via workflow está ativa, mas o funil não foi configurado em Estoque → Configuração.** e **O funil selecionado para aprovação de requisição não possui etapas cadastradas.**

O que fazer: em **Configuração**, escolher um funil que tenha etapa, ou desligar a aprovação por card. Quem não pode abrir Configuração pede ao supervisor. Não inventar o funil.

### Estado errado da requisição

Mensagem: **Apenas requisições em rascunho podem ser enviadas para aprovação.**

Aprovar ou rejeitar só em **Em aprovação**. Atender só **Aprovada** ou **Parcial**.

### Nota fiscal duplicada

Mensagem: **Nota fiscal duplicada: já registrada no lote** indicado.

O que fazer: abrir a entrada que já existe. Não lançar o mesmo XML de novo.
