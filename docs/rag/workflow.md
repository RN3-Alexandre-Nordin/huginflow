# Workflow

Módulo de funis, estágios, cards e relatórios de processo. O menu **Workflow** só aparece se a RN3 tiver liberado o módulo para a empresa e o grupo puder ver **Funis** ou **Relatórios**.

O agente só envia um link desta lista depois de confirmar que o usuário pode abrir aquela tela. Se não puder, não envia o link. Diz que ele não tem acesso e pede que fale com o supervisor para ajustar o grupo. Não ensina a mudar a permissão.

Se a tela disser **Módulo não habilitado** ou **Sua empresa não possui este addon habilitado**, a liberação é com a RN3. Não explique como ligar o módulo.

Caminhos permitidos:

- Workflow: `/cockpit/workflow`
- Funis: `/cockpit/crm/funis`
- Novo funil: `/cockpit/crm/funis/novo`
- Relatórios: `/cockpit/relatorios`
- Receita fechada: `/cockpit/relatorios/wf-receita`
- Carteira ativa: `/cockpit/relatorios/wf-carteira`
- Velocidade do funil: `/cockpit/relatorios/wf-velocidade`
- Conversão por etapa: `/cockpit/relatorios/wf-conversao-etapas`
- Tempo por etapa: `/cockpit/relatorios/wf-dwell`
- Forecast ponderado: `/cockpit/relatorios/wf-forecast`
- Gargalos do funil: `/cockpit/relatorios/wf-gargalos`
- Produtividade por responsável: `/cockpit/relatorios/wf-produtividade`

O quadro, a edição do funil e os estágios abrem a partir da linha do funil. O agente só manda o caminho da lista se a pessoa puder abrir Funis.

## Funcionalidades

### O que é o workflow

Workflow é o quadro de processo da empresa. O hub diz **Processos em funil e indicadores do módulo.** Os cards são **Funis** e **Relatórios**.

A lista de funis ainda usa as palavras **Funis de Vendas** e **processos de vendas**. O quadro serve para processo: aprovação, recebimento, requisição e qualquer fluxo que a empresa desenhar. Proposta, pedido de venda e pipeline comercial não têm tela neste módulo. Pedido dessa operação não tem caminho. O agente informa que ela não existe e não inventa tela.

### O que é um funil

Funil é o quadro Kanban. O texto da lista é **Gerencie e crie novos processos de vendas configurando suas etapas.**

O funil novo nasce com três estágios: **PROSPECÇÃO**, **NEGOCIAÇÃO** e **FECHADO**. Esses nomes podem ser trocados em **Configurar Estágios**.

A visibilidade é **Tornar Visível a Toda a Empresa (Genérico)** ou os grupos marcados em **Segurança Padrão (Grupos que podem acessar)**. Sem o genérico, pelo menos um grupo é obrigatório. **Departamento** pode ficar em **Nenhum (Funil Genérico)**.

### O que é um estágio

Estágio é a coluna do quadro. Em **Configurar Estágios** a tela se chama **Configurar Colunas e Herdamento de Permissões**. Cada coluna tem nome, cor, ordem e **dias**. O campo **dias** é o prazo do estágio: o prazo do card nasce desse número ao criar ou ao mover, quando a pessoa não informa outra data.

**Adicionar Estágio** inclui coluna. **Salvar Alterações** grava. Estágio sem grupo marcado avisa: **Atenção: Apenas Superadmins e Admins poderão ver este estágio.**

### O que é um card

Card é o item dentro de uma coluna. A tela chama a pessoa ligada a ele de **lead**. Essa pessoa é um cadastro de **Pessoas**. Não exige papel **Funcionário** nem **Fornecedor**.

O card novo pede **Título da Negociação**, **Estágio Inicial** e **Cliente (Lead)**. A busca aceita nome, telefone ou e-mail. **Cadastrar lead** grava a mesma pessoa de Pessoas, se quem está na tela puder cadastrar.

