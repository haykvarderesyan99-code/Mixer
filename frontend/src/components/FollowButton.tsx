import { useCallback, useEffect, useRef, useState } from "react";
import { followUser, getFollowStatus, unfollowUser, type FollowStatus } from "../api";
import { useAuth } from "../lib/auth-context";

type Props = {
  /** Legacy (SQLite) numeric id of the other user. Never the viewer's own id. */
  targetLegacyId: number;
  /** Optional: skip rendering entirely for the viewer's own content. */
  viewerLegacyId?: number | null;
};

function errorMessage(error: unknown, fallback: string): string {
  if (typeof error === "object" && error && "response" in error) {
    const response = (error as { response?: { data?: { message?: string } } }).response;
    if (response?.data?.message) return response.data.message;
  }
  return fallback;
}

/**
 * Follow / unfollow control for another user. Status is always read from the
 * server: a POST toggles on the backend, so the button never assumes the result
 * of its own request and re-reads the authoritative status afterwards.
 */
export default function FollowButton({ targetLegacyId, viewerLegacyId }: Props) {
  const { legacyUserId, legacyProvisioningStatus } = useAuth();
  const viewer = viewerLegacyId ?? legacyUserId;
  const [status, setStatus] = useState<FollowStatus | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const refresh = useCallback(async () => {
    const next = await getFollowStatus(targetLegacyId);
    if (alive.current) setStatus(next);
  }, [targetLegacyId]);

  useEffect(() => {
    if (viewer === null || legacyProvisioningStatus !== "ready" || viewer === targetLegacyId) return;
    let cancelled = false;
    void (async () => {
      try {
        const next = await getFollowStatus(targetLegacyId);
        if (!cancelled && alive.current) setStatus(next);
      } catch {
        if (!cancelled && alive.current) setError("Could not load follow status.");
      }
    })();
    return () => { cancelled = true; };
  }, [viewer, targetLegacyId, legacyProvisioningStatus]);

  // Never render for the viewer's own account, or before identity is linked.
  if (viewer === null || viewer === targetLegacyId || legacyProvisioningStatus !== "ready") return null;

  const act = async () => {
    if (pending || status === null) return;
    setPending(true);
    setError(null);
    try {
      if (status === "following" || status === "pending") {
        await unfollowUser(targetLegacyId);
      } else {
        await followUser(targetLegacyId);
      }
      await refresh();
    } catch (err) {
      setError(errorMessage(err, "Could not update follow. Try again."));
      try { await refresh(); } catch { /* keep the last known state */ }
    } finally {
      if (alive.current) setPending(false);
    }
  };

  const label = status === null
    ? "…"
    : status === "following" ? "Following"
      : status === "pending" ? "Requested"
        : "Follow";

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={() => void act()}
        disabled={pending || status === null}
        aria-pressed={status === "following"}
        className={`rounded-full px-3 py-1 text-xs font-semibold transition disabled:opacity-50 ${status === "following"
            ? "border border-indigo-400/50 text-indigo-200"
            : "bg-indigo-500 text-white"
          }`}
      >
        {pending ? "Updating…" : label}
      </button>
      {error && <span role="alert" className="text-[11px] text-rose-300">{error}</span>}
    </span>
  );
}
