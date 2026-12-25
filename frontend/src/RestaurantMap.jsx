import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api.js'
import MapCanvas, { hasLocation, osmLink } from './MapCanvas.jsx'
import MealPhoto from './MealPhoto.jsx'
import { formatMoney } from './money.js'
import restaurantDirectory from './ilidza-restaurants.json'

const nearbyFallback = restaurantDirectory.restaurants

let nearbyRequest
function loadNearby() {
  if (!nearbyRequest) {
    const query = '[out:json][timeout:12];nwr["amenity"~"^(restaurant|fast_food)$"]["name"](43.785,18.245,43.853,18.339);out center tags;'
    nearbyRequest = fetch(`https://overpass.private.coffee/api/interpreter?data=${encodeURIComponent(query)}`, {
      signal: AbortSignal.timeout(14000),
    }).then(response => {
      if (!response.ok) throw new Error('Restaurant directory unavailable')
      return response.json()
    }).then(data => data.elements.map(item => ({
      id: `${item.type}/${item.id}`, name: item.tags.name,
      address: [item.tags['addr:street'], item.tags['addr:housenumber']].filter(Boolean).join(' '),
      latitude: item.lat ?? item.center?.lat, longitude: item.lon ?? item.center?.lon,
    })).filter(hasLocation)).then(mergeNearby).catch(() => nearbyFallback)
  }
  return nearbyRequest
}

function normalizedName(value) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim()
}

function sameRestaurant(first, second) {
  return hasLocation(first) && hasLocation(second) && normalizedName(first.name) === normalizedName(second.name) &&
    Math.hypot((first.latitude - second.latitude) * 111000, (first.longitude - second.longitude) * 80000) < 50
}

function mergeNearby(live) {
  const merged = [...nearbyFallback]
  for (const point of live) {
    const index = merged.findIndex(existing => existing.id === point.id || sameRestaurant(existing, point))
    if (index === -1) merged.push(point)
    else merged[index] = { ...merged[index], ...point, id: merged[index].id, address: point.address || merged[index].address }
  }
  return merged.sort((first, second) => first.name.localeCompare(second.name, 'en'))
}

function MenuItem({ meal, note }) {
  return (
    <div className="flex items-center gap-3">
      <MealPhoto meal={meal} className="size-14 rounded-lg" />
      <div className="min-w-0">
        <strong>{meal.title}</strong>
        {meal.description && <p className="hint">{meal.description}</p>}
        {note && <p className="hint font-semibold">{note}</p>}
      </div>
    </div>
  )
}

function OfferPreview({ offer }) {
  const discount = offer.normal > 0 && offer.student < offer.normal ? Math.round((1 - offer.student / offer.normal) * 100) : 0
  return (
    <li>
      <MenuItem meal={offer} note={offer.waiting > 0 ? `${offer.waiting} gifted ${offer.waiting === 1 ? 'meal' : 'meals'} available` : discount ? `${discount}% student discount` : 'Student meal'} />
      <div className="grid justify-items-end whitespace-nowrap"><strong>{offer.student === 0 ? 'Free' : formatMoney(offer.student_cents)}</strong>
        {discount > 0 && <s className="text-xs text-muted">{formatMoney(offer.normal_cents)}</s>}
      </div>
    </li>
  )
}

