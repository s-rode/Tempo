import { describe, expect, test } from 'bun:test'
import { dataUrlToArrayBuffer } from './nudgePlayer'

describe('nudge player', () => {
  test('reads the sound from its data URL without fetch', () => {
    const bytes = new Uint8Array(dataUrlToArrayBuffer('data:audio/wav;base64,UklGRg=='))
    expect([...bytes]).toEqual([82, 73, 70, 70])
    expect(() => dataUrlToArrayBuffer('https://example.com/a.wav')).toThrow()
  })
})
