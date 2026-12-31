/**
 * Resolve where a notification should take the user.
 *
 * Notification rows carry `entityType` / `entityId` (written by the emitters in
 * the follow, like and comment controllers) plus an `actor` summary. This maps
 * them to real destinations:
 *   - post-targeted events (like, comment, reply) -> /post/:postId
 *   - user-targeted events (follow, follow_accepted, follow_request) -> /profile/:username
 *
 * Anything unrecognised returns null so the UI renders the row without a link
 * instead of a dead one.
 */

export type NotificationTargetInput = {
  type?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  actor?: { username?: string | null } | null;
};

const POSITIVE_INTEGER = /^[1-9]\d*$/;

export function notificationTarget(notification: NotificationTargetInput): string | null {
  const entityType = notification.entityType ?? null;
  const entityId = notification.entityId == null ? null : String(notification.entityId);
  const actorUsername = notification.actor?.username?.trim() ?? "";

  if (entityType === "post" && entityId && POSITIVE_INTEGER.test(entityId)) {
    return `/post/${entityId}`;
  }

  const userTargeted =
    entityType === "user" ||
    notification.type === "follow" ||
    notification.type === "follow_accepted" ||
    notification.type === "follow_request";
  if (userTargeted && actorUsername) {
    return `/profile/${encodeURIComponent(actorUsername)}`;
  }

  return null;
}
