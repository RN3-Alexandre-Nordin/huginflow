# Compras

Módulo de solicitação, cotação, pedido, nota, devolução e pré-título. O menu **Compras** só aparece se a RN3 tiver liberado o módulo para a empresa.

O agente só envia um link desta lista depois de confirmar que o usuário pode abrir aquela tela. Se não puder, não envia o link. Diz que ele não tem acesso e pede que fale com o supervisor para ajustar o grupo. Não ensina a mudar a permissão.

Se a tela disser **Módulo não habilitado** ou **Addon Compras não está ativo**, a liberação é com a RN3. Não explique como ligar o módulo.

Caminhos permitidos:

- Compras: `/cockpit/compras`
- Solicitações: `/cockpit/compras/solicitacoes`
- Nova solicitação: `/cockpit/compras/solicitacoes/novo`
- Cotações: `/cockpit/compras/cotacoes`
- Pedidos: `/cockpit/compras/pedidos`
- Novo pedido: `/cockpit/compras/pedidos/novo`
- Planilha de pedidos: `/cockpit/compras/pedidos/import`
- Notas: `/cockpit/compras/notas`
- Nova nota: `/cockpit/compras/notas/novo`
- Devoluções: `/cockpit/compras/devolucoes`
- Nova devolução: `/cockpit/compras/devolucoes/novo`
- Pré-títulos: `/cockpit/compras/pre-titulos`
- Relatórios: `/cockpit/compras/relatorios`
- Configuração: `/cockpit/compras/configuracao`

Receber, receber por caixa e conferir importados abrem a partir do pedido. O agente só manda o caminho do pedido se a pessoa puder abrir Pedidos.

## Funcionalidades

### O que é uma solicitação

Solicitação é o pedido interno de compra. O número nasce no formato SOL-, a data e um sequencial. Os tipos são **Material produtivo**, **Material não produtivo** e **Serviço**.

Na lista, **Em aberto** é a solicitação registrada. **Atendida (pedido)** é a que já gerou pedido. **Cancelada** encerra.

### O que é uma cotação

Cotação pede preço a até 3 fornecedores, a partir de uma solicitação em aberto. O número nasce no formato COT-. Os estados são **Rascunho**, **Em cotação**, **Confirmada** e **Cancelada**. Confirmar elege o vencedor de cada item e gera os pedidos.

A condição de pagamento escrita na cotação fica só nela. Não vai para o pedido, para a nota nem para o pré-título.

### O que é um pedido

Pedido é a compra com o fornecedor. O número gerado pela tela fica no formato PC-, a data e um sequencial. Na planilha, o número é o da coluna `numero`.

Estados: **Rascunho**, **Aguardando aprovação**, **Aprovado**, **Recusado**, **Cancelado**, **Recebido parcial** e **Recebido**.

### O que é receber

Receber confere a quantidade que chegou contra a do pedido. O recebimento comum continua sempre disponível.

**Conferir por caixa** é outra rotina, desligada por padrão. Ligada, o pedido ganha caixas com código CX- e seis dígitos. Não substitui o recebimento comum nem a nota.

**Recebimento de importados** também é outra rotina, desligada por padrão. A planilha grava o código do fornecedor e a doca lê esse código na caixa. Não substitui o recebimento comum nem a caixa CX. Os três convivem.

### O que é uma nota

Nota registra a NF-e do pedido, com número, série, chave, frete, impostos e CFOP. Pode ser digitada ou preenchida pelo XML. Estados: **Rascunho**, **Suspensa**, **Confirmada** e **Cancelada**.

Confirmar nota de **Material produtivo** dá entrada no estoque, no local padrão da configuração, só das linhas cujo SKU controla estoque, e grava o custo da última compra. Serviço e material não produtivo só gravam a nota. O frete, quando existe, é rateado nas linhas na confirmação. Isso vale quando a nota confirma. Nota **Suspensa** não entra no estoque e não gera pré-título.

A nota confirmada gera o pré-título. Não gera título a pagar.

A aba **Discrepância**, em Configuração, compara o valor da nota com o valor do pedido, na mesma quantidade. Dentro do percentual, a nota confirma. Acima dele, fica **Suspensa** até o grupo aprovar. Em branco, essa trava fica desligada.

### O que é uma devolução

