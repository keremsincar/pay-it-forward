import AdminPanel from './AdminPanel.jsx'
import DonorPanel from './DonorPanel.jsx'
import StudentPanel from './StudentPanel.jsx'
import VenuePanel from './VenuePanel.jsx'
import { formatMoney } from './money.js'

const PANELS = {
  admin: AdminPanel,
  bagisci: DonorPanel,
  ogrenci: StudentPanel,
  mekan: VenuePanel,
}

export default function Panel({ user, send, onWallet, onReceipt }) {
  const RolePanel = PANELS[user.role]
  if (!RolePanel) return null
  return (
    <>
      {user.role !== 'admin' && <section className="surface section-heading mb-4 items-center" aria-labelledby="dashboard-wallet-heading">
        <div><h2 id="dashboard-wallet-heading">Wallet balance</h2><p className="mt-1 text-xl font-bold text-brand-dark">{formatMoney(user.balance_cents)}</p></div>
        <button className="secondary" onClick={() => onWallet()}>Open wallet</button>
      </section>}
      <RolePanel user={user} send={send} onReceipt={onReceipt} />
    </>
  )
}
