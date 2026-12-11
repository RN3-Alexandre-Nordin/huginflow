# RELEASE B05.6-R2 — congelamento da versão funcional

Data do congelamento: 2026-12-11 (America/Sao_Paulo).

Este marco preserva o estado do HuginFlow DEV depois da primeira impressão integrada confirmada na Zebra QLn420. A tarefa foi de auditoria, preservação, testes e versionamento. Nenhum comportamento, contrato, migration ou registro de banco foi alterado por esta tarefa.

A impressão integrada HuginFlow → Zebra Print Lab → QLn420 já foi confirmada fisicamente pelo operador.

Esta nota não declara homologação Android nem de outros modelos Zebra.

## Identidade

| Item | Valor |
| --- | --- |
| Branch | `dev/b05.4-associacao-impressoras` |
| Base antes do congelamento | `7565fa0` — feat(dev): implement station printer authorization and operational swap |
| Tag | `huginflow-v0.1.0-homologated` |
| Hash | o commit que introduz este arquivo; `git rev-parse huginflow-v0.1.0-homologated` |
| Node.js | v22.13.1 |
| npm | 10.9.2 |
| Next.js no `package.json` | `^16.5.1` (antes do working tree: `^16.4.6`) |
| `@next/env` | `16.4.6` |
| `package.json` version | `0.7.0` |

A tag aponta para o commit de congelamento. Não houve push.

## Estado do Git no início

Branch `dev/b05.4-associacao-impressoras`, alinhada a `origin/dev/b05.4-associacao-impressoras` em `7565fa0`.

`develop` estava em `9d34d57`. `main` estava em `394faa5`. Nenhuma operação foi feita em `main` nem em produção.

Havia 17 arquivos rastreados modificados e arquivos não rastreados de impressão, migrations, testes, documentação local, planilhas, dumps e artefatos. Nada disso foi descartado. `git reset --hard` e `git clean` não foram usados.

## Backup

Backup local, fora do Git:

`D:\Sistemas\huginflow-backups\B05.6-R2-2026-12-11`

Conteúdo:

- `repo.bundle` — histórico Git (`git bundle --all`), cerca de 28 MB.
- `worktree` — cópia da árvore de trabalho, sem `node_modules`, `.next`, `.git` e relatórios de teste. 1614 arquivos. Inclui alterações não commitadas.
- `tracked.diff`, `status-porcelain.txt`, `branch.txt`, `log.txt`, `HEAD.txt`.
- `secrets\.env.local` — cópia local do ambiente DEV. Não entra no Git.

## O que entrou no commit

Código e migrations já presentes no working tree e necessários para reproduzir o estado funcional:

- alterações rastreadas de compras, conferência, sessão de impressão, `SearchableSelect`, `package.json`, `package-lock.json`, `AGENTS.md` e `tests/print-agent/session-interface.test.ts`;
- rotas `src/app/api/v1/print-agent/jobs/**` e `src/app/api/v1/print-agent/session/**`;
- `src/lib/print-agent/agent-session.ts`, `job-http.ts`, `jobs.ts`;
- `src/app/api/compras/conferencia-caixa/**`;
- migrations `zpa_*` e `com_config_inatividade_operador` ainda não rastreadas;
- testes e o registrador de alias em `tests/print-agent/`;
- `docs/print-agent/B05.4-D1-sessao-operacional.md`;
- `.env.example` (modelo sem credenciais);
- este documento.

O diff de `package.json` já existia antes desta tarefa: Next `^16.5.1` e override `magic-string` `0.30.21`, com o lock correspondente. Foi preservado porque faz parte da árvore que imprimiu. Esta tarefa não atualizou dependências.

## O que ficou de fora do Git

| Caminho | Motivo |
| --- | --- |
| `.env.local` | segredo local; só no backup |
| `docs/homologacao/execucoes/report.html` e `summary.json` | log operacional de homologação, com caminho local de screenshot |
| `docs/homologacao/execucoes/homologacao-prod-latest.*` | relatório operacional |
| `audit-report.json` | saída local de auditoria de dependências |
| `docs/Atlas/**` | planilhas, XML de NF-e e imagens locais |
| `docs/DD/**` | dump de schema e SQL de limpeza |
| `docs/testes/requisicao-REQ-0007-separacao.pdf` | artefato local de teste |
| `entregas/**` | pacotes e SQL de entregas anteriores |
| `package-lock.json.backup`, `src.zip` | backups e arquivo temporário |
| `.vscode/settings.json` | preferência local do editor |
| `node_modules`, `.next`, logs | já ignorados |

