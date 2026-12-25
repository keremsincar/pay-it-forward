import { useEffect, useState } from 'react'
import { api } from './api.js'
import ClaimScanner from './ClaimScanner.jsx'
import LocationPicker from './LocationPicker.jsx'
import { hasLocation } from './MapCanvas.jsx'
import MealPhoto from './MealPhoto.jsx'
import { formatMoney } from './money.js'

function validatePrices(event) {
  const { normal_price: normal, student_price: student } = event.currentTarget.form.elements
  const invalid = normal.value !== '' && student.value !== '' && student.valueAsNumber > normal.valueAsNumber
  student.setCustomValidity(invalid ? 'Student price must be between zero and the normal price.' : '')
}

function OfferFields({ offer, photos }) {
  return (
    <>
      <label>Meal name<input name="title" maxLength="80" defaultValue={offer?.title} readOnly={offer?.outstanding_gifts > 0} required /></label>
      <label>Description (optional)
        <textarea name="description" rows="2" maxLength="160" defaultValue={offer?.description ?? ''} />
      </label>
      {/* The key applies the saved photo once the photo list has loaded. */}
      <label>Photo (optional)
        <select key={photos.length} name="photo" defaultValue={offer?.photo ?? ''} disabled={photos.length === 0}>
          <option value="">No photo</option>
          {photos.map(meal => <option key={meal.photo} value={meal.photo}>{meal.title}</option>)}
        </select>
      </label>
      <div className="grid grid-cols-2 items-end gap-3">
        <label>Normal price (BAM)
          <input name="normal_price" type="number" min="0" step="0.01" defaultValue={offer?.normal} onInput={validatePrices} required />
        </label>
        <label>Student price (BAM)
          <input name="student_price" type="number" min="0" step="0.01" defaultValue={offer?.student} onInput={validatePrices} required />
        </label>
      </div>
    </>
  )
}

