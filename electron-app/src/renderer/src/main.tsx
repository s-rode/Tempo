import './assets/custom-title-bar.css'
import './styles/index.css'
import './styles/day.css'
import './styles/surface-styles.css'
import './styles/onboarding.css'
import { QueryClientProvider } from '@tanstack/react-query'
import React, { useState } from 'react'
import ReactDOM from 'react-dom/client'
import App from './AppWrapper'
import { AuthProvider } from './contexts/AuthContext'
import { ThemeProvider } from './contexts/ThemeContext'
import { createTrpcClient, trpc } from './utils/trpc'
import { createLocalQueryClient } from './lib/queryClient'
import { configureServerConnection } from './lib/serverConnection'

// macOS windows carry a native sidebar material behind the page (see windows.ts).
if (navigator.userAgent.includes('Macintosh')) document.documentElement.classList.add('tempo-vibrancy')

function Main() {
  const [queryClient] = useState(createLocalQueryClient)
  const [client] = useState(() => createTrpcClient())
  return (
    <React.StrictMode>
      <trpc.Provider client={client} queryClient={queryClient}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <ThemeProvider>
              <App />
            </ThemeProvider>
          </AuthProvider>
        </QueryClientProvider>
      </trpc.Provider>
    </React.StrictMode>
  )
}

void window.api.getEnvVariables().then((configuration) => {
  configureServerConnection(configuration.SERVER_URL, configuration.CLIENT_SECRET)
  localStorage.setItem('tempoLocalMode', 'true')
  ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(<Main />)
})
