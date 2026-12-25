import { useEffect, useState } from 'react'
import { api } from './api.js'

const STATUSES = {
  askida: { label: 'Available', tone: 'positive' },
  ayrildi: { label: 'Reserved', tone: 'warning' },
  kullanildi: { label: 'Delivered' },
}

export default function DonorPanel() {
  const [gifts, setGifts] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let ignore = false
    api('/panel').then(items => {
      if (!ignore) setGifts(items)
    }).catch(error => {
      if (!ignore) setError(error.message)
    })
    return () => { ignore = true }
  }, [])

  return (
    <>
      <div className="page-heading"><h1>My gifted meals</h1></div>
      {error && <p className="notice error" role="alert">{error}</p>}
      {gifts === null && !error && <p role="status">Loading gifts…</p>}
      {gifts !== null && <p className="stat">Total meals gifted <strong>{gifts.length}</strong></p>}
      {gifts?.length === 0 && <p className="empty-state">You haven’t gifted a meal yet. Find a paid student offer to gift one.</p>}
      <div className="card-grid">
        {gifts?.map(gift => {
          const status = STATUSES[gift.status]
          return (
            <article className="surface section-heading" key={gift.id}>
              <div><h2>{gift.title}</h2><p className="muted">{gift.venue}</p></div>
              <span className={`badge ${status?.tone || ''}`}>{status?.label || 'Unavailable'}</span>
            </article>
          )
        })}
      </div>
    </>
  )
}
