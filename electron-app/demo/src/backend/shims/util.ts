/** Browser stand-in for node:util. */
const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item
  )
export const isDeepStrictEqual = (a: unknown, b: unknown): boolean => stable(a) === stable(b)
export const promisify = (fn: any) => (...args: any[]) =>
  new Promise((resolve, reject) => fn(...args, (error: unknown, value: unknown) => (error ? reject(error) : resolve(value))))
export const inspect = (value: unknown) => JSON.stringify(value)
export default { isDeepStrictEqual, promisify, inspect }
