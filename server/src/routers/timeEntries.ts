import { TRPCError } from '@trpc/server';
import mongoose from 'mongoose';
import { z } from 'zod';
import { TimeEntryModel } from '../models/timeEntry';
import { invalidateAnalyticsInputs } from '../services/analyticsDataCache';
import { timeEntriesFor, toTimeEntry } from '../services/timeEntries';
import { publicProcedure, router } from '../trpc';
import { verifyToken } from './auth';

const DAY_MS = 24 * 60 * 60 * 1000;
const time = z.number().finite().positive().max(8.64e15);
const title = z.string().trim().min(1).max(200);
const goalId = z.string().max(100).nullable();
const id = z.string().refine((value) => mongoose.Types.ObjectId.isValid(value), 'Invalid entry');

/** Entries are for time that has passed: they may start now at the latest. */
const checkSpan = (startMs: number, endMs: number) => {
  if (endMs <= startMs) throw new TRPCError({ code: 'BAD_REQUEST', message: 'An entry must end after it starts.' });
  if (endMs - startMs > DAY_MS) throw new TRPCError({ code: 'BAD_REQUEST', message: 'An entry can be at most a day long.' });
  if (startMs > Date.now()) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Only time that has passed can be added.' });
};

const missing = () => new TRPCError({ code: 'NOT_FOUND', message: 'Entry not found' });

export const timeEntriesRouter = router({
  list: publicProcedure
    .input(z.object({ token: z.string(), startDateMs: time, endDateMs: time }))
    .query(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      return timeEntriesFor(userId, input.startDateMs, input.endDateMs);
    }),

  /** Draws a new entry. Whatever reaches into the future is cut at now. */
  create: publicProcedure
    .input(z.object({ token: z.string(), title, startMs: time, endMs: time, productive: z.boolean(), goalId: goalId.optional() }))
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      const endMs = Math.min(input.endMs, Date.now());
      checkSpan(input.startMs, endMs);
      const created = await TimeEntryModel.create({
        userId,
        title: input.title,
        startMs: input.startMs,
        endMs,
        productive: input.productive,
        goalId: input.productive ? (input.goalId ?? null) : null,
        calendarEventId: null,
        calendarId: null,
      });
      invalidateAnalyticsInputs(userId);
      return toTimeEntry(created.toObject());
    }),

  /** Counts a calendar event as work or distraction, or changes how it counts. */
  classifyCalendarEvent: publicProcedure
    .input(
      z.object({
        token: z.string(),
        calendarEventId: z.string().min(1).max(2048),
        calendarId: z.string().max(2048).nullable(),
        title,
        startMs: time,
        endMs: time,
        productive: z.boolean(),
        goalId: goalId.optional(),
      })
    )
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      checkSpan(input.startMs, input.endMs);
      const saved = await TimeEntryModel.findOneAndUpdate(
        { userId, calendarEventId: input.calendarEventId },
        {
          $set: {
            title: input.title,
            startMs: input.startMs,
            endMs: input.endMs,
            productive: input.productive,
            goalId: input.productive ? (input.goalId ?? null) : null,
            calendarId: input.calendarId,
          },
          $setOnInsert: { userId, calendarEventId: input.calendarEventId },
        },
        { upsert: true, new: true }
      ).lean();
      invalidateAnalyticsInputs(userId);
      return toTimeEntry(saved as never);
    }),

  update: publicProcedure
    .input(
      z.object({
        token: z.string(),
        id,
        title: title.optional(),
        productive: z.boolean().optional(),
        goalId: goalId.optional(),
        startMs: time.optional(),
        endMs: time.optional(),
      })
    )
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      const entry = await TimeEntryModel.findOne({ _id: input.id, userId });
      if (!entry) throw missing();
      if (input.title !== undefined) entry.title = input.title;
      if (input.productive !== undefined) entry.productive = input.productive;
      if (input.goalId !== undefined) entry.goalId = input.goalId;
      if (!entry.productive) entry.goalId = null;
      if (input.startMs !== undefined || input.endMs !== undefined) {
        const startMs = input.startMs ?? entry.startMs;
        const endMs = entry.calendarEventId ? (input.endMs ?? entry.endMs) : Math.min(input.endMs ?? entry.endMs, Date.now());
        checkSpan(startMs, endMs);
        entry.startMs = startMs;
        entry.endMs = endMs;
      }
      await entry.save();
      invalidateAnalyticsInputs(userId);
      return toTimeEntry(entry.toObject());
    }),

  /** Removes an entry; the tracked activity in its span counts again. */
  remove: publicProcedure.input(z.object({ token: z.string(), id })).mutation(async ({ input }) => {
    const userId = verifyToken(input.token).userId;
    const removed = await TimeEntryModel.findOneAndDelete({ _id: input.id, userId });
    if (!removed) throw missing();
    invalidateAnalyticsInputs(userId);
    return { id: input.id };
  }),
});
