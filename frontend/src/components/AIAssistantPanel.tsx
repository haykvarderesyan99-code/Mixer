import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../lib/auth-context";

export type AIHistory = { prompt: string; result: string; mode: string };
type AIMode = "chat" | "caption" | "rewrite" | "summarize";
type Message = { id: string; role: "user" | "assistant"; content: string; timestamp: string; model?: string };
type ProviderModel = { id: string; provider: string; configured: boolean; contextWindow: number };
type ProviderInfo = { provider: string; label: string; configured: boolean; models: ProviderModel[] };
type AIAssistantPanelProps = { onGenerate?: (prompt: string, style: string, model: string) => void; history?: AIHistory[] };

const API_BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:4002";

const MODES: Array<{ id: AIMode; label: string }> = [
  { id: "chat", label: "Chat" },
  { id: "caption", label: "Caption" },
  { id: "rewrite", label: "Rewrite" },
  { id: "summarize", label: "Summarize" },
];

function nowTime() {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export default function AIAssistantPanel({ onGenerate, history }: AIAssistantPanelProps) {
  const { session } = useAuth();
  const [mode, setMode] = useState<AIMode>("chat");
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [tone, setTone] = useState("professional");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [selected, setSelected] = useState<string>(""); // "provider::model"
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const loadModels = useCallback(async (token: string) => {
    try {
      const response = await fetch(`${API_BASE_URL}/ai/models`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) return;
      const data = (await response.json()) as { providers?: ProviderInfo[] };
      const list = data.providers ?? [];
      setProviders(list);
      const firstConfigured = list.find((p) => p.configured)?.models[0];
      if (firstConfigured) {
        setSelected((prev) => prev || `${firstConfigured.provider}::${firstConfigured.id}`);
      }
    } catch {
      // Provider list is non-critical; the panel still reports errors on send.
    }
  }, []);

  useEffect(() => {
    if (!session?.access_token) return;
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) await loadModels(session.access_token);
    })();
    return () => { cancelled = true; };
  }, [session?.access_token, loadModels]);

  const configuredModels = providers.flatMap((p) => p.models.filter((m) => m.configured).map((m) => ({ ...m, label: p.label })));

  const send = async (overrideMessages?: Message[]) => {
    const userText = input.trim();
    if (overrideMessages === undefined && (!userText || loading)) return;
    const base = overrideMessages ?? messages;
    const userMsg: Message | null = overrideMessages
      ? null
      : { id: `msg-${Date.now()}`, role: "user", content: mode === "rewrite" ? `Rewrite in a ${tone} tone: ${userText}` : userText, timestamp: nowTime() };
    const next = userMsg ? [...base, userMsg] : base;
    if (userMsg) {
      setMessages(next);
      setInput("");
    }
    if (!session?.access_token) {
      setError("Sign in to use the AI assistant.");
      return;
    }
    setError(null);
    setLoading(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const [provider, model] = selected ? selected.split("::") : [undefined, undefined];
      const payload: Record<string, unknown> = {
        messages: next.slice(-20).map((m) => ({ role: m.role, content: m.content })),
        prompt: userMsg ? userMsg.content : (next.at(-1)?.content ?? ""),
        mode,
        tone,
      };
      if (provider && model) { payload.provider = provider; payload.model = model; }
      const response = await fetch(`${API_BASE_URL}/ai/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message || `AI request failed (${response.status}).`);
      }
      const data = (await response.json()) as { content?: string; source?: string; model?: string };
      if (typeof data.content !== "string" || !data.content.trim()) throw new Error("The AI service returned an empty response.");
      setMessages((prev) => [
        ...prev,
        { id: `msg-${Date.now()}-ai`, role: "assistant", content: data.content!, timestamp: nowTime(), model: data.model ?? data.source },
      ]);
      if (onGenerate) onGenerate(next.at(-1)?.content ?? "", mode.toUpperCase(), data.source ?? "AI");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setError("Generation stopped.");
      } else {
        setError(err instanceof Error ? err.message : "AI request failed");
      }
    } finally {
      abortRef.current = null;
      setLoading(false);
    }
  };

  const stop = () => abortRef.current?.abort();

  const regenerate = () => {
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (!lastUser || loading) return;
    // drop the last assistant reply (if any) before regenerating
    const trimmed = messages.at(-1)?.role === "assistant" ? messages.slice(0, -1) : messages;
    setMessages(trimmed);
    void send(trimmed);
  };

  const copy = async (m: Message) => {
    try {
      await navigator.clipboard.writeText(m.content);
      setCopiedId(m.id);
      setTimeout(() => setCopiedId(null), 1200);
    } catch {
      setError("Could not copy to clipboard.");
    }
  };

  return (
    <div className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Mixer AI</p>
          <h2 className="mt-1 text-xl font-semibold text-white">AI Assistant</h2>
        </div>
        <span className="rounded-full bg-indigo-500/10 border border-indigo-400/30 px-3 py-1 text-xs text-indigo-300">Server-Secured</span>
      </div>

      {configuredModels.length === 0 && (
        <p role="status" className="mb-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          No AI provider is configured on the server. Add a provider API key (server-side env) to enable generation.
        </p>
      )}

      <div className="flex flex-wrap gap-2 mb-3">
        {MODES.map((m) => (
          <button key={m.id} type="button" onClick={() => setMode(m.id)}
            className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${mode === m.id ? "bg-gradient-to-r from-indigo-500 to-pink-500 text-white shadow-md" : "border border-slate-700 bg-slate-900/60 text-slate-300 hover:border-pink-400"}`}>
            {m.label}
          </button>
        ))}
      </div>

      {configuredModels.length > 0 && (
        <label className="mb-3 block text-xs text-slate-400" htmlFor="ai-model-select">
          Model
          <select id="ai-model-select" value={selected} onChange={(e) => setSelected(e.target.value)}
            className="mt-1 w-full rounded-2xl border border-slate-700 bg-slate-900/80 px-3 py-2 text-sm text-white">
            {configuredModels.map((m) => (
              <option key={`${m.provider}::${m.id}`} value={`${m.provider}::${m.id}`}>{m.label} — {m.id}</option>
            ))}
          </select>
        </label>
      )}

      {mode === "rewrite" && (
        <div className="flex flex-wrap gap-1.5 mb-3">
          {["professional", "casual", "funny", "inspirational", "formal"].map((t) => (
            <button key={t} type="button" onClick={() => setTone(t)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${tone === t ? "bg-pink-500/20 border border-pink-400/50 text-pink-200" : "border border-slate-700 bg-slate-900/40 text-slate-400 hover:text-slate-200"}`}>
              {t}
            </button>
          ))}
        </div>
      )}

      <div className="flex max-h-60 min-h-[140px] flex-col gap-2.5 overflow-y-auto rounded-2xl border border-slate-800 bg-slate-950/60 p-3 mb-3">
        {messages.length === 0 ? (
          <div className="m-auto text-center p-4">
            <p className="text-sm font-medium text-slate-400">
              {mode === "chat" ? "Ask Mixer AI for help with ideas or work." : mode === "caption" ? "Enter your post idea to generate captions." : mode === "rewrite" ? "Paste any draft to rephrase in your chosen tone." : "Paste notes to summarize."}
            </p>
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${m.role === "user" ? "bg-indigo-500/20 text-indigo-100" : "bg-slate-800 text-slate-100"}`}>
                <p className="whitespace-pre-wrap">{m.content}</p>
                <div className="mt-1 flex items-center gap-2 text-[10px] text-slate-400">
                  <span>{m.timestamp}{m.model ? ` · ${m.model}` : ""}</span>
                  {m.role === "assistant" && (
                    <button type="button" onClick={() => void copy(m)} className="underline">{copiedId === m.id ? "Copied" : "Copy"}</button>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      {error && (
        <p role="alert" className="mb-2 text-xs text-rose-400">
          {error}
          {messages.length > 0 && <button type="button" onClick={regenerate} className="ml-2 underline">Retry</button>}
        </p>
      )}

      <div className="flex gap-2">
        <input aria-label="Ask Mixer AI" value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }}
          placeholder={loading ? "Generating…" : "Ask Mixer AI…"} disabled={loading}
          className="flex-1 rounded-full border border-slate-700 bg-slate-900/80 px-4 py-2 text-sm text-white outline-none focus:border-indigo-400 disabled:opacity-50" />
        {loading ? (
          <button type="button" onClick={stop} className="rounded-full bg-rose-500 px-4 py-2 text-xs font-semibold text-white">Stop</button>
        ) : (
          <button type="button" disabled={!input.trim()} onClick={() => void send()} className="rounded-full bg-gradient-to-r from-indigo-500 to-pink-500 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">Send</button>
        )}
        {messages.length > 0 && !loading && (
          <button type="button" onClick={regenerate} className="rounded-full border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-300">Regenerate</button>
        )}
      </div>
      {history && history.length > 0 && (
        <p className="mt-2 text-[11px] text-slate-500">{history.length} previous generation{history.length > 1 ? "s" : ""} saved in workspace.</p>
      )}
    </div>
  );
}
