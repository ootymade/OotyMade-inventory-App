let ctx
// A short sound and vibration, so nobody has to look at the screen to know.
export function beep(ok) {
  try {
    navigator.vibrate?.(ok ? 60 : [120, 60, 120])
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)()
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    o.frequency.value = ok ? 1040 : 220
    g.gain.value = 0.15
    o.connect(g).connect(ctx.destination)
    o.start()
    o.stop(ctx.currentTime + (ok ? 0.12 : 0.4))
  } catch {
    /* sound is a bonus, never a blocker */
  }
}
