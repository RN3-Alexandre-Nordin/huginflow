# Omni

Módulo de conversas, base de conhecimento da empresa e canais. O menu **Omni** só aparece se a RN3 tiver liberado o módulo para a empresa. O hub diz **Atendimento omnichannel e configuração de canais.** Os cards são **Chat Omnichannel**, **Base de Conhecimento** e **Canais Inbound**.

O agente só envia um link desta lista depois de confirmar que o usuário pode abrir aquela tela. Se não puder, não envia o link. Diz que ele não tem acesso e pede que fale com o supervisor para ajustar o grupo. Não ensina a mudar a permissão.

Se a tela disser **Módulo não habilitado** ou **Sua empresa não possui este addon habilitado**, a liberação é com a RN3. Não explique como ligar o módulo.

Caminhos permitidos:

- Omni: `/cockpit/omni`
- Chat: `/cockpit/crm/chat`
- Base de conhecimento: `/cockpit/crm/conhecimento`
- Canais: `/cockpit/configuracoes/canais`
- Relatórios: `/cockpit/relatorios`
- Fila omnichannel: `/cockpit/relatorios/omni-fila`
- SLAs de atendimento: `/cockpit/relatorios/omni-sla`
- Volume diário: `/cockpit/relatorios/omni-volume`
- Heatmap de tráfego: `/cockpit/relatorios/omni-heatmap`
- Handover IA → humano: `/cockpit/relatorios/omni-handover`
- Atendimento por canal: `/cockpit/relatorios/omni-por-canal`

O card da conversa abre pelo botão **Card** dentro do chat. O agente só manda o caminho do chat se a pessoa puder abrir o Chat.

## Funcionalidades

### O que é o chat

Chat é a **Central Omnichannel**. A lista mostra as conversas da empresa. A busca diz **Buscar lead...**

O ponto verde é **Aguardando resposta**. O ponto laranja é **Já respondida**. Sem conversa, a lista diz **Nenhuma conversa encontrada**. Sem conversa aberta, o centro diz **Selecione uma conversa ao lado para visualizar o histórico completo e gerenciar o atendimento híbrido.**

A conversa aberta fica em **Atendimento Robotizado** ou **Gestão Humana**. A resposta da IA aparece como **Agente de IA**. A resposta de uma pessoa aparece com o nome dela, ou **Atendente**. Mensagem interna aparece como **Sistema**.

O menu **Chat Omnichannel** aparece para quem pode ver funis, ver Pessoas ou editar cards, com o módulo Omni liberado. Não há uma permissão separada só de chat.

### O que é a base de conhecimento

Base de conhecimento é o texto e o PDF que a IA do chat desta empresa consulta. A tela vazia diz **Sua base está vazia** e **Adicione textos ou manuais em PDF para treinar a IA com informações do seu negócio.**

Cada item mostra **Documento**, **Categoria**, **Vetorizado** e a data de envio. O botão de incluir é **Novo Conhecimento**. A janela se chama **Alimentar HuginFlow AI** e diz **Envie informações que serão usadas pela Mônica no chat.**

Esta base é da empresa. O artigo de suporte do Hugin Flow não entra nela. A IA do chat não lê este texto de suporte.

### O que é um canal

Canal é o ponto por onde a mensagem chega. A tela diz **Conecte seus pontos de contato e ative o Agente de IA para escalar seu atendimento.**

O estado visível é **Conectado**, **Aguardando QR...** ou **Desconectado**. No cartão, **Agente HuginFlow** fica **IA em Operação** ou **Desativado**.

A conexão nova oferece **WhatsApp** e **Landing Page**. **Meta (FB/Instagram)** e **Email Omnichannel** aparecem como **Breve**. No WhatsApp, o provedor em uso é **Evolution API**. **Z-API** e **Meta Cloud API** aparecem indisponíveis. Não inventar conexão de Instagram, e-mail ou API oficial.

### O que é o relatório

Relatório só lê. Fica em **Relatórios & Analytics**, na seção **Omnichannel (Onda 1)**. A seção **Workflow / Funil (Onda 2)** é do módulo Workflow.

São: **Fila omnichannel**, **SLAs de atendimento**, **Volume diário**, **Heatmap de tráfego**, **Handover IA → humano** e **Atendimento por canal**.

Ler ou exportar **Excel** e **PDF** não envia mensagem e não muda o estado da conversa.

## Operações

### Atender a conversa

