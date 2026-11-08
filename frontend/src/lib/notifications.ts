import { useEffect, useRef, useState, useCallback } from "react";
import { supabase, supabaseConfigured } from "../lib/supabase";

export type MixerNotification = {
  id: string;
  type: "follow" | "message" | "reaction" | "mention" | "system";
  title: string;
  body: string;
  time: string;
  read: boolean;
  avatarUrl?: string;
  linkTo?: string;
};

// In-memory store (replace with Supabase table in Phase 3)
let cachedNotifications: MixerNotification[] = [];
let listeners: Array<(notifications: MixerNotification[]) => void> = [];

function notify() {
  listeners.forEach((fn) => fn([...cachedNotifications]));
}

export function pushNotification(n: Omit<MixerNotification, "id" | "time" | "read">) {
  const notification: MixerNotification = {
    ...n,
    id: `notif-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    read: false,
  };
  cachedNotifications = [notification, ...cachedNotifications].slice(0, 100);
  notify();

  // Browser notification (if permission granted)
  if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
    new Notification(n.title, { body: n.body, icon: "/favicon.svg" });
  }
}

export function useNotifications(userId?: string) {
  const [notifications, setNotifications] = useState<MixerNotification[]>(cachedNotifications);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  useEffect(() => {
    const listener = (n: MixerNotification[]) => setNotifications(n);
    listeners.push(listener);
    return () => {
      listeners = listeners.filter((l) => l !== listener);
    };
  }, []);

  // Supabase real-time: listen for new follow requests on this user
  useEffect(() => {
    if (!userId || !supabaseConfigured) return;

    // We don't have a notifications table yet — subscribe to profile changes as a proxy
    const channel = supabase
      .channel(`presence:${userId}`)
      .on("presence", { event: "join" }, ({ key }) => {
        pushNotification({
          type: "system",
          title: "User online",
          body: `${key} is now online`,
        });
      })
      .subscribe();

    channelRef.current = channel;
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId]);

  const markRead = useCallback((id: string) => {
    cachedNotifications = cachedNotifications.map((n) =>
      n.id === id ? { ...n, read: true } : n
    );
    notify();
  }, []);

  const markAllRead = useCallback(() => {
    cachedNotifications = cachedNotifications.map((n) => ({ ...n, read: true }));
    notify();
  }, []);

  const dismiss = useCallback((id: string) => {
    cachedNotifications = cachedNotifications.filter((n) => n.id !== id);
    notify();
  }, []);

  const requestBrowserPermission = useCallback(async () => {
    if (!("Notification" in window)) return false;
    if (Notification.permission === "granted") return true;
    const result = await Notification.requestPermission();
    return result === "granted";
  }, []);

  const unreadCount = notifications.filter((n) => !n.read).length;

  return {
    notifications,
    unreadCount,
    markRead,
    markAllRead,
    dismiss,
    requestBrowserPermission,
  };
}

