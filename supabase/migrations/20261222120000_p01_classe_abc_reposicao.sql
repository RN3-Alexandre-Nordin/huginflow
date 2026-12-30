-- P01: classificação ABC manual no SKU e classes elegíveis ao planejamento de reposição.
-- Aditiva. Não classifica SKUs existentes e não grava configuração por empresa.

ALTER TABLE public.cad_skus
  ADD COLUMN IF NOT EXISTS classe_abc text NULL;

ALTER TABLE public.cad_skus
  DROP CONSTRAINT IF EXISTS cad_skus_classe_abc_check;

ALTER TABLE public.cad_skus
  ADD CONSTRAINT cad_skus_classe_abc_check
  CHECK (classe_abc IS NULL OR classe_abc IN ('A', 'B', 'C'));

COMMENT ON COLUMN public.cad_skus.classe_abc IS
  'Classificação ABC manual do SKU. A, B, C ou NULL (não classificado).';

ALTER TABLE public.com_config
  ADD COLUMN IF NOT EXISTS classes_abc_reposicao text[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE public.com_config
  DROP CONSTRAINT IF EXISTS com_config_classes_abc_reposicao_check;

ALTER TABLE public.com_config
  ADD CONSTRAINT com_config_classes_abc_reposicao_check
  CHECK (
    classes_abc_reposicao IS NOT NULL
    AND array_position(classes_abc_reposicao, NULL) IS NULL
    AND classes_abc_reposicao <@ ARRAY['A', 'B', 'C']::text[]
  );

COMMENT ON COLUMN public.com_config.classes_abc_reposicao IS
  'Classes ABC que participam do planejamento de reposição. Vazio: nenhum SKU elegível.';
