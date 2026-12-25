import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from './App.jsx'

// The map needs a real browser layout, so the map is replaced in these tests.
vi.mock('./MapCanvas.jsx', () => ({ default: () => null, hasLocation: () => false, osmLink: () => '' }))

const soup = {
  id: 1, title: 'Lentil soup', venue: 'Demo Kitchen', venue_id: 1, address: 'Ilidža',
  normal: 5, student: 3.5, normal_cents: 500, student_cents: 350, waiting: 2,
}
let account

function wallet(url) {
  const transactions = [{ id: 1, type: 'top_up', amount_cents: 1000, description: 'Wallet top up', created_at: '2026-12-01T10:00:00+00:00' }]
  return {
    balance_cents: 1000, transaction_types: ['top_up', 'meal_purchase', 'refund'],
    cards: [{ id: 1, cardholder_name: 'Demo', brand: 'Visa', last_four: '4242', expiry_month: 1, expiry_year: 2030, is_default: true }],
    transactions: url.includes('type=refund') ? [] : transactions,
  }
}

function respond(status, data) {
  return Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(data) })
}

beforeEach(() => {
  account = null
  vi.stubGlobal('fetch', vi.fn(url => {
    if (url === '/api/me') return respond(200, { user: account })
    if (url.startsWith('/api/wallet?')) return respond(200, wallet(url))
    if (url === '/api/offers') return respond(200, [soup])
    if (url === '/api/claim/1') return respond(409, { error: 'You can collect one donated meal every 24 hours.' })
    return respond(404, { error: 'Not found' })
  }))
})

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function open(path) {
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
}

it('sends a signed-out visitor from the dashboard to sign in', async () => {
  open('/dashboard')
  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy()
})

it('shows offers to visitors without order buttons', async () => {
  open('/offers')
  expect(await screen.findByText('2 gifted meals available')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Claim gifted meal' })).toBeNull()
})

it('shows the server message when a student reaches the donated meal limit', async () => {
  account = { id: 1, name: 'Student', role: 'ogrenci', balance_cents: 1000 }
  open('/offers')
  fireEvent.click(await screen.findByRole('button', { name: 'Claim gifted meal' }))
  expect((await screen.findByRole('alert')).textContent).toContain('every 24 hours')
})

it.each([
  ['ogrenci', 'Student'], ['mekan', 'Restaurant owner'], ['bagisci', 'Donor'], ['admin', 'Admin'],
])('shows the %s account as %s in the header and on the profile page', async (role, label) => {
  account = { id: 1, name: 'Amina', email: 'amina@example.test', role, balance_cents: 1250 }
  open('/profile')
  expect(await screen.findByText('amina@example.test')).toBeTruthy()
  expect(screen.getAllByText(label)).toHaveLength(2)
  expect(screen.queryByText('Wallet balance') === null).toBe(role === 'admin')
})

it('filters the transaction history without resetting the top up form', async () => {
  account = { id: 1, name: 'Student', email: 'student@demo.edu.ba', role: 'ogrenci', balance_cents: 1000 }
  open('/wallet')
  fireEvent.change(await screen.findByLabelText(/Amount/), { target: { value: '12.50' } })
  fireEvent.change(screen.getByLabelText(/^Type/), { target: { value: 'refund' } })
  expect(await screen.findByText('No transactions match these filters.')).toBeTruthy()
  expect(screen.getByLabelText(/Amount/).value).toBe('12.50')
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
  expect(await screen.findByText('Wallet top up')).toBeTruthy()
})