Quem vê: **Chat Omnichannel**.

1. Abra **Chat Omnichannel**.
2. Busque pelo nome ou telefone e abra a conversa.
3. Leia o histórico. **Pesquisar nesta conversa** procura dentro dela.
4. **Contexto do cliente** mostra e-mail, documento, empresa e cargo, quando existem.
5. Escreva na caixa e envie.

A caixa diz **Responda aqui para assumir o controle... (IA pausará)**. Enviar a resposta grava a mensagem nessa conversa e passa o atendimento para a pessoa. O cabeçalho fica em **Gestão Humana**.

Anexo aceita PDF ou imagem PNG, JPG e WEBP, até 5 MB. O botão diz **Enviar PDF ou imagem (máx. 5 MB)**.

**Apagar no WhatsApp do cliente** só vale para mensagem que a própria pessoa enviou.

### Assumir ou encaminhar

Assumir é responder na conversa. A IA pausa a partir dessa resposta humana.

Se outro departamento já conduz o mesmo número, a mensagem é **Outro departamento está conduzindo o atendimento neste número. Confirme para assumir.** O botão é **Assumir** e **enviar**, com o nome do departamento de onde a conversa sai. **Cancelar** não assume.

No card do workflow, **WhatsApp** abre ou inicia a conversa. **Iniciar conversa** e **Enviar e abrir chat** mandam a **Mensagem inicial para o cliente**. Se o card já é quem fala, a tela diz **Este card é o falante ativo agora.** Se outro assunto está falando, diz **Falante ativo em outro assunto**.

**Encaminhar**, no chat, passa o card para outro departamento, operador, funil e estágio. É o caminho para devolver o atendimento a outra pessoa. Não há um botão com o nome Devolver.

Finalizar o card no workflow avisa que a sessão de WhatsApp pode ser liberada para um novo atendimento. Reabrir o card devolve o card ao fluxo. O ajuste do card em si está no artigo de Workflow.

### Ler o resumo quando a conversa passa para uma pessoa

Quando a triagem encaminha, a conversa pode mostrar **Gestão Humana** e o card nasce com título **WhatsApp:** e o nome do contato.

1. Na conversa, use **Card**.
2. Abra **Editar**.
3. Leia **Descrição**.

A descrição é o resumo do que a pessoa pediu. A IA continua podendo responder até alguém escrever na conversa. O silêncio começa na resposta humana, não só na passagem para **Gestão Humana**.

### Consultar e manter a base de conhecimento

Quem vê: **Base de Conhecimento**, com permissão de ver. Incluir exige permissão de criar. Remover exige permissão de excluir.

1. Abra **Base de Conhecimento**.
2. Para incluir, use **Novo Conhecimento**.
3. Informe **Categoria**.
4. Escolha **Texto Direto** e cole em **Conteúdo do Conhecimento**, ou **Arquivo PDF** e **Clique para selecionar PDF**.
5. Use **Salvar na Base**. O texto mostra **Vetorizando...** O PDF mostra **Extraindo e Vetorizando...**

O item fica **Vetorizado**. PDF e DOCX com arquivo guardado podem ser baixados. A confirmação de remover é **Tem certeza que deseja remover este item da base de conhecimento?**

Quem não pode criar pede ao supervisor. Este artigo não ensina a publicar o RAG de suporte no lugar da base da empresa.

### Conectar e revisar canal

Quem vê: **Canais Inbound**, com permissão de ver. Criar e editar exigem a permissão correspondente.

1. Abra **Canais Inbound**.
2. Use **Adicionar Canal**. A janela é **Nova Conexão**.
3. Para WhatsApp, escolha **WhatsApp**, depois **Evolution API**, informe **Identificação do Canal** e avance até **Escaneie o QR Code**.
4. Leia o código no celular. **Atualizar QR** pede outro código se o atual não aparecer.
5. A conclusão diz **Canal Ativo!** e **Conectado**.

Canal já existente e desconectado usa **ESTABELECER CONEXÃO**. A janela diz **Pronto para Conectar** e **Escaneie o QR Code abaixo com seu WhatsApp**.

**Landing Page** pede **Nome do Canal**, **Pipeline (Quadro) Destino** e **Etapa Inicial**, e fecha com **CONCLUIR CONEXÃO**. **Editar Destino** altera esse quadro. O quadro é um funil de processo. O artigo de Workflow explica o funil. Este artigo não ensina a desenhar etapas.

