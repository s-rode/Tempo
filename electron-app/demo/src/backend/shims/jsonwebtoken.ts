/** The demo signs nothing: a token is the readable claims, which is enough for one local visitor. */
const encode = (value: unknown) => btoa(unescape(encodeURIComponent(JSON.stringify(value))))
const decodeText = (text: string) => JSON.parse(decodeURIComponent(escape(atob(text))))

export const sign = (payload: Record<string, unknown>, _secret?: string, options?: { expiresIn?: string | number }) => {
  const seconds = typeof options?.expiresIn === 'number' ? options.expiresIn : 7 * 24 * 3600
  return 'demo.' + encode({ ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + seconds })
}

export class JsonWebTokenError extends Error {}
export class TokenExpiredError extends JsonWebTokenError {}

export const verify = (token: string, _secret?: string) => {
  if (typeof token !== 'string' || !token.startsWith('demo.')) throw new JsonWebTokenError('invalid token')
  return decodeText(token.slice(5))
}
export const decode = (token: string) => {
  try { return verify(token) } catch { return null }
}

export default { sign, verify, decode, JsonWebTokenError, TokenExpiredError }
