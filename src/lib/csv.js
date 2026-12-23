import { rpc } from '../db/ops.js'

// Text starting with = + - @ would run as a formula in Excel, so it is quoted.
const cell = (v) => {
  let s = v == null ? '' : String(v)
  if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

// Every export is written to the audit log first; if that fails, no file.
export async function exportCsv(name, columns, rows) {
  await rpc('log_export', { p_what: name, p_rows: rows.length })
  const text = [columns.map((c) => cell(c[0])), ...rows.map((r) => columns.map((c) => cell(c[1](r))))].map((l) => l.join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
