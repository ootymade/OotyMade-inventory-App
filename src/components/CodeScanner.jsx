import { useEffect, useId, useRef, useState } from 'react'
import { ScanLine } from 'lucide-react'
import { Button } from './ui.jsx'

// Phone camera, or a keyboard-style barcode scanner / typing into the box.
// The box keeps the focus so a handheld scanner works without tapping.
export default function CodeScanner({ onCode, label = 'Scan or type the code', busy }) {
  const id = `scan-${useId().replace(/[^a-z0-9]/gi, '')}`
  const [camera, setCamera] = useState(false)
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const input = useRef(null)
  const handler = useRef(onCode)
  useEffect(() => { handler.current = onCode })

  useEffect(() => {
    if (!camera) return undefined
    let stopped = false
    let scanner
    let last = { code: '', at: 0 }
    const stop = () => scanner?.stop().then(() => scanner.clear()).catch(() => {})
    import('html5-qrcode').then(({ Html5Qrcode }) => {
      if (stopped) return
      scanner = new Html5Qrcode(id)
      scanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 260, height: 160 } }, (raw) => {
        const code = raw.trim()
        // the same code stays in view for many frames; count it once
        if (code === last.code && Date.now() - last.at < 2000) { last.at = Date.now(); return }
        last = { code, at: Date.now() }
        handler.current(code)
      }, () => {}).then(() => { if (stopped) stop() }).catch(() => { setCamera(false); setError('The camera could not be opened. Type the code, or use a handheld scanner.') })
    }).catch(() => { setCamera(false); setError('The camera could not be opened. Type the code instead.') })
    return () => { stopped = true; stop() }
  }, [camera, id])

  const submit = (e) => {
    e.preventDefault()
    if (text.trim()) onCode(text.trim())
    setText('')
    input.current?.focus()
  }

  return (
    <div className="space-y-2">
      {camera && <div id={id} className="mx-auto w-full overflow-hidden rounded-lg bg-black md:max-w-md" />}
      <form onSubmit={submit} className="flex gap-2">
        <label className="min-w-0 flex-1"><span className="sr-only">{label}</span>
          <input ref={input} autoFocus autoComplete="off" autoCapitalize="characters" placeholder={label} value={text} onChange={(e) => setText(e.target.value)} className="tap w-full rounded-lg border-2 border-brand-600 bg-white px-3 text-base outline-none focus:ring-2 focus:ring-brand-100" />
        </label>
        <Button type="submit" disabled={busy}>Enter</Button>
      </form>
      <Button variant="outline" className="w-full" onClick={() => { setError(''); setCamera(!camera) }}><ScanLine className="h-5 w-5" />{camera ? 'Close camera' : 'Scan with camera'}</Button>
      {error && <p role="alert" className="text-sm text-warn-700">{error}</p>}
    </div>
  )
}