export default function VenuePanel({ send }) {
  const [venues, setVenues] = useState([])
  const [offers, setOffers] = useState([])
  const [photos, setPhotos] = useState([])
  const [summary, setSummary] = useState(null)
  const [editing, setEditing] = useState(null)
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [location, setLocation] = useState(null)
  const [showLocation, setShowLocation] = useState(false)
  const [editingVenue, setEditingVenue] = useState(null)
  const [updatedLocation, setUpdatedLocation] = useState(null)

  useEffect(() => {
    let ignore = false
    api('/menu-template').then(meals => { if (!ignore) setPhotos(meals) }).catch(error => { if (!ignore) setError(error.message) })
    return () => { ignore = true }
  }, [])

  useEffect(() => {
    let ignore = false
    function load() {
      Promise.all([api('/panel'), api('/venue/offers'), api('/venue/summary')]).then(([venues, offers, summary]) => {
        if (!ignore) {
          setVenues(venues)
          setOffers(offers)
          setSummary(summary)
          setError('')
        }
      }).catch(error => { if (!ignore) setError(error.message) })
    }
    load()
    const interval = setInterval(() => { if (document.visibilityState === 'visible') load() }, 10000)
    window.addEventListener('focus', load)
    return () => { ignore = true; clearInterval(interval); window.removeEventListener('focus', load) }
  }, [revision])

  async function act(path, body, method) {
    setBusy(true)
    const result = await send(path, body, method)
    setBusy(false)
    if (result) setRevision(value => value + 1)
    return result
  }

  function submit(path, method) {
    return async event => {
      event.preventDefault()
      const form = event.currentTarget
      if (await act(path, Object.fromEntries(new FormData(form)), method)) {
        form.reset()
        if (method === 'PATCH') setEditing(null)
        if (path === '/venues') { setLocation(null); setShowLocation(false) }
      }
    }
  }

  return (
    <>
      <div className="page-heading">
        <h1>Venue dashboard</h1>
      </div>
      {error && <p className="notice error" role="alert">{error}</p>}
      {venues.some(venue => !venue.approved) && <p className="notice">Venues awaiting admin approval are not visible to students or donors. Your menu is saved and will be published once approved.</p>}
      <div className="venue-tools">
        <ClaimScanner send={send} onRedeemed={() => setRevision(value => value + 1)} />
        <section className="surface stack">
          <div className="section-heading">
            <div>
              <h2>Today’s deliveries</h2>
              {summary && <p className="muted"><time dateTime={summary.date}>{summary.date}</time></p>}
            </div>
            {summary && <span className="badge positive">{summary.total} delivered</span>}
          </div>
          {!summary && !error && <p role="status">Loading deliveries…</p>}
          {summary?.offers.length === 0 && <p className="muted">No meals have been delivered today.</p>}
          {summary?.offers.length > 0 && (
            <ul className="compact-list">
              {summary.offers.map(offer => (
                <li key={`${offer.id}-${offer.title}`}><span>{offer.title} <span className="muted">· {offer.venue}</span></span><strong>{offer.count}</strong></li>
              ))}
            </ul>
          )}
        </section>
        <details className="surface self-start" open={venues.length === 0 ? true : undefined}>
          <summary className="cursor-pointer font-bold">Add a venue</summary>
          <form className="stack mt-4" onSubmit={submit('/venues')}>
            <p className="hint">A starter menu is added automatically. Edit its prices and meals to match your restaurant.</p>
            <label>Venue name<input name="name" maxLength="80" required /></label>
            <label>Address<input name="address" maxLength="200" required /></label>
            <input type="hidden" name="latitude" value={location?.latitude ?? ''} />
            <input type="hidden" name="longitude" value={location?.longitude ?? ''} />
            {!showLocation && <button className="secondary" type="button" onClick={() => setShowLocation(true)}>Set location on map</button>}
            {showLocation && <LocationPicker initial={location} onChange={setLocation} disabled={busy} />}
            <button disabled={busy}>Add venue</button>
          </form>
        </details>
        {venues.length > 0 && (
          <details className="surface self-start">
            <summary className="cursor-pointer font-bold">Add a custom meal</summary>
            <form className="stack mt-4" onSubmit={submit('/offers')}>
              <label>Venue
                <select name="venue_id" required>
                  {venues.map(venue => <option key={venue.id} value={venue.id}>{venue.name}</option>)}
                </select>
              </label>
              <OfferFields photos={photos} />
              <p className="hint">Set the student price to 0 to offer a free meal.</p>
              <button disabled={busy}>Create offer</button>
            </form>
          </details>
        )}
      </div>
      {venues.length > 0 && (
        <section className="dashboard-section">
          <h2>My venues</h2>
          <ul className="surface compact-list">
            {venues.map(venue => (
              <li key={venue.id}>
                <div><strong>{venue.name}</strong><p className="muted">{venue.address}</p><p className="hint">{hasLocation(venue) ? 'Location pinned' : 'Location not set'}</p></div>
                <span className={venue.approved ? 'badge positive' : 'badge warning'}>
                  {venue.approved ? 'Approved' : 'Awaiting approval'}
                </span>
                <button className="secondary" onClick={() => { setEditingVenue(venue.id); setUpdatedLocation(hasLocation(venue) ? venue : null) }}>Edit location</button>
                {editingVenue === venue.id && <div className="stack w-full basis-full">
                  <LocationPicker key={venue.id} initial={venue} onChange={setUpdatedLocation} disabled={busy} />
                  <div className="actions"><button disabled={busy} onClick={async () => {
                    if (await act(`/venues/${venue.id}/location`, { latitude: updatedLocation?.latitude ?? null, longitude: updatedLocation?.longitude ?? null }, 'PATCH')) setEditingVenue(null)
                  }}>Save location</button><button className="secondary" onClick={() => setEditingVenue(null)}>Cancel</button></div>
                </div>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="dashboard-section">
        <h2>My menu</h2>
        <p className="hint">Edit the regular and student prices to create discounts.</p>
        {summary && offers.length === 0 && <p className="empty-state">Your meal offers will appear here.</p>}
        <div className="card-grid">
          {offers.map(offer => (
            <article className="surface stack" key={offer.id}>
              <div className="section-heading">
                <div><h3>{offer.title}</h3><p className="muted">{offer.venue}</p></div>
                <span className={offer.active && offer.approved ? 'badge positive' : 'badge warning'}>
                  {!offer.active ? 'Inactive' : offer.approved ? 'Active' : 'Awaiting venue approval'}
                </span>
              </div>
              {offer.outstanding_gifts > 0 && <p className="hint">{offer.outstanding_gifts} gifted meals still to deliver. The meal name and active status are locked until they are fulfilled.</p>}
              {editing === offer.id ? (
                <form className="stack" aria-label={`Edit ${offer.title}`} onSubmit={submit(`/offers/${offer.id}`, 'PATCH')}>
                  <OfferFields offer={offer} photos={photos} />
                  <div className="actions">
                    <button disabled={busy}>Save changes</button>
                    <button className="secondary" type="button" disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
                  </div>
                </form>
              ) : (
                <>
                  <MealPhoto meal={offer} className="aspect-8/5 w-full rounded-lg" />
                  {offer.description && <p className="wrap-anywhere">{offer.description}</p>}
                  <p className="flex flex-wrap items-baseline gap-2.5"><strong className="text-2xl text-brand-dark">{offer.student === 0 ? 'Free' : formatMoney(offer.student * 100)}</strong>
                    {offer.normal > offer.student && <s className="text-muted">{formatMoney(offer.normal * 100)}</s>}
                  </p>
                  <div className="actions">
                    <button className="secondary" disabled={busy} onClick={() => setEditing(offer.id)}>Edit offer</button>
                    {offer.active ? (
                      <button className="danger" disabled={busy || offer.outstanding_gifts > 0} onClick={() => act(`/offers/${offer.id}/deactivate`, {})}>
                        Deactivate
                      </button>
                    ) : <button disabled={busy} onClick={() => act(`/offers/${offer.id}/reactivate`, {})}>Reactivate</button>}
                  </div>
                </>
              )}
            </article>
          ))}
        </div>
      </section>
    </>
  )
}
