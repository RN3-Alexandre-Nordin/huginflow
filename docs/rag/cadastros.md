# Cadastros

Módulo de pessoas, produtos, serviços e patrimônio. O menu **Cadastros** já vem liberado para a empresa.

O agente só envia um link desta lista depois de confirmar que o usuário pode abrir aquela tela. Se não puder, não envia o link. Diz que ele não tem acesso e pede que fale com o supervisor para ajustar o grupo. Não ensina a mudar a permissão.

Usuário de login não se cadastra aqui. Isso fica em Acesso.

Caminhos permitidos:

- Cadastros: `/cockpit/cadastros`
- Pessoas: `/cockpit/crm/leads`
- Nova pessoa: `/cockpit/crm/leads/novo`
- SKUs: `/cockpit/cadastros/skus`
- Novo SKU: `/cockpit/cadastros/skus/novo`
- Famílias de SKU: `/cockpit/cadastros/sku-familias`
- Nova família: `/cockpit/cadastros/sku-familias/novo`
- Conversões de UM: `/cockpit/cadastros/conversoes-um`
- Nova conversão: `/cockpit/cadastros/conversoes-um/novo`
- De-para SKU: `/cockpit/cadastros/sku-depara`
- De-para em lista: `/cockpit/cadastros/sku-depara/novo`
- Ativos: `/cockpit/cadastros/ativos`
- Novo ativo: `/cockpit/cadastros/ativos/novo`
- Serviços: `/cockpit/cadastros/servicos`
- Novo serviço: `/cockpit/cadastros/servicos/novo`

## Funcionalidades

### O que é uma pessoa

Pessoa é quem se relaciona com a empresa. Não é usuário de login. Uma pessoa pode ter vários papéis ao mesmo tempo.

- **Lead** é o papel inicial. Sozinho, não entra nas listas de estoque nem de compras.
- **Cliente** identifica quem compra da empresa.
- **Fornecedor** é de quem a empresa compra.
- **Funcionário** é quem pede material ou compra em nome da empresa.
- **Prestador** entra, junto com Fornecedor, no campo **Fornecedor padrão** do SKU.
- **Transportador**, **Parceiro** e **Contato** identificam a pessoa. Nenhuma lista de estoque ou compras exige esses papéis.

O campo **Status** (Ativo, Inativo ou Bloqueado) descreve o relacionamento. As listas dos outros módulos não leem esse campo. Elas leem a caixa **Cadastro ativo**.

### O que é um SKU

SKU é o item que a empresa compra, guarda e vende. O código é digitado e único na empresa.

Sem **Controla estoque**, o item pode entrar numa compra, mas não aparece nas movimentações de estoque. Com **Cadastro ativo** desmarcado, sai das listas de compra e de estoque.

Lote e série não convivem no mesmo item. Com série, cada número é uma unidade.

### O que é uma família de SKU

Família agrupa SKUs para achar e filtrar. Não cria saldo e não substitui o SKU. O código é digitado e único na empresa.

### Para que serve a conversão de unidade

**UM venda**, **UM compra** e **UM estoque** dizem em qual unidade cada operação fala. O padrão de cada uma é UN.

A conversão entra quando a quantidade chega numa unidade e o estoque precisa da outra. A regra é 1 origem = fator × destino. Exemplo: 1 CX = 6 UN. A conversão específica daquele SKU vale antes da genérica. Sem conversão, a entrada não faz essa conta.

### Para que serve o de-para

De-para liga o código que o cliente ou o fornecedor imprime ao SKU da empresa, para aquela pessoa. Serve na entrada por XML e na planilha de entrada quando o código não é o código Hugin. Se o código já é o do SKU, não precisa de de-para. A mesma pessoa não repete o mesmo código nem o mesmo SKU.

### O que é um ativo

Ativo é um bem da empresa, como máquina ou equipamento. Não é saldo de estoque e não entra na lista de itens da compra. O código é digitado e único na empresa. O centro de custo é um departamento cadastrado em Administração. O campo Fornecedor do ativo lista qualquer pessoa da empresa.

### O que é um serviço

Serviço é um trabalho que a empresa compra, em horas, dias ou outra unidade da lista. Não entra no estoque. O código nasce sozinho, no formato SRV- e um número da empresa, e não muda na edição. A tela só abre com o módulo de Compras liberado pela RN3.

## Operações

Salvar grava todas as abas, mesmo a que não está aberta.

### Incluir e editar pessoa

Quem vê: **Cadastros**, depois **Pessoas**, com permissão de pessoas. Criar para **Nova pessoa**.

