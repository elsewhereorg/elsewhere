import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App.tsx'
import { ConfirmHost } from './components/ConfirmDialog'
import './redesign.css'
import './messenger.css'
import './motion.css'
import './profile.css'
import './moments.css'
import './flat.css'

const rtlLanguages = new Set(['ar', 'ckb', 'fa', 'he', 'ps', 'sd', 'ug', 'ur', 'yi'])
const preferredLanguages = navigator.languages?.length ? navigator.languages : [navigator.language]
const interfaceLanguage = preferredLanguages[0] || 'en'
const interfaceLanguageCode = interfaceLanguage.toLowerCase().split('-')[0]
document.documentElement.lang = interfaceLanguage
document.documentElement.dir = rtlLanguages.has(interfaceLanguageCode) ? 'rtl' : 'ltr'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter><App /></BrowserRouter>
    <ConfirmHost />
  </StrictMode>,
)
