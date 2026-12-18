/**
 * Browser stand-in for the parts of Node's crypto the server uses. Hashes
 * here only need to be stable fingerprints inside one page, not secure, so a
 * small FNV-1a based digest replaces SHA-256 and HMAC.
 */
const fnv = (text: string, seed: number): string => {
  let hash = 0x811c9dc5 ^ seed
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

const digest64 = (text: string): string => {
  let out = ''
  for (let seed = 0; seed < 8; seed++) out += fnv(text, seed * 0x9e3779b1)
  return out
}

class Hash {
  private data = ''
  constructor(private readonly key = '') {}
  update(value: string | Uint8Array) {
    this.data += typeof value === 'string' ? value : Array.from(value).join(',')
    return this
  }
  digest(encoding?: string) {
    const hex = digest64(this.key + '\u0000' + this.data)
    if (encoding === 'base64' || encoding === 'base64url') return btoa(hex).replace(/=+$/, '')
    return hex
  }
}

export const createHash = (_algorithm: string) => new Hash()
export const createHmac = (_algorithm: string, key: string) => new Hash(String(key))
export const randomUUID = (): string => globalThis.crypto.randomUUID()
export const randomBytes = (size: number) => {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(size))
  return Object.assign(bytes, {
    toString: (encoding?: string) =>
      encoding === 'hex' ? Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('') : String.fromCharCode(...bytes)
  })
}
export const timingSafeEqual = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((value, i) => value === b[i])

export default { createHash, createHmac, randomUUID, randomBytes, timingSafeEqual }