Devolução manda item de volta ao fornecedor, de um pedido que já teve recebimento. O motivo de cada item é **SKU trocado**, **Avaria** ou **Outro**. O número nasce no formato DEV-. Confirmar a devolução não devolve saldo e não emite nota fiscal.

### O que é um pré-título

Pré-título é a nota confirmada aguardando o contas a pagar. Os estados que a pessoa usa são **Aguardando contas a pagar** e **Dispensado**. O estado **Gerado** fica reservado. Não é conta a pagar e não se transforma em título financeiro nesta tela.

### O que é a alçada

Alçada é quem aprova o pedido pelo valor. Até o valor **1ª alçada a partir de**, o pedido segue sem aprovação. Acima dele, o grupo da 1ª alçada decide. Acima de **2ª alçada a partir de**, o segundo grupo também decide. Com a aprovação desligada, nenhum valor exige alçada.

### O que é o relatório

Relatório só lê. São: Compras por tipo, Quem liberou, A chegar, Divergências, Preço divergente, Devoluções, Custo da última compra, Pré-títulos parados e Onde está a série.

## Operações

### Abrir solicitação

Quem vê: **Solicitações**, com permissão de solicitações. Criar para **Nova solicitação**.

1. Clique em **Nova solicitação**. O número já vem gerado.
2. Escolha o tipo. Selecione o solicitante. A lista só mostra pessoa com papel **Funcionário** e **Cadastro ativo**. O **Status** da pessoa não filtra. Se o nome não aparece, o ajuste é em **Pessoas**.
3. Inclua os itens. Material usa SKU com **Cadastro ativo**. Controlar estoque não é exigido para comprar. Serviço usa serviço ativo do cadastro. Serviço inativo não entra na lista.
4. Salve. A solicitação fica **Em aberto**.

Editar só enquanto está em aberto e ainda não tem cotação. Excluir também só sem cotação. Quando a cotação confirmada gera pedido, a solicitação fica **Atendida (pedido)**.

### Cotar, eleger vencedor e gerar pedidos

Quem vê: **Cotações**, com permissão de cotações. Abrir a partir da solicitação em aberto, no botão **Abrir cotação**.

1. Na solicitação **Em aberto**, clique em **Abrir cotação**.
2. Inclua de 1 a 3 fornecedores. A lista só mostra papel **Fornecedor** e **Cadastro ativo**. Não repita o mesmo fornecedor.
3. Em cada fornecedor, grave o preço dos itens. Prazo e condição de pagamento, se forem escritos, ficam nesta cotação.
4. Quando todo item tiver preço, use **Comparar e eleger vencedor**.
5. Confirme. O sistema gera um pedido para cada fornecedor vencedor.

Mensagens: **Só solicitações em aberto entram em cotação.** **Informe de 1 a 3 fornecedores.** **Máximo de 3 fornecedores.** **Cotação já confirmada.** Cotação confirmada não se exclui.

### Digitar pedido

Quem vê: **Pedidos**, com permissão de pedidos. Criar para novo pedido.

1. Abra um novo pedido. O número já vem gerado.
2. Selecione o fornecedor, com papel **Fornecedor** e **Cadastro ativo**.
3. Selecione o comprador. A lista é a de **Funcionário** com **Cadastro ativo**.
4. Escolha o tipo e inclua os itens, como na solicitação.
5. Salve.

Se o valor não exige alçada, o pedido pode nascer **Aprovado**. Se exige, fica **Aguardando aprovação**.

Editar quantidade e preço só antes de qualquer recebimento. Cancelar exige motivo e também só antes do recebimento.

### Importar pedido por planilha

Quem vê: **Pedidos**, na importação da planilha. O arquivo do modelo se chama `modelo_pedido_huginflow.xlsx`.

Colunas obrigatórias: `numero`, `fornecedor`, `item`, `quantidade`. Opcionais: `previsao`, `tipo`, `unidade`, `preco`, `codigo_fornecedor`.

1. Baixe o modelo e preencha. O `tipo` é `produtivo`, `consumo` ou `servico`.
2. `fornecedor` é o nome da pessoa, ou o documento se tiver 11 dígitos ou mais. A pessoa precisa ter papel **Fornecedor**.
3. `item` é o código do SKU. Se não existir, a linha guarda o texto e fica sem SKU. Sem SKU, a nota de material não dá entrada no estoque.
4. `codigo_fornecedor` é o código impresso na caixa. Só é obrigatório quando o recebimento de importados está ligado. Não é o de-para do SKU.
5. Envie a planilha.