**Finalizar** tira o card do fluxo ativo. **Reabrir** devolve. Finalizar não apaga o card.

**Encaminhar** muda o card para outro funil e outro estágio da mesma empresa, com departamento e operador de destino.

**WhatsApp** e **Chat** abrem a conversa do Omni. Este artigo não ensina a atender a conversa.

### O que é o relatório

Relatório só lê. Fica em **Relatórios & Analytics**, na seção **Workflow / Funil (Onda 2)**. A seção **Omnichannel (Onda 1)** é do módulo Omni.

São: **Receita fechada**, **Carteira ativa**, **Velocidade do funil**, **Conversão por etapa**, **Tempo por etapa**, **Forecast ponderado**, **Gargalos do funil** e **Produtividade por responsável**.

Ler ou exportar **Excel** e **PDF** não move card e não muda estágio.

## Operações

### Criar funil

Quem vê: **Funis**, com permissão de criar. O botão é **Novo Funil**. A tela é **Novo Funil (Kanban)**.

1. Informe **Nome do Funil**.
2. Escolha **Departamento** ou deixe **Nenhum (Funil Genérico)**.
3. Escreva **Objetivo / Descrição**, se quiser.
4. Ligue **Tornar Visível a Toda a Empresa (Genérico)** ou marque os grupos.
5. Use **Criar e Acessar Quadro**.

O sistema grava o funil e as três colunas iniciais e abre o quadro.

### Editar funil e estágios

Quem vê: a linha do funil, com permissão de editar.

1. **Configurar Fluxo** altera nome, descrição e visibilidade.
2. No quadro, **Configurar Estágios** altera nome, cor, ordem, dias e grupos de cada coluna.
3. **Salvar Alterações** grava as colunas.

O funil continua o mesmo. Os cards que já estão numa coluna permanecem nela, desde que a coluna continue existindo.

### Criar card

Quem vê: o quadro aberto por **Abrir Kanban**, com permissão de criar cards. O botão é **Novo Card**.

1. Informe **Título da Negociação**.
2. Escolha **Estágio Inicial**.
3. Em **Cliente (Lead)**, use **Buscar lead** ou **Cadastrar lead**.
4. Grave.

O card nasce na coluna escolhida, ligado à pessoa. Sem pessoa, a tela recusa.

### Mover card

Quem vê: o quadro, com permissão de mover.

Arraste o card para outra coluna do mesmo funil. O estágio muda. O prazo pode ser recalculado pelos dias da coluna de destino.

**Encaminhar**, dentro do card, pede **Departamento destino**, **Operador destino**, **Funil destino** e **Estágio destino**. O destino é um funil da mesma empresa.

Arrastar o card espelho de compras não altera o pedido nem o recebimento. A descrição do card diz isso.

### Encerrar e reabrir card

Quem vê: o card ou a linha do quadro, com permissão de editar.

No quadro, o botão se chama **Finalizar Card** ou **Reabrir Card**. Dentro do card, **Finalizar** tem a dica **Encerrar card**. **Reabrir** tem a dica **Voltar ao fluxo**.

A confirmação diz que o card sai do fluxo ativo e que a ação pode ser revertida reabrindo. O card permanece no funil, fora do fluxo ativo. Reabrir devolve ao fluxo. Nenhum dos dois apaga o card.

Card finalizado abre WhatsApp só para consulta.

### Excluir, inativar e reativar funil

Quem vê: a linha do funil.

Funil com cards mostra **Inativar Funil (possui cards)**. A confirmação avisa que ele será inativado para preservar o histórico. A mensagem depois é: **O funil** com o nome **possui** a quantidade de **card(s) e foi inativado para preservar o histórico.**

Funil sem cards mostra **Excluir Funil e Etapas**. A confirmação avisa que a exclusão é definitiva. A mensagem depois é: **O funil** com o nome **e todas as suas etapas foram excluídos definitivamente.**

