import { expect, test } from 'bun:test';
import type { TimeEntry } from '../../../shared/types';
import { calculatePeriodAnalytics } from './analytics';
import { overlayTimeEntries, TIME_ENTRY_END_OWNER, TIME_ENTRY_OWNER } from './timeEntries';

const minute = 60_000;
const base = new Date(2026, 11, 14, 9, 0, 0, 0).getTime();
const at = (minutes: number) => base + minutes * minute;
const categoryFor = (productive: boolean) => (productive ? 'work' : 'distraction');
const entry = (overrides: Partial<TimeEntry> = {}): TimeEntry => ({
  id: 'entry-1',
  title: 'Team meeting',
  startMs: at(30),
  endMs: at(90),
  productive: true,
  goalId: null,
  calendarEventId: 'cal:1',
  calendarId: 'cal',
  ...overrides,
});
const window = (minutes: number, ownerName: string, categoryId: string | null = 'distraction') => ({
  timestamp: at(minutes),
  type: 'window',
  ownerName,
  categoryId,
  eventId: `${ownerName}:${minutes}`,
});

test('an entry replaces the tracked activity in its span and the running app resumes after it', () => {
  const events = [window(0, 'Safari'), window(40, 'Mail'), window(120, 'Code', 'work')];
  const result = overlayTimeEntries(events, [entry()], { nowMs: at(180), categoryFor });
  expect(result.map((event) => [event.ownerName, (event.timestamp! - base) / minute])).toEqual([
    ['Safari', 0],
    [TIME_ENTRY_OWNER, 30],
    ['Mail', 90],
    ['Code', 120],
  ]);
  expect(result[1]).toMatchObject({ categoryId: 'work', title: 'Team meeting', timeEntryId: 'entry-1' });
  // The resumed app keeps its real event, so a correction still finds it.
  expect(result[2].eventId).toBe('Mail:40');
});

test('when the Mac was locked through the entry, the lock comes back after it', () => {
  const events = [window(0, 'Code', 'work'), { timestamp: at(20), type: 'system', ownerName: 'System Lock' }, window(150, 'Code', 'work')];
  const result = overlayTimeEntries(events, [entry({ productive: false })], { nowMs: at(180), categoryFor });
  expect(result.map((event) => event.ownerName)).toEqual(['Code', 'System Lock', TIME_ENTRY_OWNER, 'System Lock', 'Code']);
  expect(result[2]).toMatchObject({ categoryId: 'distraction' });
});

test('an entry after a long silence ends with a marker instead of reviving an old app', () => {
  const events = [{ ...window(0, 'Code', 'work'), timestamp: at(-300) }];
  const result = overlayTimeEntries(events, [entry()], { nowMs: at(180), categoryFor });
  expect(result.map((event) => event.ownerName)).toEqual(['Code', TIME_ENTRY_OWNER, TIME_ENTRY_END_OWNER]);
  expect(result[2].type).toBe('system');
});

test('entries are cut at now and overlapping entries do not double count', () => {
  const entries = [entry(), entry({ id: 'entry-2', startMs: at(60), endMs: at(240), productive: false })];
  const result = overlayTimeEntries([window(0, 'Code', 'work')], entries, { nowMs: at(150), categoryFor });
  const analytics = calculatePeriodAnalytics(
    result as never,
    [
      { _id: 'work', isProductive: true, name: 'Work', color: '#000000' },
      { _id: 'distraction', isProductive: false, name: 'Fun', color: '#000000' },
    ] as never,
    base,
    base + 24 * 60 * minute,
    at(150)
  );
  expect(analytics.totals.focusedMs).toBe(90 * minute);
  expect(analytics.totals.distractedMs).toBe(60 * minute);
});

test('without entries the events come back untouched', () => {
  const events = [window(0, 'Code')];
  expect(overlayTimeEntries(events, [], { nowMs: at(10), categoryFor })).toBe(events);
});
