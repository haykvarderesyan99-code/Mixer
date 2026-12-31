import { useCallback, useState } from "react";
import AIAssistantPanel, { type AIMode } from "../src/components/AIAssistantPanel";
import { useAuth } from "../src/lib/auth-context";

const tools: Array<{ id: AIMode; title: string; description: string; mode: string }> = [
  { id: "caption", title: "Post Generator", description: "Create content for stories, captions, and community updates.", mode: "Caption" },
  { id: "rewrite", title: "Caption Booster", description: "Rewrite your text in a professional, friendly, or creative tone.", mode: "Rewrite" },
  { id: "summarize", title: "Summarizer", description: "Turn notes and threads into clear, actionable summaries.", mode: "Summarize" },
];

export default function BotsPage() {
  const { configured, loading, user, session } = useAuth();
  const [requestedMode, setRequestedMode] = useState<AIMode>("chat");
  const openTool = useCallback((toolMode: AIMode) => {
    setRequestedMode(toolMode);
    document.getElementById("mixer-ai-studio")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  return (
    <div className="space-y-6">
      <section className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20">
        <div>
          <p className="text-sm uppercase tracking-[0.3em] text-pink-400">AI Lab</p>
          <h1 className="mt-2 text-3xl font-semibold text-white">Create with smart assistants</h1>
          <p className="mt-3 text-sm text-slate-400">Use the server-secured Mixer AI gateway for captions, rewrites, summaries, and saved conversations.</p>
        </div>

        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {tools.map((tool) => (
            <div key={tool.title} className="rounded-[24px] border border-slate-800 bg-slate-900/80 p-5">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm uppercase tracking-[0.3em] text-slate-400">{tool.mode}</p>
                <span className="rounded-full bg-slate-800/80 px-3 py-1 text-xs text-slate-300">AI</span>
              </div>
              <h2 className="mt-4 text-xl font-semibold text-white">{tool.title}</h2>
              <p className="mt-3 text-sm text-slate-400">{tool.description}</p>
              <button
                type="button"
                onClick={() => openTool(tool.id)}
                className="mt-5 inline-flex rounded-full bg-gradient-to-r from-indigo-500 to-pink-500 px-4 py-3 text-sm font-semibold text-white"
              >
                Open tool
              </button>
            </div>
          ))}
        </div>
      </section>

      {!configured ? (
        <section className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 text-sm text-slate-400">
          Supabase authentication is not configured. Configure the frontend environment to enable Mixer AI.
        </section>
      ) : loading ? (
        <section className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 text-sm text-slate-400" role="status">
          Checking your session…
        </section>
      ) : !user || !session?.access_token ? (
        <section className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 text-sm text-slate-400">
          Sign in to use the authenticated Mixer AI gateway.
        </section>
      ) : (
        <div id="mixer-ai-studio" className="scroll-mt-24">
          <AIAssistantPanel initialMode={requestedMode} />
        </div>
      )}
    </div>
  );
}
