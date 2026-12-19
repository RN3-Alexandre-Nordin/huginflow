# Checklist do RAG de suporte

Memória de trabalho. Cada caixa fechada é um pedaço já escrito no arquivo do módulo. Este guia não é o texto que o agente lê.

Não entra customização de cliente. Não entra FinOps: é uso interno da RN3, não é função de usuário. Não entra histórico de versão, cutover nem migration.

## Um arquivo por módulo

São **7 arquivos** no repositório, um por módulo. No Bifrost, cada um vira **um artigo** da base de suporte do Hugin Flow, com o nome do módulo no título.

Não juntar tudo num único texto. A busca devolve um trecho, não o arquivo inteiro. Um manual único também é fatiado. O que o artigo separado acrescenta é o nome do módulo no título de cada trecho, e a troca de um módulo sem republicar os outros. A busca continua olhando todos os artigos. Arquivo separado não isola o módulo.

Não fatiar uma operação por arquivo. O passo a passo, a integridade e o erro da mesma função precisam estar no mesmo artigo, senão o agente explica o clique e esquece a causa do erro.

Este RAG é o do suporte no Bifrost. Não é a base de conhecimento do Omni, que o atendimento da empresa usa no chat.

## Progresso

| # | Arquivo | Artigo no Bifrost | Escrita | Publicado |
|---|---------|-------------------|---------|-----------|
| 1 | `docs/rag/acesso.md` | Acesso e permissões | [x] | [ ] |
| 2 | `docs/rag/cadastros.md` | Cadastros | [x] | [ ] |
| 3 | `docs/rag/estoque.md` | Estoque | [x] | [ ] |
| 4 | `docs/rag/compras.md` | Compras | [x] | [ ] |
| 5 | `docs/rag/workflow.md` | Workflow | [x] | [ ] |
| 6 | `docs/rag/omni.md` | Omni | [x] | [ ] |
| 7 | `docs/rag/crm.md` | CRM comercial | [x] | [ ] |

A ordem da escrita é a da tabela. Acesso primeiro. Cadastros antes de estoque e compras.

## Regra de cada artigo de operação

Cinco blocos, nesta ordem. Marcar a caixa só quando o texto do arquivo já cobre o item.

1. **Funcionalidades** — o que o módulo faz, com o nome da tela.
2. **Operações** — quem vê (addon e permissão), em que estado do documento a ação existe, onde fica no menu, o passo a passo, e o que o sistema grava ao concluir.
3. **Integrações** — o que dispara em outro módulo, e o que não dispara.
4. **Integridade** — a regra do que tem de bater. Sem desenho de banco e sem SQL.
5. **Erros** — a mensagem da tela, a causa provável e o que fazer.

Se o comportamento não estiver no artigo, o agente diz que não sabe e pede um humano.

Quando a consulta de acesso disser que o usuário não pode abrir a tela, o agente não manda o link. Informa que ele não tem acesso àquela função e pede que fale com o supervisor para ajustar o grupo. Não oferece caminho alternativo nem diz como mudar a permissão.

Não criar FAQ separado. A busca devolve um trecho. Dois textos sobre a mesma função competem, e o agente responde por um e esquece o outro. A pergunta “o que é” e a pergunta “como faço” ficam no mesmo artigo do módulo, com o título da pergunta.

Consistência entre módulos entra nos dois artigos, cada um na tela em que o usuário está. Exemplo: em Cadastros, marcar **Funcionário** e **Cadastro ativo** faz a pessoa aparecer na lista de requisitantes. Em Estoque, essa lista só mostra quem está assim; se o nome não aparece, o ajuste é em Pessoas. Não criar um terceiro arquivo de consistências.

## 1. Acesso

Não é um addon. O menu dos outros depende daqui.

- [x] Funcionalidades: entrar no cockpit, ver só os módulos da empresa, grupos de acesso, administração (empresas, usuários, departamentos, grupos)
- [x] Operação: entrar
- [x] Operação: convidar e editar usuário
- [x] Operação: criar grupo e marcar Ver, Criar, Editar e Excluir
- [x] Fora do RAG: ligar ou desligar addon é só da RN3
- [x] Integração: addon desligado esconde o módulo
- [x] Integração: permissão ausente esconde tela ou botão, mesmo com o addon ligado
- [x] Integridade: usuário de uma empresa não vê dado de outra
- [x] Integridade: permissão vem do grupo
- [x] Integridade: addon é por empresa
- [x] Erro: não acho o menu
- [x] Erro: sem permissão — dizer que não tem acesso e pedir que fale com o supervisor; não enviar o link
- [x] Erro: addon desligado
- [x] Erro: usuário sem grupo, ou grupo sem a ação

