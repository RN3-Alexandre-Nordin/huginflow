import { createClient } from '@supabase/supabase-js'
import { getServerSupabaseServiceRoleKey, getServerSupabaseUrl } from '@/lib/supabase/env'

export function createAdminClient() {
  const supabaseUrl = getServerSupabaseUrl()
  const serviceRoleKey = getServerSupabaseServiceRoleKey()

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  })
}
