import { useEffect, useRef, useState } from "react";
import { formatDuration } from "../hooks/useVoiceRecorder";

type Props = {
  src: string;
  durationMs?: number;
};

export default function VoiceMessagePlayer({ src, durationMs = 0 }: Props) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentMs, setCurrentMs] = useState(0);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const handleTimeUpdate = () => {
      setCurrentMs(audio.currentTime * 1000);
      setProgress(audio.duration ? (audio.currentTime / audio.duration) * 100 : 0);
    };
    const handleEnded = () => {
      setPlaying(false);
      setProgress(0);
      setCurrentMs(0);
    };

    audio.addEventListener("timeupdate", handleTimeUpdate);
    audio.addEventListener("ended", handleEnded);
    return () => {
      audio.removeEventListener("timeupdate", handleTimeUpdate);
      audio.removeEventListener("ended", handleEnded);
    };
  }, []);

  const toggle = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      await audio.play();
      setPlaying(true);
    }
  };

  const displayMs = playing ? currentMs : durationMs;

  return (
    <div className="flex items-center gap-3 rounded-[20px] border border-slate-700 bg-slate-900/80 px-4 py-3">
      <audio ref={audioRef} src={src} preload="metadata" />
      <button
        type="button"
        onClick={() => void toggle()}
        aria-label={playing ? "Pause voice message" : "Play voice message"}
        className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-pink-500 text-white shadow transition hover:opacity-90"
      >
        {playing ? (
          <span className="text-sm">⏸</span>
        ) : (
          <span className="text-sm">▶</span>
        )}
      </button>

      <div className="flex flex-1 flex-col gap-1">
        <div className="relative h-1.5 overflow-hidden rounded-full bg-slate-700">
          <div
            className="absolute left-0 top-0 h-full rounded-full bg-gradient-to-r from-indigo-500 to-pink-500 transition-all"
            style={{ width: `${progress}%` }}
          />
        </div>
        <span className="text-xs text-slate-400">{formatDuration(displayMs)}</span>
      </div>

      <span className="text-base">🎤</span>
    </div>
  );
}

