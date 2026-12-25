import { useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'
import { api } from './api.js'
import { MealPassCard } from './MealPass.jsx'

export function passCode(value) {
  const code = value.trim()
  if (/^(?:[0-9a-f]{8,16}|[0-9a-f]{48})$/i.test(code)) return code.toLowerCase()
  try {
    const url = new URL(code)
    const token = url.pathname.match(/^\/pass\/([^/]+)$/)?.[1] || url.searchParams.get('claim')
    return /^[0-9a-f]{48}$/i.test(token || '') ? token.toLowerCase() : null
  } catch {
    return null
  }
}

function readImage(source, width, height) {
  const scale = Math.min(1, 1600 / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext('2d', { willReadFrequently: true })
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  const frame = context.getImageData(0, 0, canvas.width, canvas.height)
  return jsQR(frame.data, frame.width, frame.height)?.data
}

function Camera({ onScan, onError }) {
  const video = useRef(null)
  const handlers = useRef({ onScan, onError })
  handlers.current = { onScan, onError }

  useEffect(() => {
    let active = true
    let stream
    let frame
    let last = 0
    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera unavailable')
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
        if (!active) { stream.getTracks().forEach(track => track.stop()); return }
        video.current.srcObject = stream
        await video.current.play()
        function scan(now) {
          if (!active) return
          const element = video.current
          if (element?.readyState >= 2 && now - last > 200) {
            last = now
            const decoded = readImage(element, element.videoWidth, element.videoHeight)
            if (decoded) { handlers.current.onScan(decoded); return }
          }
          frame = requestAnimationFrame(scan)
        }
        frame = requestAnimationFrame(scan)
      } catch {
        if (active) handlers.current.onError('Camera unavailable. Upload a QR image or enter the code instead.')
      }
    }
    start()
    return () => {
      active = false
      cancelAnimationFrame(frame)
      stream?.getTracks().forEach(track => track.stop())
    }
  }, [])

  return (
    <div className="relative min-h-50 overflow-hidden rounded-control bg-brand-dark">
      <video className="block max-h-80 min-h-50 w-full object-cover" ref={video} playsInline muted aria-label="QR camera preview" />
      <div className="pointer-events-none absolute top-1/2 left-1/2 aspect-square w-[min(62%,230px)] -translate-1/2 overflow-hidden rounded-control border-2 border-brand-soft shadow-[0_0_0_999px_#09201945]" aria-hidden="true"><span className="absolute inset-x-[7%] top-1/2 h-0.5 bg-green-300 motion-safe:animate-scan" /></div>
      <span className="absolute bottom-2.5 left-1/2 -translate-x-1/2 rounded-full bg-brand-dark/75 px-3 py-1.5 text-xs whitespace-nowrap text-white" role="status">Looking for a QR code…</span>
    </div>
  )
}

export default function ClaimScanner({ send, onRedeemed, onOpenReceipt }) {
  const [value, setValue] = useState('')
  const [receipt, setReceipt] = useState(null)
  const [error, setError] = useState('')
  const [camera, setCamera] = useState(false)
  const [busy, setBusy] = useState(false)
  const checked = useRef(null)
  const captureInput = useRef(null)

  function openCamera() {
    if (camera) { setCamera(false); return }
    setReceipt(null)
    setError('')
    checked.current = null
    if (navigator.mediaDevices?.getUserMedia) setCamera(true)
    else captureInput.current?.click()
  }

  async function inspect(raw) {
    setCamera(false)
    setReceipt(null)
    setError('')
    const code = passCode(raw)
    if (!code) { setError('Enter a valid claim code or scan a Pay It Forward QR code.'); return }
    if (onOpenReceipt) {
      if (code.length !== 48) {
        setError('Scan the QR image or paste its full meal-pass link.')
        return
      }
      onOpenReceipt(code)
      return
    }
    setValue(code)
    setBusy(true)
    try {
      setReceipt(await api('/claims/lookup', { code }))
      checked.current = code
    } catch (error) {
      setError(error.message)
    } finally {
      setBusy(false)
    }
  }

  async function selectImage(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setCamera(false)
    setReceipt(null)
    setError('')
    checked.current = null
    setBusy(true)
    let image
    let imageUrl
    try {
      try {
        image = await createImageBitmap(file)
      } catch {
        imageUrl = URL.createObjectURL(file)
        image = new Image()
        image.src = imageUrl
        await image.decode()
      }
      const decoded = readImage(image, image.naturalWidth || image.width, image.naturalHeight || image.height)
      if (!decoded) { setError('No QR code found in this image.'); return }
      await inspect(decoded)
    } catch {
      setError('Could not read this QR image.')
    } finally {
      image?.close?.()
      if (imageUrl) URL.revokeObjectURL(imageUrl)
      setBusy(false)
    }
  }

  async function redeem() {
    setBusy(true)
    const code = checked.current
    if (await send('/confirm', { code })) {
      try { setReceipt(await api('/claims/lookup', { code })) } catch { setReceipt(null) }
      onRedeemed()
    }
    setBusy(false)
  }

  return (
    <section className="surface stack">
      <div><h2>Scan meal pass</h2><p className="hint">{onOpenReceipt ? 'Scan a QR code to open its meal pass.' : 'Check the meal details before confirming pickup.'}</p></div>
      <div className="actions">
        <button className="secondary" disabled={busy} type="button" onClick={openCamera}>{camera ? 'Close camera' : 'Scan QR'}</button>
        <input ref={captureInput} type="file" accept="image/*" capture="environment" hidden onChange={selectImage} />
        <label className="relative inline-flex min-h-11 cursor-pointer items-center overflow-hidden rounded-control border border-line px-3.5 py-2 text-brand-dark focus-within:outline-3 focus-within:outline-offset-3 focus-within:outline-focus">Upload QR image<input className="absolute inset-0 cursor-pointer opacity-0" type="file" accept="image/*" disabled={busy} onChange={selectImage} /></label>
      </div>
      {camera && <Camera onScan={inspect} onError={message => { setError(message); setCamera(false) }} />}
      <form className="stack" onSubmit={event => { event.preventDefault(); inspect(value) }}>
        <label>{onOpenReceipt ? 'Meal pass link' : 'Claim code'}<input name="code" value={value} onChange={event => { setValue(event.target.value); setReceipt(null) }} autoComplete="off" spellCheck={false} required /></label>
        <button disabled={busy}>{onOpenReceipt ? 'Open meal pass' : 'Check code'}</button>
      </form>
      {error && <p className="notice error" role="alert">{error}</p>}
      {receipt && <><MealPassCard key={`${checked.current}-${receipt.status}`} receipt={receipt} />
        {receipt.can_redeem && <button disabled={busy} onClick={redeem}>Confirm delivery</button>}
      </>}
    </section>
  )
}
