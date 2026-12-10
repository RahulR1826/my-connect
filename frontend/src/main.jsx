import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './redesign.css'
import './insights.css'
import './readability.css'
import './nexuscall-theme.css'
import './mc/styles.css'
import './mc/theme-console.css'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