Linhas com o mesmo `numero` formam um pedido. Códigos de fornecedor diferentes no mesmo número recusam.

### Aprovar pela alçada

Quem vê: o pedido **Aguardando aprovação**, com permissão de aprovação.

1. Abra o pedido.
2. Aprove ou recuse. Recusar pede o motivo.
3. Se o valor exige duas alçadas, a segunda decisão vem depois da primeira. O pedido só fica **Aprovado** quando os níveis exigidos passaram.

Quem lançou o pedido não aprova a própria compra. O grupo da pessoa precisa ser o grupo daquele nível. Administrador da empresa aprova fora do grupo.

O PDF ao fornecedor só existe com o pedido **Aprovado**, **Recebido parcial** ou **Recebido**.

### Receber

Quem vê: pedido **Aprovado** ou **Recebido parcial**, com permissão de conferir recebimento. No pedido, o botão é **Receber**.

1. Informe a quantidade recebida de cada item, sem passar do saldo do item.
2. Confirme.

Receber tudo muda para **Recebido**. Receber uma parte muda para **Recebido parcial**.

Divergência de quantidade é a recebida menos a pedida. Negativo é falta. Divergência de preço é o preço da nota menos o preço do pedido. Positivo é nota mais cara. Pedido recebido tem essa conferência.

### Conferir por caixa

Quem vê: a mesma permissão de receber, e só se **Conferir por caixa** estiver ligado em **Configuração**. No pedido, **Receber por caixa**.

1. Abra as caixas do pedido. O código é CX- e seis dígitos.
2. Na caixa aberta, informe a quantidade de ao menos um item.
3. A quantidade da caixa não passa do saldo do item.

Caixa cancelada não reabre. Caixa já lida não se cancela. O recebimento comum e a nota continuam disponíveis.

### Receber importados

Quem vê: a mesma permissão de receber, e só se **Recebimento de importados** estiver ligado. A tela avisa: **O recebimento de importados está desligado.** Ligue em Compras, Configuração, aba Recebimento. Quem não pode abrir Configuração pede ao supervisor. Não é a RN3: o módulo Compras já está liberado. O que falta é esta opção da empresa.

1. Informe o código da caixa, que é o `codigo_fornecedor` do pedido.
2. Leia a etiqueta do item e a quantidade.
3. Escolha o local de estoque ou o local temporário, um dos dois.
4. Confirme ao menos um item antes de fechar.

A limpeza do local temporário, na configuração, pode ser transferência de estoque, baixa manual item a item, ou baixa automática diária, semanal ou mensal.

Pendência de homologação: após a implementação do recebimento de importados, validar com dados reais o fluxo de entrada direta de XMLs de NF-e. Verificar se `cad_sku_depara.codigo_parceiro` é armazenado sem máscara, utilizando a normalização padronizada. Caso necessário, corrigir o fluxo, preservando suas regras próprias de vinculação e atualização. Essa pendência não impede a conclusão do Pacote 2.1.1.

### Lançar e confirmar nota

Quem vê: **Notas**, com permissão de notas. Criar para nova nota, a partir de pedido **Aprovado**, **Recebido parcial** ou **Recebido**.

1. Selecione o pedido.
2. Informe número, série, data de emissão e, se houver, a chave de 44 dígitos. Ou envie o XML. O código do item no XML encontra o SKU pelo de-para daquele fornecedor e casa com a linha do pedido que tem esse SKU. Não usa a ordem das linhas. Se o mesmo SKU aparecer em mais de uma linha do XML, as quantidades somam nessa linha do pedido. Preço, quantidade, CFOP e série vêm da linha casada. Se não houver de-para, a tela abre **Apontar SKU existente** ou **Cadastrar SKU novo**, como na entrada de estoque. Sem resolver, a nota não segue. O SKU apontado precisa ser um item deste pedido.
3. Confira quantidade e preço. O vencimento é opcional. Ele é a data que o pré-título usa. Não há condição de pagamento nesta tela.
4. Salve o rascunho e confirme. Se o valor passar do percentual da aba **Discrepância**, a nota não confirma: fica **Suspensa** e o recebimento não entra.

