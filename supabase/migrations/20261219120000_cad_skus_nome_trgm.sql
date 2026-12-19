-- Autocomplete de SKU por descrição (ILIKE '%termo%').
-- idx_cad_skus_empresa_nome (btree) não atende wildcard à esquerda.
-- pg_trgm e btree_gin ainda não estão instalados neste ambiente.
-- Não altera RLS, permissões, índices de código/barras nem outros consumidores.

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS btree_gin WITH SCHEMA extensions;

CREATE INDEX IF NOT EXISTS cad_skus_empresa_nome_trgm_idx
  ON public.cad_skus
  USING gin (empresa_id, nome extensions.gin_trgm_ops);
