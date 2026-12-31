import { MutationObserver, onlineManager, QueryClient } from '@tanstack/react-query'
import { afterEach, expect, test } from 'bun:test'
import { createLocalQueryClient } from './queryClient'

afterEach(() => onlineManager.setOnline(undefined))

const settled = async (client: QueryClient) => {
  let calls = 0
  const run = async () => ++calls
  void client.fetchQuery({ queryKey: ['local'], queryFn: run }).catch(() => {})
  void new MutationObserver(client, { mutationFn: run }).mutate().catch(() => {})
  await new Promise((resolve) => setTimeout(resolve, 20))
  client.clear()
  return calls
}

test('reads and actions reach the local server without an internet connection', async () => {
  onlineManager.setOnline(false)
  // The library default pauses both; this is the failure Tempo must not inherit.
  expect(await settled(new QueryClient())).toBe(0)
  expect(await settled(createLocalQueryClient())).toBe(2)
})
