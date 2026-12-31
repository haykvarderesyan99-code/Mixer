import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../lib/auth-context";
import { useSocket } from "../hooks/useSocket";
import { getLiveKitToken, getTurnServer } from "../api";

type CallPanelProps = {
  mode: "Voice" | "Video";
  room: string;
  contactName: string;
  onEnd: () => void;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default function CallPanel({ mode, room, contactName, onEnd }: CallPanelProps) {
  const localVideo = useRef<HTMLVideoElement>(null);
  const remoteVideo = useRef<HTMLVideoElement>(null);
  const peer = useRef<RTCPeerConnection | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const sendOfferRef = useRef<(() => Promise<void>) | null>(null);
  const [status, setStatus] = useState("Checking camera and microphone...");
  const [liveKitRoom, setLiveKitRoom] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(mode === "Voice");
  const { session } = useAuth();
  const token = session?.access_token ?? null;
  const sendCallSignalRef = useRef<
    ((event: "call:offer" | "call:answer" | "call:ice-candidate" | "call:hangup" | "call:invite", payload: Record<string, unknown>) => void) | null
  >(null);

  const handleCallEvent = useCallback((
    event: "call:peer-joined" | "call:invite" | "call:offer" | "call:answer" | "call:ice-candidate" | "call:hangup",
    payload: Record<string, unknown>,
  ) => {
    if (!peer.current) return;
    if (event === "call:peer-joined") {
      void sendOfferRef.current?.();
    }
    if (event === "call:offer" && typeof payload.offer === "object" && payload.offer) {
      void (async () => {
        await peer.current?.setRemoteDescription(payload.offer as RTCSessionDescriptionInit);
        const answer = await peer.current?.createAnswer();
        if (!answer || !peer.current) return;
        await peer.current.setLocalDescription(answer);
        sendCallSignalRef.current?.("call:answer", { room, answer });
        setStatus(`${contactName} joined the call`);
      })();
    }
    if (event === "call:answer" && typeof payload.answer === "object" && payload.answer) {
      void peer.current.setRemoteDescription(payload.answer as RTCSessionDescriptionInit);
      setStatus(`${contactName} joined the call`);
    }
    if (event === "call:ice-candidate" && typeof payload.candidate === "object" && payload.candidate) {
      void peer.current.addIceCandidate(payload.candidate as RTCIceCandidateInit);
    }
    if (event === "call:hangup") onEnd();
  }, [contactName, onEnd, room]);

  const { joinCall, leaveCall, sendCallSignal } = useSocket({
    token,
    onCallEvent: handleCallEvent,
  });
  useEffect(() => {
    sendCallSignalRef.current = sendCallSignal;
  }, [sendCallSignal]);

  useEffect(() => {
    let cancelled = false;

    const setupLocalMedia = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (!cancelled) setStatus("This browser does not support live media for calls.");
        return;
      }

      try {
        const media = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: mode === "Video",
        });

        if (cancelled) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }

        stream.current = media;
        if (localVideo.current) localVideo.current.srcObject = media;
        if (!cancelled) setStatus(`Ready for ${mode.toLowerCase()} call with ${contactName}`);

        if (token && UUID_PATTERN.test(room)) {
          if (!cancelled) {
            try {
              const liveKit = await getLiveKitToken(room);
              if (!cancelled) {
                setLiveKitRoom(liveKit.room);
                setStatus(`LiveKit room ready for ${mode.toLowerCase()} call with ${contactName}. Joining the configured room service is required on this device.`);
              }
            } catch {
              // LiveKit is optional; retain the existing WebRTC signaling path.
            }
          }
          let iceServers: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];
          try {
            const turn = await getTurnServer(room);
            iceServers = turn.iceServers.map((s) => ({ urls: s.urls, username: s.username, credential: s.credential }));
          } catch {
            // Fall back to public STUN if TURN relay is not configured.
          }
          const connection = new RTCPeerConnection({ iceServers });
          peer.current = connection;
          sendOfferRef.current = async () => {
            const offer = await connection.createOffer();
            await connection.setLocalDescription(offer);
            sendCallSignal("call:offer", { room, offer });
            setStatus(`Calling ${contactName}...`);
          };
          connection.onicecandidate = (event) => {
            if (event.candidate) sendCallSignal("call:ice-candidate", { room, candidate: event.candidate });
          };
          connection.ontrack = (event) => {
            if (remoteVideo.current) remoteVideo.current.srcObject = event.streams[0];
          };

          media.getTracks().forEach((track) => connection.addTrack(track, media));
          joinCall(room);
          sendCallSignal("call:invite", { room, mode });
        } else {
          setStatus(token
            ? "Call signaling unavailable: this chat has no Supabase UUID."
            : "Sign in with Supabase before starting call signaling.");
        }
      } catch {
        if (!cancelled) setStatus("Microphone or camera permission was denied. You can still keep the panel open.");
      }
    };

    void setupLocalMedia();

    return () => {
      cancelled = true;
      if (UUID_PATTERN.test(room)) {
        sendCallSignal("call:hangup", { room });
        leaveCall(room);
      }
      peer.current?.close();
      stream.current?.getTracks().forEach((track) => track.stop());
      stream.current = null;
    };
  }, [contactName, joinCall, leaveCall, mode, onEnd, room, sendCallSignal, token]);

  const endCall = () => {
    if (UUID_PATTERN.test(room)) sendCallSignal("call:hangup", { room });
    onEnd();
  };

  return (
    <section className="rounded-[28px] border border-emerald-400/30 bg-slate-950 p-5 shadow-2xl">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-[0.3em] text-emerald-300">{mode} call</p>
          <h2 className="mt-1 text-xl font-semibold text-white">{contactName}</h2>
          <p className="mt-1 text-sm text-slate-400">{status}</p>
          {liveKitRoom ? <p className="mt-1 text-xs text-emerald-300">LiveKit room: {liveKitRoom}</p> : null}
        </div>
        <button type="button" onClick={endCall} className="rounded-full bg-rose-500 px-4 py-2 text-sm font-semibold text-white">End call</button>
      </div>
      {mode === "Video" ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <video ref={localVideo} autoPlay muted playsInline className="aspect-video w-full rounded-2xl bg-slate-900 object-cover" />
          <div className="flex aspect-video items-center justify-center rounded-2xl border border-slate-700 bg-gradient-to-br from-slate-900 to-slate-800 text-sm text-slate-300">
            <video ref={remoteVideo} autoPlay playsInline className="h-full w-full rounded-2xl object-cover" />
          </div>
        </div>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={() => {
          stream.current?.getAudioTracks().forEach((track) => {
            track.enabled = muted;
          });
          setMuted((value) => !value);
        }} className="rounded-full border border-slate-700 px-4 py-2 text-sm text-slate-300">{muted ? "Unmute" : "Mute"}</button>
        {mode === "Video" ? (
          <button type="button" onClick={() => {
            stream.current?.getVideoTracks().forEach((track) => {
              track.enabled = cameraOff;
            });
            setCameraOff((value) => !value);
          }} className="rounded-full border border-slate-700 px-4 py-2 text-sm text-slate-300">{cameraOff ? "Camera on" : "Camera off"}</button>
        ) : null}
      </div>
    </section>
  );
}
