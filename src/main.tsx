import { createRoot } from 'react-dom/client'
import { App } from './ui/App'
import './ui/style.css'

const theme = localStorage.getItem('theme')
if (theme) document.documentElement.dataset.theme = theme

createRoot(document.getElementById('root')!).render(<App />)
