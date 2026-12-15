import mongoose, { Document, Schema } from 'mongoose';

export interface ITimeEntry extends Document {
  userId: string;
  title: string;
  startMs: number;
  endMs: number;
  productive: boolean;
  goalId: string | null;
  calendarEventId: string | null;
  calendarId: string | null;
}

// Time added in hindsight on the Timeline. Kept apart from the captured
// activity, so deleting an entry brings back exactly what was tracked.
const timeEntrySchema = new Schema<ITimeEntry>(
  {
    userId: { type: String, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    startMs: { type: Number, required: true },
    endMs: { type: Number, required: true },
    productive: { type: Boolean, required: true },
    goalId: { type: String, default: null, maxlength: 100 },
    calendarEventId: { type: String, default: null, maxlength: 2048 },
    calendarId: { type: String, default: null, maxlength: 2048 },
  },
  { timestamps: true }
);

timeEntrySchema.index({ userId: 1, startMs: 1, endMs: 1 });
timeEntrySchema.index(
  { userId: 1, calendarEventId: 1 },
  { unique: true, partialFilterExpression: { calendarEventId: { $type: 'string' } } }
);

export const TimeEntryModel = mongoose.model<ITimeEntry>('TimeEntry', timeEntrySchema);