O interruptor **Agente HuginFlow** liga ou desliga a IA daquele canal. **Desativado** faz a mensagem chegar sem resposta automática.

**Remover** pede **CONFIRMAR EXCLUSÃO?** O botão de energia desativa ou ativa o canal. Desativar não apaga o histórico.

A tela também mostra um aviso de webhook da Evolution, evento **messages.upsert**. Se as mensagens não chegam e o canal está **Desconectado**, o primeiro passo é reconectar pelo QR. Quem não pode abrir Canais pede ao supervisor. Não inventar endereço de webhook nem token.

### Abrir relatório de fila, SLA ou volume

Quem vê: **Relatórios**, com permissão de ver relatórios.

1. Abra **Relatórios**.
2. Na seção **Omnichannel (Onda 1)**, escolha o relatório.
3. **Fila omnichannel** mostra abertas, IA, humano, não atribuídas e não atendidas.
4. **SLAs de atendimento** mostra o tempo da primeira resposta, a espera, a resolução e a tendência contra o período anterior.
5. **Volume diário** mostra conversas, mensagens recebidas e resoluções por dia.
6. Informe os filtros daquela tela e leia. **Excel** ou **PDF** exporta a leitura.

Nada é enviado ao cliente.

## Integrações

- O contato da conversa é uma pessoa de **Cadastros → Pessoas**. A tela chama de lead. Não exige papel **Funcionário** nem **Fornecedor**. Nome vazio aparece como **Desconhecido**. Sem telefone, a lista diz **Sem telefone**. Este artigo não ensina a cadastrar a pessoa.
- A IA do chat usa a base de conhecimento da empresa e os fatos daquela conversa. Não usa este artigo de suporte. Fato que não está na base da empresa não pode ser afirmado como fato dela.
- Resposta humana recente, dentro do **Tempo de Silêncio IA (min)** da empresa, faz a IA não responder. O padrão é 60 minutos quando o valor não foi informado. Passado esse tempo sem nova resposta humana, a IA pode voltar. Passar para **Gestão Humana** sem ninguém ter escrito ainda não segura a IA.
- **Encaminhar** e o card usam o funil de processo. O desenho do funil está no Workflow.
- O relatório não envia mensagem e não assume conversa.

## Integridade

- Conversa, canal e conhecimento são da empresa. Outra empresa não aparece na lista.
- Mensagem recebida fica na conversa daquele contato e daquele canal. Não vai para outra conversa.
- Operador vê a conversa atribuída a ele ou a do seu departamento. Administrador vê as da empresa.
- O que não está na base da empresa, nem nos fatos da conversa, não é fato dela. A IA deve perguntar o que falta ou dizer que só ajuda no atendimento da empresa.
- Canal **Desconectado** ou com **Agente HuginFlow** em **Desativado** não responde sozinho. A mensagem recebida, quando o canal chega a gravar, continua na conversa.
- Assumir de outro departamento troca quem conduz o número. A confirmação é obrigatória.

## Erros

### Sem permissão de chat, conhecimento ou canal

No hub vazio: **Seu grupo ou o addon Omni não liberam chat, conhecimento ou canais.**

Na base: **Acesso Interditado.** **Seu grupo de acesso não possui permissão para visualizar a Base de Conhecimento.** Também: **Você não tem permissão para visualizar a base de conhecimento.** **Você não tem permissão para adicionar conhecimento.** **Você não tem permissão para excluir itens da base de conhecimento.**

Nos canais: **Acesso Interditado.** **Seu grupo de acesso não possui permissão para visualizar os Canais Inbound.**

Nos relatórios: **Acesso Interditado.** **Seu grupo não possui permissão para Relatórios.**

Na conversa: **Sem permissão para esta conversa.** **Sem permissão para este card.** **Não autenticado.**

Sem a permissão, o agente diz que a pessoa não tem acesso e pede que fale com o supervisor. Não envia o link. O chat não tem uma frase própria de acesso interditado: sem funil, Pessoas ou edição de card, o card **Chat Omnichannel** não aparece no hub.

### Módulo desligado

Mensagem: **Módulo não habilitado.** O texto pede contato com a RN3.

O que fazer: pedir a liberação à RN3. Não explicar como ligar o módulo.

### IA respondeu por cima de um humano

A caixa avisa que responder assume o controle e a IA pausa. Dentro do **Tempo de Silêncio IA**, uma resposta humana recente impede a resposta automática.

