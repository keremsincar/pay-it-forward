import { useEffect, useState } from 'react'
import { api } from './api.js'
import { formatMoney } from './money.js'
import { hasLocation, osmLink } from './MapCanvas.jsx'

const statuses = {
  bekliyor: ['Ready for pickup', 'positive'],
  teslim: ['Delivered', ''],
  expired: ['Expired', 'warning'],
}

function dateText(value) {
  return new Date(value).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })
}

export function MealPassCard({ receipt }) {
  const [status, tone] = statuses[receipt.status] || ['Unavailable', 'warning']
  const valid = receipt.status === 'bekliyor' || receipt.status === 'teslim'
  return (
    <article className={`surface grid gap-2 overflow-hidden border-t-4 motion-safe:animate-pass-card ${valid ? 'border-t-brand' : 'border-t-warning'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <span className={`grid size-11 shrink-0 place-items-center rounded-full text-2xl font-bold text-white motion-safe:animate-pass-check ${valid ? 'bg-brand' : 'bg-warning'}`} aria-hidden="true">{valid ? '✓' : '!'}</span>
          <div><span className="location-label">Pay It Forward</span><p className="text-sm font-semibold">Meal pass</p></div>
        </div>
        <span className={`badge ${tone}`} role="status">{status}</span>
      </div>
      <h2 className="mt-1.5 text-2xl sm:text-3xl">{receipt.title}</h2>
      <p className="muted">{receipt.venue}</p>
      <dl className="summary-list my-2 rounded-control bg-tint p-3.5">
        <div><dt>Restaurant</dt><dd>{receipt.venue}</dd></div>
        <div><dt>Address</dt><dd>{receipt.address}</dd></div>
        <div><dt>Wallet payment</dt><dd>{receipt.refunded_at ? `Refunded ${formatMoney(receipt.paid_cents)}` : receipt.paid_cents > 0 ? formatMoney(receipt.paid_cents) : 'No payment due'}</dd></div>
        <div><dt>{receipt.redeemed_at ? 'Delivered' : 'Valid until'}</dt><dd>{dateText(receipt.redeemed_at || receipt.expires_at)}</dd></div>
      </dl>
      {hasLocation(receipt) && <a className="text-link" href={osmLink(receipt)} target="_blank" rel="noreferrer">Open pickup location ↗</a>}
    </article>
  )
}

export default function MealPass({ token, user, send, onBack, onSignIn }) {
  const [receipt, setReceipt] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const userId = user?.id

  useEffect(() => {
    let active = true
    let interval
    async function load() {
      try {
        const result = await api(`/meal-receipts/${encodeURIComponent(token)}`)
        if (!active) return
        setReceipt(result)
        setError('')
        // A delivered or expired pass can no longer change.
        if (result.status !== 'bekliyor') clearInterval(interval)
      } catch (error) {
        if (!active) return
        setReceipt(null)
        setError(error.message)
        if (error.status === 404) clearInterval(interval)
      }
    }
    interval = setInterval(() => { if (document.visibilityState === 'visible') load() }, 10000)
    load()
    return () => { active = false; clearInterval(interval) }
  }, [token, userId, revision])

  async function redeem() {
    setBusy(true)
    if (await send('/confirm', { code: token })) setRevision(value => value + 1)
    setBusy(false)
  }

  return (
    <section className="stack mx-auto mt-4 max-w-xl">
      <button className="text-button" onClick={onBack}>← Explore restaurants</button>
      <h1>Meal pass</h1>
      {error && <p className="notice error" role="alert">{error}</p>}
      {!receipt && !error && <p role="status">Loading meal pass…</p>}
      {receipt && <>
        <MealPassCard key={`${token}-${receipt.status}`} receipt={receipt} />
        {receipt.can_redeem && <button disabled={busy} onClick={redeem}>Confirm delivery</button>}
        {!user && receipt.status === 'bekliyor' && <button className="secondary" onClick={onSignIn}>Restaurant sign in</button>}
      </>}
    </section>
  )
}
