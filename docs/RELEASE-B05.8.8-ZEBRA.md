# RELEASE B05.8.8 — congelamento da versão operacional de impressão

Data do congelamento: 2026-12-15 (America/Sao_Paulo).

Preserva integralmente o checkpoint B05.8-R1 e registra o layout da etiqueta na impressão integrada como homologado. Nenhum fonte funcional, migration, permissão ou registro de banco foi alterado. Pendências abaixo não foram corrigidas. Não houve teste adicional, acesso a produção, merge, push nem deploy.

## Identidade

| Item | Valor |
| --- | --- |
| Branch | `dev/b05.4-associacao-impressoras` |
| Checkpoint preservado | `bd2abe52cab826e28af88393d327ba897bec7a79` — B05.8-R1: checkpoint print session logout integration |
| Tag deste marco | `huginflow-zebra-b05.8.8-baseline` |
| Ambiente | nenhum banco consultado |
| Produção | não acessada |

O commit B05.8-R1 permanece a implementação funcional: encerramento de sessão de impressão no logoff, com três ciclos consecutivos de encerramento manual, reconexão automática e impressão física já aprovados nesse checkpoint.

## Homologado neste marco

- Layout da etiqueta na impressão integrada.

## Pendências de acompanhamento

- Desempenho da reconexão Bluetooth (reconexão após logoff funcional, com demora excessiva já anotada em B05.8-R1).
- Logoff automático após 120 minutos de inatividade.
- Homologação física completa do encerramento da aplicação.

## Backup

`D:\Sistemas\HuginFlow-B05.8.8-backup-2026-12-15`

Cópia da árvore, inclusive `.git`. Fora da cópia: `node_modules`, `.next`, caches, logs e arquivos `.env` / `.env.local`. Credenciais não entram no Git nem nesta cópia. Backups anteriores não foram sobrescritos.

## Contrato

Revisão documental 0.2.9 em `docs/CONTRATO_INTEGRACAO_ZEBRA_PRINT_AGENT.md`. Rotas, estados e `print-payload/1` permanecem os do marco anterior.

## Fora deste commit

Alterações não relacionadas a esta homologação continuam só no disco: `docs/homologacao/execucoes/report.html`, `summary.json`, relatórios `homologacao-prod-latest.*`, `docs/Atlas`, `docs/DD`, PDF de requisição, `entregas/`, `audit-report.json`, `.vscode/`, `package-lock.json.backup` e `src.zip`.
