import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import GeminiChat from './GeminiChat'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <GeminiChat />
  </StrictMode>,
)
