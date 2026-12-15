import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import { selectUser } from './api'
import App from './App'
import './styles.css'

const initialUser = localStorage.getItem('study.user') || 'student_a'
selectUser(initialUser)
createRoot(document.getElementById('root')!).render(
  <HashRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <App initialUser={initialUser} />
  </HashRouter>,
)
