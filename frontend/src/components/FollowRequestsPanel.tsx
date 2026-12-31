import { useCallback, useEffect, useRef, useState } from "react";
import {
  acceptFollowRequest,
  declineFollowRequest,
  getFollowRequests,
  type FollowRequestItem,
} from "../api";
import { useAuth } from "../lib/auth-context";
import { buttonPrimary, buttonSecondary, eyebrow, surface } from "./ui";

function senderName(request: FollowRequestItem): string {
  const sender = request.sender;
  if (!sender) return "Mixer user";
  const full = [sender.firstName, sender.lastName].filter(Boolean).join(" ").trim();
  return full || sender.username || "Mixer user";
}

/**
 * Pending follow requests for a private account. The recipient is resolved
 * server-side from the verified Supabase token; accepting grants the sender
 * visibility, declining removes the request.
 */
export default function FollowRequestsPanel() {
  const { legacyUserId } = useAuth();
  const [requests, setRequests] = useState<FollowRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<number | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const load = useCallback(async () => {
    if (legacyUserId === null) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const rows = await getFollowRequests();
      if (alive.current) setRequests(rows);
    } catch {
      if (alive.current) setError("Could not load follow requests.");
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [legacyUserId]);

  useEffect(() => {
    if (legacyUserId === null) return;
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) await load();
    })();
    return () => { cancelled = true; };
  }, [legacyUserId, load]);

  const act = async (id: number, action: "accept" | "decline") => {
    if (pendingId !== null) return;
    setPendingId(id);
    setError(null);
    try {
      if (action === "accept") {
        await acceptFollowRequest(id);
      } else {
        await declineFollowRequest(id);
      }
      if (!alive.current) return;
      setRequests((prev) => prev.filter((request) => request.id !== id));
    } catch {
      if (alive.current) {
        setError(action === "accept" ? "Could not accept the request." : "Could not decline the request.");
      }
    } finally {
      if (alive.current) setPendingId(null);
    }
  };

  return (
    <section className={`${surface} p-6`}>
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className={eyebrow}>Follow requests</p>
          <h2 className="mt-1 text-xl font-semibold text-white">
            Pending {requests.length > 0 ? `(${requests.length})` : ""}
          </h2>
        </div>
        {requests.length > 0 && (
          <button type="button" onClick={() => void load()} disabled={loading} className={buttonSecondary}>
            Refresh
          </button>
        )}
      </div>

      {legacyUserId === null && (
        <p className="mt-4 text-sm text-slate-400">Sign in to review follow requests.</p>
      )}
      {legacyUserId !== null && loading && requests.length === 0 && (
        <p className="mt-4 text-sm text-slate-400">Loading follow requests…</p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-rose-400">
          {error}
          <button type="button" onClick={() => void load()} className="ml-2 underline">
            Retry
          </button>
        </p>
      )}
      {legacyUserId !== null && !loading && !error && requests.length === 0 && (
        <p className="mt-4 text-sm text-slate-400">No pending follow requests.</p>
      )}

      <ul className="mt-4 space-y-2">
        {requests.map((request) => {
          const busy = pendingId === request.id;
          return (
            <li
              key={request.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-700 bg-slate-900/80 px-4 py-3"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-pink-500 text-sm font-bold text-white">
                  {senderName(request)[0]?.toUpperCase() ?? "?"}
                </div>
                <div>
                  <p className="text-sm font-medium text-white">{senderName(request)}</p>
                  {request.sender?.username && (
                    <p className="text-xs text-slate-400">@{request.sender.username}</p>
                  )}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={pendingId !== null}
                  onClick={() => void act(request.id, "accept")}
                  className={buttonPrimary}
                >
                  {busy ? "Working…" : "Accept"}
                </button>
                <button
                  type="button"
                  disabled={pendingId !== null}
                  onClick={() => void act(request.id, "decline")}
                  className={buttonSecondary}
                >
                  Decline
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
