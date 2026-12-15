# Contrato de integração — HuginFlow e Zebra Print Agent

| Campo | Valor |
|---|---|
| Identificador | B02-C |
| Versão | 0.2.9 |
| Status | Aprovado para implementação (v0.2.1); baseline operacional B05.8.8; layout da etiqueta homologado na impressão integrada |
| Data | 2026-12-15 |
| Protocolo HTTP | `v1` |
| Payload de etiqueta | `print-payload/1` |

Este documento especifica a integração entre o HuginFlow SaaS e os agentes locais de impressão. Não é implementação. Não promete impressão física exatamente uma vez.

Três marcas distinguem o texto:

- **Decisão aprovada** — regra de produto desta revisão.
- **Parâmetro proposto** — valor técnico ainda sujeito à aprovação final.
- **Homologação pendente** — verificação física ou transcrição ainda não feita.

Base compatível preservada dos diagnósticos B02-B.1, B02-B.2 e B02-B.3 e da proposta 0.1.0: fila e auditoria no SaaS, PostgreSQL/Supabase existente, Route Handlers, HTTPS iniciado pelo agente, mesmo contrato para Windows e Android, payload semântico e ZPL gerado no agente.

## 1. Arquitetura

**Decisão aprovada.**

- O HuginFlow centraliza fila, trabalhos, histórico, auditoria, concorrência e permissões.
- Backend: Route Handlers do Next.js (`src/app/api/v1/print-agent/**`).
- Persistência: PostgreSQL já usado pelo Supabase. Sem SQLite, banco local, Redis, BullMQ, fila persistente local ou container adicional nesta fase.
- O agente inicia toda comunicação por HTTPS autenticado, mediante polling. O navegador do operador não fala com `localhost` para imprimir.
- Windows e o futuro Android usam o mesmo contrato. Android é fase posterior de produto; o contrato não espera o pacote Android para fechar a homologação Windows.
- A interface local do agente limita-se a configuração, ativação, diagnóstico e suporte. Não cria trabalhos de etiqueta.
- A UI humana (estações, impressoras, ativação, reimpressão, resolução operacional) usa a sessão do HuginFlow e a matriz de permissões. As rotas do agente não usam essa sessão.

Não reutilizar:

- `integration_outbox`.
- Cookie de login.
- `HUGIN_ADDONS_INTERNAL_SECRET`.
- Claim JWT `empresa_id` ou `is_admin` como identidade da estação.
- `current_empresa_id()` / `is_admin()` nas rotas do agente. Essas funções leem o JWT do usuário. O agente não tem esse JWT.

O tenant sai somente da credencial autenticada. Handler com service role filtra `empresa_id` em toda leitura e escrita. Service role ignora RLS; o filtro no código é obrigatório. Todo endpoint e todo relacionamento desta integração valida o isolamento da empresa.

## 2. O que o agente guarda

**Decisão aprovada.**

O agente mantém somente:

- configuração local;
- credencial protegida pelo sistema operacional;
- logs rotativos já existentes;
- se necessário, um pequeno arquivo JSON de resultado pendente, com gravação atômica.

Esse JSON registra um resultado já apurado que ainda não foi aceito pelo SaaS. Não é fila. Não lista etiquetas. Não autoriza reenvio nem nova transmissão. Ausência do arquivo não comprova ausência de impressão.

Depois de reiniciar, o agente consulta o SaaS (`/reconcile` antes de qualquer claim). Não retoma sozinho trabalho antes autorizado. Trabalho de resultado desconhecido permanece `indeterminado`.

## 3. Modelo conceitual

Prefixo `zpa_`. Toda tabela de negócio carrega `empresa_id` referenciando `empresas.id`, exceto o catálogo global de versões do agente. FKs de estação, impressora, sessão, credencial, código e trabalho exigem a mesma `empresa_id`.

| Existente | Uso |
|---|---|
| `empresas` | Tenant. Estação e trabalho exigem `empresas.ativo = true`. |
| `usuarios` | Operador da sessão. Referência: `usuarios.id`. Sem fusão com o cadastro de pessoas. |
| `cad_locais_estoque` | Vínculo opcional. Não identifica impressora nem estação. |

Pessoas (`lead`, `cliente`, `fornecedor`, `funcionário`) não entram neste contrato. Não há papel “operador” nesse cadastro.

### 3.1 `zpa_estacoes`

| Atributo | Restrição |
|---|---|
| `id` | UUID, PK |
| `empresa_id` | NOT NULL, FK `empresas` |
| `codigo` | NOT NULL. Único em `(empresa_id, codigo)`. Gerado no servidor (`EST-` + sequencial da empresa). Somente leitura na UI. |
| `nome` | NOT NULL |
| `plataforma` | `windows` \| `android` |
| `local_estoque_id` | NULL ou FK `cad_locais_estoque` da mesma empresa |
| `ativo` | boolean, default true |
| `revogada_em` | timestamptz NULL |
| `ultimo_heartbeat_em` | timestamptz NULL |
| `agente_versao` | texto NULL |
| `sistema_operacional` | texto NULL |
| `criada_por` | FK `usuarios.id` NULL |
| `created_at`, `updated_at` | timestamptz |

Estação revogada ou inativa não autentica e não reserva trabalho. Revogação não desfaz impressão já autorizada nem apaga o histórico.

### 3.2 `zpa_codigos_ativacao`

Código temporário de uso único, emitido por humano autorizado, para vincular o agente a uma estação já criada.

| Atributo | Restrição |
|---|---|
| `id` | UUID, PK |
| `empresa_id` | NOT NULL |
| `estacao_id` | NOT NULL, FK da mesma empresa |
| `codigo_hash` | NOT NULL. O código em claro não é persistido. |
| `expira_em` | NOT NULL |
| `usado_em` | timestamptz NULL |
| `usado_por_credencial_id` | UUID NULL |
| `revogado_em` | timestamptz NULL |
| `emitido_por` | FK `usuarios.id` |

Unicidade: no máximo uma linha com `usado_em IS NULL AND revogado_em IS NULL` por `estacao_id` (índice parcial na própria tabela). Código expirado e ainda não revogado continua ocupando essa vaga. Nova emissão, na mesma transação, revoga esse código anterior e só então insere o novo. O consumo é um `UPDATE` condicional: só sucede se ainda não usado, não revogado e `expira_em > now()`.

Localização: índice único em `codigo_hash`. O pedido de ativação não traz `empresa_id`. O servidor calcula o hash do código apresentado e busca essa única linha. A comparação em tempo constante vale para o candidato encontrado. A empresa sai da linha. Não há varredura dos códigos vigentes.

**Parâmetro proposto.** Validade de 15 minutos. Alfabeto sem `0/O` e `1/I`. Entropia mínima de 128 bits antes do hash (pelo menos 26 símbolos desse alfabeto).

### 3.3 `zpa_credenciais`

Credencial individual e revogável da estação. No máximo uma credencial ativa por estação.

| Atributo | Restrição |
|---|---|
| `id` | UUID, PK. `key_id` público. |
| `empresa_id` | NOT NULL |
| `estacao_id` | NOT NULL |
| `secret_hash` | NOT NULL |
| `ativa` | boolean |
| `emitida_em` | timestamptz |
| `revogada_em` | timestamptz NULL |
| `substitui_credencial_id` | UUID NULL |
| `ultimo_uso_em` | timestamptz NULL |

Índice parcial único: uma linha `ativa = true` por `estacao_id`.

Rotação: a nova credencial nasce ativa e a anterior passa a inativa na mesma transação. **Parâmetro proposto:** janela de sobreposição default 0 (corte imediato). Revogação da estação revoga a credencial ativa. Revogação não cancela trabalho já em `em_execucao`, `enviado` ou `indeterminado`, e não apaga autorização já concedida.

### 3.4 `zpa_impressoras`

