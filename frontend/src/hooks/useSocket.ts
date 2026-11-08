import { useEffect, useRef, useCallback } from "react";
import { io, type Socket } from "socket.io-client";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:4002";

type MessagePayload = {
  id: string | number;
  chatId: string | number;
  userId: string | number;
  text: string;
  createdAt: string;
};

type UseSocketOptions = {
  token: string | null;
  onMessage?: (msg: MessagePayload) => void;
  onError?: (err: { message: string }) => void;
};

export function useSocket({ token, onMessage, onError }: UseSocketOptions) {
  const socketRef = useRef<Socket | null>(null);
  const onMessageRef = useRef(onMessage);
  const onErrorRef = useRef(onError);

  // Keep callback refs up-to-date without reconnecting
  useEffect(() => { onMessageRef.current = onMessage; }, [onMessage]);
  useEffect(() => { onErrorRef.current = onError; }, [onError]);

  useEffect(() => {
    if (!token) return;

    const socket = io(API_URL, {
      auth: { token },
      transports: ["websocket"],
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    });

    socketRef.current = socket;

    socket.on("dm:message:new", (msg: MessagePayload) => {
      onMessageRef.current?.(msg);
    });

    socket.on("dm:error", (err: { message: string }) => {
      onErrorRef.current?.(err);
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token]);

  const joinChat = useCallback((chatId: string | number) => {
    socketRef.current?.emit("dm:join", { chatId: Number(chatId) });
  }, []);

  const leaveChat = useCallback((chatId: string | number) => {
    socketRef.current?.emit("dm:leave", { chatId: Number(chatId) });
  }, []);

  const sendMessage = useCallback((chatId: string | number, text: string) => {
    socketRef.current?.emit("dm:message:send", { chatId: Number(chatId), text });
  }, []);

  const joinCall = useCallback((room: string) => {
    socketRef.current?.emit("call:join", { room });
  }, []);

  const leaveCall = useCallback((room: string) => {
    socketRef.current?.emit("call:leave", { room });
  }, []);

  const sendCallSignal = useCallback(
    (event: "call:offer" | "call:answer" | "call:ice-candidate" | "call:hangup" | "call:invite", payload: Record<string, unknown>) => {
      socketRef.current?.emit(event, payload);
    },
    []
  );

  const isConnected = useCallback(() => socketRef.current?.connected ?? false, []);

  return { joinChat, leaveChat, sendMessage, joinCall, leaveCall, sendCallSignal, isConnected };
}

