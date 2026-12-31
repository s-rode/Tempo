import { QueryClient } from '@tanstack/react-query'

/**
 * Every request goes to the server on this Mac. React Query's default mode
 * pauses all requests while macOS reports no internet connection, which left
 * Tempo stuck on its start screen without Wi-Fi.
 */
export const createLocalQueryClient = (): QueryClient =>
  new QueryClient({
    defaultOptions: {
      queries: { networkMode: 'always' },
      mutations: { networkMode: 'always' }
    }
  })