| Atributo | Restrição |
|---|---|
| `id` | UUID, PK. Identidade interna no HuginFlow. |
| `empresa_id` | NOT NULL |
| `codigo` | **Extensão B04.2.** NOT NULL. Único em `(empresa_id, codigo)`. Gerado no servidor (`IMP-` + sequencial da empresa). Somente leitura na UI. |
| `nome` | NOT NULL |
| `fabricante` | **Extensão B04.2.** Nesta etapa só `zebra`. |
| `modelo` | texto. Baseline física já homologada: Zebra QLn420. O banco não restringe o modelo; o agente só executa modelos que declara suportar. USB, rede e outros modelos, inclusive ZT230, não estão homologados. |
| `classe` | `portatil` \| `mesa` |
| `conexao` | **Extensão B04.2.** `bluetooth` \| `usb` \| `rede`. Só Bluetooth está no caminho homologado. |
| `mac_bluetooth` | MAC normalizado `AA:BB:CC:DD:EE:FF`, obrigatório quando `conexao = bluetooth`, NULL nos demais. Identidade física principal do Bluetooth Classic. Não é MAC de rede. |
| `numero_serie` | texto NULL. Complementar. Não substitui o UUID nem o MAC. |
| `firmware` | texto NULL. Atualizado por evento do agente. |
| `local_estoque_id` | opcional, mesma empresa |
| `ativo` | boolean |
| `bloqueio_envio_em` | timestamptz NULL |
| `bloqueio_envio_motivo` | texto NULL |
| `bloqueio_liberado_em` | timestamptz NULL |
| `bloqueio_liberado_por` | FK `usuarios.id` NULL |

Unicidade: `(empresa_id, mac_bluetooth)` quando o MAC não é nulo. `(empresa_id, numero_serie)` quando o número de série não é nulo.

COM, nome da porta e endereço RFCOMM são parâmetros locais. Não são identidade e não sobem como chave. `~HI` identifica modelo e firmware, não a unidade física. O agente não substitui em silêncio uma impressora por outra do mesmo modelo.

MAC divergente do cadastro gera `impressora_identidade_divergente` e recusa novos envios até um humano confirmar, com auditoria, ou até o cadastro ser corrigido. A confirmação pode atualizar `mac_bluetooth` mantendo o mesmo `id`.

**Decisão de produto (B04.2).** A alteração administrativa de `mac_bluetooth` grava `mac_alterado_em` e `mac_alterado_por` na própria impressora.

**Decisão de produto (B04.4-A).** Enquanto existir sessão `ativa` da impressora, a alteração de `mac_bluetooth`, `classe` ou `conexao` é recusada (`identidade_sessao_aberta`). Trabalho `reservado`/`em_execucao` continua pendente da B05. A sessão nasce com `identidade_fisica_ok = false` e não fica apta à impressão física até o agente verificar o equipamento.

**Homologação pendente.** Mapeamento MAC para COM. Validação física para distinguir unidades do mesmo modelo.

### 3.5 `zpa_sessoes`

Associação temporária operador–estação–impressora. Não existe vínculo permanente operador–impressora.

| Atributo | Restrição |
|---|---|
| `id` | UUID, PK |
| `empresa_id` | NOT NULL |
| `estacao_id` | NOT NULL |
| `impressora_id` | NOT NULL. Seleção explícita. |
| `impressora_classe` | `portatil` \| `mesa`. Cópia feita na abertura, a partir do cadastro da mesma empresa. |
| `operador_usuario_id` | NOT NULL, FK `usuarios.id` da mesma empresa, `usuarios.ativo = true` |
| `status` | `ativa` \| `encerrada` \| `expirada` \| `revogada` |
| `reserva_ate` | timestamptz |
| `iniciada_em`, `encerrada_em` | timestamptz |
| `encerrada_motivo` | `turno` \| `operador` \| `expiracao` \| `revogacao` \| `suporte` \| NULL |
| `identidade_fisica_ok` | boolean. Nasce `false`. B04.4-A não tem operação que a marque verdadeira. |
| `renovada_em` | **Extensão B04.4-A.** timestamptz. Última renovação; na abertura coincide com `iniciada_em`. |

Índice parcial único, só com colunas desta tabela: no máximo uma sessão `status = 'ativa'` por `impressora_id` quando `impressora_classe = 'portatil'`. Outro índice parcial: no máximo uma sessão `ativa` por `(empresa_id, operador_usuario_id)`. Mesa não entra no índice da impressora.

**Decisão de produto (B04.4-B.2).** A operação usa o recurso `impressao_operacao` na matriz de grupos: `view` consulta sessão e equipamentos, `create` abre, `edit` renova e `delete` encerra. Trocar exige `delete` e `create`. `role_global` admin ou superadmin não concede essas ações e não substitui o `empresa_id` do perfil. Cadastro e ativação continuam exclusivos do administrador da empresa. O indicador fica no cabeçalho do cockpit, à esquerda da Ajuda, só com `view`. Estados: sem sessão, sessão aberta, sessão expirada e comunicação indisponível. Sessão aberta não significa impressora conectada nem impressão disponível. A estação é escolhida manualmente até a B05 validar a identidade do agente. A renovação ocorre a cada 40 segundos, com a aba visível, permissão `edit` e atividade nos últimos 15 minutos; a validade segue 120 segundos no servidor. Aba oculta não renova. Ao voltar, a interface consulta o estado real antes de renovar. Sessão expirada não renova e não reabre sozinha. O logout humano encerra a sessão operacional antes de invalidar a autenticação; falha nesse encerramento não impede o logout. A expiração no servidor permanece. Várias abas compartilham a sessão do operador.

**Pendências obrigatórias da B05.** Validar a identidade física do agente antes de qualquer impressão. Não indicar conectividade nem impressão disponível antes disso. Heartbeat do agente, fila de trabalhos e limite das rotas de polling continuam fora desta etapa. Auditoria administrativa e a segurança de produção já registradas neste contrato permanecem pendentes.

**Decisão de produto (B04.4-A).** Prazo inicial `reserva_ate = now() + 120 segundos`, relógio do servidor, sem heartbeat nesta etapa. Abrir, consultar, renovar e encerrar consolidam sessões com `reserva_ate` vencido para `expirada` / motivo `expiracao`. Renovação não aceita sessão expirada, encerrada ou com operador, empresa, estação, credencial ou impressora desautorizados. Encerrar a sessão de outro operador exige autorização administrativa explícita do backend. Não há encerramento silencioso da sessão vigente para abrir outra. A sessão não autoriza impressão física.

**Requisito obrigatório da B05.** Não liberar impressora com execução física pendente ou indeterminada sem resolução segura. A expiração da sessão não pode provocar duplicidade de impressão. Trabalhos pendentes não passam automaticamente a outro operador. A consolidação de B04.4-A só altera `zpa_sessoes`.

Mesa: mais de uma sessão ativa é lícita. A execução continua serializada pelo trabalho (seção 6). Portátil: segunda sessão ativa na mesma impressora recebe `409`.

Troca de turno encerra a sessão anterior com motivo `turno` e abre outra. Não herda reserva, autorização de transmissão nem trabalho antigo. Trabalho da sessão encerrada que ainda não tenha `execucao_iniciada_em` encerra sem envio.

### 3.6 `zpa_trabalhos`

| Atributo | Restrição |
|---|---|
| `id` | UUID, PK |
| `empresa_id` | NOT NULL |
| `chave_idempotencia` | NOT NULL. Única em `(empresa_id, chave_idempotencia)`. |
| `payload_hash` | NOT NULL. Hash canônico do payload semântico. |
| `impressora_id` | NOT NULL. Impressora da solicitação de origem. |
| `estacao_id` | NOT NULL. Estação que originou a solicitação. |
| `sessao_id` | NOT NULL. Sessão que originou a solicitação. Não é preenchido na reserva. |
| `operador_usuario_id` | NOT NULL, FK `usuarios.id`. Operador da solicitação. A reserva não o substitui. |
| `etiqueta_ref` | texto NOT NULL. Referência opaca da etiqueta de caixa no módulo de origem. O agente não interpreta o domínio. |
| `template_id` | NOT NULL |
| `template_versao` | NOT NULL, inteiro |
| `payload` | JSONB, contrato `print-payload/1` |
| `quantidade_autorizada` | inteiro. Nesta fase o valor é 1. |
| `correlacao_id` | texto NOT NULL |
| `status` | seção 6 |
| `reserva_id` | UUID NULL. Muda a cada reserva nova. Não se reutiliza para nova transmissão. |
| `reservado_por_estacao_id` | UUID NULL. Na reserva, deve ser igual a `estacao_id`. Não substitui a estação de origem. |
| `validade_operacional_ate` | timestamptz NOT NULL. Prazo em que o trabalho ainda pode ser reservado e autorizado. Distinto do prazo de espera da interface, da reserva, da execução e da reconciliação. |
| `reservado_ate` | timestamptz NULL. Prazo da reserva, anterior ao start. |
| `execucao_iniciada_em` | timestamptz NULL. Gravado no servidor antes de autorizar a comunicação com a impressora. |
| `execucao_prazo_ate` | timestamptz NULL. Prazo de execução, distinto do prazo de reserva. |
| `reconciliacao_prazo_ate` | timestamptz NULL. Prazo para o agente reportar fato já ocorrido. Não autoriza impressão. |
| `transmissao_autorizada_em` | timestamptz NULL |
| `bytes_enviados` | `desconhecido` \| `nenhum` \| `parcial` \| `integral` |
| `trabalho_origem_id` | UUID NULL. Reimpressão. |
| `resultado_em` | timestamptz NULL |
| `resultado_codigo` | texto NULL |
| `created_at`, `updated_at` | timestamptz |

