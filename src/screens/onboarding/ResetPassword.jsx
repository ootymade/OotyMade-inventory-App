import { useEffect, useState } from 'react'
import { useAuth } from '../../context/AuthContext.jsx'
import { supabase } from '../../db/supabaseClient.js'
import { Button, Field, Input } from '../../components/ui.jsx'
import { passwordProblem } from '../../lib/password.js'
import { AuthPage } from './Login.jsx'

// Two ways in: the link an admin made (token after the #, so it never reaches
// a web server log) or the link in Supabase's own reset email. The token is
// only used when the person presses the button, so a mail or WhatsApp preview
// that opens the page cannot use the link up.
export default function ResetPassword({ onDone }) {
  const { session, recovery, endRecovery } = useAuth()
  const [token] = useState(() => {
    const read = (s) => new URLSearchParams(s.slice(1)).get('token_hash')
    return read(window.location.hash) || read(window.location.search)
  })
  const [verified, setVerified] = useState(false)
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (token) window.history.replaceState(null, '', window.location.pathname)
  }, [token])

  const open = async () => {
    setBusy(true)
    setError('')
    const { error: err } = await supabase.auth.verifyOtp({ token_hash: token, type: 'recovery' })
    setBusy(false)
    if (err) setError(err.status ? 'This link has expired or was already used. Ask for a new one.' : 'Could not reach the server. Check the internet and try again.')
    else setVerified(true)
  }

  const save = async (e) => {
    e.preventDefault()
    const problem = passwordProblem(next, confirm, session?.user?.email)
    setError(problem)
    if (problem) return
    setBusy(true)
    const { error: err } = await supabase.auth.updateUser({ password: next })
    if (err) {
      setBusy(false)
      setError(err.message)
      return
    }
    await supabase.rpc('log_password_change', { p_how: 'reset link' }) // before the operations SQL is applied this does nothing
    await supabase.auth.signOut({ scope: 'others' })
    endRecovery()
    onDone()
  }

  if (verified || recovery) {
    return (
      <AuthPage title="Choose a new password" subtitle={session?.user?.email}>
        <form onSubmit={save} className="space-y-4">
          <Field label="New password" hint="At least 10 characters. Three or four unrelated words work well.">
            <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />
          </Field>
          <Field label="Confirm new password" error={error}>
            <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          </Field>
          <Button type="submit" size="lg" className="w-full" disabled={busy}>{busy ? 'Saving…' : 'Save and sign in'}</Button>
        </form>
      </AuthPage>
    )
  }

  return (
    <AuthPage title="Reset your password">
      {token ? (
        <Button size="lg" className="w-full" onClick={open} disabled={busy}>{busy ? 'Checking…' : 'Continue'}</Button>
      ) : (
        <p className="text-base text-slate-700">This reset link is not complete. It may have expired. Ask for a new one.</p>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-danger-700">{error}</p>}
      <button type="button" className="tap mt-3 w-full text-sm font-semibold text-brand-600 underline" onClick={onDone}>Go to sign in</button>
    </AuthPage>
  )
}
