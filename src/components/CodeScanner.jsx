import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { ScanLine, X } from 'lucide-react'
import { Button } from './ui.jsx'

const CAMERA = 'ooty.camera'
const CORNERS = ['left-0 top-0 border-l-4 border-t-4 rounded-tl-[10px]', 'right-0 top-0 border-r-4 border-t-4 rounded-tr-[10px]', 'bottom-0 left-0 border-b-4 border-l-4 rounded-bl-[10px]', 'bottom-0 right-0 border-b-4 border-r-4 rounded-br-[10px]']

// Phone camera, or a keyboard-style barcode scanner / typing into the box.
// The box keeps the focus so a handheld scanner works without tapping.
export default function CodeScanner({ onCode, label = 'Scan or type the code', busy, cameraOnly }) {
  const id = `scan-${useId().replace(/[^a-z0-9]/gi, '')}`
  const [camera, setCameraState] = useState(() => !cameraOnly && sessionStorage.getItem(CAMERA) === 'on')
  // Someone packing with the camera wants it open for the next order too.
  const setCamera = useCallback((on) => { sessionStorage.setItem(CAMERA, on ? 'on' : 'off'); setCameraState(on) }, [])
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
  }, [camera, id, setCamera])

  const submit = (e) => {
    e.preventDefault()
    if (text.trim()) onCode(text.trim())
    setText('')
    input.current?.focus()
  }

  return (
    <div className="space-y-2">
      <div className="relative mx-auto h-49 w-full overflow-hidden rounded-3xl bg-[#142612] md:h-72 md:max-w-md">
        {camera ? <div id={id} className="h-full w-full [&_video]:!h-full [&_video]:!w-full [&_video]:object-cover" /> : (
          <button type="button" onClick={() => { setError(''); setCamera(true) }} className="flex h-full w-full flex-col items-center justify-center gap-2 text-white"><ScanLine aria-hidden="true" className="h-9 w-9 text-gold" /><span className="text-base font-semibold">Open the camera to scan</span></button>
        )}
        <div aria-hidden="true" className="pointer-events-none absolute inset-[18px]">{CORNERS.map((c) => <span key={c} className={`absolute h-[30px] w-[30px] border-gold ${c}`} />)}</div>
        {camera && <><span aria-hidden="true" className="sweep pointer-events-none absolute inset-x-[14%] h-[3px] rounded-full bg-gold shadow-[0_0_14px_var(--color-gold)]" /><p className="pointer-events-none absolute inset-x-12 bottom-6 text-center text-[13px] text-white [text-shadow:0_1px_3px_#000]">Point the camera at the product barcode</p><button type="button" aria-label="Close camera" onClick={() => setCamera(false)} className="tap absolute right-2 top-2 flex items-center justify-center rounded-full bg-black/50 text-white"><X className="h-5 w-5" /></button></>}
      </div>
      {!cameraOnly && <form onSubmit={submit} className="flex gap-2">
        <label className="min-w-0 flex-1"><span className="sr-only">{label}</span>
          <input ref={input} autoFocus autoComplete="off" autoCapitalize="characters" placeholder={label} value={text} onChange={(e) => setText(e.target.value)} className="tap w-full rounded-xl border-[1.5px] border-slate-300 bg-white px-3.5 text-base outline-none focus:ring-2 focus:ring-brand-100" />
        </label>
        <Button type="submit" disabled={busy}>Enter</Button>
      </form>}
      {error && <p role="alert" className="text-sm text-warn-700">{error}</p>}
    </div>
  )
}