## 2. Cadastros

- [x] Contexto: o que é e para que serve cada cadastro, no título da pergunta
- [x] Consistência: papel e Cadastro ativo definem em qual lista a pessoa aparece nos outros módulos
- [x] Funcionalidades: Pessoas e papéis, SKUs, famílias, conversões de unidade, de-para do código do parceiro, ativos, serviços
- [x] Operação: incluir e editar cada cadastro. Código do SKU, da família e do ativo é digitado e único na empresa. Código do serviço é gerado (SRV-) e somente leitura
- [x] Operação: marcar papel da pessoa
- [x] Operação: marcar se o SKU controla estoque, lote ou série, e as unidades de estoque, compra e venda
- [x] Operação: ligar código do parceiro a uma pessoa e a um SKU
- [x] Operação: centro de custo do ativo no departamento
- [x] Integração: estoque e compras usam pessoa e SKU
- [x] Integração: serviço entra no pedido de compra
- [x] Integração: de-para resolve código de fora na entrada por XML
- [x] Integração: usuário de login não se cadastra aqui; fica em Acesso
- [x] Integridade: código do SKU único na empresa
- [x] Integridade: requisitante e solicitante com papel Funcionário e Cadastro ativo; fornecedor com papel Fornecedor e Cadastro ativo. Status do relacionamento não filtra a lista
- [x] Integridade: SKU movimentado controla estoque
- [x] Integridade: de-para é um código de parceiro por pessoa, apontando para um SKU
- [x] Integridade: conversão diz quantas unidades de destino saem de uma de origem
- [x] Erro: código repetido
- [x] Erro: pessoa não aparece na lista — falta o papel ou Cadastro ativo desmarcado
- [x] Erro: pessoa não aparece na remessa — Cadastro ativo desmarcado
- [x] Erro: SKU não aparece na compra — falta Cadastro ativo; controlar estoque não é exigido para comprar
- [x] Erro: serviço não aparece na compra — serviço inativo
- [x] Erro: SKU não aparece na movimentação — falta Cadastro ativo ou Controla estoque
- [x] Erro: entrada pede lote, validade ou série porque o SKU está marcado assim
- [x] Erro: código do parceiro sem de-para para aquela pessoa
- [x] Erro: unidade de origem diferente da UM estoque sem conversão. Específica do SKU vale antes da genérica
- [x] Erro: de-para sem pessoa, ou código de parceiro já usado naquela pessoa
- [x] Erro: unidade vazia

## 3. Estoque

