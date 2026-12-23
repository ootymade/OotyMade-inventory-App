import { createContext, useContext, useEffect, useState } from 'react'
import { supabase } from '../db/supabaseClient.js'

const AuthContext = createContext(null)

const SHARED = 'ooty.sharedPhone'
const ACTIVE = 'ooty.lastActive'
const IDLE_MS = 30 * 60 * 1000 // a shared phone signs out after 30 idle minutes

export const RESET_URL = () => `${window.location.origin}${import.meta.env.BASE_URL}reset-password`

export function AuthProvider({ children }) {
  const [session, setSession] = useState(undefined) // undefined = not checked yet, null = signed out
  const [recovery, setRecovery] = useState(false) // opened from a reset link: only the new-password form is shown

  useEffect(() => {
    if (localStorage.getItem(SHARED) && Date.now() - Number(localStorage.getItem(ACTIVE) || 0) > IDLE_MS) {
      supabase.auth.signOut({ scope: 'local' })
    }
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true)
      if (event === 'SIGNED_OUT') setRecovery(false)
      setSession(newSession)
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  const signedIn = Boolean(session)
  useEffect(() => {
    if (!signedIn || !localStorage.getItem(SHARED)) return undefined
    let last = 0
    const touch = () => {
      if (Date.now() - last > 15000) localStorage.setItem(ACTIVE, String((last = Date.now())))
    }
    const checkIdle = () => {
      if (Date.now() - Number(localStorage.getItem(ACTIVE) || Date.now()) > IDLE_MS) supabase.auth.signOut({ scope: 'local' })
    }
    const onVisible = () => { if (document.visibilityState === 'visible') checkIdle() }
    touch()
    window.addEventListener('pointerdown', touch)
    window.addEventListener('keydown', touch)
    document.addEventListener('visibilitychange', onVisible)
    const timer = setInterval(checkIdle, 60000)
    return () => {
      window.removeEventListener('pointerdown', touch)
      window.removeEventListener('keydown', touch)
      document.removeEventListener('visibilitychange', onVisible)
      clearInterval(timer)
    }
  }, [signedIn])

  const signIn = async (email, password, shared) => {
    if (shared) localStorage.setItem(SHARED, '1')
    else localStorage.removeItem(SHARED)
    localStorage.setItem(ACTIVE, String(Date.now()))
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (!error) return
    if (error.status === 429) throw new Error('Too many attempts. Wait a few minutes and try again.')
    if (!error.status || error.status >= 500) throw new Error('Could not reach the server. Check the internet and try again.')
    throw new Error('The email or password is not right')
  }

  const signOut = () => supabase.auth.signOut({ scope: 'local' })

  return (
    <AuthContext.Provider value={{ session, recovery, endRecovery: () => setRecovery(false), signIn, signOut, sharedPhone: Boolean(localStorage.getItem(SHARED)) }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
