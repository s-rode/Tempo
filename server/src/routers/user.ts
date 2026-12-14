import { z } from 'zod';
import { User } from '../models/user';
import { publicProcedure, router } from '../trpc';
import { verifyToken } from './auth';
import { MAX_APP_RULES, normalizeAppKey } from '../services/categorization/appRules';
import {
  DEFAULT_DISTRACTION_SOUND,
  DEFAULT_PULL_BACK_AFTER_SECONDS,
  DISTRACTION_SOUNDS,
  resolveDistractionSound,
} from '../../../shared/distractionSound';
import {
  DEFAULT_POMODORO_SETTINGS,
  POMODORO_LIMITS,
  resolvePomodoroSettings,
} from '../../../shared/pomodoro';

const lengthIn = (key: keyof typeof POMODORO_LIMITS) =>
  z.number().int().min(POMODORO_LIMITS[key].min).max(POMODORO_LIMITS[key].max);

export const userRouter = router({
  updateElectronAppSettings: publicProcedure
    .input(
      z.object({
        token: z.string(),
        calendarZoomLevel: z.number().min(40).max(120).optional(),
        theme: z.enum(['light', 'dark', 'system']).optional(),
        darkStyle: z.enum(['solid', 'gruvbox', 'sage', 'sage-solid']).optional(),
        lightStyle: z.enum(['glass', 'solid', 'gruvbox', 'sage', 'sage-glass']).optional(),
        playDistractionSound: z.boolean().optional(),
        distractionSound: z.enum(DISTRACTION_SOUNDS.map((sound) => sound.id) as ['pop', ...Array<(typeof DISTRACTION_SOUNDS)[number]['id']>]).optional(),
        distractionSoundInterval: z.number().min(5).max(300).optional(),
        showDistractionNotifications: z.boolean().optional(),
        showDistractionNotchAlerts: z.boolean().optional(),
        distractionNotificationInterval: z.number().min(60).max(600).optional(),
        pomodoro: z
          .object({
            workMinutes: lengthIn('workMinutes'),
            shortBreakMinutes: lengthIn('shortBreakMinutes'),
            longBreakMinutes: lengthIn('longBreakMinutes'),
            blocksBeforeLongBreak: lengthIn('blocksBeforeLongBreak'),
          })
          .optional(),
        // 0 turns the pull-back off.
        pullBackAfterSeconds: z.number().int().min(0).max(600).optional(),
        notchTimerMode: z.enum(['streak', 'workday']).optional(),
        animateNotchTimerDigits: z.boolean().optional(),
        notchTimerShowSeconds: z.boolean().optional(),
        notchStyle: z.enum(['classic', 'light', 'dark']).optional(),
        notchFocusRing: z.enum(['share', 'daily_goal']).optional(),
        dailyFocusGoalMinutes: z.number().int().min(15).max(960).optional(),
        sessionTransitionAlerts: z.boolean().optional(),
        playSessionTransitionChime: z.boolean().optional(),
        resetWorkdayTimer: z.boolean().optional(),
        focusComparisonMode: z
          .enum(['all_active_days', 'same_day_type', 'same_weekday'])
          .optional(),
        aiTimelineSummaries: z.boolean().optional(),
        classifierStrictness: z.enum(['flexible', 'balanced', 'strict']).optional(),
        learnFromCorrections: z.boolean().optional(),
        appRules: z
          .array(
            z.object({
              appName: z.string().trim().min(1).max(120),
              state: z.enum(['productive', 'unproductive']),
            })
          )
          .max(MAX_APP_RULES)
          .optional(),
      })
    )
    .mutation(async ({ input }) => {
      const { token, resetWorkdayTimer, appRules, ...settings } = input;
      const userId = verifyToken(token).userId;
      const updates: Record<string, unknown> = {};
      for (const [name, value] of Object.entries(settings)) {
        if (value !== undefined) updates[`electronAppSettings.${name}`] = value;
      }
      if (appRules) {
        // One rule per app; the last entry for a name wins.
        const byKey = new Map(
          appRules.map((rule) => [
            normalizeAppKey(rule.appName),
            { appKey: normalizeAppKey(rule.appName), appName: rule.appName, state: rule.state },
          ])
        );
        updates['electronAppSettings.appRules'] = [...byKey.values()];
      }
      if (resetWorkdayTimer) updates['electronAppSettings.workdayTimerResetAtMs'] = Date.now();
      const increments =
        input.learnFromCorrections === undefined
          ? undefined
          : { classificationLearningRevision: 1 };
      const updatedUser = await User.findByIdAndUpdate(
        userId,
        { $set: updates, ...(increments ? { $inc: increments } : {}) },
        { new: true }
      );

      if (!updatedUser) {
        throw new Error('User not found');
      }

      return {
        success: true,
        electronAppSettings: updatedUser.electronAppSettings,
      };
    }),

  getElectronAppSettings: publicProcedure
    .input(z.object({ token: z.string() }))
    .query(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      const user = await User.findById(userId).select('electronAppSettings').lean();
      if (!user) throw new Error('User not found');

      const defaultSettings = {
        calendarZoomLevel: 60,
        theme: 'system',
        darkStyle: 'solid' as 'solid' | 'gruvbox' | 'sage' | 'sage-solid',
        lightStyle: 'solid' as 'glass' | 'solid' | 'gruvbox' | 'sage' | 'sage-glass',
        playDistractionSound: true,
        distractionSound: DEFAULT_DISTRACTION_SOUND,
        distractionSoundInterval: 30,
        showDistractionNotifications: true,
        showDistractionNotchAlerts: true,
        distractionNotificationInterval: 60,
        pullBackAfterSeconds: DEFAULT_PULL_BACK_AFTER_SECONDS,
        pomodoro: DEFAULT_POMODORO_SETTINGS,
        notchTimerMode: 'streak',
        animateNotchTimerDigits: false,
        notchTimerShowSeconds: true,
        notchStyle: 'light' as 'classic' | 'light' | 'dark',
        notchFocusRing: 'share' as 'share' | 'daily_goal',
        dailyFocusGoalMinutes: 360,
        sessionTransitionAlerts: true,
        playSessionTransitionChime: true,
        workdayTimerResetAtMs: null,
        focusComparisonMode: 'all_active_days',
        aiTimelineSummaries: true,
        classifierStrictness: 'strict',
        learnFromCorrections: true,
        planningSource: 'reminders' as 'reminders' | 'planner',
        appRules: [] as Array<{ appKey: string; appName: string; state: 'productive' | 'unproductive' }>,
      };

      return {
        ...defaultSettings,
        ...(user.electronAppSettings || {}),
        distractionSound: resolveDistractionSound(user.electronAppSettings?.distractionSound).id,
        pomodoro: resolvePomodoroSettings(user.electronAppSettings?.pomodoro as any),
      };
    }),
});