Na confirmação de material produtivo, o sistema entra no **Local padrão da entrada**, em Configuração. Sem esse local, a mensagem é **Defina o local padrão da entrada em Compras > Configuração.** SKU sem **Controla estoque** não entra no estoque, e a nota confirma assim mesmo. SKU inativo que ainda controla estoque faz a confirmação recusar, com a mensagem do estoque pedindo para ativar em **Cadastros → SKUs**. Isso só corre quando a nota confirma. Na suspensão, o estoque não é chamado.

Se o SKU controla série, cada número informado na linha vira uma unidade no estoque.

O frete da nota é repartido entre as linhas que entram no estoque. Se a linha não gravar essa parte, a mensagem é **Não foi possível gravar o frete rateado da nota.** A confirmação não segue. Tente de novo. Se repetir, peça um humano.

Se a nota confirmar e o pré-título não entrar, o aviso é: **A nota foi confirmada. O pré-título não entrou agora; use Trazer notas confirmadas em Pré-títulos.**

Só rascunho pode ser confirmado. Rascunho ou nota suspensa pode ser cancelado. Nota suspensa não usa **Confirmar nota**. O botão é **Aprovar recebimento**.

O CNPJ do XML tem de ser o do fornecedor do pedido. Mensagem: **O CNPJ do XML não é o mesmo do fornecedor do pedido.**

### Devolver

Quem vê: **Devoluções**, com permissão de devoluções. O fornecedor da lista é o do pedido, com papel **Fornecedor** e **Cadastro ativo**.

1. Escolha um pedido **Recebido** ou **Recebido parcial**.
2. Em cada item, informe a quantidade e o motivo: **SKU trocado**, **Avaria** ou **Outro**.
3. Salve o rascunho e confirme.

A quantidade não passa do que ainda pode ser devolvido. Confirmar não mexe no saldo e não emite nota fiscal. Só rascunho pode ser confirmado ou cancelado.

### Consultar pré-título e a planilha do contador

Quem vê: **Pré-títulos**, com permissão de exportação.

1. Se a nota confirmada não aparecer, use **Trazer notas confirmadas**.
2. Leia o pré-título. Ele aponta para a nota. O vencimento é o da nota, quando foi informado.
3. Exporte a planilha do contador, se precisar.
4. Para tirar da fila sem pagar por aqui, dispense. Só um pré-título **Aguardando contas a pagar** pode ser dispensado.

Não marque **Gerado** e não procure um título a pagar nesta tela. Contas a pagar ainda não existe aqui.

### Abrir relatório

Quem vê: **Relatórios**, com permissão de relatórios. Escolha o relatório e os filtros. Nada é gravado.

### Configurar alçada

Quem vê: **Configuração**, com permissão de configuração. Aba **Alçada**.

1. Ligue a aprovação, se o valor for exigir decisão.
2. Em **1ª alçada a partir de**, informe o teto sem aprovação. Até esse valor, o pedido não passa por grupo. Acima, o **Grupo da 1ª alçada** decide.
3. Se houver segundo nível, **2ª alçada a partir de** precisa ser maior que o primeiro valor, com o **Grupo da 2ª alçada**.
4. Salve.

Aba **Recebimento**: **Conferir por caixa**, **Recebimento de importados** e **Local padrão da entrada**. Ligar um não apaga o outro. O recebimento comum continua.

### Configurar a discrepância do valor

Quem vê: **Configuração**, aba **Discrepância**.

1. Em **Percentual de discrepância (%)**, informe de 0 a 100. Em branco, a trava fica desligada e a nota confirma como antes. Zero suspende qualquer diferença.
2. Selecione o **Grupo que aprova a nota suspensa**. Com percentual preenchido, o grupo é obrigatório.
3. Salve.

A conta usa a quantidade da nota vezes o preço da nota, e a mesma quantidade vezes o preço do pedido. Linha sem preço de pedido não entra na conta. Se nenhuma linha tiver preço de pedido, a trava não segura a nota.

Dentro do percentual, confirmar segue: o material entra no estoque e nasce o pré-título. Acima dele, a nota fica **Suspensa**. Não há entrada e não há pré-título. Quem está no grupo, ou o administrador, usa **Aprovar recebimento**. Aí a nota confirma. Quem lançou a nota não aprova o próprio recebimento. Administrador aprova a própria.

Mensagens da configuração: **O percentual de discrepância vai de 0 a 100.** **Selecione o grupo que aprova a nota suspensa.**

## Integrações

