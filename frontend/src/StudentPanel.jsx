import { useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import { formatMoney } from './money.js'

const STATUSES = {
  bekliyor: { label: 'Ready to redeem', tone: 'positive' },
  teslim: { label: 'Delivered' },
  expired: { label: 'Expired', tone: 'warning' },
}

function ClaimCode({ claim, onReceipt }) {
  const dialog = useRef(null)
  return (
    <div className="grid justify-items-center gap-1.5 rounded-xl bg-tint p-3 text-center">
      <img className="my-1 h-auto w-full max-w-58 rounded-lg" src={claim.qr} width="230" height="230" alt="Meal claim QR code" />
      <p>Scan this code with your phone camera.</p>
      <code className="rounded-lg bg-white px-2.5 py-1.5 text-xl font-bold tracking-widest text-brand-dark">{claim.code}</code>
      <p className="hint">Expires <time dateTime={claim.expires_at}>
        {new Date(claim.expires_at).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })}
      </time></p>
      <div className="actions justify-center">
        <button className="secondary" onClick={() => dialog.current?.showModal()}>Enlarge QR</button>
        <button className="secondary" onClick={() => onReceipt(claim.receipt_token)}>Open meal pass</button>
      </div>
      <dialog className="max-h-[90vh] w-[min(90vw,26rem)] overflow-auto rounded-2xl border border-line bg-white p-4.5 text-ink backdrop:bg-brand-dark/65" ref={dialog} aria-label="Large meal QR code">
        <div className="stack">
          <div className="section-heading"><h2>{claim.title}</h2><button className="secondary" onClick={() => dialog.current?.close()}>Close</button></div>
          <p className="muted">{claim.venue}</p>
          <img className="mx-auto h-auto w-full" src={claim.qr} width="360" height="360" alt="Large meal claim QR code" />
          <p>Scan with a camera or open the link.</p>
          {claim.receipt_url && <a className="text-link" href={claim.receipt_url} target="_blank" rel="noreferrer">Open QR link ↗</a>}
        </div>
      </dialog>
    </div>
  )
}

export default function StudentPanel({ onReceipt }) {
  const [claims, setClaims] = useState(null)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let ignore = false
    function load() {
      api('/panel').then(items => {
        if (!ignore) {
          setClaims(items)
          setError('')
        }
      }).catch(error => { if (!ignore) setError(error.message) })
    }
    load()
    const interval = setInterval(() => { if (document.visibilityState === 'visible') load() }, 15000)
    window.addEventListener('focus', load)
    return () => { ignore = true; clearInterval(interval); window.removeEventListener('focus', load) }
  }, [revision])

  return (
    <>
      <div className="page-heading">
        <h1>My meal claims</h1>
        <button className="secondary" onClick={() => setRevision(value => value + 1)}>Refresh claims</button>
      </div>
      {error && <p className="notice error" role="alert">{error}</p>}
      {claims === null && !error && <p role="status">Loading claims…</p>}
      {claims?.length === 0 && <p className="empty-state">You haven’t claimed a meal yet. Browse offers to get started.</p>}
      <div className="card-grid">
        {claims?.map(claim => {
          const status = STATUSES[claim.status]
          return (
            <article className="surface stack" key={claim.id}>
              <div className="section-heading">
                <div><h2>{claim.title}</h2><p className="muted">{claim.venue}</p></div>
                <span className={`badge ${status?.tone || ''}`}>{status?.label || 'Unavailable'}</span>
              </div>
              {claim.paid_cents > 0 && <p className="hint">{claim.refunded_at ? 'Refunded to wallet' : 'Paid from wallet'} {formatMoney(claim.paid_cents)}</p>}
              {claim.status === 'bekliyor' && <ClaimCode claim={claim} onReceipt={onReceipt} />}
            </article>
          )
        })}
      </div>
    </>
  )
}
