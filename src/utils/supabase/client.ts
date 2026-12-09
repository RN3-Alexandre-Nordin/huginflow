import { createBrowserClient } from '@supabase/ssr'
import { assertBrowserSupabaseEnv } from '@/lib/supabase/public-env'

export function createClient() {
  const { url, anonKey } = assertBrowserSupabaseEnv()
  return createBrowserClient(url, anonKey)
}