- Solicitante e comprador vêm de Pessoas, papel **Funcionário** e **Cadastro ativo**. Fornecedor vem de Pessoas, papel **Fornecedor** e **Cadastro ativo**.
- Item de material é SKU com **Cadastro ativo**. Controlar estoque não é exigido para comprar. Item de serviço é serviço ativo. Serviço inativo não entra na lista.
- Confirmar nota de material produtivo dá entrada no estoque e grava o custo da última compra, no SKU que controla estoque. A entrada recusa SKU inativo. Se a discrepância de valor passar do percentual, a nota fica suspensa e essa entrada não ocorre.
- Nota confirmada gera pré-título. Não gera título a pagar.
- Condição de pagamento da cotação não é copiada para pedido, nota ou pré-título.
- Aprovar, receber e confirmar podem espelhar o pedido num card de workflow, quando esse vínculo existe. Falha do funil não desfaz o pedido.
- Devolução não devolve saldo e não emite nota fiscal.
- O XML da nota usa o mesmo de-para da entrada de estoque: código do fornecedor para o SKU Hugin daquela pessoa. A linha do pedido entra quando o SKU resolvido é o dela. Na planilha de pedido, `codigo_fornecedor` continua sendo o código da caixa, não o código do item.

## Integridade

- Pedido recebido tem conferência. Divergência de quantidade é recebida menos pedida. Divergência de preço é preço da nota menos preço do pedido.
- A discrepância da nota é outro número: a diferença percentual entre o valor da nota e o valor do pedido, na mesma quantidade. Dentro do limite configurado, a nota confirma. Acima, fica suspensa.
- Frete rateado fica na linha da nota depois da confirmação.
- Pré-título aponta para a nota e não vira conta a pagar. O estado **Gerado** fica reservado.
- Caixa CX e recebimento de importados não se substituem, e nenhum dos dois substitui o recebimento comum.
- Quem lançou o pedido não aprova a própria compra.
- Até o primeiro teto, sem alçada. Acima do segundo valor, as duas alçadas.

## Erros

### Sem permissão

Mensagens: **Sem permissão para esta ação.** **Sem permissão para cotações.** **Sem permissão para conferir recebimento.** **Addon Compras não está ativo nesta empresa.**

Sem a permissão, o agente diz que a pessoa não tem acesso e pede que fale com o supervisor. Não envia o link. Sem o módulo, a liberação é com a RN3.

### Sem permissão para aprovar

A decisão usa a permissão de aprovação. Mensagem: **Seu grupo não é o aprovador do nível** indicado.

Também: **Quem lançou o pedido não aprova a própria compra.**

O que fazer: pedir a alguém do grupo daquela alçada. Não ensinar a trocar o grupo. Quem configura a alçada faz isso em **Configuração**, se tiver permissão.

### Valor fora da alçada

Mensagens: **A alçada está desligada para esta empresa.** **Este pedido já cumpriu a alçada.** **O valor da 2ª alçada precisa ser maior que o da 1ª.** **Selecione o grupo da 1ª alçada.** **Informe o valor da 2ª alçada.**

O que fazer: conferir os dois tetos e os dois grupos em **Configuração**. Pedido que já foi aprovado no nível exigido não pede outra decisão.

### Pedido ou nota no estado errado

Mensagens: **Esta solicitação já foi registrada.** **Só solicitações registradas podem ser editadas.** **Solicitação com cotação não pode ser editada.** **Solicitação já atendida (gerou pedido).** **Este pedido já foi registrado.** **Este pedido não pode mais ser editado.** **Pedido com recebimento não pode ser editado.** **Pedido com recebimento não pode ser cancelado.** **Este pedido não está aguardando aprovação.** **Este pedido não pode ser cancelado.** **Só é possível lançar nota de pedido aprovado ou já em recebimento.** **Só um rascunho pode ser confirmado.** **Só um rascunho pode ser cancelado.** **Só um rascunho ou uma nota suspensa pode ser cancelado.** **Esta nota está suspensa. A aprovação humana libera o recebimento.** **Esta nota não está suspensa.** **Pedido não está para conferência.** **Este pedido não está para conferência.**

O que fazer: olhar o estado na lista e usar a ação desse estado. Não forçar o endereço de uma etapa anterior.

### XML da nota

Mensagem: **O CNPJ do XML não é o mesmo do fornecedor do pedido.** Também: **A chave de acesso precisa ter 44 dígitos.** **XML inválido.**

