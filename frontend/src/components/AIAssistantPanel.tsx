import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../lib/auth-context";
import { API_BASE_URL } from "../api";

export type AIHistory = { prompt: string; result: string; mode: string };
export type AIMode = "chat" | "caption" | "rewrite" | "summarize";
type Message = { id: string; role: "user" | "assistant"; content: string; timestamp: string; model?: string; provider?: string; tokens?: number };
type ProviderModel = { id: string; provider: string; configured: boolean; availability: string; contextWindow: number };
type ProviderInfo = {
  provider: string;
  label: string;
  configured: boolean;
  status: string;
  models: ProviderModel[];
  envKey?: string;
  remediation?: string | null;
  activation?: { envKey: string; envFile: string; restartRequired: boolean; optionalEnvKeys?: string[] };
};
type Conversation = { id: number; title: string | null; mode: AIMode; model: string | null; provider: string | null };
type AIAssistantPanelProps = { onGenerate?: (prompt: string, style: string, model: string) => void; history?: AIHistory[]; initialMode?: AIMode };

function usageTotal(usage: unknown): number | null {
  if (!usage || typeof usage !== "object") return null;
  const u = usage as Record<string, unknown>;
  if (typeof u.total_tokens === "number") return u.total_tokens;
  if (typeof u.totalTokenCount === "number") return u.totalTokenCount;
  const input = u.prompt_tokens ?? u.input_tokens ?? u.promptTokenCount;
  const output = u.completion_tokens ?? u.output_tokens ?? u.candidatesTokenCount;
  if (typeof input === "number" && typeof output === "number") return input + output;
  return null;
}

const PROVIDER_CHECK_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const providerCheckCache = { data: null as ProviderInfo[] | null, timestamp: 0 };

const MODES: Array<{ id: AIMode; label: string }> = [
  { id: "chat", label: "Chat" },
  { id: "caption", label: "Caption" },
  { id: "rewrite", label: "Rewrite" },
  { id: "summarize", label: "Summarize" },
];

