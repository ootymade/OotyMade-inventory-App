const COMMON = ['password', 'ootymade', 'inventory', 'qwerty', 'welcome', 'admin', 'letmein', 'iloveyou', 'abc123', '12345', 'chocolate', 'changeme']

// Returns what is wrong with a new password, or '' when it is fine.
export function passwordProblem(pw, confirm, email = '') {
  if (pw.length < 10) return 'Use at least 10 characters'
  const bare = pw.toLowerCase().replace(/[^a-z0-9]/g, '')
  const stripped = COMMON.reduce((s, w) => s.replaceAll(w, ''), bare).replace(/\d/g, '')
  if (new Set(pw).size < 5 || (stripped.length < 4 && COMMON.some((w) => bare.includes(w))) || /^\d+$/.test(pw)) {
    return 'That password is too easy to guess. Try three or four unrelated words.'
  }
  const user = email.split('@')[0].toLowerCase()
  if (user.length > 3 && bare.includes(user)) return 'Do not use your own name in the password'
  if (pw !== confirm) return 'The two passwords do not match'
  return ''
}
