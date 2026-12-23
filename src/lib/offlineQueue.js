// Scans made without a connection wait on the phone and are saved when it is
// back. Each waiting item belongs to the person who scanned it, so on a shared
// phone nobody's work is saved under someone else's name.
import { rpc } from '../db/ops.js'

const KEY = 'ooty.pending'
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || [] } catch { return [] } }
const write = (q) => { localStorage.setItem(KEY, JSON.stringify(q)); window.dispatchEvent(new Event('ooty-pending')) }

export const pending = (userId) => read().filter((x) => x.userId === userId)
export const discard = (id) => write(read().filter((x) => x.id !== id))

// Returns the saved result, or { queued: true } when it is waiting.
export async function saveOrQueue(userId, label, fn, args) {
  try {
    return { result: await rpc(fn, args) }
  } catch (err) {
    if (!err.offline) throw err
    write([...read(), { id: crypto.randomUUID(), userId, label, fn, args, at: Date.now(), error: '' }])
    return { queued: true }
  }
}

let busy = false
export async function flush(userId) {
  if (busy) return 0
  busy = true
  let saved = 0
  try {
    for (const item of pending(userId).filter((x) => !x.error)) {
      try {
        await rpc(item.fn, item.args)
        discard(item.id)
        saved += 1
      } catch (err) {
        if (err.offline) break
        write(read().map((x) => (x.id === item.id ? { ...x, error: err.message } : x)))
      }
    }
  } finally { busy = false }
  return saved
}
