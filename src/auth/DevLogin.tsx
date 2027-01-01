// LOCAL TESTING ONLY. LoginPage renders this only in the dev server against a local
// Supabase, so it is left out of production builds. The accounts are the ones invited
// in supabase/seed.sql and are created on first use.
import { useState } from 'react'
import { Button, ErrorNote } from '@/components/ui'
import { supabase } from '@/lib/supabase'

const TEST_PASSWORD = 'local-test-only'

export function DevLogin() {
  const [error, setError] = useState<string | null>(null)

  const signIn = async (email: string) => {
    setError(null)
    const creds = { email, password: TEST_PASSWORD }
    const first = await supabase.auth.signInWithPassword(creds)
    if (!first.error) return
    const created = await supabase.auth.signUp(creds)
    if (created.error) setError(created.error.message)
  }

  return (
    <div className="mt-6 space-y-2 border-t border-dashed border-slate-200 pt-4">
      <p className="text-xs font-medium text-slate-500">Local testing only</p>
      <Button variant="outline" className="w-full" onClick={() => signIn('admin@example.test')}>Sign in as test admin</Button>
      <Button variant="outline" className="w-full" onClick={() => signIn('inspector@example.test')}>Sign in as test inspector</Button>
      <ErrorNote error={error} />
    </div>
  )
}
