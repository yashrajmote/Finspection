import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { EmailOtpType, Session } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import type { Profile } from '@/lib/types'

export const NOT_INVITED = 'That email has not been invited. Ask someone who already uses the app to invite it.'

interface AuthState {
  session: Session | null
  profile: Profile | null
  loading: boolean
  /** True while an emailed code is being checked and the password saved. */
  finishing: boolean
  /** Set when sign-in worked but this account may not use the app. */
  accessError: string | null
  clearAccessError: () => void
  /** Checks the emailed code, then saves the password (and name) the person just typed. */
  verifyCode: (email: string, code: string, password: string, type: EmailOtpType, name?: string) => Promise<void>
  signInWithGoogle: () => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [finishing, setFinishing] = useState(false)
  const [accessError, setAccessError] = useState<string | null>(readOAuthError())

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      if (!data.session) setLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s)
      if (!s) {
        setProfile(null)
        setLoading(false)
      }
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  // Reload the profile only when the signed-in person changes. Token refreshes hand us a new
  // session object, and showing the loading screen then would wipe half-filled forms.
  const userId = session?.user.id

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    setLoading(true)
    supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle()
      .then(async ({ data, error }) => {
        if (cancelled) return
        if (error || !data || !data.active) {
          setAccessError(
            error
              ? 'Could not load your account. Check your connection and try again.'
              : data
                ? 'Your access has been removed. Ask someone who uses the app to restore it.'
                : NOT_INVITED,
          )
          setProfile(null)
          await supabase.auth.signOut()
        } else {
          setAccessError(null)
          setProfile(data as Profile)
        }
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [userId])

  const value: AuthState = {
    session,
    profile,
    loading,
    finishing,
    accessError,
    clearAccessError: () => setAccessError(null),
    verifyCode: async (email, code, password, type, name) => {
      setFinishing(true)
      try {
        const verified = await supabase.auth.verifyOtp({ email, token: code, type })
        if (verified.error) throw new Error('That code is wrong or has expired. Check the latest email, or send a new code.')
        // Always set the password here: someone else could have started a sign-up for this
        // address with their own password before the real owner entered the code.
        const saved = await supabase.auth.updateUser({ password })
        if (saved.error && saved.error.code !== 'same_password') {
          await supabase.auth.signOut()
          throw new Error(`Your email is confirmed, but the password was not saved (${saved.error.message}). Use "Forgot password" to set it.`)
        }
        // Same reason for the name: it may have come from that earlier sign-up.
        if (name && verified.data.user) {
          await supabase.from('profiles').update({ full_name: name }).eq('id', verified.data.user.id)
          setProfile((p) => (p ? { ...p, full_name: name } : p))
        }
      } finally {
        setFinishing(false)
      }
    },
    signInWithGoogle: async () => {
      setAccessError(null)
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.origin, queryParams: { prompt: 'select_account' } },
      })
      if (error) setAccessError(error.message)
    },
    signOut: async () => {
      await supabase.auth.signOut()
    },
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}

/** Supabase redirects back with ?error_description=... when the invite check rejects a Google sign-in. */
function readOAuthError(): string | null {
  const params = new URLSearchParams(window.location.search + '&' + window.location.hash.replace(/^#/, ''))
  const desc = params.get('error_description')
  if (!desc) return null
  window.history.replaceState(null, '', window.location.pathname)
  if (/database error saving new user|NOT_INVITED/i.test(desc)) return NOT_INVITED
  return desc
}