Índices parciais únicos na própria tabela:

- no máximo uma linha por `impressora_id` com `status IN ('reservado', 'em_execucao')` — exclusividade de execução da impressora;
- no máximo uma linha por `(empresa_id, operador_usuario_id)` com `status IN ('disponivel', 'reservado', 'em_execucao')` — um trabalho aberto por operador, inclusive entre abas e sessões concorrentes.

`FOR UPDATE SKIP LOCKED` sozinho não garante nenhuma das duas. `SKIP LOCKED` pode ordenar a disputa entre transações. A constraint rejeita a segunda reserva da mesma impressora e o segundo trabalho aberto do mesmo operador.

Falha antes da reserva não apaga o trabalho nem o vínculo de origem. O evento de auditoria guarda empresa, operador, estação, impressora e sessão.

### 3.7 `zpa_eventos`

Auditoria append-only. Presença relevante, identidade, revogação, transição de trabalho, bloqueio, recuperação Bluetooth, atualização e diagnóstico pedido. Não inclui cada poll ocioso nem o fluxo contínuo de logs locais.

| Atributo | Restrição |
|---|---|
| `id` | UUID, PK |
| `empresa_id` | NOT NULL |
| `estacao_id`, `impressora_id`, `trabalho_id`, `sessao_id` | NULL |
| `tipo` | texto controlado |
| `nivel` | `info` \| `aviso` \| `erro` |
| `payload` | JSONB sem segredo |
| `created_at` | timestamptz |

Heartbeat estável só atualiza `zpa_estacoes.ultimo_heartbeat_em`. Evento nasce quando o estado muda.

### 3.8 `zpa_agente_versoes`

Catálogo global, sem `empresa_id`. Download continua autorizado pelo backend.

| Atributo | Restrição |
|---|---|
| `id` | UUID, PK |
| `versao` | SemVer NOT NULL |
| `plataforma` | `windows` \| `android` |
| `arquitetura` | `x64` \| `arm64` \| `universal` |
| `protocolo_minimo` | texto |
| `protocolo_maximo` | texto NULL |
| `sha256` | NOT NULL, hex. Checksum do pacote. Não autentica o publicador. |
| `assinatura_algoritmo` | NOT NULL. Proposta: `ed25519`. |
| `assinatura_object_path` | NOT NULL. Objeto da assinatura no mesmo bucket privado do pacote, distinto de `object_path`. |
| `object_path` | NOT NULL |
| `status` | `ativa` \| `retirada` \| `rollback` |
| `publicada_em` | timestamptz |

Único: `(versao, plataforma, arquitetura)`.

## 4. Fluxo operacional da conferência

**Decisão aprovada.** O módulo de origem obedece estas regras; o agente não as implementa na UI de conferência.

- Uma leitura de caixa por vez por operador, inclusive entre abas.
- A conferência é registrada independentemente da impressão.
- A próxima leitura fica bloqueada enquanto o trabalho corrente não tem desfecho de interface: `enviado`, `falha_segura`, `indeterminado`, ou o prazo de espera da interface.
- Ao vencer esse prazo, a interface libera a próxima leitura e, na mesma transação, invalida qualquer autorização ainda não concedida daquele trabalho (`disponivel` ou `reservado` sem `execucao_iniciada_em` passam a `falha_segura`). Liberar a interface não autoriza execução tardia.
- Trabalho já autorizado (`em_execucao`) e sem resultado permanece indeterminado no caminho da seção 6 e respeita o bloqueio de segurança da impressora. A tela pode seguir; o trabalho antigo não executa depois.
- O fluxo normal não pede confirmação física da etiqueta.
- Falha de impressão não desfaz conferência nem movimentação de estoque.
- Com a impressora indisponível, template incompatível, sessão encerrada ou validade operacional vencida, a conferência pode seguir e o trabalho ainda não iniciado encerra sem envio. Não fica aguardando disparo automático. A etiqueta só sai de novo por reimpressão explícita.
- Trabalho com prova de que a comunicação com a impressora não começou é encerrado sem envio (`falha_segura`). Não volta para fila automática.
- Trabalho de resultado desconhecido fica `indeterminado`. Não é recolocado na fila.

## 5. Reimpressão

**Decisão aprovada.**

- Há botão individual de reimpressão na listagem de SKU das caixas.
- Qualquer caixa da listagem pode ser reimpressa, não só a última, qualquer que seja o resultado anterior.
- O trabalho novo preserva conteúdo, SKU, QR Code e código de barras originais. Aponta `etiqueta_ref` e `trabalho_origem_id`.
- Não altera conferência, quantidade nem movimentação de estoque.
- Usa a impressora da sessão operacional atual, não um vínculo histórico.
- Não exige justificativa nem aprovação administrativa individual.
- A permissão é a ação de reimprimir na matriz RBAC. O Route Handler da UI bloqueia mesmo que o botão apareça.
- O registro automático guarda operador (`usuarios.id`), estação, impressora, data e hora.
- Duplo clique e retry usam a mesma chave de idempotência e devolvem o mesmo trabalho. Chave igual com payload diferente é `409 idempotency_conflict`. Enquanto existir trabalho não terminal daquela `etiqueta_ref`, outro clique novo recebe `409 reprint_in_flight`.
- Inicialmente, um trabalho autoriza uma etiqueta física (`quantidade_autorizada = 1`).

## 6. Estados e concorrência

Operadores em impressoras diferentes trabalham em paralelo. Portátil tem sessão exclusiva. Mesa compartilha a impressora com trabalhos serializados. O trabalho já nasce com `empresa_id`, `estacao_id`, `impressora_id`, `sessao_id` e `operador_usuario_id`. A reserva valida esses vínculos e grava `reservado_por_estacao_id` igual à estação de origem. Não troca operador nem sessão.

| Estado | Significado |
|---|---|
| `disponivel` | Trabalho criado para a tentativa corrente, dentro de `validade_operacional_ate`. Ainda não reservado. Não é estoque de etiquetas para disparo futuro. |
| `reservado` | Lease validado contra a estação, a sessão, o operador e a impressora de origem. Nenhum dado de impressão enviado. |
| `em_execucao` | O servidor já gravou o início. A autorização de transmissão está válida para uma comunicação, até `execucao_prazo_ate`. |
| `enviado` | Transmissão integral concluída conforme a baseline homologada da QLn420. Não garante impressão física. Não exige fechar a sessão Bluetooth. |
| `falha_segura` | Prova de que nenhum dado de impressão foi enviado. Terminal para automação. |
| `indeterminado` | Envio parcial ou resultado desconhecido. Terminal para automação. |
| `cancelado` | Terminal por ação humana, só antes do início da execução. |

Não existe estado “impresso”.

Expirar um prazo não comprova que a comunicação física terminou.

### 6.1 Cinco prazos

| Prazo | Começa | Efeito ao vencer |
|---|---|---|
| Espera da interface | criação do trabalho na conferência | Libera a próxima leitura. Na mesma transação, autorização ainda não concedida daquele trabalho vai a `falha_segura`. Não autoriza execução tardia. |
| Validade operacional (`validade_operacional_ate`) | criação do trabalho | Trabalho ainda não iniciado encerra sem envio. Não permanece `disponivel`. |
| Reserva (`reservado_ate`) | claim, status `reservado` | Se `execucao_iniciada_em` é nulo, encerra sem envio em `falha_segura`. Não reabre a fila. |
| Execução (`execucao_prazo_ate`) | start bem-sucedido | Fim da validade da autorização de transmissão. Não prova fim do I/O. Vai a `indeterminado` e bloqueia novos envios da impressora. |
| Reconciliação (`reconciliacao_prazo_ate`) | início da execução | Janela para o agente informar fato já ocorrido. Não autoriza start nem nova transmissão. |

A espera da interface e a validade operacional não se confundem com reserva, execução ou reconciliação. Trabalho já autorizado segue o prazo de execução e o bloqueio da impressora.

**Parâmetro proposto, sujeito à prova de conceito.** Reserva 45 s. Execução 180 s. Reconciliação 180 s, contados do start. Sessão 120 s, renovada por heartbeat com sessão ativa. Espera da interface e validade operacional: valores numéricos ainda não fixados; a validade operacional do trabalho não concedido não ultrapassa a liberação da interface. Polling ativo: 1 s (seção 9).

