import { useEffect, useRef, useState } from 'react'
import { api, transactionReference } from './api.js'
import { formatMoney, parseMoney } from './money.js'

const historyDate = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' })

const transactionLabels = {
  top_up: 'Top ups',
  meal_purchase: 'Meal purchases',
  gift_purchase: 'Gifts',
  venue_payment: 'Payments received',
  refund: 'Refunds',
}

function cardLabel(card) {
  return `${card.brand} •••• ${card.last_four}`
}

function demoCardBrand(number) {
  if (number.startsWith('4')) return 'Visa'
  const prefix = Number(number.slice(0, 4))
  if (/^5[1-5]/.test(number) || (prefix >= 2221 && prefix <= 2720)) return 'Mastercard'
  if (/^(6011|65|64[4-9])/.test(number)) return 'Discover'
  if (/^3[47]/.test(number)) return 'American Express'
  return 'Demo Card'
}

function AddCard({ busy, onAdd, onCancel }) {
  const [error, setError] = useState('')
  const today = new Date()
  const year = today.getFullYear()

  function submit(event) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const fields = new FormData(form)
    const number = fields.get('card_number').replaceAll(' ', '')
    if (!/^[0-9]{16}$/.test(number)) {
      setError('Enter exactly 16 digits for the demo card number.')
      return
    }
    if (!/^[0-9]{3}$/.test(fields.get('cvv'))) {
      setError('Enter exactly 3 digits for the demo CVV.')
      return
    }
    const month = Number(fields.get('expiry_month'))
    const expiryYear = Number(fields.get('expiry_year'))
    if (expiryYear === year && month <= today.getMonth() + 1) {
      setError('Enter a future expiration month and year.')
      return
    }
    form.elements.card_number.value = ''
    form.elements.cvv.value = ''
    onAdd({
      cardholder_name: fields.get('cardholder_name'),
      brand: demoCardBrand(number),
      last_four: number.slice(-4),
      expiry_month: month,
      expiry_year: expiryYear,
    })
  }

  return (
    <form className="stack" aria-label="Add demo card" autoComplete="off" onSubmit={submit} onInput={() => setError('')}>
      <p className="hint">Enter fictional card details for this demo.</p>
      <label>Cardholder name<input name="cardholder_name" maxLength="80" required disabled={busy} /></label>
      <label>Card number
        <input name="card_number" inputMode="numeric" placeholder="4242 4242 4242 4242" required disabled={busy} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label>Expiry month
          <select name="expiry_month" defaultValue={new Date().getMonth() + 1} disabled={busy}>
            {Array.from({ length: 12 }, (_, index) => index + 1).map(month => (
              <option key={month} value={month}>{String(month).padStart(2, '0')}</option>
            ))}
          </select>
        </label>
        <label>Expiry year
          <input name="expiry_year" type="number" min={year} max={year + 20} step="1"
            defaultValue={year + 1} required disabled={busy} />
        </label>
      </div>
      <label>CVV<input name="cvv" type="password" autoComplete="off" inputMode="numeric" required disabled={busy} /></label>
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="actions">
        <button disabled={busy}>Save Demo Card</button>
        <button className="secondary" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}

function TopUp({ cards, busy, onConfirm }) {
  const [amount, setAmount] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [review, setReview] = useState(null)
  const selected = cards.find(card => String(card.id) === selectedId) || cards.find(card => card.is_default)
  const cents = parseMoney(amount)

  function prepare(event) {
    event.preventDefault()
    if (!selected || cents === null) return
    setReview({ amount_cents: cents, card_id: selected.id, cardLabel: cardLabel(selected), reference_id: transactionReference() })
  }

  async function confirm() {
    const { amount_cents, card_id, reference_id } = review
    if (await onConfirm({ amount_cents, card_id, reference_id })) {
      setReview(null)
      setAmount('')
    }
  }

  if (review) {
    return (
      <div className="stack">
        <p>Add <strong>{formatMoney(review.amount_cents)}</strong> to your balance using <strong>{review.cardLabel}</strong>?</p>
        <div className="actions">
          <button disabled={busy} onClick={confirm}>{busy ? 'Processing top up…' : 'Confirm Top Up'}</button>
          <button className="secondary" disabled={busy} onClick={() => setReview(null)}>Back</button>
        </div>
      </div>
    )
  }

  if (cards.length === 0) return <p className="muted">Add a demo card before topping up your wallet.</p>

  return (
    <form className="stack" aria-label="Add money" onSubmit={prepare}>
      <label>Saved demo card
        <select name="card_id" value={selected?.id ?? ''} onChange={event => setSelectedId(event.target.value)} required disabled={busy}>
          {cards.map(card => (
            <option key={card.id} value={card.id}>{cardLabel(card)}{card.is_default ? ' (default)' : ''}</option>
          ))}
        </select>
      </label>
      <label>Amount (BAM)
        <input name="amount" type="text" inputMode="decimal" maxLength="14" value={amount} required disabled={busy}
          onChange={event => setAmount(event.target.value)} placeholder="0.00" />
        {amount && cents === null && <span className="field-error">Enter a positive amount with up to two decimal places.</span>}
      </label>
      <button disabled={busy || cents === null || !selected}>Review Top Up</button>
    </form>
  )
}

