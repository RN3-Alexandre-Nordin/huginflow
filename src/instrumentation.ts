export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { getServerSupabaseUrl, getValidatedAppEnvironment } = await import('@/lib/supabase/env')
  getServerSupabaseUrl()
  console.info(
    `[supabase-env] Instrumentation conferiu o carimbo compilado (${getValidatedAppEnvironment()}).`,
  )
}