- [x] Funcionalidades: locais, configuração, entradas, retiradas, transferências, ajustes, remessas, requisições, saldos, cardex, relatórios, séries
- [x] Operação: criar local; BRANCO e TERCEIROS já nascem com a empresa
- [x] Operação: entrada manual, por planilha no formato Hugin, e por XML de NF-e
- [x] Operação: retirada com justificativa, sem requisição
- [x] Operação: transferência entre locais
- [x] Operação: ajuste de inventário para mais ou para menos
- [x] Operação: remessa, envio, retorno e baixa do que não volta
- [x] Operação: requisição manual, importação no formato padrão Hugin, envio, aprovação ou rejeição, atendimento total ou parcial
- [x] Operação: consultar saldo e cardex
- [x] Operação: abrir relatório
- [x] Operação: atribuir série a saldo antigo; informar série na entrada e na saída
- [x] Estados citados no texto: rascunho, pendente de aprovação, aprovada, atendida, atendida parcial, rejeitada, cancelada
- [x] Integração: confirmar nota de compra gera entrada do material
- [x] Integração: aprovação da requisição pode abrir card no workflow
- [x] Integração: requisitante é pessoa funcionário
- [x] Integração: retirada não é atendimento de requisição
- [x] Integração: remessa não é consumo; o saldo continua da empresa, em poder de terceiro
- [x] Integração: relatório não grava movimento
- [x] Integridade: quantidade que entra ou sai grava movimento e saldo juntos
- [x] Integridade: posição por empresa, SKU, local, lote e série
- [x] Integridade: lote ou série, não os dois; cada série é uma unidade
- [x] Integridade: saldo antigo sem série não sai até o inventário atribuir a série
- [x] Integridade: requisição atendida tem saída ligada a ela
- [x] Integridade: remessa fecha quando retorno mais baixa cobrem o enviado
- [x] Erro: saldo insuficiente
- [x] Erro: requisitante não cadastrado ou sem papel funcionário
- [x] Erro: SKU inválido ou sem controle de estoque
- [x] Erro: série obrigatória
- [x] Erro: quantidade inválida
- [x] Erro: requisição de origem já importada
- [x] Erro: local inexistente
- [x] Erro: aprovação por workflow sem funil configurado
- [x] Validação repetida: a lista de requisitante só mostra pessoa com papel Funcionário e Cadastro ativo. Status não filtra. Se o nome não aparece, o ajuste é em Pessoas
- [x] Validação repetida: o fornecedor da entrada só mostra papel Fornecedor e Cadastro ativo. A mensagem manda cadastrar em Cadastros → Pessoas
- [x] Validação repetida: a remessa aceita qualquer pessoa com Cadastro ativo, em qualquer papel
- [x] Validação repetida: o item da movimentação precisa de Cadastro ativo e Controla estoque. As mensagens mandam alterar em Cadastros → SKUs
- [x] Validação repetida: lote, validade e série obrigatórios vêm das marcas do SKU. Cada série é uma unidade. Lote e série não convivem
- [x] Validação repetida: unidade de origem diferente da UM estoque, sem conversão, recusa a entrada e aponta para Cadastros → Conversões UM. A conversão específica do SKU vale antes da genérica
- [x] Validação repetida: código do parceiro sem de-para daquele fornecedor recusa a entrada por XML e aponta para Cadastros → De-para SKU. Na entrada manual, escolher o SKU Hugin basta

## 4. Compras

- [x] Funcionalidades: solicitações, cotações, pedidos, notas, devoluções, pré-títulos, relatórios, alçada, discrepância de valor
- [x] Operação: abrir solicitação e acompanhar até atendida
- [x] Operação: cotação, proposta de fornecedor, vencedor e geração de pedidos
- [x] Operação: pedido digitado ou por planilha, alçada, aprovação, cancelamento com motivo
- [x] Operação: receber; conferir por caixa se estiver ligado; recebimento de importados se estiver ligado; os dois convivem
- [x] Operação: nota, inclusive XML, com frete, impostos e CFOP; confirmar, ou suspender se o valor passar do percentual
- [x] Operação: devolução por SKU trocado, avaria ou outro
- [x] Operação: consultar pré-título e planilha do contador
- [x] Operação: abrir relatório
- [x] Operação: configurar alçada (primeiro teto sem aprovação; acima do segundo valor, segunda alçada) e a discrepância de valor da nota
- [x] Estados citados: solicitação, cotação, pedido (rascunho, em aprovação, aprovado, recebido, cancelado), nota (rascunho, suspensa, confirmada, cancelada), pré-título; status gerado do pré-título fica reservado
- [x] Integração: depende de pessoa, SKU, serviço e do estoque
- [x] Integração: confirmar nota de material dá entrada no estoque e grava o custo da última compra. Nota suspensa por discrepância não entra no estoque e não gera pré-título
- [x] Integração: nota confirmada gera pré-título; não gera título a pagar
- [x] Integração: condição de pagamento não é copiada para pedido, nota ou pré-título
- [x] Integração: funis podem espelhar aprovação e recebimento
- [x] Integração: devolução não devolve saldo nem emite nota fiscal
- [x] Integridade: pedido recebido tem conferência
- [x] Integridade: divergência de quantidade = recebida menos pedida; divergência de preço = preço da nota menos preço do pedido
- [x] Integridade: frete rateado fica na linha da nota depois da confirmação
- [x] Integridade: pré-título aponta para a nota e não vira conta a pagar
- [x] Integridade: caixa e recebimento de importados não se substituem
- [x] Erro: sem permissão para aprovar
- [x] Erro: valor fora da alçada
- [x] Erro: nota suspensa porque a discrepância de valor passou do percentual
- [x] Erro: pedido ou nota no estado errado
- [x] Erro: XML sem de-para de SKU
- [x] Erro: linha da nota que não grava o frete
- [x] Erro: devolução sem motivo
- [x] Erro: pré-título tratado como título financeiro
- [x] Validação repetida: o solicitante da solicitação e do pedido só mostra papel Funcionário e Cadastro ativo. Status não filtra. O ajuste é em Pessoas
- [x] Validação repetida: o fornecedor da cotação, do pedido, da nota, da devolução e do pré-título só mostra papel Fornecedor e Cadastro ativo
- [x] Validação repetida: o SKU na compra precisa de Cadastro ativo. Controla estoque não é exigido para comprar. Serviço inativo não entra na lista
- [x] Validação repetida: a entrada da nota recusa SKU inativo. SKU sem Controla estoque não entra no estoque e a nota confirma. Acima do percentual de discrepância, a nota fica suspensa e o recebimento não entra
- [x] Validação repetida: o XML da nota resolve o código do fornecedor no mesmo de-para da entrada de estoque e casa com o SKU do pedido. Sem de-para, a nota abre o mesmo cadastro. codigo_fornecedor da planilha é o código da caixa

