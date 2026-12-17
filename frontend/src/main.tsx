import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { MotionConfig } from 'motion/react'
import { Toaster } from 'sonner'
import { getStoredUserId, selectUser } from './api'
import { initReadingFont } from './fonts'
import App from './App'
import { TactileFeedbackProvider } from './design'
import './styles.css'
import './design/tokens.css'

initReadingFont()

// Keep bookmarks created by the previous hash router working.
if (location.hash.startsWith('#/'))
  history.replaceState(null, '', '/' + location.hash.slice(2).replace(/^\/+/, ''))
const initialUser = getStoredUserId()
selectUser(initialUser)

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}

createRoot(document.getElementById('root')!).render(
  <MotionConfig reducedMotion="user">
    <TactileFeedbackProvider>
      <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <App initialUser={initialUser} />
        <Toaster
          position="bottom-right"
          visibleToasts={4}
          toastOptions={{
            className: 'orrery-sonner-toast',
            style: {
              background: 'var(--surface)',
              color: 'var(--ink)',
              border: '1px solid var(--line-strong)',
              boxShadow: 'var(--shadow-md)',
              fontFamily: 'var(--font-sans)',
              fontSize: '0.84rem',
              borderRadius: 'var(--radius-md)',
            },
          }}
        />
      </BrowserRouter>
    </TactileFeedbackProvider>
  </MotionConfig>,
)
