<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Git: `develop` ≠ `main` (absoluto)

- **Commits / versionamento:** sempre em **`develop`** (ou feature). Nunca em `main`.
- **`main` = produção** (deploy VPS). Só com ordem explícita do responsável.
- Antes de qualquer `git commit` / `git push`: `.cursor/rules/git-main-e-producao.mdc` + `.cursorrules` §9.

## Performance SaaS

Antes de listagens/agregações: `.cursor/rules/saas-performance.mdc`. Estoque: `docs/specs-aplicadas/desenvolvimento-modulo-estoque.md` §2.1.
O sistema precisa aguentar milhares de usuários simultâneos: seguir a seção “Concorrência e escala” desse arquivo (server action só para mutação, queries em lote, realtime coalescido, polling só com aba visível, timeout em chamadas externas).

## Documentação canônica

Índice: `docs/README.md`. Specs em DEV: `docs/specs-aplicadas/`. Pendências/cutover: `docs/specs-a-aplicar/`. Antes de feature/cutover/homolog, ler o canônico do domínio (fases, entitlements, estoque, BI, MIGRACAO).


<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
