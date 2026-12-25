import { useState } from 'react'
import MapCanvas, { hasLocation } from './MapCanvas.jsx'

export default function LocationPicker({ initial, onChange, disabled }) {
  const [point, setPoint] = useState(hasLocation(initial) ? initial : null)

  function pick(next) {
    if (disabled) return
    setPoint(next)
    onChange(next)
  }

  return (
    <div className="stack">
      <p className="hint">Tap the restaurant location on the map.</p>
      <MapCanvas compact points={point ? [{ ...point, id: 'pin', name: 'Restaurant location', partner: true }] : []}
        selectedId={point ? 'pin' : null} onMapClick={pick} />
      {point && <div className="section-heading"><span className="hint">Pin saved when you confirm.</span>
        <button type="button" className="text-button" disabled={disabled} onClick={() => pick(null)}>Clear pin</button></div>}
    </div>
  )
}
