// Makes a one-time "choose a password" link for a team member, or creates a
// new member's account and returns their first link. No password is ever
// created, read or returned.
//
// Deploy with verify_jwt ON. Needs ops_app_block1_foundation.sql (roles and
// audit log). Only an active owner or admin can call it, and an admin cannot
// make a link for, or create, an owner. The audit log records who made a link
// and for whom. The link itself is never stored or logged.
import { adminClient, CORS_HEADERS, getCallerTeamMember } from '../_shared/shopify.ts'

const APP_URL = Deno.env.get('APP_URL') ?? 'https://ootymade.github.io/OotyMade-inventory-App/'
const LOGIN_DOMAIN = 'ootymade-inventory.app'
const ROLES = ['owner', 'admin', 'manager', 'operations', 'sales']

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS })
  if (req.method !== 'POST') return reply(405, { error: 'Not allowed' })
  try {
    const identity = await getCallerTeamMember(req)
    if (!identity) return reply(401, { error: 'Sign in again' })
    const db = adminClient()
    const { data: caller } = await db.from('team_members').select('id, name, access_role, active').eq('id', identity.id).maybeSingle()
    if (!caller?.active || !['owner', 'admin'].includes(caller.access_role)) return reply(403, { error: 'Only an owner or admin can do this' })

    const body = await req.json().catch(() => ({}))
    const audit = (action: string, id: string, detail: Record<string, unknown> = {}) =>
      db.from('audit_log').insert({ actor: caller.id, actor_name: caller.name, action, entity: 'team_members', entity_id: id, detail })

    let memberId: string, email: string, created = false
    if (body.newMember) {
      const name = String(body.newMember.name ?? '').trim().slice(0, 80)
      const title = String(body.newMember.title ?? '').trim().slice(0, 80)
      const login = String(body.newMember.login ?? '').trim().toLowerCase()
      const role = String(body.newMember.accessRole ?? '')
      email = login.includes('@') ? login : `${login}@${LOGIN_DOMAIN}`
      if (!name || !title || !ROLES.includes(role) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply(400, { error: 'Check the name, title, login and role' })
      if (role === 'owner' && caller.access_role !== 'owner') return reply(403, { error: 'Only an owner can add an owner' })
      const { data, error } = await db.auth.admin.createUser({ email, email_confirm: true })
      if (error || !data.user) return reply(400, { error: 'This account could not be created. The email or login name may already be in use.' })
      memberId = data.user.id
      created = true
      const { error: rowError } = await db.from('team_members').insert({ id: memberId, name, title, access_role: role, role: 'staff' })
      if (rowError) {
        await db.auth.admin.deleteUser(memberId)
        return reply(500, { error: 'This account could not be created' })
      }
      await audit('user.created', memberId, { name, role })
    } else {
      const { data: target } = await db.from('team_members').select('id, access_role, active').eq('id', String(body.memberId ?? '')).maybeSingle()
      if (!target) return reply(404, { error: 'Person not found' })
      if (!target.active) return reply(400, { error: 'This account is switched off' })
      if (target.access_role === 'owner' && caller.access_role !== 'owner') return reply(403, { error: 'Only an owner can make a link for an owner' })
      const { data } = await db.auth.admin.getUserById(target.id)
      if (!data?.user?.email) return reply(404, { error: 'This person has no sign-in account' })
      memberId = target.id
      email = data.user.email
    }

    // Recorded first: no link leaves this function without an audit entry.
    const { error: auditError } = await audit('reset_link.created', memberId)
    if (auditError) return reply(500, { error: 'The link could not be recorded, so it was not created' })
    const { data: link, error: linkError } = await db.auth.admin.generateLink({ type: 'recovery', email })
    if (linkError || !link?.properties?.hashed_token) return reply(500, { error: created ? 'The account was created, but the link was not. Use Create reset link.' : 'The link could not be created' })
    // After the # so the token is never sent to the web server or its logs.
    return reply(200, { link: `${APP_URL}reset-password#token_hash=${encodeURIComponent(link.properties.hashed_token)}` })
  } catch {
    return reply(500, { error: 'Something went wrong. Try again.' })
  }
})
