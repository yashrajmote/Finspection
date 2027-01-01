import { ShieldCheck } from 'lucide-react'
import { useAuth } from './AuthProvider'
import { DevLogin } from './DevLogin'
import { Button, ErrorNote } from '@/components/ui'
import { supabaseConfigured } from '@/lib/supabase'

// True only for `npm run dev` pointed at a local Supabase; false in every production build.
const localTesting =
  import.meta.env.DEV && /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(import.meta.env.VITE_SUPABASE_URL ?? '')

export function LoginPage() {
  const { signInWithGoogle, accessError } = useAuth()
  return (
    <div className="grid min-h-dvh place-items-center bg-slate-50 px-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-red-600 text-white">
          <ShieldCheck className="h-8 w-8" />
        </div>
        <h1 className="text-2xl font-bold">Finspection</h1>
        <p className="mt-1 text-sm text-slate-500">Fire inspection log</p>
        <Button size="lg" className="mt-8 w-full" onClick={signInWithGoogle} disabled={!supabaseConfigured}>
          <GoogleIcon /> Sign in with Google
        </Button>
        <div className="mt-4 text-left">
          <ErrorNote error={accessError} />
          {!supabaseConfigured && (
            <ErrorNote error="Supabase is not configured. Copy .env.example to .env.local and fill in the project URL and anon key." />
          )}
        </div>
        <p className="mt-6 text-xs text-slate-400">Access is by invitation only.</p>
        {localTesting && <DevLogin />}
      </div>
    </div>
  )
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 rounded-full bg-white p-0.5" aria-hidden>
      <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.7Z" />
      <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1Z" />
      <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9Z" />
    </svg>
  )
}
