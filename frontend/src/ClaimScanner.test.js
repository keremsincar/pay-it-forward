import { expect, it } from 'vitest'
import { passCode } from './ClaimScanner.jsx'

const token = 'a1'.repeat(24)

it('reads a meal pass link, an older link, a token and a short code', () => {
  expect(passCode(`http://localhost:5173/pass/${token}`)).toBe(token)
  expect(passCode(`http://localhost:5173/?claim=${token}`)).toBe(token)
  expect(passCode(token.toUpperCase())).toBe(token)
  expect(passCode(' 2eb3e8ec ')).toBe('2eb3e8ec')
})

it('rejects anything else', () => {
  expect(passCode('https://example.com/other')).toBeNull()
  expect(passCode('hello')).toBeNull()
})
