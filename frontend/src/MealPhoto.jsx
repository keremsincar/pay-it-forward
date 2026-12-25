import { useState } from 'react'

export default function MealPhoto({ meal, className = '' }) {
  const [failed, setFailed] = useState(null)
  if (!meal.photo || failed === meal.photo) {
    return (
      <span className={`grid shrink-0 place-items-center bg-tint text-center text-xs text-muted ${className}`} role="img" aria-label={`No photo of ${meal.title}`}>
        No photo
      </span>
    )
  }
  return (
    <img className={`shrink-0 object-cover ${className}`} src={`/meals/${meal.photo}`} alt={meal.title} loading="lazy"
      onError={() => setFailed(meal.photo)} />
  )
}