1. Abra **Pessoas**.
2. Clique em **Nova pessoa**, ou abra uma pessoa da lista.
3. Na aba **Identidade**, informe o nome e marque os papéis. Escolha pessoa física ou jurídica. Deixe **Cadastro ativo** marcado para a pessoa aparecer nas outras listas.
4. Preencha **Contato**, **Endereço**, **Comercial**, **Fiscal** e **Financeiro** se precisar. PIX e banco ficam em Financeiro.
5. Salve.

Não gera código automático.

Para aparecer como requisitante na requisição de estoque, ou como solicitante na compra, marque **Funcionário** e **Cadastro ativo**. Para aparecer como fornecedor na compra ou na entrada de estoque, marque **Fornecedor** e **Cadastro ativo**. A remessa de estoque aceita qualquer papel, desde que **Cadastro ativo** esteja marcado.

### Incluir e editar SKU

Quem vê: **Cadastros**, depois **SKUs**, com permissão de SKUs. Criar para **Novo SKU**.

1. Abra **SKUs** e clique em **Novo SKU**, ou abra um SKU da lista.
2. Em **Identidade**, informe o nome e o código. A família é opcional.
3. Em **Unidades**, confirme UM venda, UM compra e UM estoque.
4. Em **Comercial**, informe preço de venda, preço de custo e moeda, se forem usados.
5. Em **Estoque**, marque **Controla estoque** quando o item for movimentado. Marque lote ou série, nunca os dois. Com lote, pode exigir validade.
6. **Fiscal** guarda tributos, se a empresa usar.
7. Salve.

### Incluir e editar família

Quem vê: **Famílias de SKU**, com permissão de SKUs. Criar para **Nova família**.

Informe código e nome e salve.

### Incluir e editar conversão de unidade

Quem vê: **Conversões UM**, com permissão de SKUs. Criar para **Nova conversão**.

1. Escolha **Genérica**, para todos os SKUs, ou **Específica** e selecione o SKU.
2. Informe origem, destino e fator. Origem e destino são diferentes. O fator é maior que zero.
3. Salve.

### Ligar o código do parceiro ao SKU

Quem vê: **De-para SKU**, com permissão de SKUs. Incluir para **Cadastro em lista**.

1. A pessoa e o SKU já precisam existir.
2. Em cada linha, selecione o SKU, selecione a pessoa e informe o código que essa pessoa usa. Linha vazia é ignorada.
3. Salve.

Para corrigir um de-para já salvo, abra o registro na lista.

### Incluir e editar ativo

Quem vê: **Ativos**, com permissão de ativos. Criar para **Novo ativo**.

1. Em **Identidade**, informe código e nome.
2. Em **Localização**, no **Centro de custo**, escolha um departamento da empresa.
3. Preencha aquisição, depreciação e situação se forem usados. A situação pode ser Disponível, Em uso, Em manutenção, Baixado ou Alienado.
4. Salve.

### Incluir e editar serviço

Quem vê: **Serviços**. Exige Compras liberado pela RN3 e permissão de serviços. Criar para **Novo serviço**.

1. O **Código** já vem preenchido e é somente leitura.
2. Informe o nome. A unidade padrão é HORAS. Há também DIA.
3. Salve.

Se já existir solicitação ou pedido com o serviço, a lista não oferece excluir: oferece desativar. Serviço inativo pode ser reativado. Enquanto inativo, não entra na lista da compra.

## Integrações

- Estoque lista requisitante com papel **Funcionário** e **Cadastro ativo**. Fornecedor da entrada: papel **Fornecedor** e **Cadastro ativo**. Remessa: qualquer papel com **Cadastro ativo**. Movimentação: SKU com **Cadastro ativo** e **Controla estoque**.
- Compra lista solicitante com **Funcionário** e **Cadastro ativo**, fornecedor com **Fornecedor** e **Cadastro ativo**, SKU com **Cadastro ativo** e serviço ativo. Comprar não exige **Controla estoque**.
- A entrada por XML e a planilha de entrada usam o de-para quando o código não é o do SKU. A entrada manual escolhe o SKU direto.
- A entrada recusa unidade diferente da UM estoque quando não há conversão.
- Lote, validade e série marcados no SKU passam a ser obrigatórios na movimentação.
- Ativo usa departamento de Administração como centro de custo.
- Pessoa daqui não cria login.

## Integridade

- Código de SKU, família e ativo é único na empresa. Código de serviço é gerado uma vez e não muda.
- **Status** da pessoa não filtra lista. A caixa **Cadastro ativo** filtra.
- De-para é um código de uma pessoa apontando para um SKU.
- Conversão: 1 origem = fator × destino. Específica vale antes da genérica.
- Centro de custo do ativo é um departamento da mesma empresa.
- Lote e série não ficam marcados juntos. Saldo de lote impede passar a série. Série já em estoque impede passar a lote.

