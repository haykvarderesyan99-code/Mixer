import { useEffect, useRef, useCallback, useMemo } from "react";
import { io, type Socket } from "socket.io-client";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:4002";

type MessagePayload = {
  id: string | number;
  chatId: string | number;
  userId: string | number;
  text: string;
  createdAt: string;
};

type TypingPayload = { chatId: string; userId: string; isTyping: boolean };
type ReadPayload = { chatId: string; userId: string; messageId: string; readAt: string };
type PresencePayload = { chatId: string; userId: string | null; online: boolean };
type UseSocketOptions = {
  token: string | null;
  onMessage?: (msg: MessagePayload) => void;
  onError?: (err: { message: string }) => void;
  onTyping?: (payload: TypingPayload) => void;
  onRead?: (payload: ReadPayload) => void;
  onPresence?: (payload: PresencePayload) => void;
  onCallEvent?: (
    event: "call:peer-joined" | "call:invite" | "call:offer" | "call:answer" | "call:ice-candidate" | "call:hangup",
    payload: Record<string, unknown>,
  ) => void;
};

export function useSocket({ token, onMessage, onError, onTyping, onRead, onPresence, onCallEvent }: UseSocketOptions) {
  const socketRef = useRef<Socket | null>(null);
  const onMessageRef = useRef(onMessage);
  const onErrorRef = useRef(onError);
  const onTypingRef = useRef(onTyping);
  const onReadRef = useRef(onRead);
  const onPresenceRef = useRef(onPresence);
  const onCallEventRef = useRef(onCallEvent);
  const pendingChatsRef = useRef(new Set<string>());
  const pendingCallsRef = useRef(new Set<string>());

  // Keep callback refs up-to-date without reconnecting
  useEffect(() => { onMessageRef.current = onMessage; }, [onMessage]);
  useEffect(() => { onErrorRef.current = onError; }, [onError]);
  useEffect(() => { onTypingRef.current = onTyping; }, [onTyping]);
  useEffect(() => { onReadRef.current = onRead; }, [onRead]);
  useEffect(() => { onPresenceRef.current = onPresence; }, [onPresence]);
  useEffect(() => { onCallEventRef.current = onCallEvent; }, [onCallEvent]);

  useEffect(() => {
    if (!token) return;

    const socket = io(API_URL, {
      auth: { token },
      transports: ["websocket"],
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    });

    socketRef.current = socket;

    socket.on("connect", () => {
      pendingChatsRef.current.forEach((chatId) => {
        socket.emit("dm:join", { chatId });
      });
      pendingCallsRef.current.forEach((room) => {
        socket.emit("call:join", { room });
      });
    });

    socket.on("dm:message:new", (msg: MessagePayload) => {
      onMessageRef.current?.(msg);
    });

    socket.on("dm:error", (err: { message: string }) => {
      onErrorRef.current?.(err);
    });
    socket.on("dm:typing", (payload: TypingPayload) => {
      onTypingRef.current?.(payload);
    });
    socket.on("dm:read", (payload: ReadPayload) => {
      onReadRef.current?.(payload);
    });
    socket.on("presence:update", (payload: PresencePayload) => {
      onPresenceRef.current?.(payload);
    });

    const callEvents = [
      "call:peer-joined",
      "call:invite",
      "call:offer",
      "call:answer",
      "call:ice-candidate",
      "call:hangup",
    ] as const;
    callEvents.forEach((event) => {
      socket.on(event, (payload: Record<string, unknown>) => {
        onCallEventRef.current?.(event, payload);
      });
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token]);

  const joinChat = useCallback((chatId: string) => {
    pendingChatsRef.current.add(chatId);
    socketRef.current?.emit("dm:join", { chatId });
  }, []);

  const leaveChat = useCallback((chatId: string) => {
    pendingChatsRef.current.delete(chatId);
    socketRef.current?.emit("dm:leave", { chatId });
  }, []);

  const sendMessage = useCallback((chatId: string, text: string) => {
    socketRef.current?.emit("dm:message:send", { chatId, text });
  }, []);
  const sendTyping = useCallback((chatId: string, isTyping: boolean) => {
    socketRef.current?.emit("dm:typing", { chatId, isTyping });
  }, []);
  const sendRead = useCallback((chatId: string, messageId: string) => {
    socketRef.current?.emit("dm:read", { chatId, messageId });
  }, []);
  const subscribePresence = useCallback((chatId: string) => {
    socketRef.current?.emit("presence:subscribe", { chatId });
  }, []);

  const joinCall = useCallback((room: string) => {
    pendingCallsRef.current.add(room);
    socketRef.current?.emit("call:join", { room });
  }, []);

  const leaveCall = useCallback((room: string) => {
    pendingCallsRef.current.delete(room);
    socketRef.current?.emit("call:leave", { room });
  }, []);

  const sendCallSignal = useCallback(
    (event: "call:offer" | "call:answer" | "call:ice-candidate" | "call:hangup" | "call:invite", payload: Record<string, unknown>) => {
      socketRef.current?.emit(event, payload);
    },
    []
  );

  const isConnected = useCallback(() => socketRef.current?.connected ?? false, []);

  return useMemo(() => ({
    joinChat, leaveChat, sendMessage, sendTyping, sendRead, subscribePresence,
    joinCall, leaveCall, sendCallSignal, isConnected,
  }), [joinChat, leaveChat, sendMessage, sendTyping, sendRead, subscribePresence,
    joinCall, leaveCall, sendCallSignal, isConnected]);
}