O que fazer: usar o XML do fornecedor daquele pedido. Cada código do XML precisa de de-para para um SKU que já está no pedido. Sem de-para, usar **Resolver** na própria nota: apontar um SKU existente ou cadastrar um novo. Se o de-para aponta para um SKU que não está no pedido, a linha não casa. `codigo_fornecedor` da planilha de pedido é o código da caixa, não este de-para.

### Nota suspensa por discrepância de valor

A mensagem começa com **A nota está**, o percentual calculado, **acima** ou **abaixo do valor do pedido**, e fecha com **O limite é** o percentual da configuração e **O recebimento ficou suspenso para aprovação humana.** Se o pedido dessas linhas está zerado, a abertura é **A nota tem valor e o pedido dessas linhas está zerado.** O fechamento é o mesmo.

Também: **Quem lançou a nota não aprova o próprio recebimento.** **Seu grupo não aprova nota suspensa por discrepância de valor.**

O que fazer: quem está no grupo da aba **Discrepância** abre a nota **Suspensa** e usa **Aprovar recebimento**. Quem lançou pede a outra pessoa desse grupo. Administrador aprova fora do grupo, inclusive a própria nota. Não ensinar a trocar o grupo. Cancelar a nota suspensa também é possível, se a pessoa puder editar notas. Aprovar é o que libera o estoque e o pré-título.

### A pessoa não aparece

Solicitante e comprador: papel **Funcionário** e **Cadastro ativo**. Fornecedor da cotação, do pedido, da nota, da devolução e do pré-título: papel **Fornecedor** e **Cadastro ativo**. **Status** não filtra.

Mensagens: **Solicitante não encontrado em Pessoas (papel Funcionário).** **Comprador não encontrado em Pessoas (papel Funcionário).** **Fornecedor não encontrado.** **Fornecedor inválido.**

O ajuste é em **Pessoas**. Quem não pode editar pessoas pede ao supervisor.

### SKU ou serviço fora da lista

Mensagens: **Serviço inválido ou inativo. Selecione um serviço ativo do cadastro.** **Inclua SKU ou descrição em cada item.** **Em compra de serviço, selecione o serviço do cadastro em cada item.**

Comprar não exige **Controla estoque**. Serviço inativo não entra na lista. Reative em **Serviços**, se a pessoa puder.

Na confirmação da nota de material, SKU inativo recusa a entrada e aponta para **Cadastros → SKUs**. SKU sem **Controla estoque** não entra no estoque, e a nota de material produtivo segue só com as linhas que controlam.

### Linha da nota que não grava o frete

Mensagem: **Não foi possível gravar o frete rateado da nota.**

O que fazer: confirmar de novo. Se a mensagem voltar, pedir um humano. Não lançar outra nota do mesmo pedido para contornar.

### Devolução sem motivo

Mensagem: **Cada item precisa do motivo: SKU trocado, avaria ou outro.**

Também: **Informe a quantidade de ao menos um item.** **Só é possível devolver pedido que já teve recebimento.** **A quantidade passa do que ainda pode ser devolvido.** **Nada deste pedido ainda pode ser devolvido.**

O que fazer: escolher o motivo em cada item e não passar da quantidade ainda aberta.

### Pré-título tratado como título financeiro

O pré-título não é conta a pagar. Não há botão para gerar título. O estado **Gerado** não se escolhe.

Mensagem: **Só um pré-título aguardando contas a pagar pode ser dispensado.**

O que fazer: consultar, exportar a planilha do contador ou dispensar. Se a nota confirmada não aparecer, usar **Trazer notas confirmadas**.

### Caixa e importados

Mensagens: **Número cancelado não reabre, e caixa já lida não cancela.** **Esta caixa foi cancelada. O número não reabre.** **Esta caixa não está aberta para leitura.** **Quantidade desta caixa passa do saldo do item.** **O recebimento de importados está desligado.** **Informe o código da caixa.** **Nenhum pedido importado com esse código de fornecedor.** **Pedido: informe codigo_fornecedor. É o código impresso na caixa.** **Escolha o local de estoque ou o local temporário.** **Confirme ao menos um item antes de fechar.**

O que fazer: conferir se a rotina está ligada em **Configuração**. Usar o código da caixa certo. Não tratar a caixa CX como se fosse o recebimento de importados.
