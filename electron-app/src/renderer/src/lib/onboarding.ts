const KEY = 'tempoOnboarding'

export const REPOSITORY_URL = 'https://github.com/s-rode/Tempo'

type Store = Pick<Storage, 'getItem' | 'setItem'>

/**
 * Whether to open the introduction with the app: on a new installation, and
 * again after a restart until it was finished or skipped. An installation that
 * was already in use (it remembers its last page) starts as usual.
 */
export function onboardingPending(store: Store = localStorage): boolean {
  try {
    const state = store.getItem(KEY)
    if (state) return state === 'pending'
    const isNew = store.getItem('tempoDesktopPage') === null
    store.setItem(KEY, isNew ? 'pending' : 'done')
    return isNew
  } catch {
    return false
  }
}

export function finishOnboarding(store: Store = localStorage): void {
  try {
    store.setItem(KEY, 'done')
  } catch {
    /* it then opens once more at the next launch */
  }
}
