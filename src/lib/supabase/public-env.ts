import { assertSupabaseEnvironment } from '@/lib/supabase/guard'

/** Validação do bundle público. Não lê service role nem aliases de servidor. */
export function assertBrowserSupabaseEnv() {
  if (process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    throw new Error('[supabase-env] Service role não pode ser exposta no browser.')
  }
  return assertSupabaseEnvironment(
    {
      HUGINFLOW_ENV: process.env.NEXT_PUBLIC_HUGINFLOW_ENV,
      HUGINFLOW_SUPABASE_PROJECT_REF: process.env.NEXT_PUBLIC_HUGINFLOW_SUPABASE_PROJECT_REF,
      NEXT_PUBLIC_HUGINFLOW_ENV: process.env.NEXT_PUBLIC_HUGINFLOW_ENV,
      NEXT_PUBLIC_HUGINFLOW_SUPABASE_PROJECT_REF: process.env.NEXT_PUBLIC_HUGINFLOW_SUPABASE_PROJECT_REF,
      NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    },
    { context: 'browser', checkBuildStamp: false },
  )
}