### 6.2 Reserva

Um statement, no tenant da credencial, só reserva se a sessão, o operador, a estação e a impressora do trabalho forem os da solicitação de origem, se `validade_operacional_ate` e a sessão ainda estiverem vigentes, se não houver outra linha `reservado` ou `em_execucao` daquela impressora, se o operador não tiver outro trabalho aberto, e se `bloqueio_envio_em` estiver nulo. `SKIP LOCKED` evita espera; as unicidades da seção 3.6 são a garantia. Violação da constraint não entrega o trabalho.

Poll sem sessão ativa, durante preparação de atualização, com impressora bloqueada, com template incompatível, ou sem trabalho vigente, não reserva. Template incompatível ou validade vencida encerra sem envio em vez de deixar o trabalho `disponivel`. Devolve `jobs: []`. Evento só quando o estado muda.

### 6.3 Idempotência

- A mesma `(empresa_id, chave_idempotencia)` com o mesmo `payload_hash` devolve o trabalho existente.
- A mesma chave com hash diferente responde `409 idempotency_conflict` e não grava outro trabalho.
- Start repetido com o mesmo `reserva_id`, já em `em_execucao`, devolve o mesmo registro (`200`) e `reuse_allowed: false`. Não é nova autorização de transmissão. Resposta repetida não pode ser usada para transmitir.
- Resultado repetido com o mesmo `reserva_id` e o mesmo desfecho devolve `200` sem segundo evento de transição.
- `reserva_id` diferente, reserva vencida ou status terminal responde `409` e não altera estado, salvo consolidação já feita do prazo.

A autorização de um `reserva_id` não pode ser usada para uma segunda transmissão física.

### 6.4 Início

`POST .../jobs/{id}/start` só sucede a primeira vez se:

- a credencial é a da estação que reservou;
- `reserva_id`, sessão, operador e impressora conferem e a reserva não venceu;
- a identidade física confere;
- a impressora não está com bloqueio de envio;
- na mesma transação o servidor grava `em_execucao`, `execucao_iniciada_em`, `transmissao_autorizada_em`, `execucao_prazo_ate` e `reconciliacao_prazo_ate`.

A resposta `200` com `reuse_allowed: true`, ainda dentro de `execution_deadline`, é a única autorização para a transmissão daquela reserva. Sem esse commit, o agente não transmite. A autorização não vale depois do prazo, depois de reinício do agente nem na repetição da resposta. Se o processo cair depois do commit e antes de qualquer evidência local, o resultado é desconhecido: na subida o agente não transmite de novo; a reconciliação marca `indeterminado`. Encerrar a operação de transmissão não encerra a sessão Bluetooth.

### 6.5 Resultado

| `outcome` | Evidência | Novo estado | `bytes_enviados` |
|---|---|---|---|
| `falha_segura` | nenhum dado de impressão saiu | `falha_segura` | `nenhum` |
| `enviado` | transmissão integral concluída na sessão Bluetooth persistente, conforme a baseline homologada | `enviado` | `integral` |
| `indeterminado` | parcial, queda sem prova, ou desconhecido | `indeterminado` | `parcial` ou `desconhecido` |

`falha_segura` com bytes parciais ou integrais é `422`. `enviado` com bytes que não sejam `integral` é `422`.

`indeterminado` não volta a `disponivel` e não é reenviado por poll, retry, reconciliação, atualização do agente ou recuperação Bluetooth.

Ao entrar em `indeterminado` por queda, prazo ou desconhecimento, a impressora recebe `bloqueio_envio_em`. Claims seguintes dessa impressora não autorizam envio.

Resultado tardio, com a mesma reserva, depois de o trabalho já estar terminal, grava evidência auditável e não altera o estado. Não autoriza nova transmissão e não libera a impressora.

### 6.6 Bloqueio e resolução operacional

O bloqueio é temporário no sentido operacional: impede novos envios enquanto houver risco de a execução anterior ainda estar ativa. Um timer sozinho não levanta o bloqueio, porque a expiração não prova o fim da comunicação. Recuperação Bluetooth, sozinha, também não prova.

Liberação automática tem prioridade quando o agente comprova as duas condições: a transmissão anterior terminou e não existe execução anterior pendente capaz de produzir outra etiqueta. Sessão Bluetooth saudável permanece aberta. Fechar o link não é requisito.

Sem evidência suficiente, um usuário da empresa com a permissão específica de resolução de bloqueio registra a liberação, com instrução simples na interface e auditoria (`bloqueio_liberado_em`, `bloqueio_liberado_por`). Falha operacional comum não exige a RN3. A liberação não autoriza reenvio automático. A reimpressão, se desejada, é ação explícita da seção 5.

### 6.7 Quedas

| Momento | Efeito |
|---|---|
| Rede cai depois da reserva e antes do start | Sem `execucao_iniciada_em`, o fim do prazo encerra em `falha_segura`. Sem refila automática. |
| Rede cai depois do start `200` e antes do resultado | Permanece `em_execucao`. Não volta à fila. No prazo de execução, `indeterminado` e bloqueio da impressora. |
| Agente reinicia sem arquivo de resultado e o servidor está em `em_execucao` | Não retoma a transmissão. Reconciliação marca `indeterminado`. |
| Arquivo de resultado pendente existe e o SaaS ainda está `em_execucao` | O agente só reporta o fato gravado (`/result`). Não imprime de novo. |
| Bluetooth cai antes de qualquer dado, com prova da pilha | `falha_segura`. |
| Bluetooth cai no meio do buffer ou sem prova | `indeterminado`. Sem reenvio automático. |
| Credencial revogada durante a execução | Pedidos seguintes `401`. O trabalho não volta a `disponivel`. O prazo marca `indeterminado` se o resultado não chegar. Resultado ainda em `em_execucao`, com a mesma reserva e credencial sucessora da mesma estação, na rotação explícita, transiciona o estado. Resultado tardio com estado já terminal só entra como evidência; não muda estado, não transmite e não libera a impressora. |
| Sessão expira em `reservado` | Encerra sem envio se a execução não começou. |
| Sessão expira em `em_execucao` | Não entrega a impressora a outro envio. Aguarda resultado, reconciliação ou bloqueio por indeterminado. |

Reconciliação nunca cria reserva, nunca chama start e nunca autoriza impressão. Considera trabalhos que o servidor conhece para aquela estação e que o agente não apresentou: não iniciados são encerrados sem envio; iniciados sem fato local comprovado ficam `indeterminado`.

Trabalhos com validade, reserva ou execução vencidas são consolidados no PostgreSQL já existente, na próxima requisição do SaaS que leia a empresa (conferência ou rota do agente), mesmo com o agente offline. Não há container, fila nem serviço de mensageria novos para esse vencimento. Atualização do agente e recuperação Bluetooth não disparam esses trabalhos.

## 7. Autenticação e segurança

### 7.1 Ativação

1. Humano com permissão cria a estação e emite um código.
2. O servidor grava só o hash e devolve o código em claro uma vez.
3. `POST /api/v1/print-agent/activation` recebe código, plataforma e versão. Não recebe `empresa_id`.
4. O servidor calcula o hash, localiza a linha pelo índice único de `codigo_hash` e compara em tempo constante só esse candidato. A empresa sai da linha encontrada. Código inválido, usado, revogado ou expirado devolve o mesmo `401`. Não varre os códigos vigentes.
5. Em uma transação: consome o código, gera `key_id` e segredo, grava `secret_hash`, devolve o segredo uma única vez.

Perda da resposta: o código já foi consumido e o segredo não é reexibido. A reativação segura revoga a credencial emitida que o agente não conseguiu guardar, se ela existir, e emite outro código de uso único. Se o código anterior apenas expirou e segue não revogado, a nova emissão o revoga na mesma transação antes de gravar o novo. Não há segunda leitura do mesmo segredo.

### 7.2 Credencial em repouso

**Decisão técnica (B03-B).** Segredos desta integração são de alta entropia, não senhas memorizadas. A validação é HMAC-SHA256 com a chave exclusiva `ZPA_HMAC_SECRET` (mínimo de 256 bits), comparação em tempo constante, depois de localizar a credencial pelo `key_id`. O código de ativação usa outro domínio HMAC. Não há fallback se a chave estiver ausente ou curta. Hash lento de senha não é exigido para esse material.

Agente:

- Windows: proteção nativa do usuário da sessão (DPAPI ou Credential Manager).
- Android, na fase posterior: Android Keystore, chave não exportável.

O segredo não entra em log, evento, diagnóstico remoto nem backup de suporte.

