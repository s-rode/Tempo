import type { TimeEntry } from '../../../shared/types';
import { CategoryModel } from '../models/category';
import { TimeEntryModel, type ITimeEntry } from '../models/timeEntry';

/** Owner shown for the time an entry stands for, like an app name. */
export const TIME_ENTRY_OWNER = 'Calendar';
/** A system marker that ends an entry when nothing was running on the Mac after it. */
export const TIME_ENTRY_END_OWNER = 'Time Entry End';
// Same ceiling every reader applies to one activity interval.
const MAX_CONTINUOUS_ACTIVITY_MS = 4 * 60 * 60 * 1000;

type OverlayEvent = {
  timestamp?: number | null;
  type?: string | null;
  ownerName?: string | null;
};

export const toTimeEntry = (record: Pick<ITimeEntry, 'title' | 'startMs' | 'endMs' | 'productive' | 'goalId' | 'calendarEventId' | 'calendarId'> & { _id: unknown }): TimeEntry => ({
  id: String(record._id),
  title: record.title,
  startMs: record.startMs,
  endMs: record.endMs,
  productive: record.productive,
  goalId: record.productive ? (record.goalId ?? null) : null,
  calendarEventId: record.calendarEventId ?? null,
  calendarId: record.calendarId ?? null,
});

/**
 * Lays time entries over the captured activity, as every reader of the event
 * stream should see it. Inside an entry's span the entry replaces what was
 * tracked. Right after it, whatever was running on the Mac at that moment
 * resumes; if nothing was, a system marker closes the entry.
 *
 * Entries are clipped to `nowMs`, and an entry that starts inside an earlier
 * one begins where the earlier one ends.
 */
export function overlayTimeEntries<T extends OverlayEvent>(
  events: T[],
  entries: TimeEntry[],
  options: { nowMs: number; categoryFor: (productive: boolean) => string | null; userId?: string }
): T[] {
  if (!entries.length) return events;
  const sorted = [...events].sort((left, right) => (left.timestamp || 0) - (right.timestamp || 0));
  const spans: { entry: TimeEntry; startMs: number; endMs: number }[] = [];
  for (const entry of [...entries].sort((left, right) => left.startMs - right.startMs)) {
    const previous = spans[spans.length - 1];
    const startMs = Math.max(entry.startMs, previous?.endMs ?? -Infinity);
    const endMs = Math.min(entry.endMs, options.nowMs);
    if (endMs > startMs) spans.push({ entry, startMs, endMs });
  }
  if (!spans.length) return events;

  const inside = (timestamp: number) =>
    spans.some((span) => timestamp >= span.startMs && timestamp < span.endMs);
  const result: T[] = sorted.filter((event) => !inside(event.timestamp || 0));

  for (const { entry, startMs, endMs } of spans) {
    result.push({
      ...(options.userId ? { userId: options.userId } : {}),
      timestamp: startMs,
      type: 'window',
      ownerName: TIME_ENTRY_OWNER,
      title: entry.title,
      activityLabel: entry.title,
      activityKey: `time-entry:${entry.id}`,
      categoryId: options.categoryFor(entry.productive),
      classificationStatus: 'manual',
      timeEntryId: entry.id,
    } as unknown as T);

    if (endMs >= options.nowMs) continue;
    // A later entry that starts right here takes over by itself.
    if (spans.some((span) => span.startMs === endMs)) continue;
    let last: T | undefined;
    let next: T | undefined;
    for (const event of sorted) {
      if ((event.timestamp || 0) < endMs) last = event;
      else {
        next = event;
        break;
      }
    }
    if (next && next.timestamp === endMs) continue;
    const lastStillRunning =
      last &&
      (last.type === 'system' || (last.timestamp || 0) + MAX_CONTINUOUS_ACTIVITY_MS > endMs);
    result.push(
      lastStillRunning
        ? ({ ...last, timestamp: endMs } as T)
        : ({
            ...(options.userId ? { userId: options.userId } : {}),
            timestamp: endMs,
            type: 'system',
            ownerName: TIME_ENTRY_END_OWNER,
            title: 'Time entry ended',
            categoryId: null,
            timeEntryId: entry.id,
          } as unknown as T)
    );
  }
  return result.sort((left, right) => (left.timestamp || 0) - (right.timestamp || 0));
}

/** The user's entries that overlap a range. */
export async function timeEntriesFor(userId: string, startMs: number, endMs: number): Promise<TimeEntry[]> {
  const records = await TimeEntryModel.find({ userId, startMs: { $lt: endMs }, endMs: { $gt: startMs } })
    .sort({ startMs: 1 })
    .lean();
  return records.map((record) => toTimeEntry(record as never));
}

/**
 * Picks the category an entry counts in: the oldest productive category for
 * work, the oldest unproductive one for a distraction. Without one the time
 * stays unclassified rather than guessed.
 */
export async function timeEntryCategoryResolver(userId: string) {
  const categories = await CategoryModel.find({ userId }).sort({ createdAt: 1 }).select('_id isProductive').lean();
  const pick = (productive: boolean) => {
    const match = categories.find((category) => category.isProductive === productive);
    return match ? String(match._id) : null;
  };
  const productive = pick(true);
  const distraction = pick(false);
  return (value: boolean) => (value ? productive : distraction);
}

/**
 * Events in a range with the user's time entries laid over them. Entries are
 * cut to the range, so no stand-in event lies outside it.
 */
export async function withTimeEntries<T extends OverlayEvent>(
  userId: string,
  events: T[],
  startMs: number,
  endMs: number,
  nowMs = Date.now()
): Promise<T[]> {
  const entries = (await timeEntriesFor(userId, startMs, endMs)).map((entry) => ({
    ...entry,
    startMs: Math.max(entry.startMs, startMs),
    endMs: Math.min(entry.endMs, endMs),
  }));
  if (!entries.length) return events;
  const categoryFor = await timeEntryCategoryResolver(userId);
  return overlayTimeEntries(events, entries, { nowMs, categoryFor, userId });
}
