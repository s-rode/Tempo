let endpoint = 'http://127.0.0.1:3001'
let clientSecret = ''

export function configureServerConnection(value: string, secret = ''): void {
  const url = new URL(value)
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new Error('Tempo requires a local HTTP server.')
  }
  endpoint = url.origin
  clientSecret = secret
}

export const localServerUrl = (): string => endpoint

/** Proves to the local server that a request comes from Tempo, not from a website. */
export const localServerHeaders = (): Record<string, string> => ({
  'x-tempo-client-secret': clientSecret
})
