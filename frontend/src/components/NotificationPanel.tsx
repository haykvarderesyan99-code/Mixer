import { useState } from "react";
import { useNotifications, type MixerNotification } from "../lib/notifications";

type Props = {
  userId?: string;
  notifications?: Array<{
    id: string;
    title: string;
    message: string;
    time: string;
  }>;
};

export default function NotificationPanel({ userId, notifications: propNotifications }: Props) {
  const {
    notifications: liveNotifications,
    unreadCount: liveUnreadCount,
    markRead,
    markAllRead,
    dismiss,
    requestBrowserPermission,
  } = useNotifications(userId);
  const [permissionRequested, setPermissionRequested] = useState(false);

  // Fallback to prop-passed notifications if live store is empty
  const notifications: MixerNotification[] =
    liveNotifications.length > 0
      ? liveNotifications
      : (propNotifications || []).map((p) => ({
          id: p.id,
          type: "system",
          title: p.title,
          body: p.message,
          time: p.time,
          read: false,
        }));

  const unreadCount = liveNotifications.length > 0 ? liveUnreadCount : notifications.length;

  const handleRequestPermission = async () => {
    const granted = await requestBrowserPermission();
    setPermissionRequested(true);
    if (!granted) {
      // Permission denied or dismissed
    }
  };

  const iconFor = (type: string) => {
    switch (type) {
      case "follow":
        return "👥";
      case "message":
        return "💬";
      case "reaction":
        return "❤️";
      case "mention":
        return "🔔";
      default:
        return "✨";
    }
  };

  return (
    <div className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Activity center</p>
          <div className="flex items-center gap-2 mt-1">
            <h2 className="text-xl font-semibold text-white">Notifications</h2>
            {unreadCount > 0 && (
              <span className="rounded-full bg-pink-500 px-2 py-0.5 text-xs font-bold text-white">
                {unreadCount}
              </span>
            )}
          </div>
        </div>
        <div className="flex gap-2">
          {!permissionRequested && "Notification" in window && Notification.permission === "default" && (
            <button
              type="button"
              onClick={() => void handleRequestPermission()}
              className="rounded-full border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:border-pink-400"
            >
              Enable alerts
            </button>
          )}
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={markAllRead}
              className="rounded-full border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:border-pink-400"
            >
              Mark read
            </button>
          )}
        </div>
      </div>

      <div className="mt-5 space-y-3">
        {notifications.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 px-4 py-6 text-center">
            <p className="text-sm text-slate-400">No notifications yet</p>
            <p className="mt-1 text-xs text-slate-500">Activity from your network will appear here</p>
          </div>
        ) : (
          <ul className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
            {notifications.map((n) => (
              <li
                key={n.id}
                className={`group flex items-start gap-3 rounded-2xl border p-3.5 transition ${
                  n.read
                    ? "border-slate-800/80 bg-slate-900/40"
                    : "border-indigo-500/30 bg-indigo-500/8 shadow-sm"
                }`}
              >
                <span className="mt-0.5 text-lg select-none">{iconFor(n.type)}</span>
                <div className="flex-1 min-w-0">
                  <p className={`text-sm font-medium ${n.read ? "text-slate-300" : "text-white"}`}>
                    {n.title}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400 truncate">{n.body}</p>
                  <p className="mt-1 text-[11px] text-slate-500">{n.time}</p>
                </div>
                <div className="flex shrink-0 gap-1 opacity-0 group-hover:opacity-100 transition">
                  {!n.read && (
                    <button
                      type="button"
                      onClick={() => markRead(n.id)}
                      aria-label="Mark as read"
                      className="rounded-full border border-slate-700 p-1 text-xs text-slate-400 hover:text-white"
                    >
                      ✓
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => dismiss(n.id)}
                    aria-label="Dismiss notification"
                    className="rounded-full border border-slate-700 p-1 text-xs text-slate-400 hover:text-rose-400"
                  >
                    ✕
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