Se a IA escreveu como **Agente de IA** depois de uma pessoa já ter respondido, e ainda dentro desse tempo, isso foge da regra. O que fazer: a pessoa responde de novo na mesma conversa. Não apagar a mensagem do cliente para esconder. Se repetir, pedir um humano. Não ensinar a alterar o tempo de silêncio para quem não abre o cadastro da empresa.

**Gestão Humana** sozinha não prova que a IA deveria estar calada. Sem resposta humana na conversa, a IA ainda pode escrever.

### IA não respondeu e não há registro

A mensagem do cliente precisa aparecer na conversa. Se apareceu e ninguém respondeu, olhe o cabeçalho e o canal.

**Gestão Humana** com resposta humana recente explica o silêncio: a pausa está valendo. A tela não mostra uma linha separada dizendo por que a IA calou. O registro visível é a própria mensagem da pessoa e o estado da conversa.

**Atendimento Robotizado**, canal **Conectado** e **IA em Operação**, com a mensagem do cliente na conversa e sem resposta nenhuma, não é silêncio esperado. O que fazer: conferir se o canal está **Conectado** e se **Agente HuginFlow** está **IA em Operação**. Se os dois estão certos e a resposta não veio, pedir um humano. Não inventar que houve um registro de silêncio se a conversa não mostra a mensagem do cliente.

### Canal desconectado

O cartão diz **Desconectado**. Mensagens: **QR Code ainda indisponível. Tente novamente em alguns segundos.** **Falha ao obter QR Code.** **Falha ao atualizar QR Code.** **Canal de comunicação não configurado.** **Nenhum canal WhatsApp configurado para a empresa.** **Telefone do lead não encontrado (external_id vazio).** **Lead não identificado na conversa.** **Sessão não encontrada.**

O que fazer: em **Canais Inbound**, usar **ESTABELECER CONEXÃO** ou **Adicionar Canal** e ler o QR. **Atualizar QR** se o código não aparecer. Conferir **Agente HuginFlow**. Quem não pode abrir Canais pede ao supervisor. Meta, e-mail, Z-API e API oficial da Meta não se conectam por esta tela: estão como **Breve** ou indisponíveis.

### Resposta inventada fora da base

A IA só pode afirmar o que está na base da empresa ou nos fatos da conversa. Fora disso, a resposta esperada é uma pergunta objetiva, ou: **Posso ajudar apenas com assuntos relacionados ao atendimento desta empresa (nossos departamentos e serviços). Como posso ajudar nesse sentido?**

Preço, prazo, produto ou regra que não está em **Base de Conhecimento** não é fato da empresa. O que fazer: incluir o texto ou o PDF em **Novo Conhecimento**, se a pessoa puder criar. Quem não puder pede ao supervisor. Não tratar este artigo de suporte como se fosse a base da empresa. Não repetir ao cliente um dado que não está lá.

### Anexo e apagar mensagem

Mensagens: **Formato não suportado. Envie PDF ou imagem (PNG, JPG, WEBP).** **Selecione um arquivo válido.** **Arquivo excede o limite de** e o tamanho em MB. **Falha ao enviar anexo.** **Não é possível apagar mensagem do cliente.** **Só é possível apagar mensagens enviadas por você.** **Enviado, mas sem ID do WhatsApp — apagar no celular pode falhar.** **Telefone do cliente não encontrado.**

O que fazer: enviar PDF ou imagem de até 5 MB. Apagar só a própria mensagem.

### Base de conhecimento

Mensagens: **Por favor, selecione apenas arquivos PDF.** **Por favor, selecione um arquivo PDF primeiro.** **O conteúdo de texto está vazio.** **Nenhum arquivo enviado.** **Conteúdo insuficiente para vetorização.** **Falha ao baixar documento.**

O que fazer: colar um texto com conteúdo, ou escolher um PDF. Texto curto demais não entra. Quem não pode criar ou excluir pede ao supervisor.

### A pessoa não aparece

A conversa usa a pessoa já cadastrada em **Pessoas**. Não exige papel. **Desconhecido** e **Sem telefone** indicam cadastro incompleto. No card, sem contato na base, a tela diz para cadastrar um lead com WhatsApp ou telefone. O botão é **Cadastrar novo lead**.

Este artigo não ensina o cadastro. O ajuste é em **Cadastros → Pessoas**. Quem não pode editar pessoas pede ao supervisor.
