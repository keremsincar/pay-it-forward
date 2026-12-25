import { useState } from 'react'

export default function Auth({ send, onLogin }) {
  const [mode, setMode] = useState('sign-in')
  const [pending, setPending] = useState(false)
  const register = mode === 'register'

  async function submit(event) {
    event.preventDefault()
    const body = Object.fromEntries(new FormData(event.currentTarget))
    setPending(true)
    const data = await send(register ? '/register' : '/login', body)
    setPending(false)
    if (data) onLogin(data.user)
  }

  return (
    <form className="surface stack mx-auto my-2 w-full max-w-lg sm:my-8" onSubmit={submit}>
      <h1>{register ? 'Create an account' : 'Sign in'}</h1>
      {register && (
        <>
          <label>Full name<input name="name" autoComplete="name" maxLength="80" required /></label>
          <label>Account type
            <select name="role">
              <option value="ogrenci">Student</option>
              <option value="mekan">Venue owner</option>
              <option value="bagisci">Donor</option>
            </select>
          </label>
          <p className="hint">Students need a Bosnian university email ending in edu.ba.</p>
        </>
      )}
      <label>Email<input name="email" type="email" autoComplete="email" maxLength="120" required /></label>
      <label>Password
        <input name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'}
          minLength={register ? 8 : undefined} required />
      </label>
      {register && <p className="hint">Use at least 8 characters.</p>}
      <button className="w-full" disabled={pending}>{register ? 'Create account' : 'Sign in'}</button>
      <button className="secondary w-full" type="button" disabled={pending} onClick={() => setMode(register ? 'sign-in' : 'register')}>
        {register ? 'Back to sign in' : 'Create an account'}
      </button>
    </form>
  )
}
