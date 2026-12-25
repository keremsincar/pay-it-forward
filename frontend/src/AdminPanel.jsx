import { useEffect, useState } from 'react'
import { api } from './api.js'

export default function AdminPanel({ send }) {
  const [venues, setVenues] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let ignore = false
    api('/admin/venues').then(items => {
      if (!ignore) {
        setVenues(items)
        setError('')
      }
    }).catch(error => {
      if (!ignore) setError(error.message)
    }).finally(() => {
      if (!ignore) setLoading(false)
    })
    return () => { ignore = true }
  }, [revision])

  async function approve(venue) {
    setBusy(true)
    const result = await send(`/admin/venues/${venue.id}/approve`, {})
    if (result) {
      setVenues(items => items.map(item => item.id === result.venue.id ? { ...item, ...result.venue } : item))
    }
    setBusy(false)
  }

  function refresh() {
    setLoading(true)
    setRevision(value => value + 1)
  }

  return (
    <>
      <div className="page-heading">
        <h1>Venue approvals</h1>
        <button className="secondary" disabled={busy || loading} onClick={refresh}>Refresh venues</button>
      </div>
      {error && <p className="notice error" role="alert">{error}</p>}
      {venues === null && !error && <p role="status">Loading venues…</p>}
      {venues !== null && (
        <div className="venue-tools">
          {[false, true].map(approved => {
            const items = venues.filter(venue => venue.approved === approved)
            return (
              <section className="surface stack" key={String(approved)}>
                <h2>{approved ? 'Approved Venues' : 'Pending Venues'}</h2>
                {items.length === 0 ? (
                  <p className="muted">{approved ? 'No venues have been approved yet.' : 'No venues are awaiting approval.'}</p>
                ) : (
                  <ul className="compact-list">
                    {items.map(venue => (
                      <li key={venue.id}>
                        <div>
                          <strong>{venue.name}</strong>
                          <p className="muted">{venue.address}</p>
                          {venue.owner_email && <p className="hint">{venue.owner_name} · {venue.owner_email}</p>}
                        </div>
                        <div className="actions items-center">
                          <span className={approved ? 'badge positive' : 'badge warning'}>
                            {approved ? 'Approved' : 'Pending'}
                          </span>
                          {!approved && (
                            <button disabled={busy || loading} aria-label={`Approve ${venue.name}`} onClick={() => approve(venue)}>
                              Approve
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )
          })}
        </div>
      )}
    </>
  )
}