### 7.3 Pedidos do agente

- `Authorization: Bearer <key_id>.<secret>`
- `X-Agent-Protocol: v1`
- `X-Agent-Version: <semver>`

O servidor carrega a credencial, recusa se inativa, se a estação está inativa ou revogada, ou se a empresa está inativa, e só então confere o HMAC. Não há refresh token. Falha repetida não revela se o `key_id` existe.

### 7.4 Proxy

Bypass apenas do prefixo `/api/v1/print-agent`, para não redirecionar a `/login` por falta de cookie. O bypass não autentica. Não alargar o prefixo.

### 7.5 RBAC humano

Cada operação humana tem ação própria na matriz `grupos_acesso.permissoes`. Permissão genérica de editar o recurso não autoriza as demais.

| Operação | Ação distinta |
|---|---|
| Cadastro de estação e impressora | criar / editar cadastro |
| Emissão de código de ativação | ativar |
| Revogação de estação ou credencial | revogar |
| Reimpressão | reimprimir |
| Resolução de bloqueio de envio | resolver bloqueio |
| Diagnóstico remoto | diagnosticar |
| Publicação de versão do agente | publicar versão |

**Decisão de produto (B03-B).** Cadastro de estação e impressora, ativação, revogação e alteração de identidade física são exclusivos do administrador da empresa. As telas futuras ficam no menu Configurações. A matriz atual (`view`, `create`, `edit`, `delete`) permanece; não há ação global nova nesta etapa. Editar, sozinho, não autoriza essas operações. Recursos independentes entram na B04. Nesta etapa não há tela nem endpoint humano: as funções de emissão e revogação só podem ser executadas pelo backend (`service_role`).

**Decisão de produto (B04.1-B).** O cadastro de estações fica em Administração → Gestão de impressão (`/cockpit/configuracoes/impressao/estacoes`). O acesso é o grupo administrativo da própria empresa (`is_admin` e o mesmo `empresa_id`). `role_global` e a permissão genérica `edit` não autorizam. A tela cria e atualiza nome, plataforma, local de estoque e situação cadastral. Inativar o cadastro não chama `zpa_revogar_estacao` e não emite credencial ao reativar. Plataforma não muda enquanto existir credencial ativa. Heartbeat ainda não existe: a lista não classifica estação como online. Sessões, histórico e monitoramento permanecem fora desta tela. A emissão, a revogação da credencial e a reativação do agente passam a existir na mesma tela a partir da B04.3.

**Decisão de produto (B04.3).** A administração da ativação fica na edição da estação, aba Operação, sem menu novo. O administrador da empresa emite o código, revoga a credencial e reativa o agente. A empresa sai só do perfil autenticado. A emissão comum usa `zpa_emitir_codigo_ativacao` com `p_revogar_credencial = false` e recusa estação inativa, estação revogada, empresa inativa e credencial ativa. Reemitir um código ainda não usado revoga o anterior na mesma transação. A reativação, com confirmação, chama `zpa_reativar_estacao` quando `revogada_em` está preenchido e emite outro código com `p_revogar_credencial = true`. Revogar a credencial usa `zpa_revogar_credencial`: não apaga a estação, não altera a identidade cadastral e não promete interromper operação física já iniciada. O código em claro volta só na resposta da emissão, vale 15 minutos e não é relido. `emitido_por` recebe o usuário autenticado; se a autoria não gravar, o código recém-emitido é revogado e não é exibido. A interface não guarda o código em armazenamento do browser, URL ou log. A lista distingue estação inativa, estação revogada, aguardando ativação, ativada e credencial revogada, sem tratar isso como conectividade.

**Decisão de produto (B04.2).** O cadastro de impressoras fica no mesmo hub (`/cockpit/configuracoes/impressao/impressoras`), com o mesmo administrador da empresa. A tela lista, pesquisa, pagina, cria e edita. Não ativa agente, não abre sessão, não enfileira trabalho e não apaga a impressora. A lista mostra a situação cadastral e, à parte, “Não monitorada”. Não classifica a impressora como conectada, disponível ou em uso. Firmware e bloqueio de envio são somente leitura e continuam nulos até o agente.

O agente não tem grupo de usuário. A autorização dele é credencial individual revogável, sessão vigente e reserva do trabalho. O tenant sai só dessa credencial.

### 7.6 Abuso

**Decisão técnica (B03-B),** por `key_id` e por IP. A ativação conta tentativas no PostgreSQL (`zpa_ativacao_limites`): 10 em 15 minutos, resposta `429` com `Retry-After`, limpeza de janelas com mais de um dia e sem segredo no registro. O limite só usa um IP de proxy confiável. O proxy atual não fornece esse IP; a rota recusa a ativação com `503` em vez de aceitar cabeçalho do cliente. O limite das rotas de polling fica para a B05.

**B03-D — homologação no DEV.** O histórico remoto ficou só em `20261207175523` (`zpa_auth_schema`). O arquivo local, antes `20261207145000_zpa_auth.sql`, foi renomeado para `20261207175523_zpa_auth.sql` depois de o MD5 do SQL (LF) coincidir com o statement aplicado. O registro `20261207175450` continha apenas o comentário de placeholder e foi removido do histórico. A versão `20261207145000` não foi marcada como aplicada. O arquivo não consta de commit, tag ou branch publicada.

A chave `ZPA_HMAC_SECRET` fica só no `.env.local` do DEV, coberto por `.env*`. Se já houver valor com pelo menos 32 bytes, ele é preservado. Valor ausente é gerado com 32 bytes aleatórios em Base64. Chave inválida não é substituída. Produção não recebe essa chave nesta etapa.

No DEV, `ZPA_ACTIVATION_LOCAL=1` só vale com `NODE_ENV=development` e URL de loopback (`127.0.0.1`, `localhost` ou `::1`). Todas essas ativações compartilham o identificador fixo `zpa-local-dev`, sem ler `X-Forwarded-For` nem outro cabeçalho de IP. O limite continua 10 tentativas em 15 minutos. Fora dessas três condições a rota responde `503`. A flag não abre a rota em produção.

**B03-E.** O HTTP 500 vinha da compilação Edge de `src/instrumentation.ts`, que importava `src/lib/supabase/env.ts` com `fs` estático. O `register` agora só carrega esse módulo quando `NEXT_RUNTIME` é `nodejs`. A leitura do carimbo usa `process.getBuiltinModule`, sem import estático de `fs` ou `path`. A conferência do carimbo no Node permanece. No DEV em `127.0.0.1:3017`, health e login responderam 200 e a ativação HTTP passou: credencial única, reutilização, código inválido, expirado e revogado, concorrência, plataforma divergente, empresa e estação inativas, `429` com `Retry-After`, cabeçalho de IP ignorado, autenticação da credencial, revogação e isolamento entre empresas. Segredos não apareceram no log nem no erro.

Pendência obrigatória antes de publicar: validar o Traefik real, identificar proxies intermediários, impedir acesso ao backend fora da borda confiável, definir a identificação segura do IP e configurar a mesma `ZPA_HMAC_SECRET` em todas as réplicas. Infraestrutura não foi alterada nesta etapa.

Cadastro de estação e impressora, ativação, revogação e alteração de identidade física continuam exclusivos do administrador da respectiva empresa, no menu Configurações.

| Rota | Limite inicial |
|---|---|
| Ativação | 10 / 15 min / IP |
| Poll de trabalhos | 90 / min / credencial |
| Heartbeat SaaS | 12 / min / credencial |
| Resultado e eventos | 60 / min / credencial |

Acima do limite: `429` com `Retry-After`.

### 7.7 O que não identifica a estação

Cookie, segredo global de addons, claim JWT, parâmetro `empresa_id`, CNPJ na URL, COM, `~HI` ou modelo.

## 8. Bluetooth QLn420

**Decisão aprovada.** A baseline homologada permanece integral: sessão Bluetooth persistente, heartbeat, recuperação e gerenciamento de handles da QLn420. A transmissão de uma etiqueta termina sem fechar essa sessão. Recuperar o link não recupera trabalhos antigos e não reenvia etiqueta de resultado incerto. Fechar handle continua proibido fora do fechamento seguro já homologado.

| Parâmetro homologado | Valor |
|---|---|
| Heartbeat do link | 10 s |
| Detecção de queda | duas falhas consecutivas |
| Janela de recuperação automática | 60 s |
| Intervalo entre tentativas | 5 s |
| Máximo de tentativas | 12 |
| Tentativas paralelas | proibidas |
| Abandono de handle | proibido se não for o fechamento seguro já homologado |
| Depois do esgotamento | reconexão somente manual |

