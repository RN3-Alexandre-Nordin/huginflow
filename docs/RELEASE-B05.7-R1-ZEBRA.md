# RELEASE B05.7-R1 — congelamento da impressão Zebra homologada

Data do congelamento: 2026-12-13 (America/Sao_Paulo).

Em 13/12/2026 o operador confirmou fisicamente a impressão da etiqueta ATC pedida pelo HuginFlow e executada pelo Zebra Print Lab. Esta tarefa preserva essa linha. Nenhum fonte funcional, migration, layout, permissão ou registro de banco foi alterado.

## Identidade

| Item | Valor |
| --- | --- |
| Branch | `dev/b05.4-associacao-impressoras` |
| Commit anterior | `adb82f7` — B05.6-R2: freeze stable HuginFlow printing integration |
| Tag deste marco | `huginflow-zebra-b05.7-r1-homologated` |
| Zebra Print Lab | tag `hugin-print-lab-v0.1.1-homologated` |
| Hash do Print Lab | `b7cd715a3a051fc4213ece61786e920651fad2e1` |
| Ambiente consultado | Supabase DEV `vujqukqsfwmoezwyuoum` |
| Produção | não acessada (`zmypzexefjbovuknjlid`) |

O hash do Print Lab foi lido com `git rev-parse` da tag no repositório irmão `D:\Sistemas\zebra-print-lab`. Não houve push, merge nem troca de branch.

O último congelamento da integração no HuginFlow é o commit `adb82f7` (B05.6-R2), que apontava o Print Lab `hugin-print-lab-v0.1.0-homologated` (`a0c538d53dc9d95ec5c1ae74d7923a39933619d0`). Depois dele, o working tree do HuginFlow não tinha alteração de fonte de impressão, conferência ou agente. O ajuste visual da etiqueta ATC ficou no Print Lab, no commit `5c9dd4c`.

## Backup

`D:\Sistemas\HuginFlow-B05.7-R1-backup-2026-12-13`

Cópia da árvore, inclusive `.git` e `supabase/migrations`. Fora da cópia: `node_modules`, `.next`, caches, logs e arquivos `.env` / `.env.local`. Credenciais não foram copiadas nem registradas aqui.

## Contrato de comunicação

Inalterado em relação a `docs/CONTRATO_INTEGRACAO_ZEBRA_PRINT_AGENT.md` (revisão 0.2.8 só registra este marco).

- HTTPS iniciado pelo agente, protocolo HTTP `v1`.
- Ativação: `POST /api/v1/print-agent/activation`. O código em claro sai uma vez; o servidor guarda hash.
- Credencial: HMAC-SHA256 com `ZPA_HMAC_SECRET`. A empresa sai da credencial, não do corpo enviado pelo agente.
- Sessão operacional em `zpa_sessoes`, com lease renovado por `zpa_renovar_lease_agente`.
- Fila: `GET /api/v1/print-agent/jobs/next` chama `zpa_reservar_proximo_trabalho`.
- Resultado: `POST .../jobs/{id}/start|sent|fail|indeterminate` chama `zpa_transicionar_trabalho`.
- Payload semântico `print-payload/1`. O ZPL é gerado no agente.

## Conferência e impressão

A conferência da caixa é gravada à parte da impressão. Uma leitura por vez por operador. A leitura seguinte espera desfecho de interface (`enviado`, `falha_segura`, `indeterminado` ou prazo da interface). Falha de impressão não desfaz conferência nem estoque.

O trabalho nasce por `zpa_criar_trabalho_impressao(empresa, operador, leitura)`, já com empresa, estação, sessão, impressora e operador. Template fixo no DEV: `atc-100x40`, versão 1.

## Snapshot da etiqueta

