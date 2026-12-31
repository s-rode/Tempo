/**
 * The 21 tiles of the app icon, which the introduction carries from page to
 * page: as the icon, an empty session, the rings beside the notch, a Timeline
 * block, a week, a star and the icon again. Positions are in the units of a
 * 1120 x 694 stage that the page scales to the window.
 */
export const TILE_COUNT = 21
export const TILE_MINUTES = 5
export const STAGE = { width: 1120, height: 694 }

export const ONBOARDING_STEPS = [
  'icon',
  'task',
  'fill',
  'notch',
  'timeline',
  'week',
  'star',
  'setup'
] as const
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]

/** One entry per five minutes: true where the time went to a distraction. */
export type SessionLog = readonly boolean[]

export interface Tile {
  x: number
  y: number
  width: number
  height: number
  radius: string
  rotation: number
  color: string
}

const PAPER = '#e2e0d6'
const LIGHT = '#c9d9b9'
const SAGE = '#87a878'
const MOSS = '#6a7d4c'
const CORAL = '#e38072'
const AMBER = '#e5aa50'

/** The icon's cells, row by row: 5 x 5 without the corners. */
const ICON: ReadonlyArray<readonly [column: number, row: number, color: string]> = [
  [1, 0, PAPER],
  [2, 0, LIGHT],
  [3, 0, LIGHT],
  [0, 1, PAPER],
  [1, 1, LIGHT],
  [2, 1, LIGHT],
  [3, 1, CORAL],
  [4, 1, SAGE],
  [0, 2, LIGHT],
  [1, 2, LIGHT],
  [2, 2, SAGE],
  [3, 2, SAGE],
  [4, 2, MOSS],
  [0, 3, LIGHT],
  [1, 3, CORAL],
  [2, 3, SAGE],
  [3, 3, AMBER],
  [4, 3, MOSS],
  [1, 4, SAGE],
  [2, 4, MOSS],
  [3, 4, MOSS]
]

const WEEK_TILES = [3, 4, 3, 5, 4, 1, 1].flatMap((count, day) =>
  Array.from({ length: count }, (_, level) => [day, level] as const)
)
const WEEK_DISTRACTED = [5, 13]

/** Distance from the centre, angle, size and shade of each tile in the star. */
const STAR: ReadonlyArray<
  readonly [distance: number, angle: number, size: number, strong: boolean]
> = [
  [0, 0, 36, false],
  ...[0, 72, 144, 216, 288].flatMap((angle) => [
    [50, angle, 35, true] as const,
    [94, angle, 30, false] as const,
    [134, angle, 24, true] as const,
    [70, angle + 36, 30, false] as const
  ])
]

/** A square looks the same every quarter turn, so none has to spin further. */
const quarterTurn = (degrees: number): number => ((degrees + 45) % 90) - 45

const around = (
  [centerX, centerY]: readonly [number, number],
  distance: number,
  degrees: number,
  size: number,
  color: string
): Tile => {
  const angle = ((degrees - 90) * Math.PI) / 180
  return {
    x: centerX + distance * Math.cos(angle) - size / 2,
    y: centerY + distance * Math.sin(angle) - size / 2,
    width: size,
    height: size,
    radius: `${size * 0.27}px`,
    rotation: quarterTurn(degrees),
    color
  }
}

const box = (
  x: number,
  y: number,
  width: number,
  height: number,
  radius: string,
  color: string
): Tile => ({ x, y, width, height, radius, rotation: 0, color })

export const weekDayX = (day: number): number => 236 + day * 96

/** The session as far as it was filled in; the rest of it counts as focused. */
export const completeLog = (log: SessionLog): boolean[] =>
  Array.from({ length: TILE_COUNT }, (_, index) => log[index] ?? false)

export function layoutTiles(
  step: OnboardingStep,
  { log, dark, starred }: { log: SessionLog; dark: boolean; starred: boolean }
): Tile[] {
  const empty = dark ? '#3b3b38' : PAPER
  const session = completeLog(log)
  let focused = 0
  let distracted = 0

  return ICON.map(([column, row, iconColor], index) => {
    const off = session[index]
    const placeInRing = off ? distracted++ : focused++
    switch (step) {
      case 'icon':
        return box(424 + column * 56, 142 + row * 56, 47, 47, '12.2px', iconColor)
      case 'task':
        return box(286 + index * 26.4, 440, 20, 20, '6px', empty)
      case 'fill':
        return box(
          170 + index * 37.4,
          606,
          32,
          28,
          '8px',
          index >= log.length ? empty : off ? CORAL : SAGE
        )
      case 'notch':
        return around(
          [off ? 864 : 256, 254],
          88,
          ((placeInRing + 0.5) * 360) / TILE_COUNT,
          20,
          off ? '#d9604f' : '#6a8f5a'
        )
      case 'timeline': {
        const last = index === TILE_COUNT - 1
        return box(
          542,
          216 + index * 9,
          486,
          // Overlaps the next one by a unit, so no gaps show between them.
          last ? 9 : 10,
          index === 0 ? '7px 7px 0px 0px' : last ? '0px 0px 7px 7px' : '0px 0px 0px 0px',
          off ? (dark ? '#60413b' : '#f4d0c9') : dark ? '#414b3c' : '#d5dfce'
        )
      }
      case 'week': {
        const [day, level] = WEEK_TILES[index]
        return box(
          weekDayX(day),
          390 - (level + 1) * 54,
          68,
          48,
          '11px',
          WEEK_DISTRACTED.includes(index) ? CORAL : level % 2 ? SAGE : '#97b588'
        )
      }
      case 'star': {
        const [distance, angle, size, strong] = STAR[index]
        const color = starred ? (strong ? AMBER : '#edbd72') : strong ? SAGE : LIGHT
        return around([560, 252], distance, angle, size, color)
      }
      case 'setup':
        return box(532.4 + column * 11.4, 72.4 + row * 11.4, 9.6, 9.6, '2.5px', iconColor)
    }
  })
}

/** "1h 30m" for a number of tiles. */
export function tileDuration(tiles: number): string {
  const minutes = tiles * TILE_MINUTES
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (!hours) return `${rest}m`
  return rest ? `${hours}h ${rest}m` : `${hours}h`
}

/** "55:00" or "1:30:00" for a number of tiles, as beside the notch. */
export function tileClock(tiles: number): string {
  const minutes = tiles * TILE_MINUTES
  if (minutes < 60) return `${minutes}:00`
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:00`
}
