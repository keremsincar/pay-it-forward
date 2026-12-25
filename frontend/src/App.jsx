import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from './api.js'
import Offers from './Offers.jsx'
import Auth from './Auth.jsx'
import Wallet from './Wallet.jsx'
import RestaurantMap from './RestaurantMap.jsx'
import MealPass from './MealPass.jsx'
import { formatMoney } from './money.js'
import { roleLabels } from './roles.js'

// The QR decoder is large, so pages that use it load only when they are opened.
const Panel = lazy(() => import('./Panel.jsx'))
const ClaimScanner = lazy(() => import('./ClaimScanner.jsx'))

const ACCOUNT_REFRESH_MS = 10000

function validationMessage(field) {
  const validity = field.validity
  if (validity.customError) return field.validationMessage
  if (validity.badInput) return 'Enter a number.'
  if (validity.valueMissing) return 'Complete this field.'
  if (validity.typeMismatch) return 'Enter a valid email address.'
  if (validity.tooShort) return `Enter at least ${field.minLength} characters.`
  if (validity.rangeUnderflow) return `Enter a value of at least ${field.min}.`
  if (validity.rangeOverflow) return `Enter a value of at most ${field.max}.`
  if (validity.stepMismatch && field.step === '1') return 'Enter a whole number.'
  if (validity.stepMismatch) return 'Enter a price with up to two decimal places.'
  return 'Check the value in this field.'
}

function navClass({ isActive }) {
  return `inline-flex min-h-11 items-center rounded-control px-2 font-semibold hover:bg-brand-soft sm:px-2.5 ${isActive ? 'bg-brand-soft' : ''}`
}

function Header({ user, onLogout }) {
  const location = useLocation()
  return (
    <header className="border-b border-line bg-surface">
      <nav aria-label="Main navigation" className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-8">
        <Link to="/" className="inline-flex min-h-11 items-center gap-2.5 text-lg font-extrabold tracking-tight whitespace-nowrap">
          <span className="grid size-7 place-items-center rounded-full bg-brand" aria-hidden="true">
            <span className="mt-0.5 h-2 w-4 rounded-b-full bg-gold" />
          </span>
          Pay It Forward
        </Link>
        <div className="flex flex-wrap gap-1 lg:ml-auto">
          <NavLink to="/" end className={navClass}>Explore</NavLink>
          <NavLink to="/offers" className={navClass}>Offers</NavLink>
          <NavLink to="/scan" className={navClass}>Scan QR</NavLink>
          {user ? (
            <>
              <NavLink to="/dashboard" className={navClass}>Dashboard</NavLink>
              {user.role !== 'admin' && (
                <NavLink to="/wallet" className={navClass}>
                  Wallet <strong className="ml-1 whitespace-nowrap text-brand">{formatMoney(user.balance_cents)}</strong>
                </NavLink>
              )}
            </>
          ) : (
            <NavLink to="/signin" className={navClass}
              state={{ from: location.pathname.startsWith('/pass/') ? location.pathname : '/dashboard' }}>Sign in</NavLink>
          )}
        </div>
        {user && (
          <div className="flex w-full items-center justify-between gap-4 border-t border-line pt-2 lg:w-auto lg:border-t-0 lg:border-l lg:pt-0 lg:pl-4">
            <NavLink to="/profile" className={({ isActive }) => `grid min-h-11 min-w-0 content-center justify-items-start gap-0.5 rounded-control px-2 py-1 hover:bg-brand-soft ${isActive ? 'bg-brand-soft' : ''}`}>
              <strong className="max-w-full truncate text-sm lg:max-w-40">{user.name}</strong>
              <span className="badge positive">{roleLabels[user.role]}</span>
            </NavLink>
            <button className="danger shrink-0" onClick={onLogout}>Sign out</button>
          </div>
        )}
      </nav>
    </header>
  )
}

function Footer() {
  return (
    <footer className="bg-brand-dark text-sm text-brand-soft">
      <div className="mx-auto flex max-w-7xl flex-wrap items-end justify-between gap-x-6 gap-y-6 px-4 pt-12 pb-20 sm:px-8 sm:pt-16 sm:pb-24">
        <div>
          <strong className="text-white">Pay It Forward</strong>
          <p>University project demo. No real payments are processed.</p>
        </div>
        <p>© {new Date().getFullYear()} Pay It Forward</p>
      </div>
    </footer>
  )
}

function HomePage() {
  const navigate = useNavigate()
  return <RestaurantMap onOffers={(id, name) => navigate('/offers', { state: { venue: { id, name } } })} />
}

function OffersPage({ user, send }) {
  const navigate = useNavigate()
  const venue = useLocation().state?.venue
  return (
    <Offers key={venue?.id || 'all'} venueSelection={venue} user={user} send={send}
      onDashboard={() => navigate('/dashboard')} onWallet={section => navigate('/wallet', { state: { section } })} />
  )
}

function PassPage({ user, send }) {
  const { token } = useParams()
  const navigate = useNavigate()
  return (
    <MealPass token={token} user={user} send={send} onBack={() => navigate('/')}
      onSignIn={() => navigate('/signin', { state: { from: `/pass/${token}` } })} />
  )
}

function ScanPage() {
  const navigate = useNavigate()
  return <div className="mx-auto mt-4 max-w-xl"><ClaimScanner onOpenReceipt={token => navigate(`/pass/${token}`)} /></div>
}