Este heartbeat é do link Bluetooth. Não é o heartbeat HTTPS da seção 9.

## 9. Protocolo HTTP

Base: `/api/v1/print-agent`. JSON. Autenticação da seção 7, exceto a ativação.

**Parâmetro proposto** (relógio do SaaS, distinto do Bluetooth):

| Parâmetro | Valor inicial |
|---|---|
| Poll com sessão ativa | 1 s |
| Poll ocioso | 20 s |
| Heartbeat HTTPS | 30 s (intervalo normal). O servidor recusa atualização com menos de 5 s desde o último heartbeat válido da estação (`429`, `Retry-After`). Isso limita a 12 gravações por minuto. |
| Backoff após `429`, `5xx` ou rede | 2 s, 4 s, 8 s, teto 60 s, com jitter |
| Timeout HTTP do agente | 15 s |
| URL assinada de pacote | 5 min |

O servidor envia `server_time`. O agente não decide expiração de reserva pelo relógio local; obedece `reservado_ate` e os prazos devolvidos.

| HTTP | `error` | Quando |
|---|---|---|
| 400 | `invalid_body` | JSON ou campo inválido |
| 401 | `unauthorized` | Credencial ou código inválido |
| 403 | `station_inactive` | Estação ou empresa inativa |
| 403 | `printer_blocked` | Bloqueio de envio ativo |
| 404 | `not_found` | Fora do tenant ou inexistente |
| 409 | `reservation_mismatch` | Reserva vencida ou substituída |
| 409 | `session_conflict` | Portátil ocupada ou sessão divergente |
| 409 | `identity_mismatch` | MAC divergente |
| 409 | `illegal_transition` | Estado não admite a operação |
| 409 | `idempotency_conflict` | Mesma chave, payload diferente |
| 409 | `reprint_in_flight` | Já há trabalho não terminal da etiqueta |
| 422 | `unsupported_template` | Par de template não declarado |
| 429 | `rate_limited` | Limite |
| 503 | `unavailable` | Banco indisponível |

Corpo: `{ "error": "...", "request_id": "..." }`.

### 9.1 Ativação

`POST /activation`

```json
{ "code": "K7NP-QRST-UVWX-YZAB-CDEF-GH2M-JK", "platform": "windows", "agent_version": "0.2.0" }
```

```json
{
  "key_id": "8f1c2b4a-1d2e-4a3b-9c8d-111111111111",
  "secret": "devolvido-uma-vez",
  "station_id": "7e0b1a22-aaaa-4bbb-8ccc-222222222222",
  "protocol": "v1"
}
```

### 9.2 Heartbeat

**Decisão aprovada (B05.2-B).** `POST /api/v1/print-agent/heartbeat` está implementado. Autenticação Bearer individual e `X-Agent-Protocol: v1`. A identidade sai só da credencial. `empresa_id` e `station_id` do corpo são ignorados.

Corpo aceito nesta etapa:

```json
{ "agent_version": "0.2.0", "protocol": "v1", "os": "Windows 11" }
```

Não envia MAC nem impressora. O relógio é o do PostgreSQL (`clock_timestamp`). Um pedido atrasado não faz `ultimo_heartbeat_em` regredir. A função `zpa_registrar_heartbeat` trava a estação, revalida empresa, estação e credencial ativa e só então grava `ultimo_heartbeat_em`, `agente_versao` e `sistema_operacional`. Não há tabela de eventos.

Resposta `200`: `{ "server_time": "...", "station_active": true }`. Erros: `400 invalid_body`, `401 unauthorized`, `403 station_inactive`, `429 rate_limited` com `Retry-After`, `503 unavailable`. O corpo de erro é `{ "error", "request_id" }`.

Presença na listagem administrativa, calculada na leitura e não gravada: **Online** se o último heartbeat tem no máximo 90 s e a estação está ativa, não revogada e com credencial ativa; **Offline** se já houve heartbeat e essa condição falhou; **Sem comunicação** se `ultimo_heartbeat_em` é nulo. Estação inativa ou revogada não aparece Online. Presença do agente não é Bluetooth nem impressora disponível.

### 9.2.1 Troca operacional de impressora (B05.4-C)

A troca tem duas fases. O operador reserva a nova impressora em `POST /api/print-agent/session/swap` (cookie, permissões `delete` e `create` de `impressao_operacao`). A sessão anterior permanece a mesma até o agente confirmar a identidade física. `POST /api/print-agent/session/swap/cancel` só vale em `solicitada` com `agente_iniciou = false`. Depois do início físico a resposta é `cancelamento_inseguro`.

O agente usa `Authorization: Bearer <key_id>.<secret>` e `X-Agent-Protocol: v1`. Empresa, estação e credencial saem só de `authenticatePrintAgent`. `empresa_id` e `estacao_id` do corpo são ignorados. O agente não escolhe outra impressora.

| Método | Caminho | Efeito |
|---|---|---|
| GET | `/api/v1/print-agent/printer-swap` | Troca aberta da estação autenticada |
| POST | `/api/v1/print-agent/printer-swap/start` | `solicitada` → `em_conexao`, grava `tentativa_id` |
| POST | `/api/v1/print-agent/printer-swap/identity` | MAC, série, `hi_ok`, `hs_ok` |
| POST | `/api/v1/print-agent/printer-swap/confirm` | Atualiza a impressora da mesma sessão |
| POST | `/api/v1/print-agent/printer-swap/fail` | `falha`, reserva da nova impressora permanece |
| POST | `/api/v1/print-agent/printer-swap/recover` | `recuperada` só com MAC anterior, `~HI` e `~HS` |
| POST | `/api/v1/print-agent/printer-swap/cancel` | Igual ao cancelamento do operador |

Toda operação física exige `troca_id` e `tentativa_id` da tentativa corrente. Tentativa antiga responde `tentativa_atrasada`. Callback repetido com o mesmo identificador e o estado já concluído é idempotente. Não há expiração automática de troca, nem transferência de trabalhos. A confirmação HTTP não homologa a saída física da etiqueta.

O exemplo abaixo permanece evolução posterior (templates, impressoras vistas, sessão e `poll_after_ms`). O agente Windows ainda não chama este endpoint.

`POST /heartbeat`

```json
{
  "agent_version": "0.2.0",
  "protocol": "v1",
  "os": "windows",
  "templates": [{ "id": "atc-100x40", "version": 1 }],
  "printers_seen": [
    {
      "printer_id": "5d2e0000-0000-4000-8000-000000000001",
      "mac": "AA:BB:CC:DD:EE:FF",
      "serial": null,
      "model": "QLn420",
      "firmware": null,
      "bluetooth": "up",
      "reachable": true
    }
  ]
}
```

`bluetooth`: `up` \| `recovering` \| `down` \| `unknown`.

```json
{
  "server_time": "2026-12-07T18:00:00Z",
  "station_active": true,
  "session": {
    "id": "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    "reserved_until": "2026-12-07T18:02:00Z",
    "operator_user_id": "11111111-2222-4333-8444-555555555555",
    "printer_id": "5d2e0000-0000-4000-8000-000000000001",
    "printer_mac": "AA:BB:CC:DD:EE:FF",
    "printer_class": "portatil",
    "send_blocked": false
  },
  "poll_after_ms": 1000,
  "update": null
}
```

Não reserva trabalho. MAC divergente grava `impressora_identidade_divergente` uma vez por mudança e deixa de autorizar execução.

### 9.3 Reserva

`POST /jobs/claim`

```json
{ "session_id": "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" }
```

Sem trabalho, ou com bloqueio:

```json
{ "jobs": [], "poll_after_ms": 20000, "send_blocked": false }
```

Com trabalho:

```json
{
  "jobs": [
    {
      "id": "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
      "reservation_id": "cccccccc-dddd-4eee-8fff-000000000001",
      "reserved_until": "2026-12-07T18:00:45Z",
      "printer_id": "5d2e0000-0000-4000-8000-000000000001",
      "session_id": "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      "template_id": "atc-100x40",
      "template_version": 1,
      "quantity": 1,
      "correlation_id": "REC-20261207-0042",
      "label_ref": "caixa-sku-opaca",
      "payload_schema": "print-payload/1",
      "payload": {}
    }
  ],
  "poll_after_ms": 1000
}
```

Receber o claim não autoriza abrir a impressora.

`POST /jobs/{id}/renew` com `{ "reservation_id": "..." }` estende `reservado_ate` só em `reservado`.

### 9.4 Início

`POST /jobs/{id}/start`

```json
{
  "reservation_id": "cccccccc-dddd-4eee-8fff-000000000001",
  "session_id": "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  "observed_mac": "AA:BB:CC:DD:EE:FF"
}
```