// The balance in the page header is already refreshed regularly. The wallet reloads when it changes.
function useWallet(balance, type, days) {
  const path = `/wallet?type=${type}&days=${days}`
  const [data, setData] = useState(null)
  const [loadedPath, setLoadedPath] = useState(null)
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState('')
  const readVersion = useRef(0)

  useEffect(() => {
    let ignore = false

    async function load() {
      const version = ++readVersion.current
      try {
        const result = await api(path)
        if (!ignore && version === readVersion.current) {
          setData(result)
          setLoadedPath(path)
          setError('')
        }
      } catch (error) {
        if (!ignore && version === readVersion.current) setError(error.message)
      }
    }

    load()
    return () => { ignore = true }
  }, [revision, balance, path])

  function reload() {
    readVersion.current += 1
    setRevision(value => value + 1)
  }

  return { data, error, reload, historyReady: loadedPath === path }
}

function WalletTransactions({ entries, filtered }) {
  if (entries.length === 0 && filtered) return <p className="empty-state">No transactions match these filters.</p>
  if (entries.length === 0) return <p className="empty-state">You have no wallet transactions yet.</p>
  return (
    <ul className="surface compact-list">
      {entries.map(entry => (
        <li key={entry.id}>
          <div>
            <strong>{entry.description}</strong>
            <p className="hint"><time dateTime={entry.created_at}>{historyDate.format(new Date(entry.created_at))}</time></p>
          </div>
          <strong className={`whitespace-nowrap ${entry.amount_cents > 0 ? 'text-brand' : 'text-danger'}`}>
            {entry.amount_cents > 0 ? '+' : '−'}{formatMoney(Math.abs(entry.amount_cents))}
          </strong>
        </li>
      ))}
    </ul>
  )
}

export default function Wallet({ balance, send, section }) {
  const [type, setType] = useState('all')
  const [days, setDays] = useState('all')
  const filtered = type !== 'all' || days !== 'all'
  const { data, error, reload, historyReady } = useWallet(balance, type, days)
  const [addingCard, setAddingCard] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const loaded = data !== null

  useEffect(() => {
    if (!loaded || !section) return
    const target = document.getElementById(section)
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'start' })
  }, [loaded, section])

  async function act(path, payload = {}) {
    if (pending.current) return null
    pending.current = true
    setBusy(true)
    try {
      const result = await send(path, payload)
      if (result) reload()
      return result
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <>
      <div className="page-heading">
        <h1>Wallet</h1>
        <p className="stat mb-0">Balance <strong>{formatMoney(balance)}</strong></p>
      </div>
      <p className="hint mb-4">Demo payment methods use simulated funds. No real payment will be processed.</p>
      {error && <p className="notice error" role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading wallet…</p>}
      {data && (
        <>
          <div className="venue-tools">
            <section className="surface stack" id="saved-cards" tabIndex={-1}>
              <div className="section-heading">
                <h2>Saved Cards</h2>
                {!addingCard && <button className="secondary" disabled={busy} onClick={() => setAddingCard(true)}>Add Card</button>}
              </div>
              {addingCard && (
                <AddCard busy={busy} onCancel={() => setAddingCard(false)} onAdd={async payload => {
                  if (await act('/wallet/cards', payload)) setAddingCard(false)
                }} />
              )}
              {data.cards.length === 0 && !addingCard && <p className="muted">You have no saved demo cards.</p>}
              {data.cards.length > 0 && (
                <ul className="compact-list">
                  {data.cards.map(card => (
                    <li key={card.id}>
                      <div>
                        <strong>{cardLabel(card)}</strong>
                        <p className="hint">{card.cardholder_name} · Expires {String(card.expiry_month).padStart(2, '0')}/{card.expiry_year}</p>
                      </div>
                      <div className="actions items-center">
                        {card.is_default ? <span className="badge positive">Default</span> : (
                          <button className="secondary" disabled={busy}
                            onClick={() => act(`/wallet/cards/${card.id}/default`)}>Set as Default</button>
                        )}
                        <button className="danger" disabled={busy} aria-label={`Remove ${cardLabel(card)}`}
                          onClick={() => act(`/wallet/cards/${card.id}/remove`)}>Remove</button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="surface stack" id="add-money" tabIndex={-1}>
              <h2>Add Money</h2>
              <TopUp cards={data.cards} busy={busy} onConfirm={payload => act('/wallet/top-up', payload)} />
            </section>
          </div>
          <section className="dashboard-section" id="transaction-history" tabIndex={-1}>
            <h2>Transaction History</h2>
            <div className="mb-4 flex flex-wrap items-end gap-3">
              <label className="flex-[1_1_10rem]">Type
                <select value={type} onChange={event => setType(event.target.value)}>
                  <option value="all">All</option>
                  {data.transaction_types.map(key => <option key={key} value={key}>{transactionLabels[key]}</option>)}
                </select>
              </label>
              <label className="flex-[1_1_10rem]">Date
                <select value={days} onChange={event => setDays(event.target.value)}>
                  <option value="all">All time</option>
                  <option value="7">Last 7 days</option>
                  <option value="30">Last 30 days</option>
                </select>
              </label>
              <button className="secondary" type="button" disabled={!filtered} onClick={() => { setType('all'); setDays('all') }}>Clear filters</button>
            </div>
            {historyReady ? <WalletTransactions entries={data.transactions} filtered={filtered} /> :
              !error && <p role="status">Loading transactions…</p>}
          </section>
        </>
      )}
    </>
  )
}
