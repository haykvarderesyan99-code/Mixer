import PersistentNotifications from "../src/components/PersistentNotifications";
import FollowRequestsPanel from "../src/components/FollowRequestsPanel";
import { PageHeader } from "../src/components/ui";
import { useAuth } from "../src/lib/auth-context";
import { StateNotice } from "../src/components/ui";

/** Notifications destination: the real persisted activity feed. */
export default function NotificationsPage() {
  const { configured, loading, user } = useAuth();

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrowText="Activity"
        title="Notifications"
        description="Follows, likes, comments and messages that involve you."
      />
      {!configured || loading || !user ? (
        <StateNotice role="status">
          {loading ? "Checking your session…" : "Sign in to see your notifications."}
        </StateNotice>
      ) : (
        <>
          <FollowRequestsPanel />
          <PersistentNotifications />
        </>
      )}
    </div>
  );
}