```json
{
  "authorized": true,
  "reuse_allowed": true,
  "execution_started_at": "2026-12-07T18:00:10Z",
  "execution_deadline": "2026-12-07T18:03:10Z",
  "authorization_expires_at": "2026-12-07T18:03:10Z",
  "reservation_id": "cccccccc-dddd-4eee-8fff-000000000001"
}
```

Repetição do mesmo start: `authorized: true`, `reuse_allowed: false`, mesmos carimbos. O agente não transmite de novo. `authorization_expires_at` igual a `execution_deadline`. Fora desse instante, após reinício ou na repetição, a autorização não serve.

### 9.5 Resultado

`POST /jobs/{id}/result`

```json
{
  "reservation_id": "cccccccc-dddd-4eee-8fff-000000000001",
  "outcome": "enviado",
  "bytes_sent": "integral",
  "detail": "transmissao integral na sessao Bluetooth persistente"
}
```

`outcome`: `enviado` \| `falha_segura` \| `indeterminado`.

`bytes_sent`: `nenhum` \| `parcial` \| `integral` \| `desconhecido`.

Repetição idêntica: `200` e o mesmo corpo.

### 9.6 Eventos

`POST /events` leva fatos relevantes, não o log contínuo.

Tipos mínimos: `agent_started`, `agent_stopped`, `bluetooth_link_lost`, `bluetooth_recovered`, `bluetooth_recovery_exhausted`, `impressora_identidade_divergente`, `update_available`, `update_applied`, `update_failed`, `update_rolled_back`.

```json
{
  "type": "bluetooth_link_lost",
  "level": "erro",
  "printer_id": "5d2e0000-0000-4000-8000-000000000001",
  "job_id": "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
  "detail": { "consecutive_failures": 2 }
}
```

### 9.7 Reconciliação

`POST /reconcile` na subida, antes de claim.

```json
{
  "pending_results": [
    {
      "id": "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
      "reservation_id": "cccccccc-dddd-4eee-8fff-000000000001",
      "outcome": "enviado",
      "bytes_sent": "integral"
    }
  ]
}
```

`pending_results` só existe quando o JSON atômico tem um resultado já apurado. Lista vazia é lícita e não significa que nada foi impresso.

Resposta:

```json
{
  "report": [
    {
      "id": "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
      "action": "report_result"
    }
  ],
  "server_only": [
    {
      "id": "dddddddd-eeee-4fff-8aaa-bbbbbbbbbbbb",
      "action": "marked_indeterminate"
    }
  ]
}
```

`action`: `report_result` \| `already_terminal` \| `closed_unsent` \| `marked_indeterminate` \| `recorded_late`.

`recorded_late` pede só o registro de evidência de resultado já terminal. O agente chama `/result` para `report_result` e para `recorded_late`. Não chama `/start`. Não transmite de novo. `recorded_late` não libera a impressora.

### 9.8 Versão

`GET /agent-version?platform=windows&arch=x64&current=0.2.0`

```json
{
  "update": {
    "version": "0.2.1",
    "protocol_min": "v1",
    "sha256": "<hex do pacote>",
    "signature_alg": "ed25519",
    "signature_path": "/api/v1/print-agent/agent-version/signature?id=<uuid>",
    "download_path": "/api/v1/print-agent/agent-version/download?id=<uuid>"
  }
}
```

Sem atualização: `{ "update": null }`.

`GET /agent-version/download?id=` responde `302` para URL assinada curta do pacote, ou `403` se a versão não está oferecida àquela estação. `GET /agent-version/signature?id=` entrega a assinatura digital do mesmo release, pelo mesmo controle de autorização. O checksum SHA-256 confere os bytes. A assinatura confere o publicador. Uma não substitui a outra.

O agente não aplica o pacote sozinho na fase inicial. A seção 11 descreve o clique do usuário.

## 10. Payload

O HuginFlow grava payload semântico versionado. O agente gera ZPL só de templates que implementa. ZPL, CPCL ou linguagem crua vinda de usuário ou integração é `422`.

```json
{
  "payload_schema": "print-payload/1",
  "template_id": "atc-100x40",
  "template_version": 1,
  "job_id": "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
  "printer_id": "5d2e0000-0000-4000-8000-000000000001",
  "quantity": 1,
  "correlation_id": "REC-20261207-0042",
  "label_ref": "caixa-sku-opaca",
  "fields": {}
}
```

`atc-100x40` versão 1 é a etiqueta ATC de 100 × 40 mm, com QR Code e código de barras. **Layout homologado** na impressão integrada em 15/12/2026 (B05.8.8). Este contrato não nomeia campos do miolo. O tamanho, o `template_id` e a geração local de ZPL são obrigatórios. ZPL livre não substitui o layout.

- O heartbeat declara `templates[]`.
- Par não suportado não é reservado. O trabalho ainda não iniciado encerra sem envio (`falha_segura`). Não permanece `disponivel` à espera de um agente futuro. Evento no máximo a cada 15 min por par.
- Versão nova que o agente não implementa não é reservada por ele.
- `payload_schema` diferente de `print-payload/1` é rejeitado na criação.

## 11. Implantação, distribuição e atualização

**Decisão aprovada.**

O administrador do cliente implanta o agente sozinho. O primeiro download do instalador é autorizado por um usuário do HuginFlow, no menu de Ajuda, antes da ativação da estação. O menu oferece o Zebra Print Agent junto ao suporte Bifrost, sem remover o que esse menu já faz. Estações, impressoras, ativação e permissões ficam nas configurações, com as ações distintas da seção 7.5.

Windows, nesta fase:

- um instalador executável, com runtime e dependências incluídos;
- sem instalar Node.js, NPM ou banco à mão;
- sem configurar URL, firewall ou roteador à mão;
- início automático na sessão Windows;
- instância única, ícone na bandeja e desinstalador;
- ativação pelo código da seção 7.

Serviço Windows não é requisito homologado. Android fica para fase posterior e usará o mesmo contrato.

Distribuição: bucket privado, distinto de `empresa-assets` e de `knowledge_documents`. **Parâmetro proposto:** nome `print-agent-releases`. Sem leitura pública. O pacote fica em `object_path`. A assinatura digital fica em `assinatura_object_path`, no mesmo bucket. Download autorizado por usuário do HuginFlow, no primeiro instalador, ou pela credencial da estação, na atualização, gera URL temporária. O agente, ou o instalador, confere o checksum SHA-256 dos bytes e, em separado, a assinatura com a chave pública embutida. Checksum não prova autoria. Assinatura inválida ou checksum divergente aborta e emite `update_failed`. Empacotamento e o material criptográfico da assinatura seguem pendência de implementação; não bloqueiam B03.

Atualização inicial: remota, assistida, um clique.

1. O agente detecta versão nova no heartbeat.
2. Notifica o usuário.
3. Espera o clique. A partir do clique, o SaaS recusa reserva nova dessa estação antes de a instalação começar. Transmissão já autorizada termina ou segue o bloqueio da seção 6; não é reenviada.
4. Baixa e valida checksum e assinatura.
5. Atualiza preservando configuração, credencial, ativação e o JSON de resultado pendente, se existir.
6. Reinicia e informa a versão instalada. Não reserva nem transmite trabalho antigo.
7. Rollback usa pacote anterior assinado, com a mesma verificação, se a nova versão não sobe.

Atualização totalmente automática fica preparada como evolução e não é requisito da primeira homologação. O servidor não oferece release cujo `protocolo_minimo` seja maior que o protocolo da estação. Release `retirada` deixa de ser oferecida.

## 12. Monitoramento e suporte

**Decisão aprovada.** O monitoramento fica no HuginFlow. O administrador do cliente vê a própria empresa. O administrador RN3 tem visão global autorizada. O painel global completo não bloqueia a primeira homologação.

Coleta automática: presença, versão do agente, sistema operacional, impressora, identidade física disponível, firmware, status Bluetooth, status operacional, erros, recuperações e resultado das atualizações. Eventos relevantes seguem a seção 9.6.

Logs detalhados permanecem locais, com a rotação já existente. Diagnóstico remoto reaproveita o diagnóstico existente, sob demanda, com permissão e auditoria. Não há envio contínuo de todos os logs. Não há execução remota de comando arbitrário. Não há dependência do Bifrost; essa integração é fase posterior.

## 13. Fora deste contrato

