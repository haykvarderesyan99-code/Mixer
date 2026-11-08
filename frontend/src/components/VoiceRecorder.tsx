import { useEffect, useRef } from "react";
import { useVoiceRecorder, formatDuration } from "../hooks/useVoiceRecorder";
import type { VoiceMessage } from "../hooks/useVoiceRecorder";

type Props = {
  onSend: (voice: VoiceMessage) => void;
  onCancel: () => void;
};

export default function VoiceRecorder({ onSend, onCancel }: Props) {
  const { state, durationMs, error, recording, start, stop, cancel, reset } = useVoiceRecorder();
  const hasStarted = useRef(false);

  useEffect(() => {
    if (!hasStarted.current) {
      hasStarted.current = true;
      void start();
    }
  }, [start]);

  const handleSend = () => {
    if (recording) {
      onSend(recording);
      reset();
    }
  };

  const handleCancel = () => {
    cancel();
    onCancel();
  };

  return (
    <div className="flex items-center gap-3 rounded-[24px] border border-indigo-500/40 bg-slate-900/90 px-4 py-3">
      {state === "recording" && (
        <>
          <span className="flex h-3 w-3 animate-pulse rounded-full bg-rose-500" aria-label="Recording" />
          <span className="flex-1 text-sm text-slate-300">
            Recording… {formatDuration(durationMs)}
          </span>
          <button
            type="button"
            onClick={stop}
            className="rounded-full bg-gradient-to-r from-indigo-500 to-pink-500 px-4 py-2 text-sm font-semibold text-white"
          >
            Stop
          </button>
          <button
            type="button"
            onClick={handleCancel}
            className="rounded-full border border-slate-700 px-3 py-2 text-sm text-slate-400 hover:text-rose-400"
          >
            Cancel
          </button>
        </>
      )}

      {state === "done" && recording && (
        <>
          <span className="text-base">🎤</span>
          <span className="flex-1 text-sm text-slate-300">
            Voice message — {formatDuration(recording.durationMs)}
          </span>
          <button
            type="button"
            onClick={handleSend}
            className="rounded-full bg-gradient-to-r from-indigo-500 to-pink-500 px-4 py-2 text-sm font-semibold text-white"
          >
            Send
          </button>
          <button
            type="button"
            onClick={handleCancel}
            className="rounded-full border border-slate-700 px-3 py-2 text-sm text-slate-400 hover:text-rose-400"
          >
            Discard
          </button>
        </>
      )}

      {error && (
        <p role="alert" className="flex-1 text-sm text-rose-400">
          {error}
        </p>
      )}
    </div>
  );
}

