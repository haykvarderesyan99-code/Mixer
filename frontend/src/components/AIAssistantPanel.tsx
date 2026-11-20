import { useState, useRef, useEffect } from "react";
import { useAuth } from "../lib/auth-context";

export type AIHistory = { prompt: string; result: string; mode: string };

type AIMode = "chat" | "caption" | "rewrite" | "summarize";

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
};

type AIAssistantPanelProps = {
  onGenerate?: (prompt: string, style: string, model: string) => void;
  history?: AIHistory[];
};

const API_BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:4002";

async function requestAIServer(params: {
  messages?: Array<{ role: string; content: string }>;
  prompt?: string;
  mode: AIMode;
  tone?: string;
}, accessToken: string): Promise<string> {
  const response = await fetch(`${API_BASE_URL}/ai/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(params),
  });

  if (!response.ok) {
    const error = (await response.json()) as { message?: string };
    throw new Error(error.message || `AI request failed (${response.status}).`);
  }

  const data = (await response.json()) as { content?: string; message?: string };
  if (typeof data.content !== "string" || !data.content.trim()) {
    throw new Error("The AI service returned an empty response.");
  }
  return data.content;
}

const MODES: Array<{ id: AIMode; label: string; icon: string }> = [
  { id: "chat", label: "Chat", icon: "💬" },
  { id: "caption", label: "Caption", icon: "✍️" },
  { id: "rewrite", label: "Rewrite", icon: "🔄" },
  { id: "summarize", label: "Summarize", icon: "📋" },
];

export default function AIAssistantPanel({ onGenerate, history }: AIAssistantPanelProps) {
  const { session } = useAuth();
  const [mode, setMode] = useState<AIMode>("chat");
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [tone, setTone] = useState("professional");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const handleSend = async () => {
    const text = input.trim();
    if (!text || loading) return;

    setError(null);
    const userMsg: Message = {
      id: `msg-${Date.now()}`,
      role: "user",
      content: mode === "rewrite" ? `Rewrite in a ${tone} tone: ${text}` : text,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setLoading(true);

    try {
      if (!session?.access_token) {
        throw new Error("Sign in to use the AI assistant.");
      }

      const historyPayload = [...messages, userMsg].slice(-20).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const reply = await requestAIServer({
        messages: historyPayload,
        prompt: userMsg.content,
        mode,
        tone,
      }, session.access_token);

      setMessages((prev) => [
        ...prev,
        {
          id: `msg-${Date.now()}-ai`,
          role: "assistant",
          content: reply,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);

      // Call optional parent handler to post to feed / workspace
      if (onGenerate) {
        onGenerate(text, mode.toUpperCase(), "DeepSeek");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI request failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <p className="text-sm uppercase tracking-[0.3em] text-pink-400">DeepSeek Studio</p>
          <h2 className="mt-1 text-xl font-semibold text-white">Mixer AI Assistant</h2>
        </div>
        <span className="rounded-full bg-indigo-500/10 border border-indigo-400/30 px-3 py-1 text-xs text-indigo-300">
          Server-Secured
        </span>
      </div>

      {/* Mode selector */}
      <div className="flex flex-wrap gap-2 mb-3">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setMode(m.id)}
            className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
              mode === m.id
                ? "bg-gradient-to-r from-indigo-500 to-pink-500 text-white shadow-md"
                : "border border-slate-700 bg-slate-900/60 text-slate-300 hover:border-pink-400"
            }`}
          >
            <span>{m.icon}</span>
            <span>{m.label}</span>
          </button>
        ))}
      </div>

      {/* Tone selector for rewrite mode */}
      {mode === "rewrite" && (
        <div className="flex flex-wrap gap-1.5 mb-3">
          {["professional", "casual", "funny", "inspirational", "formal"].map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTone(t)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                tone === t
                  ? "bg-pink-500/20 border border-pink-400/50 text-pink-200"
                  : "border border-slate-700 bg-slate-900/40 text-slate-400 hover:text-slate-200"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      )}

      {/* Chat messages */}
      <div className="flex max-h-60 min-h-[140px] flex-col gap-2.5 overflow-y-auto rounded-2xl border border-slate-800 bg-slate-950/60 p-3 mb-3">
        {messages.length === 0 ? (
          <div className="m-auto text-center p-4">
            <p className="text-sm font-medium text-slate-400">
              {mode === "chat"
                ? "Ask Mixer AI for help with ideas or work."
                : mode === "caption"
                ? "Enter your post idea and generate engaging captions."
                : mode === "rewrite"
                ? "Paste any draft to rephrase in your chosen tone."
                : "Paste notes or articles to summarize."}
            </p>
            {history && history.length > 0 && (
              <p className="mt-2 text-xs text-slate-500">
                {history.length} previous generation{history.length > 1 ? "s" : ""} saved in workspace.
              </p>
            )}
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[85%] rounded-[20px] px-4 py-2.5 text-sm ${
                  m.role === "user"
                    ? "bg-gradient-to-r from-indigo-500/90 to-pink-500/90 text-white shadow-sm"
                    : "border border-slate-800 bg-slate-900/90 text-slate-200"
                }`}
              >
                <p className="whitespace-pre-wrap text-xs sm:text-sm">{m.content}</p>
                <p className="mt-1 text-right text-[10px] opacity-40">{m.timestamp}</p>
              </div>
            </div>
          ))
        )}
        {loading && (
          <div className="flex justify-start">
            <div className="rounded-[20px] border border-slate-800 bg-slate-900 px-4 py-3">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 animate-bounce rounded-full bg-indigo-400" style={{ animationDelay: "0ms" }} />
                <span className="h-2 w-2 animate-bounce rounded-full bg-pink-400" style={{ animationDelay: "150ms" }} />
                <span className="h-2 w-2 animate-bounce rounded-full bg-indigo-400" style={{ animationDelay: "300ms" }} />
              </span>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {error && (
        <p role="alert" className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </p>
      )}

      {/* Input */}
      <div className="flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void handleSend();
            }
          }}
          placeholder={
            mode === "caption"
              ? "Describe your post topic..."
              : mode === "rewrite"
              ? "Paste draft to rewrite..."
              : mode === "summarize"
              ? "Paste content to summarize..."
              : "Ask Mixer AI..."
          }
          disabled={loading}
          className="flex-1 rounded-2xl border border-slate-700 bg-slate-900/70 px-4 py-2.5 text-sm text-white outline-none transition focus:border-indigo-400 disabled:opacity-60"
        />
        <button
          type="button"
          onClick={() => void handleSend()}
          disabled={loading || !input.trim()}
          className="rounded-2xl bg-gradient-to-r from-indigo-500 to-pink-500 px-5 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? "..." : "Ask"}
        </button>
      </div>
    </div>
  );
}
