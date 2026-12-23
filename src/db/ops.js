// Data access for the operations app (packing, returns, follow-ups, approvals,
// reports...). Everything that changes data goes through a database function
// that checks the caller's role; see supabase/manual-sql/ops_app_block*.sql.
import { supabase } from './supabaseClient.js'

// Codes Supabase returns when a table, column, view or function is not there yet.
const NOT_THERE = ['PGRST205', 'PGRST202', 'PGRST204', '42P01', '42883', '42703']
export const isNotSetUp = (err) => NOT_THERE.includes(err?.code)
export const isNetworkError = (err) => !navigator.onLine || (!err?.code && /fetch|network|load failed/i.test(err?.message || ''))

export function check({ data, error, count }) {
  if (error) {
    const err = new Error(isNetworkError(error) ? 'No connection. Check the internet and try again.' : error.message)
    err.code = error.code
    err.offline = isNetworkError(error)
    throw err
  }
  return count != null ? { rows: data, count } : data
}

export const rpc = async (name, args = {}) => check(await supabase.rpc(name, args))
export const from = (table) => supabase.from(table)
export const get = async (query) => check(await query)

// Supabase returns at most 1,000 rows per request; this reads them all.
export async function getAll(makeQuery) {
  const out = []
  for (let i = 0; ; i += 1000) {
    const rows = check(await makeQuery().range(i, i + 999))
    out.push(...rows)
    if (rows.length < 1000) return out
  }
}

// Characters that have a meaning inside a PostgREST filter are dropped.
export const safeSearch = (s) => (s || '').replace(/[,()*%\\":]/g, ' ').trim()

export async function memberLink(body) {
  const { data, error } = await supabase.functions.invoke('create-reset-link', { body })
  if (error) {
    let message = 'The reset link service is not available yet. It has to be deployed in Supabase first.'
    try {
      const j = await error.context?.json()
      if (j?.error) message = j.error
    } catch { /* no readable answer */ }
    throw new Error(message)
  }
  return data
}
