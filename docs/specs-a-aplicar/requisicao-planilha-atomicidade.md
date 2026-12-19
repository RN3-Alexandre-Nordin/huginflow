# Pacote 4 — Atomicidade da criação de requisição

## Problema

`criarRequisicao` em `src/lib/estoque/processar-requisicao.ts` grava o cabeçalho em `est_requisicoes` e, em seguida, os itens em `est_requisicao_itens`. São duas chamadas Supabase. Se a segunda falhar, o cabeçalho permanece sem itens. O Pacote 1 impede a importação de um grupo com item inválido, mas não torna essa gravação atômica.

Compensar no Node (apagar o cabeçalho depois do erro) não é transação: a exclusão também pode falhar e deixa a requisição pela metade.

## Proposta

Uma função PostgreSQL, chamada por RPC, que insira cabeçalho e itens no mesmo `COMMIT`. Se os itens falharem, o cabeçalho não é persistido. A função deve filtrar por `empresa_id` e manter o contrato atual de `criarRequisicao` (número, origem, status inicial). Sem migration neste pacote.
