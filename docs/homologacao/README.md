# Homologação de versão — HuginFlow

Processo reutilizável para validar cada deploy em **produção** (`https://app.huginflow.com`) antes de liberar clientes.

Índice geral da documentação: [../README.md](../README.md).

## Quando usar

- Novo deploy em `main` / imagem `:latest`
- Alteração em migrations Supabase
- Mudança em Evolution, webhook ou variáveis Portainer
- Antes de onboarding de novo cliente

## Arquivos

| Item | Uso |
|------|-----|
| [`/cockpit/testes`](../../src/app/(app)/cockpit/testes/page.tsx) | UI RN3: disparar suíte, progresso, histórico HTML |
| `TEST_RUNNER_ENABLED=true` | Obrigatório no `.env.local` (local/self-hosted) para o botão Rodar |
| `npm run test:e2e:core` / `npm run test:agent:dev` | Suíte via CLI |
| [execucoes/](./execucoes/) | Artefatos HTML/JSON por run (+ `agente-latest.html`) |
| [agente-testes-plano.md](./agente-testes-plano.md) | **Controle mestre do agente** (UI+scripts Fases 1–5 · Estoque hold) |
| [plano-homologacao-versao.md](./plano-homologacao-versao.md) | Checklist mestre — copie por release |
| [stress-test-plan.md](./stress-test-plan.md) | Plano opcional de carga / stress |
| [../MIGRACAO-SUPABASE.md](../MIGRACAO-SUPABASE.md) | Pacotes SQL ⏳ PROD + checklists pré-prod |
| [../specs-a-aplicar/CUTOVER-PROD-SET-2026.md](../specs-a-aplicar/CUTOVER-PROD-SET-2026.md) | Runbook go-live |
| `scripts/supabase/run-homologacao-prod.mjs` | Runner PROD do sistema inteiro (blocos 1–11 + todos os addons) |
| `scripts/supabase/out/prod-test-tenant.json` | Tenant de teste gerado (local, não commitar) |

## Fluxo recomendado

1. Deploy concluído e health OK.
2. Copie o checklist: `cp docs/homologacao/plano-homologacao-versao.md docs/homologacao/execucoes/homologacao-YYYY-MM-DD.md`
3. Preencha **Versão / commit** no topo da cópia.
4. Rode o runner ou blocos individuais (ordem obrigatória):

```bash
# Sistema inteiro em PROD: blocos 1–11 + suítes de todos os addons
npm run homologacao:prod

# Força uma empresa de teste nova (a padrão é reaproveitar a do arquivo)
npm run homologacao:prod:novo-tenant

# Ou bloco a bloco
node scripts/supabase/block3-bootstrap-test-empresa-prod.mjs   # só na 1ª vez ou tenant novo
node scripts/supabase/block2-test-auth-prod.mjs
# … ver plano-homologacao-versao.md
```

**Sempre o sistema inteiro.** Toda rodada liga todos os addons do catálogo na empresa de teste
(`scripts/agent/ensure-all-addons.mjs`) e roda Cadastros, Workflow, Omni, Estoque, Compras, RBAC e
isolamento de tenant, mesmo que nenhum cliente use todos os módulos. Assim uma rotina que quebra
outro módulo aparece no teste. Vale para PROD (`homologacao:prod`), DEV (`test:agent:dev`) e o botão
de `/cockpit/testes`.

Em PROD as suítes com gravação só aceitam a empresa `Empresa Teste Go-Live` de
`scripts/supabase/out/prod-test-tenant.json` (`TEST_TARGET_ENV=prod` + `TEST_PROD_TEST_TENANT=1`).
Empresa de cliente é recusada antes de qualquer escrita. A rodada vai até o fim mesmo com falha e
grava `homologacao-prod.html` em `execucoes/<run>/` e `execucoes/homologacao-prod-latest.html`.

Rode de um checkout igual ao `origin/main` publicado. Se a suíte vier de outro commit, o relatório
avisa: o teste pode estar cobrando código que ainda não subiu.

5. **Manual obrigatório:** Bloco 9.2 — escanear QR WhatsApp (`block9-verify-whatsapp-connected-prod.mjs` após conectar).
6. **Cliente:** Bloco 12 — UAT com tenant real (ex.: NASU).
7. Sign-off no checklist da execução.

## Pré-requisitos locais

- `.env.production` com Supabase service role, Evolution prod, `OPENAI_API_KEY`
- Node 20+
- Rede até `app.huginflow.com` e `evo.rn3.tec.br`

## Histórico go-live NASU (2026-07-02)

Blocos 1–11 automatizados em prod OK. Bloco 12 pendente (UAT NASU).  
Roteiro contínuo: [agente-testes-plano.md](./agente-testes-plano.md) · pacotes SQL: [../MIGRACAO-SUPABASE.md](../MIGRACAO-SUPABASE.md).
