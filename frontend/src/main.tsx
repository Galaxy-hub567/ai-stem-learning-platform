import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { selectUser } from './api'
import App from './App'
import './styles.css'

// Keep bookmarks created by the previous hash router working.
if (location.hash.startsWith('#/'))
  history.replaceState(null, '', '/' + location.hash.slice(2).replace(/^\/+/, ''))
const initialUser = localStorage.getItem('study.user') || 'student_a'
selectUser(initialUser)

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <App initialUser={initialUser} />
  </BrowserRouter>,
)
