import { useCallback, useEffect, useRef, useState } from "react";
import {
  deleteNotification,
  getNotifications,
  getUnreadNotificationCount,
  markAllNotificationsRead,
  markNotificationRead,
  type ApiNotification,
} from "../api";
import { useAuth } from "../lib/auth-context";

/** Real notification center backed by /notifications (Phase 4). */
export default function PersistentNotifications() {
  const { legacyUserId } = useAuth();
  const [items, setItems] = useState<ApiNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const load = useCallback(async () => {
    if (legacyUserId === null) { setLoading(false); return; }
    setLoading(true); setError(null);
    try {
      const [page, count] = await Promise.all([getNotifications(20, 0), getUnreadNotificationCount()]);
      if (!alive.current) return;
      setItems(page.notifications);
      setUnread(count);
    } catch {
      if (alive.current) setError("Could not load notifications.");
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [legacyUserId]);

  useEffect(() => {
    if (legacyUserId === null) return;
    let cancelled = false;
    void (async () => { await Promise.resolve(); if (!cancelled) await load(); })();
    return () => { cancelled = true; };
  }, [legacyUserId, load]);

  const handleRead = async (id: number) => {
    try {
      await markNotificationRead(id);
      if (!alive.current) return;
      setItems((prev) => prev.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n)));
      setUnread((n) => Math.max(0, n - 1));
    } catch { setError("Could not mark notification read."); }
  };

  const handleReadAll = async () => {
    try {
      await markAllNotificationsRead();
      if (!alive.current) return;
      setItems((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })));
      setUnread(0);
    } catch { setError("Could not mark all read."); }
  };

  const handleDelete = async (id: number) => {
    try {
      await deleteNotification(id);
      if (!alive.current) return;
      setItems((prev) => prev.filter((n) => n.id !== id));
      setUnread((n) => Math.max(0, n - 1));
    } catch { setError("Could not delete notification."); }
  };

  return (
    <section className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Notifications</p>
          <h2 className="mt-1 text-xl font-semibold text-white">Activity {unread > 0 ? `(${unread})` : ""}</h2>
        </div>
        {unread > 0 && (
          <button type="button" onClick={() => void handleReadAll()} className="rounded-full border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200">Mark all read</button>
        )}
      </div>
      {legacyUserId === null && <p className="mt-4 text-sm text-slate-400">Sign in to see notifications.</p>}
      {loading && <p className="mt-4 text-sm text-slate-400">Loading…</p>}
      {error && <p role="alert" className="mt-3 text-sm text-rose-400">{error}</p>}
      {!loading && legacyUserId !== null && !error && items.length === 0 && (
        <p className="mt-4 text-sm text-slate-400">No notifications yet.</p>
      )}
      <ul className="mt-4 space-y-2">
        {items.map((n) => (
          <li key={n.id} className={`flex items-center justify-between gap-2 rounded-2xl border px-3 py-2 text-sm ${n.readAt ? "border-slate-800 bg-slate-900/50 text-slate-400" : "border-indigo-500/40 bg-indigo-500/10 text-slate-100"}`}>
            <span>
              <strong className="capitalize">{n.type.replace("_", " ")}</strong>
              {n.actor?.username ? ` · ${n.actor.username}` : ""}
              {n.text ? ` — ${n.text}` : ""}
            </span>
            <span className="flex shrink-0 gap-2 text-xs">
              {!n.readAt && <button type="button" onClick={() => void handleRead(n.id)} className="underline">Mark read</button>}
              <button type="button" onClick={() => void handleDelete(n.id)} className="text-rose-300 underline">Delete</button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