function SignInPage({ user, send, onLogin }) {
  const destination = useLocation().state?.from || '/dashboard'
  if (user) return <Navigate to={destination} replace />
  return <Auth send={send} onLogin={onLogin} />
}

function DashboardPage({ user, send }) {
  const navigate = useNavigate()
  return <Panel user={user} send={send} onWallet={() => navigate('/wallet')} onReceipt={token => navigate(`/pass/${token}`)} />
}

function WalletPage({ user, send }) {
  return <Wallet balance={user.balance_cents} send={send} section={useLocation().state?.section} />
}

function ProfilePage({ user }) {
  return (
    <section className="surface stack mx-auto max-w-lg" aria-labelledby="profile-heading">
      <h1 id="profile-heading">Profile</h1>
      <dl className="summary-list text-base">
        <div><dt>Name</dt><dd className="wrap-anywhere">{user.name}</dd></div>
        <div><dt>Email</dt><dd className="wrap-anywhere">{user.email}</dd></div>
        <div><dt>Account type</dt><dd><span className="badge positive">{roleLabels[user.role]}</span></dd></div>
        {user.role !== 'admin' && <div><dt>Wallet balance</dt><dd>{formatMoney(user.balance_cents)}</dd></div>}
      </dl>
    </section>
  )
}

function NotFound() {
  return <div className="stack"><h1>Page not found</h1><Link className="text-link" to="/">Explore restaurants</Link></div>
}

export default function App() {
  const [user, setUser] = useState(null)
  const [loaded, setLoaded] = useState(false)
  const [notice, setNotice] = useState(null)
  const [invalidField, setInvalidField] = useState(null)
  // Ignore account reads that started before a newer balance or sign in was applied.
  const accountReadVersion = useRef(0)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [searchParams] = useSearchParams()
  const signedIn = user !== null

  useEffect(() => {
    let ignore = false

    async function loadAccount() {
      const version = ++accountReadVersion.current
      try {
        const data = await api('/me')
        if (!ignore && version === accountReadVersion.current) setUser(data.user)
      } catch (error) {
        if (!signedIn && !ignore) setNotice({ text: error.message, error: true })
      } finally {
        if (!ignore) setLoaded(true)
      }
    }

    loadAccount()
    if (!signedIn) return () => { ignore = true }
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') loadAccount()
    }, ACCOUNT_REFRESH_MS)
    window.addEventListener('focus', loadAccount)
    return () => {
      ignore = true
      clearInterval(poll)
      window.removeEventListener('focus', loadAccount)
    }
  }, [signedIn])

  // Messages belong to the page that produced them.
  useEffect(() => {
    setNotice(null)
    setInvalidField(null)
  }, [pathname])

  const send = useCallback(async (path, body, method) => {
    setInvalidField(null)
    try {
      const data = await api(path, body, method)
      if (Number.isInteger(data.balance_cents)) {
        accountReadVersion.current += 1
        setUser(current => current && { ...current, balance_cents: data.balance_cents })
      }
      setNotice(data.message ? { text: data.message } : null)
      return data
    } catch (error) {
      setNotice({ text: error.message, error: true })
      return null
    }
  }, [])

  function reportInvalid(event) {
    // Chrome's native validation bubble follows the browser language.
    event.preventDefault()
    const field = event.target
    if (field !== field.form?.querySelector(':invalid')) return
    const label = field.labels?.[0]
    if (label) setInvalidField({ field, label, message: validationMessage(field) })
    field.focus()
  }

  function login(account) {
    accountReadVersion.current += 1
    setUser(account)
  }

  async function logout() {
    if (await send('/logout', {})) {
      accountReadVersion.current += 1
      navigate('/')
      setUser(null)
    }
  }

  function signedInOnly(page, allowed = true) {
    if (!loaded) return <p role="status">Loading…</p>
    if (!user) return <Navigate to="/signin" replace state={{ from: pathname }} />
    return allowed ? page : <Navigate to="/dashboard" replace />
  }

  // QR codes made by earlier versions point to /?claim=<token>.
  const oldPassToken = pathname === '/' && searchParams.get('claim')
  if (oldPassToken) return <Navigate to={`/pass/${encodeURIComponent(oldPassToken)}`} replace />

  return (
    <>
      <Header user={user} onLogout={logout} />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 pt-4 pb-12 sm:px-8 sm:pt-8" onInvalidCapture={reportInvalid} onInput={event => {
        if (invalidField && invalidField.field.form === event.target.form) setInvalidField(null)
      }}>
        {notice && <p className={notice.error ? 'notice error' : 'notice'} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
        <Suspense fallback={<p role="status">Loading…</p>}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/offers" element={<OffersPage user={user} send={send} />} />
            <Route path="/scan" element={<ScanPage />} />
            <Route path="/pass/:token" element={<PassPage user={user} send={send} />} />
            <Route path="/signin" element={<SignInPage user={user} send={send} onLogin={login} />} />
            <Route path="/dashboard" element={signedInOnly(<DashboardPage user={user} send={send} />)} />
            <Route path="/wallet" element={signedInOnly(<WalletPage user={user} send={send} />, user?.role !== 'admin')} />
            <Route path="/profile" element={signedInOnly(<ProfilePage user={user} />)} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
        {invalidField && createPortal(<span className="field-error" role="alert">{invalidField.message}</span>, invalidField.label)}
      </main>
      <Footer />
    </>
  )
}