O snapshot fica no `payload` jsonb (`zpa_trabalho_snapshot`), schema `print-payload/1`. O teste de fila que passou confere, entre outros campos: `template_id` `atc-100x40`, `template_version` 1, `quantity` 1, `label_ref` igual à leitura, `fields.pedido_numero`, `fields.unidade` (unidade de estoque do SKU), `fields.descricao` e `fields.quantidade`. Pedido e unidade não são colunas próprias da tabela.

## Estados dos trabalhos

Check no DEV para `zpa_trabalhos_impressao.status`:

`disponivel`, `reservado`, `em_execucao`, `enviado`, `falha_segura`, `indeterminado`.

Não há estado “impresso”. `enviado` registra transmissão integral na baseline da QLn420; a saída física foi confirmada pelo operador em 13/12/2026, fora do estado persistido. O contrato ainda cita `cancelado`; esse valor não está no check aplicado no DEV.

## Banco DEV

Consulta somente leitura. Nenhuma migration aplicada e nenhum registro alterado por esta tarefa. Os testes abaixo criaram e removeram empresas de teste só no DEV, como já faziam em B05.6-R2.

Migrations locais `supabase/migrations` e versões aplicadas (nome igual, timestamp da aplicação diferente em vários casos):

| Arquivo local | Versão aplicada no DEV | Nome aplicado |
| --- | --- | --- |
| `20261207175523_zpa_auth.sql` | `20261207175523` | `zpa_auth_schema` |
| `20261207192722_zpa_estacoes_cadastro.sql` | `20261207192722` | `zpa_estacoes_cadastro` |
| `20261208142736_zpa_impressoras_cadastro.sql` | `20261208142736` | `zpa_impressoras_cadastro` |
| `20261208170658_zpa_sessoes_operacionais.sql` | `20261208170658` | `zpa_sessoes_operacionais` |
| `20261208191000_zpa_heartbeat.sql` | `20261208210945` | `zpa_heartbeat` |
| `20261209193000_zpa_estacao_impressoras.sql` | `20261209223324` | `zpa_estacao_impressoras` |
| `20261209220000_zpa_trocas.sql` | `20261209225256` | `zpa_trocas` |
| `20261209221500_zpa_solicitar_troca_reserva.sql` | `20261209225702` | `zpa_solicitar_troca_reserva` |
| `20261210120000_zpa_confirmar_identidade_sessao.sql` | `20261210124159` | `zpa_confirmar_identidade_sessao` |
| `20261210143000_zpa_renovar_lease_agente.sql` | `20261210140217` | `zpa_renovar_lease_agente` |
| `20261210160000_zpa_trabalhos_impressao.sql` | `20261210145143` | `zpa_trabalhos_impressao` |
| `20261210161000_zpa_prosseguir_indeterminado.sql` | `20261210145238` | `zpa_prosseguir_indeterminado` |
| `20261210162000_zpa_grant_normalizador_service.sql` | `20261210145536` | `zpa_grant_normalizador_service` |
| `20261210160000_com_config_inatividade_operador.sql` | `20261210153820` | `com_config_inatividade_operador` |
| `20261210190000_zpa_trabalho_snapshot_pedido_unidade.sql` | `20261210170921` | `zpa_trabalho_snapshot_pedido_unidade` |

Tabelas com RLS ligado e zero policies nomeadas: `zpa_estacoes`, `zpa_impressoras`, `zpa_estacao_impressoras`, `zpa_codigos_ativacao`, `zpa_credenciais`, `zpa_ativacao_limites`, `zpa_sessoes`, `zpa_trabalhos_impressao`, `zpa_trabalhos_impressao_tentativas`, `zpa_etiquetas_decisoes`, `zpa_trocas`. O acesso operacional segue pelo `service_role`.