Funil inativo aparece em **Inativos**. **Reativar Funil** pede: **Deseja reativar o funil** com o nome. **Ele voltará a aparecer nos fluxos operacionais.** A mensagem é **Funil reativado com sucesso!**

Há também **Funil inativado com sucesso!** quando a troca de status inativa sem passar pela exclusão.

### Filtrar a lista

Quem vê: **Funis**.

A lista abre em **Ativos**. **Inativos** mostra os funis inativados. **Todos** mostra os dois. A busca diz **Buscar por nome do funil...** e procura no nome e na descrição.

Funil inativo continua abrindo o quadro. Ele só deixa de aparecer no filtro **Ativos** e nos fluxos que pedem funil ativo.

### Abrir relatório

Quem vê: **Relatórios**, com permissão de ver relatórios.

1. Abra **Relatórios**.
2. Na seção **Workflow / Funil (Onda 2)**, escolha o relatório.
3. Informe os filtros daquela tela e leia o resultado.
4. **Excel** ou **PDF** exporta a leitura.

Nada é gravado no funil.

## Integrações

- A pessoa do card é um cadastro de **Pessoas**. A tela chama de **lead** e de **Cliente (Lead)**. Não exige papel **Funcionário** nem **Fornecedor**. Se a busca não acha, o cadastro é em **Pessoas**, ou em **Cadastrar lead** quando a pessoa da tela puder cadastrar.
- Enviar requisição de estoque pode abrir um card quando **Estoque → Configuração**, aba **Fluxo de Aprovação**, está com **Exigir Aprovação via Card de Workflow** e um funil com etapa. O título do card é **Aprovação Requisição**, o número e o nome da pessoa. Na requisição, o vínculo aparece como link do card. Sem o card, a requisição mostra **Sem card de workflow**.
- Compras pode espelhar o pedido em dois funis que o sistema cria se ainda não existirem. **Compras — Aprovação** tem **Aguardando**, **Aprovada** e **Recusada**. O card se chama **Pedido** e o número. A descrição é **Espelho do pedido. Arrastar este card não altera o documento.** **Compras — Recebimento** tem **A chegar**, **Em conferência**, **Divergente** e **Conferido**. O card se chama **Recebimento** e o número. A descrição é **Espelho do recebimento. Arrastar este card não altera o pedido.** Falha desse espelho não desfaz o pedido.
- O relatório não move card. WhatsApp e Chat do card são do Omni. Este artigo não ensina a conversa.
- Proposta e pipeline comercial não nascem deste quadro.

## Integridade

- Funil com cards não é apagado. Fica inativo e o histórico permanece.
- Funil sem cards pode ser excluído junto com as etapas. Essa exclusão não volta.
- O card fica num estágio de um funil da mesma empresa. Mover no quadro troca a coluna desse funil. **Encaminhar** só aceita funil e estágio da mesma empresa.
- Aprovação de requisição por workflow, sem funil escolhido ou com funil sem etapa, não abre card. O envio da requisição é recusado.
- Com o módulo de workflow desligado, a aba **Fluxo de Aprovação** some da configuração de estoque. A opção de abrir card some junto.
- Arrastar o card espelho não altera o pedido, a nota nem o recebimento. O documento de compras é que atualiza a coluna do espelho.

## Erros

### Sem permissão

Nos funis, o título é **Acesso Interditado** e o texto é **Seu grupo de acesso não possui permissão para visualizar os Funis de Vendas.**

Nos relatórios, o título é **Acesso Interditado** e o texto é **Seu grupo não possui permissão para Relatórios.**

No hub vazio: **Seu grupo ou os addons da empresa não liberam Funis nem Relatórios.**

Também: **Sem permissão para criar funis.** **Sem permissão para editar funis.** **Sem permissão para excluir funis.** **Sem permissão para alterar o status do funil.** **Sem permissão para editar estágios do funil.** **Funil não encontrado ou sem permissão de acesso.** **Sem permissão para criar cards no CRM.** **Sem permissão para mover cards no CRM.** **Sem permissão para editar cards no CRM.** **Sem permissão para excluir cards.** **Sem permissão para transferir cards entre funis.** **Sem permissão para anexar arquivos.** **Sem permissão para alterar status de conclusão.**

