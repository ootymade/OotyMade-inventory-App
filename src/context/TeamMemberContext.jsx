import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { supabase } from '../db/supabaseClient.js'
import { isNotSetUp } from '../db/ops.js'
import { setOpsLevel } from '../db/storage.js'
import { can as canDo } from '../lib/permissions.js'

const TeamMemberContext = createContext(null)

// member: undefined = looking up, null = signed in but not a team member,
// { error } = the lookup failed (offline, server), otherwise the person:
//   id, name, role (their job title, used for attribution), isAdmin,
//   accessRole (owner/admin/manager/operations/sales),
//   opsLevel: how much of the operations SQL is applied:
//     0 none, 1 block 1 only (roles, audit), 3 everything.
export function TeamMemberProvider({ session, children }) {
  const [member, setMember] = useState(undefined)
  const userId = session.user.id

  const load = useCallback(async () => {
    const pick = (cols) => supabase.from('team_members').select(cols).eq('id', userId).maybeSingle()
    let level = 1
    let { data, error } = await pick('name, role, title, access_role, active')
    if (isNotSetUp(error)) {
      level = 0
      ;({ data, error } = await pick('name, role, title'))
    }
    if (error) return setMember((m) => (m?.id === userId ? m : { error: true }))
    if (!data || data.active === false) return setMember(null)
    let settings = null
    if (level) {
      const [probe, s] = await Promise.all([
        supabase.from('orders_view').select('id').limit(1),
        supabase.from('app_settings').select('*').maybeSingle(),
      ])
      if (probe.error && !isNotSetUp(probe.error)) return setMember((m) => (m?.id === userId ? m : { error: true }))
      if (!probe.error) level = 3
      settings = s.data
    }
    const isAdmin = data.role === 'admin'
    setOpsLevel(level)
    setMember({
      id: userId, name: data.name, role: data.title, isAdmin, opsLevel: level, settings,
      accessRole: data.access_role || (isAdmin ? (data.title === 'Director' ? 'owner' : 'admin') : 'operations'),
    })
  }, [userId])

  useEffect(() => {
    setMember(undefined)
    load()
  }, [load])

  const clearMember = () => supabase.auth.signOut()
  const can = (perm) => canDo(member, perm)

  return <TeamMemberContext.Provider value={{ member, can, reload: load, clearMember }}>{children}</TeamMemberContext.Provider>
}

export function useTeamMember() {
  const ctx = useContext(TeamMemberContext)
  if (!ctx) throw new Error('useTeamMember must be used within TeamMemberProvider')
  return ctx
}
