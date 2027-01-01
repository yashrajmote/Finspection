import { useEffect, useState, type FormEvent } from 'react'
import { ShieldCheck } from 'lucide-react'
import { NOT_INVITED, useAuth } from './AuthProvider'
import { Button, ErrorNote, Field, Input } from '@/components/ui'
import { isLocalSupabase, supabase, supabaseConfigured, supabaseKey, supabaseUrl } from '@/lib/supabase'

type Mode = 'signin' | 'signup' | 'code' | 'forgot' | 'reset'

const TITLE: Record<Mode, string> = {
  signin: 'Sign in',
  signup: 'Create your account',
  code: 'Enter your code',
  forgot: 'Forgot password',
  reset: 'Choose a new password',
}
const MIN_PASSWORD = 8

export function LoginPage() {
  const { signInWithGoogle, verifyCode, accessError, clearAccessError } = useAuth()
  const [mode, setMode] = useState<Mode>('signin')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const googleEnabled = useGoogleEnabled()

  const address = email.trim().toLowerCase()

  const go = (next: Mode, message: string | null = null) => {
    setMode(next)
    setError(null)
    setNotice(message)
    setCode('')
    clearAccessError()
  }

  const sendSignupCode = async () => {
    const { error } = await supabase.auth.resend({ type: 'signup', email: address })
    if (error) throw new Error(friendly(error))
  }

  const actions: Record<Mode, () => Promise<void>> = {
    signin: async () => {
      const { error } = await supabase.auth.signInWithPassword({ email: address, password })
      if (!error) return
      if (error.code === 'email_not_confirmed') {
        await sendSignupCode()
        return go('code', `Your email still needs confirming. We sent a code to ${address}.`)
      }
      throw new Error(friendly(error))
    },
    signup: async () => {
      if (password.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters for the password.`)
      const { data, error } = await supabase.auth.signUp({ email: address, password, options: { data: { full_name: name.trim() } } })
      if (error) throw new Error(friendly(error))
      if (data.session) return // email confirmation is switched off in the project
      // Supabase answers this way, without saying more, when the account already exists.
      if (data.user && data.user.identities?.length === 0) {
        throw new Error('There is already an account for this email. Sign in, or use "Forgot password".')
      }
      go('code', `We sent a code to ${address}.`)
    },
    code: () => verifyCode(address, code.trim(), password, 'email', name.trim() || undefined),
    forgot: async () => {
      const { error } = await supabase.auth.resetPasswordForEmail(address)
      if (error) throw new Error(friendly(error))
      setPassword('')
      go('reset', `If there is an account for ${address}, a code is on its way.`)
    },
    reset: async () => {
      if (password.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters for the password.`)
      await verifyCode(address, code.trim(), password, 'recovery')
    },
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    clearAccessError()
    try {
      await actions[mode]()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const resend = async () => {
    setError(null)
    setNotice(null)
    try {
      if (mode === 'code') await sendSignupCode()
      else {
        const { error } = await supabase.auth.resetPasswordForEmail(address)
        if (error) throw new Error(friendly(error))
      }
      setNotice('A new code is on its way.')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const enteringCode = mode === 'code' || mode === 'reset'

  return (
    <div className="grid min-h-dvh place-items-center bg-slate-50 px-4 py-8">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="text-center">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-red-600 text-white">
            <ShieldCheck className="h-8 w-8" />
          </div>
          <h1 className="text-2xl font-bold">Finspection</h1>
          <p className="mt-1 text-sm text-slate-500">Fire inspection log</p>
        </div>

        <h2 className="mb-3 mt-6 font-semibold">{TITLE[mode]}</h2>
        {notice && <p role="status" className="mb-3 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-900">{notice}</p>}

        <form onSubmit={submit} className="space-y-3">
          {mode === 'signup' && (
            <Field label="Your name" hint="Shown next to the inspections you log">
              <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
            </Field>
          )}
          {!enteringCode && (
            <Field label="Email">
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
            </Field>
          )}
          {enteringCode && (
            <Field label="Code from the email">
              <Input
                value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                inputMode="numeric" autoComplete="one-time-code" pattern="\d{6,10}" maxLength={10} required
                className="text-center text-xl tracking-[0.3em] sm:text-xl"
              />
            </Field>
          )}
          {(mode === 'signin' || mode === 'signup' || mode === 'reset') && (
            <Field label={mode === 'reset' ? 'New password' : 'Password'} hint={mode === 'signin' ? undefined : `At least ${MIN_PASSWORD} characters`}>
              <Input
                type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} required
              />
            </Field>
          )}
          <ErrorNote error={error ?? accessError} />
          {!supabaseConfigured && (
            <ErrorNote error="Supabase is not configured. Copy .env.example to .env.local and fill in the project URL and publishable key." />
          )}
          <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!supabaseConfigured}>
            {{ signin: 'Sign in', signup: 'Email me a code', code: 'Confirm', forgot: 'Email me a code', reset: 'Save and sign in' }[mode]}
          </Button>
        </form>

        <div className="mt-3 flex flex-col items-center gap-2 text-sm">
          {mode === 'signin' && <>
            <LinkButton onClick={() => go('signup')}>First time here? Create your account</LinkButton>
            <LinkButton onClick={() => go('forgot')}>Forgot password</LinkButton>
          </>}
          {enteringCode && <LinkButton onClick={resend}>Send a new code</LinkButton>}
          {mode !== 'signin' && <LinkButton onClick={() => go('signin')}>Back to sign in</LinkButton>}
        </div>

        {googleEnabled && mode === 'signin' && (
          <Button variant="outline" size="lg" className="mt-4 w-full" onClick={signInWithGoogle}>
            <GoogleIcon /> Sign in with Google
          </Button>
        )}

        <p className="mt-6 text-center text-xs text-slate-400">Access is by invitation only.</p>
        {isLocalSupabase && (
          <p className="mt-3 rounded-lg border border-dashed border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            Local test data. Use <strong>test@example.test</strong> (create the account the first time). Codes arrive at{' '}
            <a className="underline" href="http://localhost:55324" target="_blank" rel="noreferrer">localhost:55324</a>.
          </p>
        )}
      </div>
    </div>
  )
}

function friendly(error: { message: string; code?: string; status?: number }) {
  if (/database error saving new user|NOT_INVITED/i.test(error.message)) return NOT_INVITED
  if (error.code === 'invalid_credentials') return 'Wrong email or password. First time here? Create your account below.'
  if (error.status === 429) return 'Too many emails or attempts just now. Wait a minute and try again.'
  return error.message
}

/** Only offer Google if it is switched on in the Supabase project. */
function useGoogleEnabled() {
  const [enabled, setEnabled] = useState(false)
  useEffect(() => {
    if (!supabaseUrl || !supabaseKey) return
    fetch(`${supabaseUrl}/auth/v1/settings`, { headers: { apikey: supabaseKey } })
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => setEnabled(Boolean(s?.external?.google)))
      .catch(() => setEnabled(false))
  }, [])
  return enabled
}

function LinkButton({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <button type="button" onClick={onClick} className="py-1 font-medium text-red-700 hover:underline">
      {children}
    </button>
  )
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden>
      <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.7Z" />
      <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1Z" />
      <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9Z" />
    </svg>
  )
}
