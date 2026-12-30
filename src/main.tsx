import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import '@fontsource/barlow-semi-condensed/latin-600.css'
import '@fontsource/barlow-semi-condensed/latin-700.css'
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/inter/latin-700.css'
import './styles/tokens.css'
import './styles/app.css'
import './grainMarketing.css'
import './grainMarketingPlan.css'
import './currentMarketingPosition.css'
import './components/SeasonMarketingSummary.css'
import './grainSettlements.css'
import './components/FieldPicker.css'
import './styles/grower.css'
import './styles/phone.css'
import './components/CropTargets.css'
import './components/RentDeals.css'
import { App } from './App'
import { AuthProvider } from './auth/AuthProvider'
import { isPasswordRecoveryHostname, passwordRecoveryExitUrl, passwordRecoveryRoute } from './auth/passwordRecovery'

if (isPasswordRecoveryHostname(window.location.hostname) && window.location.pathname !== passwordRecoveryRoute) {
  window.location.replace(passwordRecoveryExitUrl(window.location))
} else {
  if ('serviceWorker' in navigator && !isPasswordRecoveryHostname(window.location.hostname)) {
    window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined) })
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter>
        <AuthProvider><App /></AuthProvider>
      </BrowserRouter>
    </StrictMode>,
  )
}
