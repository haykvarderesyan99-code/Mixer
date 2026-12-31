import { useCallback, useEffect, useState } from "react";
import FeatureTile from "../src/components/FeatureTile";
import TutorialCard from "../src/components/TutorialCard";
import {
  getAcademyProgress,
  completeAcademyLesson,
  type AcademyProgress,
} from "../src/api";
import { useAuth } from "../src/lib/auth-context";

const tutorials = [
  {
    id: "intro",
    title: "Build your first community",
    description: "Launch a premium space, invite members, and configure AI-powered creator tools.",
    badge: "Beginner",
  },
  {
    id: "caption",
    title: "AI caption mastery",
    description: "Write professional, friendly, or storytelling captions using smart prompts.",
    badge: "Creator",
  },
  {
    id: "profile",
    title: "Design a polished profile",
    description: "Customize frames, glow effects, and premium presence for your Mixer identity.",
    badge: "Intermediate",
  },
];

const features = [
  { title: "AI Guides", description: "Learn how to generate posts, bios, and captions instantly.", accent: "from-indigo-500 to-pink-500" },
  { title: "Community Tips", description: "Drive engagement with events, reels, and interactive stories.", accent: "from-sky-500 to-violet-500" },
  { title: "Profile Craft", description: "Manage your presence with privacy, security, and style settings.", accent: "from-emerald-500 to-cyan-500" },
];

type LoadResult =
  | { key: string; status: "ready"; progressMap: Record<string, AcademyProgress> }
  | { key: string; status: "error"; message: string };