## 5. Workflow

- [x] Funcionalidades: funis, estágios, cards, relatórios
- [x] Operação: criar e editar funil e estágios
- [x] Operação: mover card e encerrar card
- [x] Operação: excluir funil vazio; inativar funil com cards; reativar
- [x] Operação: filtrar ativos, inativos e todos
- [x] Operação: abrir relatório do workflow
- [x] Integração: requisição de estoque pode abrir card de aprovação
- [x] Integração: compras pode espelhar aprovação e recebimento
- [x] Integração: card pode apontar para uma pessoa
- [x] Integração: relatório não move card; este módulo não é o CRM comercial
- [x] Integridade: funil com cards não é apagado, fica inativo
- [x] Integridade: funil sem cards pode ser excluído com as etapas
- [x] Integridade: card fica num estágio do funil da mesma empresa
- [x] Integridade: aprovação por workflow sem funil, ou funil sem estágio, não abre card
- [x] Erro: funil que não some porque tem cards
- [x] Erro: card de aprovação que não abre
- [x] Erro: relatório sem permissão de ver
- [x] Erro: addon desligado e a opção de aprovação por card some
- [x] Validação repetida: o card pede uma pessoa já cadastrada em Pessoas. A tela chama isso de lead. Não exige papel Funcionário nem Fornecedor. Se a busca não acha, o cadastro é em Pessoas

## 6. Omni

- [x] Funcionalidades: chat, base de conhecimento, canais, relatórios de omni no hub de relatórios
- [x] Operação: atender conversa, assumir ou devolver
- [x] Operação: consultar e manter a base de conhecimento do chat
- [x] Operação: conectar e revisar canal
- [x] Operação: ler o resumo quando a conversa passa para uma pessoa
- [x] Operação: abrir relatório de fila, SLA ou volume
- [x] Integração: pessoa do cadastro pode ser o contato
- [x] Integração: a IA do chat usa a base de conhecimento da empresa, não este RAG de suporte
- [x] Integração: fala humana recente, dentro do tempo de silêncio, faz a IA não responder
- [x] Integridade: conversa, canal e conhecimento são da empresa
- [x] Integridade: mensagem recebida fica ligada à conversa
- [x] Integridade: o que não está na base da empresa não pode ser afirmado como fato dela
- [x] Erro: IA respondeu por cima de um humano
- [x] Erro: IA não respondeu e não há registro
- [x] Erro: canal desconectado
- [x] Erro: usuário sem permissão de chat ou de conhecimento
- [x] Erro: resposta inventada fora da base
- [x] Validação repetida: o contato da conversa é uma pessoa de Cadastros → Pessoas. Não exige papel. Este artigo não ensina a cadastrar a pessoa

## 7. CRM comercial

Artigo curto. O addon não tem operação de vendas. Funil de processo está no workflow.

- [x] Funcionalidades: dizer que o módulo não está disponível
- [x] Operações: nenhuma; não descrever proposta nem pipeline de vendas
- [x] Integrações: nenhuma até o módulo existir
- [x] Integridade: nenhuma até o módulo existir
- [x] Erro: pedido de tela de CRM comercial; o agente informa que não há essa operação e não inventa caminho
- [x] Validação repetida: Pessoas, inclusive com papel Lead, fica em Cadastros. Não é pipeline de vendas. O agente não manda abrir um funil comercial

## Fora desta lista

- [x] FinOps. Uso interno da RN3. Não gerar artigo para o usuário.
- [x] Adapter ou planilha de um cliente. Não gerar.
- [x] Artigo único misturando todos os módulos. Não gerar.
- [x] Fichas de tabela, migrations e roteiro de publicação. Não gerar.