function nowTime() {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export default function AIAssistantPanel({ onGenerate, history, initialMode }: AIAssistantPanelProps) {
  const { session } = useAuth();
  const [mode, setMode] = useState<AIMode>("chat");
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [tone, setTone] = useState("professional");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [providersLoading, setProvidersLoading] = useState(false);
  const [providersError, setProvidersError] = useState<string | null>(null);
  const [provider, setProvider] = useState<string>(""); // "" = automatic backend selection
  const [model, setModel] = useState<string>("");
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [fallbackInfo, setFallbackInfo] = useState<{ originalProvider: string; originalModel: string | undefined; actualProvider: string; actualModel: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const hasChosenRef = useRef(false);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Adjust the active mode during render when the AI Lab requests another tool
  // (React's documented "adjust state when a prop changes" pattern; avoids an effect).
  const [lastRequestedMode, setLastRequestedMode] = useState<AIMode | undefined>(initialMode);
  if (initialMode !== undefined && initialMode !== lastRequestedMode) {
    setLastRequestedMode(initialMode);
    setMode(initialMode);
  }

  const loadModels = useCallback(async (token: string, force = false) => {
    // Use cached provider check result if fresh and not forced.
    if (!force && providerCheckCache.data && Date.now() - providerCheckCache.timestamp < PROVIDER_CHECK_CACHE_TTL_MS) {
      setProviders(providerCheckCache.data);
      setProvidersLoading(false);
      setProvidersError(null);
      if (!hasChosenRef.current) {
        const firstAvailable = providerCheckCache.data.flatMap((p) => p.models).find((m) => m.availability === "available");
        if (firstAvailable) {
          setProvider(firstAvailable.provider);
          setModel(firstAvailable.id);
        }
      }
      return;
    }
    setProvidersLoading(true);
    setProvidersError(null);
    try {
      const response = await fetch(`${API_BASE_URL}/ai/models/check`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (response.status === 429) {
        throw new Error("Provider availability check is rate limited. Please try again shortly.");
      }
      if (!response.ok) throw new Error(`Provider availability check failed (${response.status}).`);
      const data = (await response.json()) as { providers?: ProviderInfo[] };
      const list = data.providers ?? [];
      setProviders(list);
      providerCheckCache.data = list;
      providerCheckCache.timestamp = Date.now();
      if (!hasChosenRef.current) {
        const firstAvailable = list.flatMap((p) => p.models).find((m) => m.availability === "available");
        if (firstAvailable) {
          setProvider(firstAvailable.provider);
          setModel(firstAvailable.id);
        }
      }
    } catch (loadError) {
      setProvidersError(loadError instanceof Error ? loadError.message : "Provider availability could not be checked.");
      setProviders([]);
    } finally {
      setProvidersLoading(false);
    }
  }, []);

  const loadConversations = useCallback(async (token: string) => {
    try {
      const response = await fetch(`${API_BASE_URL}/ai/conversations`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) return;
      const data = (await response.json()) as { conversations?: Conversation[] };
      setConversations(data.conversations ?? []);
    } catch {
      // Conversation history is non-critical; the panel remains usable.
    }
  }, []);

  useEffect(() => {
    if (!session?.access_token) return;
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) {
        await Promise.all([loadModels(session.access_token), loadConversations(session.access_token)]);
      }
    })();
    return () => { cancelled = true; };
  }, [session?.access_token, loadModels, loadConversations]);

  // Providers with at least one verified-available model, grouped for the
  // provider selector; the model selector is filtered by the selected provider.
  const availableProviders = providers
    .map((p) => ({ provider: p.provider, label: p.label, models: p.models.filter((m) => m.availability === "available") }))
    .filter((p) => p.models.length > 0);
  const selectedProviderModels = provider ? (availableProviders.find((p) => p.provider === provider)?.models ?? []) : [];

  const loadConversation = useCallback(async (id: number) => {
    if (!session?.access_token) return;
    setLoadingConversation(true);
    setError(null);
    try {
      const response = await fetch(`${API_BASE_URL}/ai/conversations/${id}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!response.ok) throw new Error("Could not load this conversation.");
      const data = (await response.json()) as {
        conversation: Conversation;
        messages: Array<{ id: number; role: "user" | "assistant"; content: string; createdAt: string; tokenCount?: number | null }>;
      };
      setConversationId(id);
      setMode(data.conversation.mode);
      setMessages(data.messages.map((message) => ({
        id: String(message.id),
        role: message.role,
        content: message.content,
        timestamp: new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        tokens: typeof message.tokenCount === "number" ? message.tokenCount : undefined,
      })));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load conversation.");
    } finally {
      setLoadingConversation(false);
    }
  }, [session?.access_token]);

  const deleteConversation = useCallback(async (id: number) => {
    if (!session?.access_token) return;
    setError(null);
    try {
      const response = await fetch(`${API_BASE_URL}/ai/conversations/${id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!response.ok) throw new Error("Could not delete this conversation.");
      setConversations((list) => list.filter((item) => item.id !== id));
      setConversationId((current) => {
        if (current !== id) return current;
        setMessages([]);
        return null;
      });
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Could not delete conversation.");
    }
  }, [session?.access_token]);

  const send = async (overrideMessages?: Message[]) => {
    const userText = input.trim();
    if (overrideMessages === undefined && (!userText || loading)) return;
    const base = overrideMessages ?? messages;
    const userMsg: Message | null = overrideMessages
      ? null
      : { id: `msg-${Date.now()}`, role: "user", content: mode === "rewrite" ? `Rewrite in a ${tone} tone: ${userText}` : userText, timestamp: nowTime() };
    const next = userMsg ? [...base, userMsg] : base;
    const assistantId = `msg-${Date.now()}-ai`;
    setMessages([...next, { id: assistantId, role: "assistant", content: "", timestamp: nowTime() }]);
    if (userMsg) setInput("");
    if (!session?.access_token) {
      setError("Sign in to use the AI assistant.");
      return;
    }
    setError(null);
    setLoading(true);
    setFallbackInfo(null);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      let activeConversationId = conversationId;
      if (provider && !model) {
        throw new Error("Select a model for the selected provider.");
      }
      if (!activeConversationId) {
        const created = await fetch(`${API_BASE_URL}/ai/conversations`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
          body: JSON.stringify({
            mode,
            title: userMsg?.content.slice(0, 60) ?? "New conversation",
            ...(provider ? { provider, model } : {}),
          }),
          signal: controller.signal,
        });
        if (!created.ok) throw new Error("Could not create a saved AI conversation.");
        const data = (await created.json()) as { conversation: Conversation };
        activeConversationId = data.conversation.id;
        setConversationId(activeConversationId);
      }
      const payload: Record<string, unknown> = {
        conversationId: activeConversationId,
        messages: next.slice(-20).map((m) => ({ role: m.role, content: m.content })),
        prompt: userMsg ? userMsg.content : (next.at(-1)?.content ?? ""),
        mode,
        tone,
      };
      if (provider) {
        // Provider and model are a validated pair on the backend; automatic mode
        // (provider === "") omits both and reports the engine actually used.
        payload.provider = provider;
        payload.model = model;
      }
      const response = await fetch(`${API_BASE_URL}/ai/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message || `AI request failed (${response.status}).`);
      }
      if (!response.body) throw new Error("The AI service did not return a streaming response.");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let fullResponse = "";
      let source = "AI";
      let responseModel: string | undefined;
      let responseUsage: number | null = null;
      let completed = false;
      const processEvent = (event: string) => {
        const dataLine = event.split(/\r?\n/).find((line) => line.startsWith("data:"));
        if (!dataLine) return;
        const eventData = JSON.parse(dataLine.slice(5).trim()) as { delta?: string; error?: string; done?: boolean; source?: string; model?: string; usage?: unknown; fallback?: { used: boolean; originalProvider: string; originalModel?: string; actualProvider: string; actualModel: string } };
        if (eventData.error) throw new Error(eventData.error);
        if (eventData.delta) {
          fullResponse += eventData.delta;
          setMessages((current) => current.map((message) => message.id === assistantId
            ? { ...message, content: fullResponse }
            : message));
        }
        if (eventData.done) {
          completed = true;
          source = eventData.source ?? source;
          responseModel = eventData.model;
          responseUsage = usageTotal(eventData.usage);
          if (eventData.fallback?.used) {
            setFallbackInfo({
              originalProvider: eventData.fallback.originalProvider,
              originalModel: eventData.fallback.originalModel,
              actualProvider: eventData.fallback.actualProvider,
              actualModel: eventData.fallback.actualModel,
            });
          }
        }
      };
      for (;;) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const events = buffer.split(/\r?\n\r?\n/);
        buffer = events.pop() ?? "";
        events.forEach(processEvent);
        if (done) break;
      }
      if (buffer.trim()) processEvent(buffer);
      if (!completed || !fullResponse.trim()) throw new Error("The AI service returned an incomplete response.");
      setMessages((current) => current.map((message) => message.id === assistantId
        ? {
            ...message,
            content: fullResponse,
            model: responseModel ?? source,
            provider: source,
            tokens: responseUsage ?? undefined,
          }
        : message));
      await loadConversations(session.access_token);
      if (onGenerate) onGenerate(next.at(-1)?.content ?? "", mode.toUpperCase(), source);
    } catch (err) {
      setMessages((current) => current.filter((message) => message.id !== assistantId || message.content.length > 0));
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

      {providersLoading && (
        <p role="status" className="mb-3 rounded-2xl border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
          Checking configured providers and model access…
        </p>
      )}
      {providersError && (
        <p role="alert" className="mb-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {providersError}
        </p>
      )}
      {!providersLoading && !providersError && availableProviders.length === 0 && (
        <p role="status" className="mb-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          No configured provider has verified access to a registered model yet. Unverified providers are not selectable.
        </p>
      )}
      {!providersLoading && providers.length > 0 && (
        <ul aria-label="Provider availability" className="mb-3 flex flex-wrap gap-2">
          {providers.map((provider) => (
            <li
              key={provider.provider}
              title={provider.remediation ?? undefined}
              className={`rounded-full border px-3 py-1 text-[11px] ${provider.remediation ? "border-amber-500/40 text-amber-200" : "border-slate-700 text-slate-300"}`}
            >
              {provider.label}: {provider.status.replaceAll("_", " ")}
            </li>
          ))}
        </ul>
      )}
      {!providersLoading && !providersError && providers.some((p) => p.remediation) && (
        <div className="mb-3 rounded-2xl border border-slate-700 bg-slate-900/60 px-3 py-2">
          <p className="mb-1 text-[11px] font-semibold text-slate-300">How to activate a provider</p>
          <ul className="space-y-1">
            {providers.filter((p) => p.remediation).map((p) => (
              <li key={`remediation-${p.provider}`} className="text-[11px] text-slate-400">
          <span className="font-medium text-slate-300">{p.label}:</span> {p.remediation}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[10px] text-slate-500">
            Credentials stay on the backend; adding one to backend/.env and restarting activates that provider without code changes.
          </p>
        </div>
      )}
      {session?.access_token && (
        <button
          type="button"
          disabled={providersLoading}
          onClick={() => void loadModels(session.access_token, true)}
          className="mb-3 rounded-xl border border-slate-700 px-3 py-1.5 text-[11px] text-slate-300 disabled:opacity-50"
        >
          Re-check providers
        </button>
      )}

      <div className="mb-3 flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="ai-conversation-select">Saved conversation</label>
        <select id="ai-conversation-select" value={conversationId ?? ""} disabled={loading || loadingConversation}
          onChange={(event) => {
            const id = Number(event.target.value);
            if (!id) { setConversationId(null); setMessages([]); return; }
          void loadConversation(id);
          }}
          className="min-w-0 flex-1 rounded-xl border-slate-700 bg-slate-900/80 px-3 py-2 text-xs text-slate-200">
          <option value="">New conversation</option>
          {conversations.map((conversation) => (
            <option key={conversation.id} value={conversation.id}>{conversation.title || `Conversation ${conversation.id}`}</option>
          ))}
        </select>
        <button type="button" disabled={loading || loadingConversation} onClick={() => { setConversationId(null); setMessages([]); setError(null); }}
          className="rounded-xl border-slate-700 px-3 py-2 text-xs text-slate-300 disabled:opacity-50">New</button>
        {conversationId !== null && (
          <button type="button" disabled={loading || loadingConversation} onClick={() => void deleteConversation(conversationId)}
            className="rounded-xl border-rose-500/40 px-3 py-2 text-xs text-rose-300 disabled:opacity-50">Delete</button>
        )}
      </div>
      {loadingConversation && <p className="mb-2 text-xs text-slate-400" role="status">Loading saved conversation…</p>}

      <div className="flex flex-wrap gap-2 mb-3">
        {MODES.map((m) => (
          <button key={m.id} type="button" onClick={() => setMode(m.id)}
            className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${mode === m.id ? "bg-gradient-to-r from-indigo-500 to-pink-500 text-white shadow-md" : "border border-slate-700 bg-slate-900/60 text-slate-300 hover:border-pink-400"}`}>
            {m.label}
          </button>
        ))}
      </div>

      {availableProviders.length > 0 && (
        <div className="mb-3 space-y-2">
          <label className="block text-xs text-slate-400" htmlFor="ai-provider-select">
            Provider
            <select id="ai-provider-select" value={provider} onChange={(event) => {
              hasChosenRef.current = true;
              const nextProvider = event.target.value;
              setProvider(nextProvider);
              // A provider requires a model; default to its first verified model.
              const firstModel = nextProvider
         ? (availableProviders.find((p) => p.provider === nextProvider)?.models[0]?.id ?? "")
         : "";
              setModel(firstModel);
            }}
              className="mt-1 w-full rounded-2xl border border-slate-700 bg-slate-900/80 px-3 py-2 text-sm text-white">
              <option value="">Automatic (backend picks)</option>
              {availableProviders.map((p) => (
                <option key={p.provider} value={p.provider}>{p.label}</option>
              ))}
            </select>
          </label>
          <label className="block text-xs text-slate-400" htmlFor="ai-model-select">
            Model
            <select id="ai-model-select" value={model} disabled={!provider}
              onChange={(event) => { hasChosenRef.current = true; setModel(event.target.value); }}
              className="mt-1 w-full rounded-2xl border border-slate-700 bg-slate-900/80 px-3 py-2 text-sm text-white disabled:opacity-50">
              {provider ? (
                <>
                  <option value="">Select a model…</option>
                  {selectedProviderModels.map((m) => (
                    <option key={`${provider}::${m.id}`} value={m.id}>{m.id}</option>
                  ))}
                </>
              ) : (
                <option value="">Automatic selection</option>
              )}
            </select>
          </label>
          {provider === "" && (
            <p className="text-[11px] text-slate-500">
              Automatic mode routes to a configured eligible provider and reports the engine used in each reply.
            </p>
          )}
        </div>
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
           <span>{m.timestamp}{m.provider ? ` · ${m.provider}` : ""}{m.model ? ` · ${m.model}` : ""}{typeof m.tokens === "number" ? ` · ${m.tokens} tokens` : ""}</span>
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

      {fallbackInfo && (
        <p role="status" className="mb-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          Fallback: the {fallbackInfo.originalProvider} provider was unavailable, so the reply came from {fallbackInfo.actualProvider} instead.
        </p>
      )}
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
