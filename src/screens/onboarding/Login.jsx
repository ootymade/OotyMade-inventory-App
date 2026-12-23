import { useState } from 'react'
import { useAuth, RESET_URL } from '../../context/AuthContext.jsx'
import { supabase } from '../../db/supabaseClient.js'
import { Button, Field, Input } from '../../components/ui.jsx'

const LAST = 'ooty.lastLogin'
// Staff can type just their login name; accounts are not real mailboxes.
const toEmail = (v) => (v.includes('@') ? v.trim() : `${v.trim()}@ootymade-inventory.app`).toLowerCase()

export function AuthPage({ title, subtitle, children }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-6 py-10">
      <div className="mb-6 text-center">
        <p className="font-display text-3xl font-semibold text-brand-600">OotyMade</p>
        <div className="mx-auto mt-2 h-0.5 w-12 bg-gold" />
      </div>
      <div className="w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-6">
        <h1 className="font-display text-xl font-semibold text-slate-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
        <div className="mt-5">{children}</div>
      </div>
    </main>
  )
}

export default function Login() {
  const { signIn } = useAuth()
  const [mode, setMode] = useState('signin')
  const [login, setLogin] = useState(() => localStorage.getItem(LAST) || '')
  const [password, setPassword] = useState('')
  const [shared, setShared] = useState(() => Boolean(localStorage.getItem('ooty.sharedPhone')))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      await signIn(toEmail(login), password, shared)
      if (shared) localStorage.removeItem(LAST)
      else localStorage.setItem(LAST, login.trim())
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const sendReset = async (e) => {
    e.preventDefault()
    setBusy(true)
    // The answer is always the same, so this form cannot be used to find out who has an account.
    await supabase.auth.resetPasswordForEmail(toEmail(login), { redirectTo: RESET_URL() }).catch(() => {})
    setBusy(false)
    setSent(true)
  }

  if (mode === 'forgot') {
    return (
      <AuthPage title="Forgot password" subtitle="We will send a link to choose a new one.">
        {sent ? (
          <p className="text-base text-slate-700" role="status">
            If that email belongs to an account, a reset link is on its way. No email after a few minutes? Ask an owner or admin for a reset link.
          </p>
        ) : (
          <form onSubmit={sendReset} className="space-y-4">
            <Field label="Email">
              <Input autoComplete="username" autoCapitalize="none" value={login} onChange={(e) => setLogin(e.target.value)} required />
            </Field>
            <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</Button>
          </form>
        )}
        <button type="button" className="tap mt-3 w-full text-sm font-semibold text-brand-600 underline" onClick={() => { setMode('signin'); setSent(false) }}>
          Back to sign in
        </button>
      </AuthPage>
    )
  }

  return (
    <AuthPage title="Sign in" subtitle="Use your own account.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email or login name">
          <Input autoComplete="username" autoCapitalize="none" autoCorrect="off" value={login} onChange={(e) => setLogin(e.target.value)} required />
        </Field>
        <Field label="Password" error={error}>
          <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <label className="tap flex items-center gap-3 text-sm text-slate-700">
          <input type="checkbox" className="h-5 w-5 accent-brand-600" checked={shared} onChange={(e) => setShared(e.target.checked)} />
          This phone is shared. Sign me out when it is idle.
        </label>
        <Button type="submit" size="lg" className="w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
      </form>
      <button type="button" className="tap mt-3 w-full text-sm font-semibold text-brand-600 underline" onClick={() => { setMode('forgot'); setError('') }}>
        Forgot password
      </button>
    </AuthPage>
  )
}
