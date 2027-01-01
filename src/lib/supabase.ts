import { createClient } from '@supabase/supabase-js'

export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined
export const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined

export const supabaseConfigured = Boolean(supabaseUrl && supabaseKey)

/** True when the app is pointed at the database on this computer (sample data). */
export const isLocalSupabase = /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(supabaseUrl ?? '')

// The publishable key is public by design; every table is protected by Row Level Security.
export const supabase = createClient(supabaseUrl ?? 'http://localhost:54321', supabaseKey ?? 'missing-key', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
})

/** Throws the Supabase error so TanStack Query surfaces it. */
export function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message)
  return res.data as T
}