Sem a permissão, o agente diz que a pessoa não tem acesso e pede que fale com o supervisor. Não envia o link.

### Módulo desligado

Mensagem: **Módulo não habilitado.** O texto pede contato com a RN3.

A aba **Fluxo de Aprovação** deixa de aparecer em **Estoque → Configuração**. Requisição não oferece abrir card por workflow.

O que fazer: pedir a liberação à RN3. Não explicar como ligar o módulo.

### Funil que não some

O funil tem cards. O botão é **Inativar Funil (possui cards)**. A mensagem é **O funil** com o nome **possui** a quantidade de **card(s) e foi inativado para preservar o histórico.**

O que fazer: procurar em **Inativos**. Para voltar à lista **Ativos**, usar **Reativar Funil**. Para sumir de vez, o funil precisa estar sem cards. Não há exclusão definitiva enquanto existir card.

### Card de aprovação que não abre

Mensagens no envio da requisição: **Aprovação via workflow está ativa, mas o funil não foi configurado em Estoque → Configuração.** **O funil selecionado para aprovação de requisição não possui etapas cadastradas.**

Na configuração, sem nenhum funil: **Nenhum funil cadastrado no módulo de Workflow desta empresa. Crie um funil em Workflows → Funis para direcionar as aprovações de requisição.**

Na requisição já gravada, **Sem card de workflow** significa que o card não ficou ligado. O envio que passou dessas duas mensagens pode ter gravado a requisição mesmo assim.

O que fazer: em **Estoque → Configuração**, aba **Fluxo de Aprovação**, escolher **Funil de Aprovação** que tenha etapa, ou desligar **Exigir Aprovação via Card de Workflow**. Quem não pode abrir Configuração pede ao supervisor. No quadro, o card se chama **Aprovação Requisição** seguido do número. Não inventar outro funil.

### Card no lugar errado

Mensagens: **Card não encontrado.** **Card de outra empresa.** **Funil do card não confere.** **Estágio inválido para este funil.** **Funil de destino inválido para a empresa do card.** **Funil de origem inválido para a empresa do card.** **Card sem empresa.** **Selecione funil e estágio de destino.** **Selecione o departamento de destino.** **Selecione o operador de destino.**

O que fazer: mover dentro do mesmo quadro, ou **Encaminhar** para um funil e um estágio da mesma empresa. Arrastar o espelho de compras não corrige o pedido. O ajuste do pedido é em Compras.

### Relatório sem permissão de ver

Mensagem: **Seu grupo não possui permissão para Relatórios.**

O que fazer: pedir ao supervisor. Não enviar o link do relatório. A seção **Omnichannel (Onda 1)** também fica nessa tela e pertence ao Omni. Sem a permissão, nenhuma das duas seções abre.

### A pessoa não aparece no card

A tela exige **Cliente (Lead)**. Mensagens: **Selecione um lead da base. Todo card precisa estar vinculado a um lead.** **Selecione um lead da base ou cadastre um novo lead.** **Lead não encontrado ou sem permissão para vinculá-lo.**

A busca usa nome, telefone ou e-mail. Não filtra papel **Funcionário** nem **Fornecedor**. **Cadastro ativo** e o nome em **Pessoas** é o que faz a pessoa aparecer.

O que fazer: cadastrar ou reativar em **Pessoas**. Quem não pode editar pessoas pede ao supervisor. **Cadastrar lead** no próprio card só funciona para quem já pode cadastrar pessoa.

### Anexo do card

Mensagens: **Nenhum arquivo enviado.** **Arquivo excede o limite de 5MB.** No quadro, o aviso curto é **Limite de 5MB.**

O que fazer: enviar um arquivo de até 5MB. Sem permissão de anexar, pedir ao supervisor.