export default function AcademyPage() {
  const { user, session, loading: authLoading, configured } = useAuth();
  const accessToken = session?.access_token ?? null;
  const userId = user?.id ?? null;
  const signedIn = configured && !authLoading && userId !== null && accessToken !== null;
  const [attempt, setAttempt] = useState(0);
  // The request key combines identity and retry attempt. A result is only shown
  // when its key matches the current key, so stale responses from a previous
  // user or attempt can never leak into the view.
  const requestKey = signedIn ? `${userId}|${attempt}` : null;
  const [result, setResult] = useState<LoadResult | null>(null);
  const [completeError, setCompleteError] = useState<string | null>(null);

  useEffect(() => {
    if (requestKey === null) return;
    let active = true;
    getAcademyProgress()
      .then((page) => {
        if (!active) return;
        setResult({
          key: requestKey,
          status: "ready",
          progressMap: Object.fromEntries((page.progress ?? []).map((p) => [p.lessonId, p])),
        });
      })
      .catch((err) => {
        if (!active) return;
        console.error("Academy progress load failed", err);
        setResult({ key: requestKey, status: "error", message: "Could not load learning progress." });
      });
    return () => { active = false; };
  }, [requestKey]);

  const current = result !== null && result.key === requestKey ? result : null;
  const notAuthenticated = configured && !authLoading && !signedIn;
  const loading = authLoading || (signedIn && current === null);
  const loadError = current?.status === "error" ? current.message : null;
  const progressMap = current?.status === "ready" ? current.progressMap : {};

  const progressFor = (lessonId: string): AcademyProgress | undefined => progressMap[lessonId];

  const retryLoad = useCallback(() => {
    setCompleteError(null);
    setAttempt((n) => n + 1);
  }, []);

  // "Start learning" jumps to the lesson list instead of being a dead control.
  const startLearning = useCallback(() => {
    document.getElementById("academy-lessons")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const handleComplete = useCallback(async (lessonId: string) => {
    setCompleteError(null);
    try {
      await completeAcademyLesson(lessonId);
      const now = new Date().toISOString();
      setResult((prev) => {
        if (!prev || prev.status !== "ready") return prev;
        const existing = prev.progressMap[lessonId] ?? { lessonId, progress: 0, completed: false };
        return {
          ...prev,
          progressMap: { ...prev.progressMap, [lessonId]: { ...existing, progress: 100, completed: true, completedAt: now } },
        };
      });
    } catch (err) {
      console.error("Academy complete failed", err);
      setCompleteError("Could not save lesson completion. Please try again.");
    }
  }, []);

  if (notAuthenticated) {
    return (
      <div className="space-y-6">
        <section className="rounded-[28px] border border-white/10 bg-slate-900/70 p-6 shadow-2xl shadow-black/20">
          <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Mixer Academy</p>
          <h1 className="mt-2 text-3xl font-semibold text-white">Sign in to track your progress</h1>
          <p className="mt-3 text-sm text-slate-400">Lesson progress is saved to your account. Sign in to start and complete lessons.</p>
        </section>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <section className="rounded-[28px] border border-white/10 bg-slate-900/70 p-6 shadow-2xl shadow-black/20">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Mixer Academy</p>
              <h1 className="mt-2 text-3xl font-semibold text-white">Learn the platform, launch creativity</h1>
              <p className="mt-3 max-w-2xl text-sm text-slate-400 sm:text-base">Interactive tutorials, AI guides, and creator strategies to help you master Mixer with confidence.</p>
            </div>
          </div>
        </section>
        <section role="status" className="rounded-[28px] border border-white/10 bg-slate-950/80 p-6 text-sm text-slate-400 shadow-2xl shadow-black/20">
          Loading your learning progress…
        </section>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="space-y-6">
        <section role="alert" className="rounded-[28px] border border-rose-500/40 bg-rose-500/10 p-6 shadow-2xl shadow-black/20">
          <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Mixer Academy</p>
          <h1 className="mt-2 text-3xl font-semibold text-white">Learn the platform</h1>
          <p className="mt-3 text-sm text-rose-300">{loadError}</p>
          <button type="button" onClick={retryLoad} className="mt-4 rounded-full border border-rose-300/40 px-4 py-2 text-sm font-semibold text-rose-100">
            Retry
          </button>
        </section>
      </div>
    );
  }

  const completedCount = tutorials.filter((tutorial) => progressMap[tutorial.id]?.completed).length;
  const nextLesson = tutorials.find((tutorial) => !progressMap[tutorial.id]?.completed) ?? null;
  const completionPercent = Math.round((completedCount / tutorials.length) * 100);

  return (
    <div className="space-y-6">
      <section className="rounded-[28px] border border-white/10 bg-slate-900/70 p-6 shadow-2xl shadow-black/20">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Mixer Academy</p>
            <h1 className="mt-2 text-3xl font-semibold text-white">Learn the platform, launch creativity</h1>
            <p className="mt-3 max-w-2xl text-sm text-slate-400 sm:text-base">Interactive tutorials, AI guides, and creator strategies to help you master Mixer with confidence.</p>
          </div>
          <button type="button" onClick={startLearning} className="rounded-full bg-gradient-to-r from-indigo-500 to-pink-500 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/20 transition hover:opacity-95">
            Start learning
          </button>
        </div>
      </section>

      <section id="academy-lessons" className="scroll-mt-24 grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="space-y-6">
          {completeError ? (
            <p role="alert" className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">{completeError}</p>
          ) : null}
          {tutorials.map((tutorial) => {
            const p = progressFor(tutorial.id);
            return (
              <TutorialCard
                key={tutorial.id}
                id={tutorial.id}
                title={tutorial.title}
                description={tutorial.description}
                progress={p?.progress ?? 0}
                badge={p?.completed ? "Complete" : tutorial.badge}
                onComplete={() => handleComplete(tutorial.id)}
                completed={p?.completed ?? false}
              />
            );
          })}
        </div>

        <div className="grid gap-4">
          {features.map((feature) => (
            <FeatureTile key={feature.title} {...feature} />
          ))}
        </div>
      </section>

      <section className="rounded-[28px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Your progress</p>
            <h2 className="mt-2 text-2xl font-semibold text-white">{completedCount} of {tutorials.length} lessons complete</h2>
          </div>
          <span className="rounded-full bg-slate-900/80 px-3 py-1 text-xs uppercase tracking-[0.3em] text-slate-400">
            {completedCount === tutorials.length ? "All done" : "In progress"}
          </span>
        </div>

        <div className="mt-5 h-2 overflow-hidden rounded-full bg-slate-900">
          <div className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-pink-500" style={{ width: `${completionPercent}%` }} />
        </div>
        <p className="mt-4 text-sm text-slate-400">
          {completedCount === tutorials.length
            ? "You have completed every available lesson."
            : nextLesson
       ? `Next lesson: ${nextLesson.title}.`
              : "Complete a lesson to track your progress."}
        </p>
      </section>
    </div>
  );
}