Esses arquivos continuam no disco e no backup.

## Testes executados em 2026-12-11

Nenhum teste foi alterado. Falhas abaixo são preexistentes ou de ambiente.

### Estoque e requisições — `npm run test:unit:estoque`

106 testes, 102 aprovados, 4 arquivos/suítes reprovados, 0 ignorados.

Reprovações:

- `requisicao-atendimento-integridade.test.mjs` — `ENOENT` em `C:\Users\AlexandreNordin\AppData\Local\Temp\hugin-pgtest`. O diretório do Postgres de teste local não existe.
- `pacote-4-atomicidade.test.mjs` — os casos internos passaram; o arquivo foi marcado como falha porque uma atividade assíncrona repetiu o mesmo `ENOENT` depois do término.
- `requisicao-ciclo-manual.test.mjs`, suíte “Pacote 5.1 — contrato da criação manual” — um `deepStrictEqual` divergiu no item gerado (`sku_codigo_informado`).
- `requisicao-picking.test.mjs`, suíte “renderização do PDF” — o texto extraído do PDF de separação não bateu com o esperado.

Passaram, entre outros, os testes de parser de NF-e, adaptadores Hugin padrão e ATC, atomicidade da RPC de criação, de-para e preferência de planilha.

### Impressão

Comando, usando o alias já existente no repositório, sem mudar testes:

`node --experimental-strip-types --import ./tests/print-agent/alias-register.mjs --test` nos arquivos `agent-lease`, `agent-session` e `trabalhos-impressao`.

13 testes, 11 aprovados, 2 reprovados, 0 ignorados.

Aprovada a suíte `fila de impressão B05.4-D2-A` (3/3): um trabalho por leitura, reserva só da estação dona, quantidade inalterada, recusa de sessão/lease/impressora/troca, não reenvio de indeterminado, e gravação de pedido e unidade no `print-payload/1`.

`session-interface.test.ts`, na primeira execução sem o alias, passou 7 testes (5 unitários e 2 de RPC no DEV).

Reprovações preexistentes, com o alias carregado:

- `agent-lease.test.ts` — timestamp `2026-12-11T17:23:52.668+00:00` contra o esperado `...668Z`.
- `agent-session.test.ts` — confirmação de identidade esperava `false` e recebeu `undefined`.

Uma execução anterior, sem `--import` do alias, não chegou a rodar os casos: Node não resolve `@/lib`. Isso é limitação do runner cru, não uma falha nova de produto.

Os testes de impressão que passaram criaram e removeram empresas de teste só no Supabase DEV. Produção não foi acessada.

### TypeScript

`npx tsc --noEmit --pretty false --incremental false` terminou com 3 erros:

- `.next/dev/types/validator.ts` — rota `jobs/[id]/transition` sem propriedades em comum com `RouteHandlerConfig`.
- `src/app/(app)/cockpit/configuracoes/impressao/estacoes/actions.ts(219,32)` — `string | undefined` não atribuível a `string`.
- `tests/print-agent/trabalhos-impressao.test.ts(314,68)` — `Property 'id' does not exist on type 'never'`.

### ESLint

ESLint nos diretórios de impressão, compras, estoque e `tests/print-agent`: 4 erros e 10 avisos. Erros em `FechamentoCaixaPainel.tsx` (ref durante render), `operacoes-avancadas.ts` (`prefer-const`) e `validacao-entrada.ts` (`any`). Não foram corrigidos.

### Build

`next build` não foi executado. O `npm run dev` já ocupava `.next`, e o `tsc` já registrou os três erros de compilação. Não há `ignoreBuildErrors` em `next.config.ts`.

## Estoque e compras

Presentes no código congelado, sem reteste manual nesta tarefa:

