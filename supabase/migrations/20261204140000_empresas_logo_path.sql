-- Logotipo da empresa: caminho no Storage privado (sem URL assinada nem base64).

ALTER TABLE public.empresas
  ADD COLUMN IF NOT EXISTS logo_path TEXT NULL;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'empresa-assets',
  'empresa-assets',
  false,
  2097152,
  ARRAY['image/jpeg', 'image/png']::text[]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS empresa_assets_select ON storage.objects;
DROP POLICY IF EXISTS empresa_assets_insert ON storage.objects;
DROP POLICY IF EXISTS empresa_assets_update ON storage.objects;
DROP POLICY IF EXISTS empresa_assets_delete ON storage.objects;

CREATE POLICY empresa_assets_select ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'empresa-assets'
  AND public.check_permission('empresas', 'view')
  AND (
    (storage.foldername(name))[1] = public.current_user_empresa_id()::text
    OR public.current_user_is_superadmin()
  )
);

CREATE POLICY empresa_assets_insert ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'empresa-assets'
  AND public.check_permission('empresas', 'edit')
  AND (
    (storage.foldername(name))[1] = public.current_user_empresa_id()::text
    OR public.current_user_is_superadmin()
  )
);

CREATE POLICY empresa_assets_update ON storage.objects
FOR UPDATE TO authenticated
USING (
  bucket_id = 'empresa-assets'
  AND public.check_permission('empresas', 'edit')
  AND (
    (storage.foldername(name))[1] = public.current_user_empresa_id()::text
    OR public.current_user_is_superadmin()
  )
)
WITH CHECK (
  bucket_id = 'empresa-assets'
  AND public.check_permission('empresas', 'edit')
  AND (
    (storage.foldername(name))[1] = public.current_user_empresa_id()::text
    OR public.current_user_is_superadmin()
  )
);

CREATE POLICY empresa_assets_delete ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id = 'empresa-assets'
  AND public.check_permission('empresas', 'edit')
  AND (
    (storage.foldername(name))[1] = public.current_user_empresa_id()::text
    OR public.current_user_is_superadmin()
  )
);
