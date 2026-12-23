// Last ten digits, the same rule as norm_phone() in the database.
export const normPhone = (v) => {
  const d = String(v || '').replace(/\D/g, '')
  return d.length >= 10 ? d.slice(-10) : ''
}