- Implementação de tabelas, rotas, instalador e agente.
- Prova de que a etiqueta saiu fisicamente.
- Reenvio automático de `indeterminado` ou de trabalho já autorizado.
- Fila local, SQLite, Redis, BullMQ ou container extra.
- Impressão pelo navegador em `localhost`.
- Serviço Windows como requisito.
- Atualização silenciosa na primeira homologação.
- Schema em DEV ou PROD.

Pendências depois da B03-B:

- B04: telas de configuração da empresa e recursos de permissão do administrador, sem alterar a matriz `view`/`create`/`edit`/`delete`.
- B05: limite das rotas de polling e origem confiável do IP de ativação.
- Impressoras, sessões, trabalhos, transcrição dos campos ATC, mapeamento MAC para COM e distinção física de unidades do mesmo modelo.
- Prazos definitivos do protocolo e empacotamento com assinatura do instalador.
- Pacote Android, ZT230, integração Bifrost e painel global completo.

## 14. Critérios de aceite

Os testes automatizados cobrem contrato, concorrência e isolamento. A homologação física é outra lista e não é substituída por teste de API.

### 14.1 Automatizados

- Duas reservas simultâneas da mesma impressora: uma sucede; a outra não recebe `reserva_id`, mesmo sob `SKIP LOCKED`.
- Dois trabalhos abertos do mesmo operador, em abas ou sessões diferentes: só um permanece não terminal.
- Impressoras diferentes reservam em paralelo.
- Segunda sessão ativa em portátil: `409`. Mesa admite sessões sobrepostas e ainda assim um único `reservado`/`em_execucao`.
- Reserva não troca `operador_usuario_id` nem `sessao_id` de origem.
- Start repetido não devolve `reuse_allowed: true`. Autorização fora de `authorization_expires_at`, após reinício ou na repetição, não transmite.
- `enviado` exige transmissão integral na sessão persistente e não exige fechar o Bluetooth.
- Resultado repetido não duplica evento. Resultado tardio em estado terminal grava evidência, não muda estado, não transmite e não libera a impressora.
- Chave de idempotência com outro payload: `409`.
- Reimpressão não altera conferência, quantidade nem movimento; gera trabalho novo com a mesma `etiqueta_ref` e `trabalho_origem_id`. Não há outro caminho de reenvio.
- Duplo clique devolve o mesmo trabalho; segundo clique com outra chave, enquanto o primeiro não é terminal, recebe `409`.
- Prazo de espera da interface libera a próxima leitura e, na mesma transação, leva a `falha_segura` o trabalho sem `execucao_iniciada_em`.
- Job sem `execucao_iniciada_em`, por validade, sessão encerrada, template incompatível ou impressora indisponível, encerra em `falha_segura` e não volta a `disponivel`.
- Job `em_execucao` sem resultado vira `indeterminado` e bloqueia a impressora. Liberar a interface não o executa.
- Expiração e recuperação Bluetooth não limpam o bloqueio. Liberação automática só com transmissão anterior terminada e sem execução pendente capaz de outra etiqueta. Resolução auditada limpa sem criar trabalho.
- Consolidação de prazo vencido ocorre com o agente offline, na requisição já existente do SaaS, sem fila nova.
- Reconciliação com lista vazia e trabalho `em_execucao` no servidor marca `indeterminado` e não devolve autorização de start.
- JSON de resultado pendente só gera `/result`.
- Credencial, código e corpo com `empresa_id` de outra empresa não leem nem gravam linha cruzada. Service role sem filtro explícito não é caminho aceito.
- Código expirado, usado ou revogado: `401` genérico. Código expirado não revogado é revogado na mesma transação da nova emissão. A busca do código é por hash, sem varrer vigentes.
- Resposta de ativação perdida: o mesmo código não devolve o segredo; nova emissão só depois de revogar a credencial órfã.
- Revogação no meio da execução não recoloca o trabalho em fila.
- Pacote com checksum divergente ou assinatura inválida não é aplicado. Checksum sozinho não autentica o pacote.
- Atualização recusa reserva nova antes da instalação e não começa transmissão com trabalho `em_execucao`. Configuração, credencial e resultado pendente permanecem.

### 14.2 Homologação física

- QLn420 com os parâmetros da seção 8, sem reenvio de etiqueta incerta depois da recuperação.
- Distinção de duas unidades do mesmo modelo, e o mapeamento MAC→COM, quando essa pendência for executada.
- Etiqueta ATC de 100 × 40 mm: impressão física confirmada pelo operador em 13/12/2026, com o HuginFlow desta baseline e o Zebra Print Lab `hugin-print-lab-v0.1.1-homologated` (`b7cd715a3a051fc4213ece61786e920651fad2e1`). O contrato HTTP e o `print-payload/1` não mudaram nesse marco.
- Layout da etiqueta na impressão integrada: homologado em 15/12/2026 (B05.8.8). Fontes funcionais não foram alterados neste marco.
- Pendências de acompanhamento, sem correção neste marco: desempenho da reconexão Bluetooth; logoff automático após 120 minutos de inatividade; homologação física completa do encerramento da aplicação.
- Instalador Windows único, sessão do usuário, bandeja, instância única e desinstalação, sem Node, banco ou serviço como pré-requisito.

## 15. Histórico

| Versão | Data | Nota |
|---|---|---|
| 0.2.9 | 2026-12-15 | B05.8.8: congelamento da versão operacional. Layout da etiqueta homologado na impressão integrada. Pendências de acompanhamento: desempenho da reconexão Bluetooth, logoff automático após 120 minutos de inatividade e homologação física completa do encerramento da aplicação. Sem mudança de rotas, estados ou payload. Nota em `docs/RELEASE-B05.8.8-ZEBRA.md`. |
| 0.2.8 | 2026-12-13 | B05.7-R1: congelamento documental. Confirmação física da etiqueta ATC. Zebra Print Lab `hugin-print-lab-v0.1.1-homologated` (`b7cd715a3a051fc4213ece61786e920651fad2e1`). Sem mudança de rotas, estados ou payload. Nota em `docs/RELEASE-B05.7-R1-ZEBRA.md`. |
| 0.2.7 | 2026-12-09 | B05.4-C: troca operacional em duas fases (`zpa_trocas`). A sessão anterior permanece até a confirmação física. Sem fila, sem transferência de trabalhos e sem alteração do agente Windows. |
| 0.2.6 | 2026-12-08 | B05.2-B: `POST /heartbeat` grava presença em `zpa_estacoes` (horário do Postgres, intervalo mínimo de 5 s). A lista administrativa distingue Online, Offline e Sem comunicação. Sem fila, impressão, Bluetooth ou histórico de heartbeats. O agente Windows ainda precisa passar a chamar o endpoint a cada 30 s e honrar `Retry-After`. |
| 0.2.5 | 2026-12-08 | B04.4-B.2: recurso `impressao_operacao`, indicador global, seleção manual provisória da estação, renovação a cada 40 s e inatividade de 15 min. Sem heartbeat, fila ou impressão física. |
| 0.2.4 | 2026-12-08 | B04.4-A: `zpa_sessoes`, exclusividade da portátil e do operador, prazo de 120 s e trava de MAC/classe/conexão com sessão ativa. Sem interface, heartbeat, fila ou verificação física. |
| 0.2.3 | 2026-12-08 | B04.3: emissão, revogação de credencial e reativação do agente na edição da estação. Código em claro só na emissão. Autoria em `emitido_por`. Sem heartbeat, sessão ou fila. |
| 0.2.2 | 2026-12-08 | Extensão de cadastro B04.2: `zpa_impressoras` ganha `codigo`, `fabricante` e `conexao`. MAC Bluetooth obrigatório só nessa conexão. Trava de identidade física com sessão ou execução pendente fica para B04.4/B05. |
| 0.2.1 | 2026-12-07 | Aprovado para implementação. HMAC-SHA256, administração só do administrador da empresa, matriz RBAC preservada, limite de ativação no PostgreSQL. Correções pontuais: `enviado` sem fechar a sessão Bluetooth; cinco prazos; validade operacional e fim de disparo automático; vínculo de origem na criação do trabalho; liberação automática condicional; revogação atômica de código expirado; poll ativo de 1 s; assinatura distinta do checksum. Status desta revisão: aprovado para implementação. |
| 0.2.0 | 2026-12-07 | Revisão aprovada pelo responsável. Incorpora fluxo síncrono de conferência, reimpressão explícita, estados de transmissão, bloqueio por risco, baseline Bluetooth, implantação Windows, atualização assistida e monitoramento. Remove a nota de texto cortado e a fila local de reenvio. Status permanece proposta aguardando aprovação final. |
| 0.1.0 | 2026-12-06 | Proposta inicial. Substituída em tudo que contradiz a 0.2.0. |