export default function RestaurantMap({ onOffers }) {
  const [nearby, setNearby] = useState(nearbyFallback)
  const [venues, setVenues] = useState([])
  const [offers, setOffers] = useState([])
  const [starterMenu, setStarterMenu] = useState([])
  const [selected, setSelected] = useState(null)
  const [search, setSearch] = useState('')
  const [onlyOffers, setOnlyOffers] = useState(false)
  const [error, setError] = useState('')
  const sidebar = useRef(null)

  useEffect(() => {
    let active = true
    loadNearby().then(items => { if (active && items.length) setNearby(items) })
    api('/menu-template').then(items => { if (active) setStarterMenu(items) }).catch(() => {})
    async function load() {
      try {
        const [locations, activeOffers] = await Promise.all([api('/map/venues'), api('/offers')])
        if (active) { setVenues(locations); setOffers(activeOffers); setError('') }
      } catch (error) {
        if (active) setError(error.message)
      }
    }
    load()
    const interval = setInterval(() => { if (document.visibilityState === 'visible') load() }, 15000)
    window.addEventListener('focus', load)
    return () => { active = false; clearInterval(interval); window.removeEventListener('focus', load) }
  }, [])

  const restaurants = useMemo(() => {
    const partners = venues.map(venue => ({
      ...venue, id: `venue/${venue.id}`, venueId: venue.id, partner: true,
      meals: offers.filter(offer => offer.venue_id === venue.id),
    }))
    const places = nearby.filter(point => !partners.some(partner => sameRestaurant(partner, point))).map(point => ({ ...point, meals: [] }))
    return [...partners, ...places]
  }, [nearby, venues, offers])

  const results = restaurants.filter(point =>
    (!onlyOffers || point.meals.length > 0) && normalizedName(`${point.name} ${point.address || ''}`).includes(normalizedName(search)))
  const selectedRestaurant = results.find(point => point.id === selected)
  const partnerOffers = restaurants.filter(point => point.meals.length).length

  function selectPin(id) {
    setSelected(id)
    if (window.matchMedia('(max-width: 48rem)').matches) {
      requestAnimationFrame(() => sidebar.current?.scrollIntoView({ block: 'start' }))
    }
  }

  return (
    <section aria-labelledby="explore-heading">
      <header className="mb-6">
        <div>
          <p className="location-label">Ilidža, Sarajevo</p>
          <h1 id="explore-heading" className="mt-1.5">Find a meal near you.</h1>
          <p className="muted mt-2 max-w-prose">Donors pay for meals in advance. Students collect them from local restaurants with a QR code.</p>
        </div>
      </header>
      {error && <p className="notice error" role="alert">{error}</p>}
      <div className="grid items-start gap-4.5 md:grid-cols-[minmax(0,1.72fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <MapCanvas points={results} selectedId={selected} onSelect={selectPin} />
          <div className="flex flex-wrap gap-x-4 gap-y-2 py-3 text-xs text-muted"><span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-full bg-brand" /> Pay It Forward restaurant</span><span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-full bg-muted" /> Local restaurant</span></div>
        </div>
        <aside ref={sidebar} className="min-w-0 overflow-hidden rounded-card border border-line bg-surface" aria-label="Restaurants and offers">
          <div className="grid gap-1.5 border-b border-line p-4">
            <label>Search restaurants<input type="search" placeholder="Restaurant or street" value={search} onChange={event => { setSearch(event.target.value); setSelected(null) }} /></label>
            <label className="check-filter"><input type="checkbox" checked={onlyOffers} onChange={event => { setOnlyOffers(event.target.checked); setSelected(null) }} /> Active offers only</label>
          </div>
          {selectedRestaurant ? (
            <div className="stack p-4">
              <button className="text-button" onClick={() => setSelected(null)}>← All restaurants</button>
              <div><p className="location-label">{selectedRestaurant.partner ? 'Pay It Forward restaurant' : 'Local restaurant'}</p>
                <h2 className="my-1 text-2xl">{selectedRestaurant.name}</h2><p className="muted">{selectedRestaurant.address || 'Ilidža, Sarajevo'}</p></div>
              {hasLocation(selectedRestaurant) ? <a className="text-link" href={osmLink(selectedRestaurant)} target="_blank" rel="noreferrer">Open location ↗</a> :
                <p className="hint">Location pin has not been set by this restaurant.</p>}
              <h3>{selectedRestaurant.partner ? 'Menu and offers' : 'Demo starter menu'}</h3>
              {selectedRestaurant.meals.length ? <>
                <ul className="compact-list">{selectedRestaurant.meals.map(offer => <OfferPreview key={offer.id} offer={offer} />)}</ul>
                <button onClick={() => onOffers(selectedRestaurant.venueId, selectedRestaurant.name)}>View meal offers</button>
              </> : selectedRestaurant.partner ? <p className="empty-state">No active Pay It Forward offers at this restaurant.</p> : <>
                <p className="hint">Demo prices. Ordering is available after restaurant approval.</p>
                <ul className="compact-list">{starterMenu.map(meal => <li key={meal.title}><MenuItem meal={meal} /><span className="whitespace-nowrap">{formatMoney(meal.price_cents)}</span></li>)}</ul>
              </>}
            </div>
          ) : (
            <div className="p-4">
              <div className="section-heading"><h2>Restaurants ({results.length})</h2><span className="hint">{partnerOffers} with offers</span></div>
              {results.length === 0 && <p className="empty-state">No matching restaurants.</p>}
              <ul className="mt-3 max-h-95 divide-y divide-line overflow-y-auto md:max-h-105">
                {results.map(point => <li key={point.id}>
                  <button className="grid w-full grid-cols-[30px_minmax(0,1fr)_auto] items-center gap-2.5 bg-transparent px-1 py-3 text-left text-ink hover:bg-tint" onClick={() => setSelected(point.id)}>
                    <span className={`grid size-7.5 place-items-center rounded-full text-[9px] ${point.partner ? 'bg-brand text-white' : 'bg-tint text-muted'}`} aria-hidden="true">●</span>
                    <span className="min-w-0 wrap-anywhere"><strong className="block">{point.name}</strong><small className="mt-0.5 block text-xs font-medium text-muted">{point.meals.length ? `${point.meals.length} active ${point.meals.length === 1 ? 'offer' : 'offers'}` : 'No active offers'}{!hasLocation(point) ? ' · Location pending' : ''}</small></span>
                    <span aria-hidden="true">›</span>
                  </button>
                </li>)}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </section>
  )
}