- importação de requisições por planilha, com adaptadores `hugin_padrao` e `cliente_atc_legado`;
- conversão de unidade e de-para de SKU na entrada de XML (já no histórico de `develop` e nesta branch);
- importação de XML de NF-e e cadastro de SKU no fluxo de entrada;
- criação de requisição pela RPC, com numeração no servidor e teste de atomicidade cujo contrato unitário passou.

A suíte de PDF e um caso da criação manual continuam reprovados, como registrado acima.

## Conferência de caixas

O código de conferência cobre leitura, registro, quantidades e unidades, identificação de pedido e SKU, divergência de descrição (painel âmbar), fechamento, reabertura e reimpressão (`reimprimirEtiquetaLeitura`). O botão de reimpressão usa o amarelo `#F5E642`. Esta tarefa não refez a conferência na interface.

## Integração de impressão

Contrato presente e não alterado nesta tarefa:

- criação por `zpa_criar_trabalho_impressao(empresa, operador, leitura)`;
- tabela `zpa_trabalhos_impressao`, com `idempotency_key` e tentativas;
- autorização por empresa, estação, credencial e impressora;
- `GET /api/v1/print-agent/jobs/next` → `zpa_reservar_proximo_trabalho`;
- `POST .../start`, `.../sent`, `.../fail`, `.../indeterminate` → `zpa_transicionar_trabalho`.

Referência externa congelada do Zebra Print Lab, não modificada:

- commit `a0c538d53dc9d95ec5c1ae74d7923a39933619d0`;
- tag `hugin-print-lab-v0.1.0-homologated`.

O teste de fila que passou exercita esse contrato contra o DEV. A compatibilidade física considerada para este marco é a impressão já confirmada na QLn420 com essa linha do Print Lab.

## Banco DEV

Consulta somente leitura no projeto DEV. Nenhuma migration foi aplicada, nenhuma tabela foi alterada e produção não foi acessada.

As funções `zpa_criar_trabalho_impressao`, `zpa_reservar_proximo_trabalho`, `zpa_transicionar_trabalho`, `zpa_reimprimir_trabalho_impressao`, `zpa_prosseguir_sem_imprimir` e `zpa_confirmar_fisica_etiqueta` existem, com os argumentos usados pelo código.

Tabelas `zpa_*` presentes, todas com RLS ligado. A consulta de políticas não retornou policies nomeadas nessas tabelas; o acesso operacional continua pelo `service_role`, que ignora RLS. Isso já era o desenho das migrations; não foi mudado aqui.

`zpa_trabalhos_impressao` no DEV tem `payload` jsonb, `idempotency_key`, reserva e timestamps de execução. Pedido e unidade ficam no payload (`print-payload/1`), não em colunas próprias. A migration local `20261210190000_zpa_trabalho_snapshot_pedido_unidade.sql` altera a função de snapshot nesse sentido, e o teste correspondente passou.

Diferença de versão, sem diferença de nome: os arquivos locais ainda não rastreados usam timestamps diferentes das versões já registradas em `supabase_migrations.schema_migrations`. Exemplos: arquivo `20261210160000_zpa_trabalhos_impressao.sql` e versão aplicada `20261210145143` / `zpa_trabalhos_impressao`. Os nomes aplicados cobrem identidade de sessão, lease, trabalhos, indeterminado, grant do normalizador, inatividade do operador e snapshot de pedido/unidade.

Dois arquivos locais compartilham o prefixo `20261210160000` (`zpa_trabalhos_impressao` e `com_config_inatividade_operador`). Não foram renomeados.

## Limitações conhecidas

- Falhas de teste e de `tsc`/`eslint` listadas acima permanecem.
- Postgres de teste em `%TEMP%\hugin-pgtest` ausente.
- Build de produção não executado neste congelamento.
- Homologação física registrada apenas para a QLn420 com o Zebra Print Lab da tag citada.
- O próximo trabalho é só o ajuste visual da etiqueta ZPL.

## Proteção depois deste marco

Não modificar, sem justificativa explícita e fora da etapa de layout: o contrato de impressão, a criação dos trabalhos, as regras de conferência, as migrations, as políticas multiempresa e o consumidor ou o transporte do Zebra Print Lab.