## Erros

### Sem permissão

Mensagens: **Acesso Interditado**, **Sem permissão para pessoas**, **Sem permissão para criar SKUs**, **Sem permissão para famílias de SKU**, **Sem permissão para criar de-para**, **Sem permissão para criar ativos**, **Sem permissão para criar conversões**, ou **Acesso interditado** em serviços.

O que o agente diz: você não tem acesso a essa função. Peça ao seu supervisor para ajustar o grupo. Não envia o link.

### Exige addon Compras ativo e permissão de Serviços

Se for falta de permissão, pedir que fale com o supervisor e não enviar o link. Se Compras não está liberado, a liberação é com a RN3. Não explicar como ligar módulo.

### Já existe um SKU com este código nesta empresa

Também: **Já existe família com este código.** e **Já existe um ativo com este código nesta empresa.**

O que fazer: escolher outro código, ou editar o cadastro que já existe.

### Informe o código (SKU) / Informe o nome / Informe o código do bem / Informe o código

O que fazer: preencher o campo e salvar de novo.

### Lote e série não convivem no mesmo SKU

Também: **Este SKU tem saldo por lote. Série e lote não convivem no mesmo item.** e **Este SKU já tem série em estoque ou em terceiro.**

O que fazer: deixar só o controle que já tem saldo. Não marcar os dois.

### A pessoa não aparece na lista de requisitantes

A requisição de estoque e o solicitante da compra só abrem quem tem papel **Funcionário** e **Cadastro ativo**.

**Status** Inativo ou Bloqueado, sozinho, não tira o nome.

O que fazer: em **Pessoas**, marcar **Funcionário** e **Cadastro ativo**. Quem não pode editar pessoas pede ao supervisor.

### A pessoa não aparece como fornecedor

Compras e a entrada de estoque só abrem papel **Fornecedor** com **Cadastro ativo**.

O que fazer: marcar **Fornecedor** e **Cadastro ativo**.

### A pessoa não aparece na remessa

A remessa aceita qualquer papel. Só esconde quem está com **Cadastro ativo** desmarcado.

### O SKU não aparece na compra

A solicitação e o pedido exigem **Cadastro ativo**. Não exigem **Controla estoque**.

### O serviço não aparece na compra

Causa provável: o serviço foi desativado. Reativar em **Serviços**. Serviço não entra no estoque.

### O SKU não aparece na movimentação de estoque

Entrada, retirada, transferência, ajuste, remessa e requisição exigem **Cadastro ativo** e **Controla estoque**.

Mensagens na entrada: **está inativo. Ative o item em Cadastros → SKUs.** ou **está configurado para não controlar estoque. Altere em Cadastros → SKUs.**

### A entrada pede lote, validade ou série

A movimentação exige o que foi marcado no SKU. Para deixar de exigir, a alteração é no SKU, e só enquanto o saldo permitir a troca.

### Código do parceiro sem de-para

Mensagem na entrada por XML: **O código do parceiro não possui de-para cadastrado para este fornecedor. Cadastre em Cadastros → De-para SKU.**

O mesmo código em outra pessoa é outro de-para. Na entrada manual: **Selecione o SKU Hugin na linha.** Ali o código do fornecedor é opcional.

### Unidade diferente sem conversão

Mensagem na entrada: a unidade de origem difere da unidade de estoque e não há conversão em **Cadastros → Conversões UM**.

O que fazer: gravar 1 origem = fator × unidade de estoque. A específica daquele SKU vale primeiro. Unidades iguais não precisam de conversão.

### Informe unidade origem e destino

Também: **Origem e destino devem ser diferentes.** **Informe um fator de conversão maior que zero.** **Já existe conversão para este escopo e par de unidades.**

O que fazer: preencher origem e destino diferentes, com fator maior que zero. Se já existe, editar a conversão.

### Selecione o SKU Hugin / Selecione a pessoa / Informe o código do parceiro

Também: **Linha N: preencha SKU, pessoa e código do parceiro**, **Informe ao menos uma linha completa.**, **Já existe de-para para este SKU/pessoa ou código do parceiro.** e **Conflito: algum SKU/pessoa ou código do parceiro já existe.**

O que fazer: completar a linha ou abrir o de-para existente. Não criar outro. **SKU inválido para esta empresa** e **Pessoa inválida para esta empresa**: escolher só o que aparece na lista.

### Centro de custo inválido para esta empresa

O que fazer: escolher um departamento da lista. Se a lista estiver vazia, o departamento ainda não foi cadastrado em Administração. Quem não pode cadastrar departamento pede ao supervisor.

### Serviço com solicitação ou pedido

A lista não mostra excluir. Mostra desativar. Para voltar a usar, reativar.
