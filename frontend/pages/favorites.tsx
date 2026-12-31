import PostCard from "../src/components/PostCard";
import { useCallback, useEffect, useRef, useState } from "react";
import { getPostComments, getPostLikes, getSavedPosts, togglePostLike, unsavePost, type ApiComment, type SavedPost } from "../src/api";
import { useAuth } from "../src/lib/auth-context";

function formatDate(value?: string): string {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString();
}

export default function FavoritesPage() {
  const { legacyUserId } = useAuth();
  const [posts, setPosts] = useState<SavedPost[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Record<number, boolean>>({});
  const [pendingLike, setPendingLike] = useState<Record<number, boolean>>({});
  // Real per-post engagement from the existing endpoints. A missing entry means
  // "not loaded yet" (rendered as unknown), never a fabricated zero.
  const [likeCounts, setLikeCounts] = useState<Record<number, number>>({});
  const [commentsByPost, setCommentsByPost] = useState<Record<number, ApiComment[]>>({});
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  // Fetch engagement for a page of saved posts. Each endpoint enforces viewer
  // access server-side; a post the viewer can no longer see returns 404 and is
  // simply left unloaded here.
  const loadEngagement = useCallback(async (ids: number[]) => {
    await Promise.all(ids.map(async (id) => {
      try {
        const [likes, comments] = await Promise.all([getPostLikes(id), getPostComments(id)]);
        if (!alive.current) return;
        setLikeCounts((prev) => ({ ...prev, [id]: likes.length }));
        setCommentsByPost((prev) => ({ ...prev, [id]: comments }));
      } catch {
        // Leave this post's counts unknown rather than showing a fake value.
      }
    }));
  }, []);

  const load = useCallback(async (offset: number, append: boolean) => {
    if (legacyUserId === null) return;
    if (!append) setLoading(true);
    setError(null);
    try {
      const page = await getSavedPosts(20, offset);
      if (!alive.current) return;
      setPosts((prev) => (append ? [...prev, ...page.posts] : page.posts));
      setTotal(page.total);
      void loadEngagement(page.posts.map((p) => p.id));
    } catch {
      if (alive.current) setError("Could not load saved posts.");
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [legacyUserId, loadEngagement]);

  useEffect(() => {
    if (legacyUserId === null) return;
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) void load(0, false);
    })();
    return () => { cancelled = true; };
  }, [legacyUserId, load]);

  const handleToggleLike = async (id: string) => {
    const postId = Number(id);
    if (!Number.isInteger(postId) || pendingLike[postId]) return;
    setError(null);
    setPendingLike((prev) => ({ ...prev, [postId]: true }));
    try {
      const { reactionStatus } = await togglePostLike(postId);
      if (!alive.current) return;
      setLikeCounts((prev) => ({
        ...prev,
        [postId]: Math.max(0, (prev[postId] ?? 0) + (reactionStatus ? 1 : -1)),
      }));
    } catch {
      if (alive.current) setError("Could not update the like. Please try again.");
    } finally {
      if (alive.current) setPendingLike((prev) => ({ ...prev, [postId]: false }));
    }
  };

  const handleUnsave = async (id: string) => {
    const postId = Number(id);
    if (pending[postId]) return;
    setError(null);
    setPending((prev) => ({ ...prev, [postId]: true }));
    try {
      await unsavePost(postId);
      if (!alive.current) return;
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      setTotal((prev) => Math.max(0, prev - 1));
    } catch {
      if (alive.current) setError("Could not remove the saved post. Please try again.");
    } finally {
      if (alive.current) setPending((prev) => ({ ...prev, [postId]: false }));
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20">
        <div>
          <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Saved feed</p>
          <h1 className="mt-2 text-3xl font-semibold text-white">Your saved posts</h1>
          <p className="mt-3 text-sm text-slate-400">Posts you have saved, persisted to your account.</p>
        </div>
      </section>

      {legacyUserId === null && (
        <div className="rounded-[24px] border border-slate-800 bg-slate-900/70 p-6 text-sm text-slate-400">
          Sign in to see your saved posts.
        </div>
      )}

      {legacyUserId !== null && loading && posts.length === 0 && (
        <div className="rounded-[24px] border border-slate-800 bg-slate-900/70 p-6 text-sm text-slate-400">Loading saved posts…</div>
      )}

      {error && (
        <div role="alert" className="rounded-[24px] border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-300">
          {error}
          <button type="button" onClick={() => void load(0, false)} className="ml-3 underline">Retry</button>
        </div>
      )}

      {legacyUserId !== null && !loading && !error && posts.length === 0 && (
        <div className="rounded-[24px] border border-slate-800 bg-slate-900/70 p-6 text-sm text-slate-400">
          No saved posts yet. Save posts from your feed to see them here.
        </div>
      )}

      <div className="space-y-5">
        {posts.map((post) => (
          <PostCard
            key={post.id}
            id={String(post.id)}
            author={post.author?.username ?? "Mixer user"}
            handle={`@${post.author?.username ?? "user"}`}
            avatar={post.author?.avatar ?? undefined}
            content={[post.title, post.description].filter(Boolean).join(" — ")}
            timestamp={formatDate(post.savedAt ?? post.createdAt)}
            likes={likeCounts[post.id]}
            comments={(commentsByPost[post.id] ?? []).map((c) => ({
              id: String(c.id),
              user: c.user?.username ?? "Unknown",
              text: c.text ?? "",
            }))}
            saved
            onLike={(id) => void handleToggleLike(id)}
            onSave={(id) => void handleUnsave(id)}
          />
        ))}
      </div>

      {posts.length < total && (
        <button
          type="button"
          onClick={() => void load(posts.length, true)}
          className="w-full rounded-full border border-slate-700 px-4 py-3 text-sm font-semibold text-slate-200"
        >
          Load more saved posts
        </button>
      )}
    </div>
  );
}
