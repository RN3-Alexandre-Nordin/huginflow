-- Local padrão opcional do SKU. Não movimenta saldo nem kardex.

ALTER TABLE public.cad_skus
  ADD COLUMN IF NOT EXISTS local_padrao_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'cad_skus_local_padrao_id_fkey'
  ) THEN
    ALTER TABLE public.cad_skus
      ADD CONSTRAINT cad_skus_local_padrao_id_fkey
      FOREIGN KEY (local_padrao_id)
      REFERENCES public.cad_locais_estoque (id)
      ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS cad_skus_empresa_local_padrao_idx
  ON public.cad_skus (empresa_id, local_padrao_id);

CREATE OR REPLACE FUNCTION public.cad_skus_local_padrao_mesma_empresa()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.local_padrao_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.cad_locais_estoque local
    WHERE local.id = NEW.local_padrao_id
      AND local.empresa_id = NEW.empresa_id
  ) THEN
    RAISE EXCEPTION 'O local padrão precisa pertencer à mesma empresa do SKU.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS cad_skus_local_padrao_mesma_empresa ON public.cad_skus;
CREATE TRIGGER cad_skus_local_padrao_mesma_empresa
  BEFORE INSERT OR UPDATE OF local_padrao_id, empresa_id
  ON public.cad_skus
  FOR EACH ROW
  EXECUTE FUNCTION public.cad_skus_local_padrao_mesma_empresa();

COMMENT ON COLUMN public.cad_skus.local_padrao_id IS
  'Sugestão operacional de armazenagem. Não restringe saldo nem movimentação.';
