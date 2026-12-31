import { ActiveWindowEventModel } from '../models/activeWindowEvent';
import { ActivityCorrectionRuleModel } from '../models/activityCorrectionRule';
import { NavigationEpisodeModel } from '../models/classificationEpisode';
import { ClassifierFeedbackModel } from '../models/classifierFeedback';
import { CorrectionActionModel } from '../models/correctionAction';
import { PageActivityDescriptorModel } from '../models/pageActivityDescriptor';
import { ClassificationReviewSampleModel } from '../routers/classificationLearning';
import { cancelPendingEnrichment } from './categorization/enrichmentScheduler';
import { clearClassificationDecisionCaches } from './categorization/provider';
import { ToolProfileModel } from './categorization/toolProfiles';
import { invalidateAnalyticsInputs } from './analyticsDataCache';

/**
 * Stored like a system event, so every reader ends the activity before it
 * there. It carries no trace of what was deleted, only that time is missing.
 */
export const DELETED_ACTIVITY_OWNER = 'Deleted Activity';

interface StreamEvent {
  id: string;
  timestamp: number;
}

/**
 * Each event lasts until the next one. Removing an event would hand its time
 * to the activity before it, so every run of deleted events that follows a
 * real activity starts with a marker that ends it.
 */
export function deletionMarkerTimestamps(
  stream: StreamEvent[],
  deletedIds: ReadonlySet<string>
): number[] {
  const sorted = [...stream].sort((left, right) => left.timestamp - right.timestamp);
  const markers: number[] = [];
  let previous: StreamEvent | null = null;
  for (const event of sorted) {
    // Also after a system event: one with the same timestamp may sort either way.
    if (deletedIds.has(event.id) && previous && !deletedIds.has(previous.id))
      markers.push(event.timestamp);
    previous = event;
  }
  return markers;
}

const missingFrom = async (field: string, values: string[], userId: string) => {
  const unique = [...new Set(values.filter(Boolean))];
  if (!unique.length) return [];
  const remaining = new Set(
    (await ActiveWindowEventModel.distinct(field, { userId, [field]: { $in: unique } })).map(String)
  );
  return unique.filter((value) => !remaining.has(value));
};

/**
 * Deletes tracked activity for privacy: the events themselves and everything
 * derived from them (corrections, learning examples, page descriptions, review
 * samples, cached model decisions). Data keyed by a page or site is removed
 * once no remaining event refers to it, so other visits keep their history.
 */
export async function deleteActivityEvents(userId: string, eventIds: string[]) {
  const events = (await ActiveWindowEventModel.find({
    _id: { $in: eventIds },
    userId,
    type: { $ne: 'system' },
  })
    .select('_id timestamp activityKey pageCorrectionKey learningToolKey learningToolKind')
    .lean()) as unknown as Array<{
    _id: unknown;
    timestamp: number;
    activityKey?: string | null;
    pageCorrectionKey?: string | null;
    learningToolKey?: string | null;
    learningToolKind?: string | null;
  }>;
  if (!events.length) return { deletedCount: 0 };
  cancelPendingEnrichment(userId);

  const ids = events.map((event) => String(event._id));
  const deleted = new Set(ids);
  const firstMs = Math.min(...events.map((event) => event.timestamp));
  const lastMs = Math.max(...events.map((event) => event.timestamp));
  const [before, span] = await Promise.all([
    ActiveWindowEventModel.find({ userId, timestamp: { $lt: firstMs } })
      .select('_id timestamp')
      .sort({ timestamp: -1 })
      .limit(1)
      .lean(),
    ActiveWindowEventModel.find({ userId, timestamp: { $gte: firstMs, $lte: lastMs } })
      .select('_id timestamp')
      .lean(),
  ]);
  const stream = [...before, ...span].map((event: any) => ({
    id: String(event._id),
    timestamp: Number(event.timestamp),
  }));
  const markers = deletionMarkerTimestamps(stream, deleted);
  if (markers.length)
    await ActiveWindowEventModel.insertMany(
      markers.map((timestamp) => ({
        userId,
        timestamp,
        ownerName: DELETED_ACTIVITY_OWNER,
        title: DELETED_ACTIVITY_OWNER,
        type: 'system',
        categoryId: null,
        classificationStatus: 'insufficient_context',
      }))
    );

  const result = await ActiveWindowEventModel.deleteMany({ _id: { $in: ids }, userId });

  // Records that point at the deleted events.
  const actions = await CorrectionActionModel.find({ userId, eventIds: { $in: ids } })
    .select('actionId')
    .lean();
  await Promise.all([
    ClassifierFeedbackModel.deleteMany({ userId, sourceEventId: { $in: ids } }),
    ClassificationReviewSampleModel.deleteMany({ userId, eventIds: { $in: ids } }),
    actions.length
      ? CorrectionActionModel.updateMany(
          { userId, actionId: { $in: actions.map((action) => action.actionId) } },
          { $pull: { eventIds: { $in: ids }, originalDecisions: { eventId: { $in: ids } } } }
        )
      : null,
  ]);
  if (actions.length)
    await CorrectionActionModel.deleteMany({
      userId,
      actionId: { $in: actions.map((action) => action.actionId) },
      eventIds: { $size: 0 },
    });

  // Records keyed by the page or site, once nothing else refers to it.
  const [goneActivities, gonePages, goneSites] = await Promise.all([
    missingFrom('activityKey', events.map((event) => event.activityKey || ''), userId),
    missingFrom('pageCorrectionKey', events.map((event) => event.pageCorrectionKey || ''), userId),
    missingFrom(
      'learningToolKey',
      events
        .filter((event) => event.learningToolKind === 'site')
        .map((event) => event.learningToolKey || ''),
      userId
    ),
  ]);
  await Promise.all([
    goneActivities.length
      ? ActivityCorrectionRuleModel.deleteMany({ userId, activityKey: { $in: goneActivities } })
      : null,
    goneActivities.length
      ? PageActivityDescriptorModel.deleteMany({ userId, activityKey: { $in: goneActivities } })
      : null,
    gonePages.length
      ? ActivityCorrectionRuleModel.deleteMany({ userId, pageCorrectionKey: { $in: gonePages } })
      : null,
    ...(goneSites.length
      ? [
          ToolProfileModel.deleteMany({ toolKey: { $in: goneSites } }),
          ClassifierFeedbackModel.deleteMany({ userId, learningToolKey: { $in: goneSites } }),
          CorrectionActionModel.deleteMany({ userId, toolKey: { $in: goneSites } }),
          ...goneSites.map((site) =>
            NavigationEpisodeModel.deleteMany({ userId, key: { $regex: `^${site}:` } })
          ),
        ]
      : []),
  ]);

  clearClassificationDecisionCaches();
  invalidateAnalyticsInputs(userId);
  return { deletedCount: result.deletedCount ?? ids.length };
}
