import mongoose from 'mongoose';
import { DISTRACTION_SOUNDS, DEFAULT_DISTRACTION_SOUND } from '../../../shared/distractionSound';

const userSchema = new mongoose.Schema({
  email: {
    type: String,
    required: true,
    unique: true,
  },
  name: {
    type: String,
    required: true,
  },
  googleId: {
    type: String,
    required: true,
    unique: true,
  },
  picture: {
    type: String,
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
  hasSubscription: { type: Boolean, default: false },
  stripeCustomerId: { type: String },
  exportActionUsageCount: { type: Number, default: 0 },
  hasCompletedOnboarding: { type: Boolean, default: false },
  // Waitlist form data
  waitlistData: {
    firstName: { type: String },
    lastName: { type: String },
    jobTitle: { type: String },
    companyName: { type: String },
    workEmail: { type: String },
    useCase: { type: String },
    competitorExperience: { type: String },
    submittedAt: { type: Date },
  },
  isWaitlisted: { type: Boolean, default: false },
  tokenVersion: {
    type: Number,
    default: 0,
  },
  // Incremented only when explicit correction-learning examples or their
  // application setting change. It safely invalidates automatic history.
  classificationLearningMigrationVersion: { type: Number, default: 0 },
  classificationLearningRevision: { type: Number, default: 0, min: 0 },
  electronAppSettings: {
    calendarZoomLevel: {
      type: Number,
      default: 60, // Default hour height in pixels
      min: 40,
      max: 120,
    },
    theme: {
      type: String,
      default: 'system',
      enum: ['light', 'dark', 'system'],
    },
    // How cards and panels look in dark mode.
    darkStyle: {
      type: String,
      default: 'solid',
      // 'quest' is Sage's earlier name; kept so saved documents stay valid.
      enum: ['solid', 'gruvbox', 'sage', 'sage-solid', 'quest'],
    },
    // How cards and panels look in light mode; glass is the original look.
    lightStyle: {
      type: String,
      default: 'solid',
      enum: ['glass', 'solid', 'gruvbox', 'sage', 'sage-glass', 'quest'],
    },
    playDistractionSound: {
      type: Boolean,
      default: true,
    },
    distractionSound: {
      type: String,
      enum: DISTRACTION_SOUNDS.map((sound) => sound.id),
      default: DEFAULT_DISTRACTION_SOUND,
    },
    distractionSoundInterval: {
      type: Number,
      default: 30, // in seconds
    },
    showDistractionNotifications: {
      type: Boolean,
      default: true,
    },
    showDistractionNotchAlerts: {
      type: Boolean,
      default: true,
    },
    distractionNotificationInterval: {
      type: Number,
      default: 60, // in seconds
      min: 60,
    },
    // Lengths of a Pomodoro cycle; unset means the defaults (30/5/30, 4 blocks).
    pomodoro: {
      workMinutes: { type: Number, min: 5, max: 120 },
      shortBreakMinutes: { type: Number, min: 1, max: 30 },
      longBreakMinutes: { type: Number, min: 5, max: 60 },
      blocksBeforeLongBreak: { type: Number, min: 2, max: 8 },
    },
    // Seconds of continuous distraction before the sound changes and the
    // notch opens with the current task. 0 turns it off.
    pullBackAfterSeconds: {
      type: Number,
      default: 60,
      min: 0,
      max: 600,
    },
    notchTimerMode: {
      type: String,
      enum: ['streak', 'workday'],
      default: 'streak',
    },
    animateNotchTimerDigits: { type: Boolean, default: false },
    notchTimerShowSeconds: { type: Boolean, default: true },
    // Classic black pills, or ring and time drawn light (on the menu bar) or dark.
    notchStyle: { type: String, enum: ['classic', 'light', 'dark'], default: 'light' },
    // What the focus ring fills toward: the session's focus share or a daily goal.
    notchFocusRing: { type: String, enum: ['share', 'daily_goal'], default: 'share' },
    dailyFocusGoalMinutes: { type: Number, default: 360, min: 15, max: 960 },
    sessionTransitionAlerts: { type: Boolean, default: true },
    playSessionTransitionChime: { type: Boolean, default: true },
    workdayTimerResetAtMs: { type: Number, default: null },
    focusComparisonMode: {
      type: String,
      enum: ['all_active_days', 'same_day_type', 'same_weekday'],
      default: 'all_active_days',
    },
    aiTimelineSummaries: { type: Boolean, default: true },
    classifierStrictness: {
      type: String,
      enum: ['flexible', 'balanced', 'strict'],
      // Preserve the evidence gate used by existing Tempo installations.
      default: 'strict',
    },
    learnFromCorrections: { type: Boolean, default: true },
    // Where Today's tasks come from: Apple Reminders (or the simple manual
    // list when Reminders is not connected), or Tempo's own planner.
    planningSource: { type: String, enum: ['reminders', 'planner'], default: 'reminders' },
    // Unfinished planner tasks roll forward only from this local day onward,
    // so switching the planner on never drags in old manual leftovers.
    plannerSinceDateKey: { type: String, default: null },
    // Hardcoded per-app verdicts; they take precedence over every classifier.
    appRules: {
      type: [
        {
          _id: false,
          appKey: { type: String, required: true, maxlength: 120 },
          appName: { type: String, required: true, maxlength: 120 },
          state: { type: String, enum: ['productive', 'unproductive'], required: true },
        },
      ],
      default: [],
    },
  },
  userGoals: {
    weeklyGoal: {
      type: String,
      default: '',
    },
    dailyGoal: {
      type: String,
      default: '',
    },
    lifeGoal: {
      type: String,
      default: '',
    },
  },
  // The inherited goal strings remain as a migration backup. New Tempo code
  // reads GoalPlan records instead, once this local migration is complete.
  goalPlanMigrationVersion: { type: Number, default: 0 },
});

export const User = mongoose.model('User', userSchema);
