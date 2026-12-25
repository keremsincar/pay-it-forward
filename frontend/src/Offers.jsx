import { useEffect, useRef, useState } from 'react'
import { api, transactionReference } from './api.js'
import MealPhoto from './MealPhoto.jsx'
import { formatMoney } from './money.js'

const MAX_GIFT_QUANTITY = 100

function MealOrder({ offer, balance, gift, busy, onConfirm, onCancel, onWallet }) {
  const [quantity, setQuantity] = useState('1')
  const attempt = useRef(null)
  const meals = gift ? Number(quantity) : 1
  const validQuantity = Number.isInteger(meals) && meals >= 1 && meals <= MAX_GIFT_QUANTITY
  const total = offer.student_cents * meals
  const canAfford = validQuantity && balance >= total

  function submit(event) {
    event.preventDefault()
    if (!canAfford || busy) return
    const signature = `${meals}:${offer.student_cents}`
    if (attempt.current?.signature !== signature) {
      attempt.current = { signature, reference_id: transactionReference() }
    }
    const payload = { unit_price_cents: offer.student_cents, reference_id: attempt.current.reference_id }
    if (gift) payload.quantity = meals
    onConfirm(payload)
  }

  return (
    <form className="stack w-full border-t border-line pt-3.5" aria-label={gift ? 'Gift order summary' : 'Meal purchase summary'} onSubmit={submit}>
      <h3>{gift ? 'Gift order summary' : 'Meal purchase summary'}</h3>
      <dl className="summary-list">
        <div><dt>Meal</dt><dd>{offer.title}</dd></div>
        <div><dt>Venue</dt><dd>{offer.venue}</dd></div>
        <div><dt>Normal price</dt><dd>{formatMoney(offer.normal_cents)}</dd></div>
        <div><dt>Price per meal</dt><dd>{formatMoney(offer.student_cents)}</dd></div>
      </dl>
      {gift && (
        <label>Quantity
          <input type="number" min="1" max={MAX_GIFT_QUANTITY} step="1" required disabled={busy}
            value={quantity} onChange={event => setQuantity(event.target.value)} />
          {!validQuantity && <span className="field-error">Enter a whole number from 1 to {MAX_GIFT_QUANTITY}.</span>}
        </label>
      )}
      <p className="flex flex-wrap items-baseline justify-between gap-2.5 rounded-lg bg-brand-soft px-3 py-2" aria-live="polite"><span>Total</span>
        <strong>{validQuantity ? formatMoney(total) : '—'}</strong>
      </p>
      <dl className="summary-list">
        <div><dt>Current balance</dt><dd>{formatMoney(balance)}</dd></div>
        <div><dt>Balance after purchase</dt><dd>{canAfford ? formatMoney(balance - total) : '—'}</dd></div>
      </dl>
      <p className="hint">{gift ? 'This gift uses your simulated wallet balance.' : 'Pick up within two hours. Uncollected meals are refunded to your wallet automatically.'}</p>
      {validQuantity && !canAfford && <p className="field-error">Insufficient balance. Please add money to your wallet.</p>}
      {busy && <p className="hint" role="status">{gift ? 'Processing your gift…' : 'Processing your purchase…'}</p>}
      <div className="actions">
        <button disabled={busy || !canAfford}>{gift ? 'Confirm Gift' : 'Confirm Purchase'}</button>
        {validQuantity && !canAfford && <button className="secondary" type="button" disabled={busy} onClick={() => onWallet('add-money')}>Add Money</button>}
        <button className="secondary" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}

export default function Offers({ user, send, onDashboard, onWallet, venueSelection }) {
  const [offers, setOffers] = useState(null)
  const [venue, setVenue] = useState(venueSelection?.name || '')
  const [venueId, setVenueId] = useState(venueSelection?.id || null)
  const [free, setFree] = useState(false)
  const [gifted, setGifted] = useState(false)
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [claimed, setClaimed] = useState(false)
  const [orderId, setOrderId] = useState(null)
  const [totalGifted, setTotalGifted] = useState(null)
  const requestVersion = useRef(0)
  const pending = useRef(false)

  useEffect(() => {
    let ignore = false
    const params = new URLSearchParams()
    if (venueId) params.set('venue_id', venueId)
    else if (venue.trim()) params.set('venue', venue.trim())
    if (free) params.set('free', '1')
    if (gifted) params.set('gifted', '1')

    async function load() {
      const version = ++requestVersion.current
      try {
        const results = await api(params.size ? `/offers?${params}` : '/offers')
        if (!ignore && version === requestVersion.current) {
          setOffers(results)
          setError('')
        }
      } catch (error) {
        if (!ignore && version === requestVersion.current) setError(error.message)
      }
    }

    const timer = setTimeout(load, venue ? 200 : 0)
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') load()
    }, 10000)
    window.addEventListener('focus', load)
    return () => {
      ignore = true
      clearTimeout(timer)
      clearInterval(interval)
      window.removeEventListener('focus', load)
    }
  }, [venue, venueId, free, gifted, revision])

  async function act(action, offer, body = {}) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    const result = await send(`/${action}/${offer.id}`, body)
    // A read started before this action finished can contain the old pool count.
    requestVersion.current += 1
    if (result?.waiting !== undefined) {
      setOffers(items => items.map(item => item.id === offer.id ? { ...item, waiting: result.waiting } : item)
        .filter(item => !gifted || item.waiting > 0))
    }
    if (result && action === 'claim') {
      setClaimed(true)
      setOrderId(null)
    }
    if (result && action === 'gift') {
      setOrderId(null)
      setTotalGifted(result.total_gifted)
    }
    setRevision(value => value + 1)
    pending.current = false
    setBusy(false)
  }

  const filtered = Boolean(venue.trim() || free || gifted)

  return (
    <>
      <section className="pt-1.5 pb-5" aria-labelledby="offers-heading">
        <p className="location-label">Ilidža, Sarajevo</p>
        <h1 id="offers-heading" className="mt-1.5">{venueId ? venueSelection.name : 'Student meal offers'}</h1>
      </section>
      <fieldset className="surface mb-5 flex flex-wrap items-end gap-x-5 gap-y-2.5" disabled={busy}>
        <legend className="px-2 font-bold">Filter offers</legend>
        <label className="flex-[1_1_15rem]">Venue name
          <input type="search" placeholder="Search by venue name" value={venue} onChange={event => { setVenue(event.target.value); setVenueId(null) }} />
        </label>
        <label className="check-filter">
          <input type="checkbox" checked={free} onChange={event => setFree(event.target.checked)} /> Free meals
        </label>
        <label className="check-filter">
          <input type="checkbox" checked={gifted} onChange={event => setGifted(event.target.checked)} /> Gifted meals available
        </label>
      </fieldset>
      {claimed && <button className="secondary mb-4" onClick={onDashboard}>View my claim code</button>}
      {user?.role === 'bagisci' && totalGifted !== null && (
        <div className="actions mb-4 items-center">
          <p className="stat mb-0">Total meals gifted <strong>{totalGifted}</strong></p>
          <button className="secondary" onClick={onDashboard}>View gifting history</button>
        </div>
      )}
      {error && <p className="notice error" role="alert">{error}</p>}
      {offers === null && !error && <p role="status">Loading offers…</p>}
      {offers?.length === 0 && !error && (
        <p className="empty-state">{filtered ? 'No offers match these filters.' : 'There are no meal offers available yet.'}</p>
      )}
      <div className="card-grid">
        {offers?.map(offer => (
          <article className="surface grid content-start justify-items-start gap-4 overflow-hidden" key={offer.id}>
            <MealPhoto meal={offer} className="-mx-4 -mt-4 aspect-8/5 w-[calc(100%+2rem)] max-w-none sm:-mx-5 sm:-mt-5 sm:w-[calc(100%+2.5rem)]" />
            <div>
              <p className="mb-1.5 text-sm font-bold text-brand">{offer.venue}</p>
              <h2 className="text-xl">{offer.title}</h2>
              {offer.description && <p className="mt-1 wrap-anywhere">{offer.description}</p>}
              <p className="hint mt-1">{offer.address}</p>
            </div>
            <p className="flex flex-wrap items-baseline gap-2.5"><strong className="text-2xl text-brand-dark">{offer.student === 0 ? 'Free' : formatMoney(offer.student_cents)}</strong>
              {offer.normal > offer.student && <s className="text-muted">{formatMoney(offer.normal_cents)}</s>}
            </p>
            {offer.waiting > 0 && (
              <p><span className="badge positive">{offer.waiting} gifted {offer.waiting === 1 ? 'meal' : 'meals'} available</span></p>
            )}
            {user?.role === 'ogrenci' && (
              <div className="actions">
                {offer.student === 0 && <button disabled={busy} onClick={() => act('claim', offer)}>Claim meal</button>}
                {offer.student_cents > 0 && orderId !== offer.id && (
                  <button disabled={busy} onClick={() => setOrderId(offer.id)}>Buy meal</button>
                )}
                {offer.waiting > 0 && (
                  <button className="secondary" disabled={busy} onClick={() => act('claim', offer, { askidan: true })}>
                    Claim gifted meal
                  </button>
                )}
              </div>
            )}
            {user?.role === 'ogrenci' && orderId === offer.id && offer.student_cents > 0 && (
              <MealOrder offer={offer} balance={user.balance_cents} busy={busy} onCancel={() => setOrderId(null)}
                onWallet={onWallet} onConfirm={payload => act('claim', offer, payload)} />
            )}
            {user?.role === 'bagisci' && offer.student_cents > 0 && (
              orderId === offer.id ? (
                <MealOrder gift offer={offer} balance={user.balance_cents} busy={busy} onCancel={() => setOrderId(null)}
                  onWallet={onWallet} onConfirm={payload => act('gift', offer, payload)} />
              ) : <button disabled={busy} onClick={() => setOrderId(offer.id)}>Gift meals</button>
            )}
          </article>
        ))}
      </div>
    </>
  )
}