RPCs usadas por esta linha, presentes no DEV: ativação (`zpa_ativar`, `zpa_emitir_codigo_ativacao`), cadastro de estação e impressora, autorização (`zpa_autorizar_impressora_estacao`), credencial (`zpa_revogar_credencial`), sessão (`zpa_abrir_sessao`, `zpa_renovar_sessao`, `zpa_encerrar_sessao`, `zpa_confirmar_identidade_sessao`), lease (`zpa_renovar_lease_agente`), fila (`zpa_criar_trabalho_impressao`, `zpa_reservar_proximo_trabalho`, `zpa_transicionar_trabalho`, `zpa_trabalho_snapshot`) e desfechos de interface (`zpa_prosseguir_sem_imprimir`, `zpa_confirmar_fisica_etiqueta`, `zpa_reimprimir_trabalho_impressao`).

## Testes em 2026-12-13

Nenhum teste foi alterado. Comando:

`node --experimental-strip-types --import ./tests/print-agent/alias-register.mjs --test` nos arquivos `crypto`, `authenticate`, `activation`, `sessions`, `agent-session`, `session-interface`, `agent-lease`, `trabalhos-impressao` e `src/lib/compras/conferencia-caixa-importada.test.mjs`.

59 testes, 57 aprovados, 2 reprovados. Empresas de teste só no DEV. Nenhuma impressão física foi solicitada.

Aprovados: cripto e autenticação do agente, ativação, sessões operacionais (unidade e RPC no DEV), interface de sessão, fila `B05.4-D2-A` (3/3, inclusive `print-payload/1`) e a suíte unitária da conferência de caixas (18/18).

Reprovações preexistentes, as mesmas do B05.6-R2:

- `agent-lease.test.ts` — “usa a inatividade da empresa e não recupera sessão já expirada”: timestamp `2026-12-13T13:23:04.522+00:00` contra `...522Z`.
- `agent-session.test.ts` — “rejeita MAC, ~HI, ~HS, credencial e estacao invalidos e confirma uma vez”: esperava `false` na confirmação de identidade.

### TypeScript

`npx tsc --noEmit --pretty false --incremental false`: 3 erros, os mesmos do B05.6-R2.

- `.next/dev/types/validator.ts` — rota `jobs/[id]/transition`.
- `src/app/(app)/cockpit/configuracoes/impressao/estacoes/actions.ts(219,32)` — `string | undefined`.
- `tests/print-agent/trabalhos-impressao.test.ts(314,68)` — `id` em tipo `never`.

### ESLint

ESLint em `src/lib/print-agent`, `src/app/api/v1/print-agent`, `src/app/api/compras/conferencia-caixa`, a lib de conferência e `tests/print-agent`: 0 erros, 1 aviso (`SupabaseClient` não usado em `agent-session.test.ts`).

## Limitações conhecidas

- Com o agente fora do ar, a etiqueta não sai. Trabalho ainda não iniciado encerra sem envio (`falha_segura`) quando a sessão, a validade ou a impressora não permitem execução. Não há disparo automático depois. A conferência permanece gravada.
- `enviado` não prova sozinho que o papel saiu. A prova desta baseline é a confirmação física de 13/12/2026.
- Falhas de teste e de `tsc` acima permanecem. Fontes não foram corrigidos.
- Homologação registrada para a etiqueta ATC com o Print Lab da tag citada. Android e outros modelos Zebra continuam fora deste marco.

## Fora deste commit

Alterações não relacionadas continuam só no disco: `docs/homologacao/execucoes/report.html`, `summary.json`, relatórios `homologacao-prod-latest.*`, `docs/Atlas`, `docs/DD`, PDF de requisição, `entregas/`, `audit-report.json`, `.vscode/`, `package-lock.json.backup` e `src.zip`.

## Próximos desenvolvimentos

- B05.8 — Encerramento seguro, disponibilidade e recuperação do agente. Congelado em B05.8.8 (`docs/RELEASE-B05.8.8-ZEBRA.md`).
- B05.9 — Reimpressão operacional de etiquetas.
- B05.10 — Reversão de recebimentos por SKU, caixa e pedido.

Pendências que esses marcos cobrem: prontidão operacional do agente, reimpressão e reversão de recebimentos.
