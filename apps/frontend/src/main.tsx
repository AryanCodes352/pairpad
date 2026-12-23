import { StrictMode, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import './styles.css'
import { Landing } from './Landing'
import { parseRoom, inviteToken } from '@pairpad/shared'

const Workspace = lazy(() => import('./Workspace'))
const id = parseRoom(location.href)
if (localStorage.getItem('pairpad-theme') === 'light')
  document.documentElement.classList.remove('dark')
const root = createRoot(document.getElementById('root')!)
let navigation = 0
function render() {
  const token = inviteToken(location.hash)
  if (location.hash) history.replaceState(null, '', location.pathname)
  const key = ++navigation
  root.render(
    <StrictMode>
      {id ? (
        <Suspense fallback={<p className="grid min-h-dvh place-items-center">Loading editor…</p>}>
          <Workspace key={key} id={id} token={token} />
        </Suspense>
      ) : (
        <Landing />
      )}
    </StrictMode>,
  )
}
render()
// Opening an invitation over the same room URL changes only its fragment.
window.addEventListener('hashchange', () => {
  if (id && inviteToken(location.hash)) render()
})
