import { useEffect, useRef, useState } from 'react'
import 'maplibre-gl/dist/maplibre-gl.css'

// MapLibre uses [longitude, latitude].
const ILIDZA_CENTER = [18.3077, 43.8306]
const MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty'
// The map style draws 3D buildings from zoom 14, so the main map opens closer than that.
const START_ZOOM = 15.5
const TILT = 55

export function hasLocation(point) {
  return Number.isFinite(point?.latitude) && Number.isFinite(point?.longitude)
}

export function osmLink(point) {
  return `https://www.openstreetmap.org/?mlat=${point.latitude}&mlon=${point.longitude}#map=18/${point.latitude}/${point.longitude}`
}

function position(point) {
  return [point.longitude, point.latitude]
}

function supportsWebGL() {
  const canvas = document.createElement('canvas')
  return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'))
}

function fitLocations({ map, lib }, points) {
  const positions = points.filter(hasLocation).map(position)
  if (positions.length > 1) {
    const bounds = positions.reduce((area, place) => area.extend(place), new lib.LngLatBounds())
    map.fitBounds(bounds, { padding: 40, maxZoom: START_ZOOM, pitch: TILT, bearing: 0, animate: false })
  } else {
    map.jumpTo({ center: positions[0] || ILIDZA_CENTER, zoom: START_ZOOM, pitch: TILT, bearing: 0 })
  }
}

function hideBuildings(map) {
  if (map.getLayer('building-3d')) map.setLayoutProperty('building-3d', 'visibility', 'none')
}

export default function MapCanvas({ points = [], selectedId, onSelect, onMapClick, compact = false }) {
  const container = useRef(null)
  const markers = useRef(new Map())
  const latest = useRef({})
  latest.current = { onSelect, onMapClick, points }
  const [view, setView] = useState(null)
  const [tileError, setTileError] = useState(false)
  const [failure, setFailure] = useState('')

  useEffect(() => {
    const pins = markers.current
    let disposed = false
    let map
    let resize

    async function start() {
      if (!supportsWebGL()) {
        setFailure('The 3D map needs WebGL, which this browser has turned off. You can still use the restaurant list.')
        return
      }
      // The map library is large, so it loads only when a map is shown.
      const { default: lib } = await import('maplibre-gl')
      if (disposed) return
      map = new lib.Map({
        container: container.current, style: MAP_STYLE, center: ILIDZA_CENTER,
        zoom: compact ? 15 : START_ZOOM, pitch: compact ? 0 : TILT, maxPitch: compact ? 0 : 70,
        scrollZoom: false, dragRotate: !compact, touchPitch: !compact,
      })
      map.addControl(new lib.NavigationControl({ showCompass: !compact, visualizePitch: true }), 'top-left')
      if (compact) {
        map.touchZoomRotate.disableRotation()
        map.keyboard.disableRotation()
        map.once('style.load', () => hideBuildings(map))
      }
      let loaded = false
      map.on('error', () => { if (!loaded) setTileError(true) })
      map.on('sourcedata', event => {
        if (event.tile?.state === 'loaded') { loaded = true; setTileError(false) }
      })
      map.on('click', event => latest.current.onMapClick?.({
        latitude: Number(event.lngLat.lat.toFixed(6)),
        longitude: Number(event.lngLat.lng.toFixed(6)),
      }))
      resize = new ResizeObserver(() => map.resize())
      resize.observe(container.current)
      setView({ map, lib })
    }

    start().catch(() => {
      if (!disposed) setFailure('The map could not be loaded. You can still use the restaurant list.')
    })
    return () => { disposed = true; pins.clear(); resize?.disconnect(); map?.remove() }
  }, [compact])

  // Update pins in place. Rebuilding them would drop keyboard focus each time the offers refresh.
  useEffect(() => {
    if (!view) return
    const visible = new Map(points.filter(hasLocation).map(point => [point.id, point]))
    for (const [id, marker] of markers.current) {
      if (!visible.has(id)) { marker.remove(); markers.current.delete(id) }
    }
    for (const [id, point] of visible) {
      let marker = markers.current.get(id)
      if (!marker) {
        const pin = document.createElement('button')
        pin.type = 'button'
        pin.classList.add('map-pin')
        pin.addEventListener('click', event => {
          event.stopPropagation()
          latest.current.onSelect?.(id)
        })
        marker = new view.lib.Marker({ element: pin }).setLngLat(position(point)).addTo(view.map)
        markers.current.set(id, marker)
      }
      marker.setLngLat(position(point))
      const active = selectedId === id
      const pin = marker.getElement()
      pin.title = point.name
      pin.setAttribute('aria-label', point.name)
      pin.setAttribute('aria-pressed', String(active))
      pin.classList.toggle('partner', Boolean(point.partner))
      pin.classList.toggle('selected', active)
      pin.style.zIndex = active ? 3 : point.partner ? 2 : 1
    }
  }, [view, points, selectedId])

  // Move only when the selection changes, not every time the offer list refreshes.
  useEffect(() => {
    const point = latest.current.points.find(item => item.id === selectedId)
    if (!view || !hasLocation(point)) return
    const zoom = view.map.getZoom()
    view.map.jumpTo({ center: position(point), zoom: compact ? zoom : Math.max(zoom, 16) })
  }, [view, selectedId, compact])

  return (
    <div className="relative isolate overflow-hidden rounded-card border border-line bg-tint">
      <div ref={container} className={compact ? 'h-62 cursor-crosshair' : 'h-95 md:h-[clamp(400px,60vh,600px)]'} aria-label="Interactive map of Ilidža, Sarajevo" />
      {view && <button className="secondary absolute top-3 right-3 z-500 min-h-9 text-sm shadow" type="button" onClick={() => {
        if (compact) view.map.jumpTo({ center: ILIDZA_CENTER, zoom: 15 })
        else fitLocations(view, points)
      }}>{compact ? 'Ilidža' : 'All locations'}</button>}
      {(failure || tileError) && <p className="absolute inset-x-2.5 bottom-9 z-500 rounded-md border border-line bg-white p-2 text-xs" role="status">
        {failure || 'Map tiles are unavailable. Restaurant pins remain selectable.'}
      </p>}
    </div>
  )
}
