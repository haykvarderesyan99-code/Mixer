import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  addPostComment,
  createPost,
  deletePost,
  getFeed,
  getPostComments,
  getPostLikes,
  togglePostLike,
  updatePost,
  type ApiComment,
  type ApiPost,
  type FeedScope,
} from "../api";
import { useAuth } from "../lib/auth-context";

const PAGE_SIZE = 10;

function errorMessage(error: unknown, fallback: string): string {
  if (typeof error === "object" && error && "response" in error) {
    const response = (error as { response?: { data?: { message?: string } } }).response;
    if (response?.data?.message) return response.data.message;
  }
  return fallback;
}

/**
 * Persistent feed Studio — authenticated social API backed by the canonical
 * database. Loading/empty/error states, pagination, refresh, and
 * ownership-aware edit/delete controls are all driven by real API responses.
 */
export default function PersistentFeed() {
  const { legacyUserId } = useAuth();
  const [posts, setPosts] = useState<ApiPost[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState<FeedScope>("all");

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [composerError, setComposerError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");

  const [commentsFor, setCommentsFor] = useState<number | null>(null);
  const [comments, setComments] = useState<ApiComment[]>([]);
  const [commentText, setCommentText] = useState("");
  const [commentError, setCommentError] = useState<string | null>(null);
  // Per-post like state derived from the real likes API: { count, liked }.
  const [likes, setLikes] = useState<Record<number, { count: number; liked: boolean }>>({});
  const [likePending, setLikePending] = useState<Record<number, boolean>>({});
  const [likeError, setLikeError] = useState<string | null>(null);

  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const loadLikesFor = useCallback(async (ids: number[], userId: number | null) => {
    if (ids.length === 0) return;
    try {
      const entries = await Promise.all(
        ids.map(async (id) => {
          const reactions = await getPostLikes(id);
          return [id, {
            count: reactions.length,
            liked: userId !== null && reactions.some((r) => r.userId === userId),
          }] as const;
        }),
      );
      if (!alive.current) return;
      setLikes((prev) => {
        const next = { ...prev };
        for (const [id, value] of entries) next[id] = value;
        return next;
      });
    } catch {
      // Like state is non-critical; leave counts unknown rather than faking 0.
    }
  }, []);

  const loadPage = useCallback(async (offset: number, replace: boolean, activeScope: FeedScope = scope) => {
    if (replace) { setLoading(true); setError(null); }
    else { setLoadingMore(true); }
    try {
      const page = await getFeed(PAGE_SIZE, offset, activeScope);
      if (!alive.current) return;
      setPosts((prev) => (replace ? page.posts : [...prev, ...page.posts.filter((p) => !prev.some((x) => x.id === p.id))]));
      if (replace) setLikes({});
      setTotal(page.total);
      void loadLikesFor(page.posts.map((p) => p.id), legacyUserId);
    } catch (err) {
      if (alive.current) setError(errorMessage(err, "Could not load the feed."));
    } finally {
      if (alive.current) { setLoading(false); setLoadingMore(false); }
    }
  }, [scope, legacyUserId, loadLikesFor]);

  useEffect(() => {
    // Only fetch once auth is ready: the interceptor needs a session.
    if (legacyUserId === null) return;
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) void loadPage(0, true);
    })();
    return () => { cancelled = true; };
  }, [legacyUserId, loadPage]);

  const refresh = () => void loadPage(0, true);


  const handleToggleLike = async (postId: number) => {
    if (likePending[postId]) return;
    setLikeError(null);
    setLikePending((prev) => ({ ...prev, [postId]: true }));
    try {
      const { reactionStatus } = await togglePostLike(postId);
      if (!alive.current) return;
      // Re-read the authoritative list so count/liked stay in sync with server.
      const reactions = await getPostLikes(postId);
      if (!alive.current) return;
      setLikes((prev) => ({
        ...prev,
        [postId]: {
          count: reactions.length,
          liked: legacyUserId !== null && reactions.some((r) => r.userId === legacyUserId),
        },
      }));
      void reactionStatus;
    } catch (err) {
      if (alive.current) setLikeError(errorMessage(err, "Could not update like."));
    } finally {
      if (alive.current) setLikePending((prev) => ({ ...prev, [postId]: false }));
    }
  };

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    setComposerError(null);
    if (!title.trim()) { setComposerError("A title is required."); return; }
    setBusy(true);
    try {
      const tags = tagsText.split(",").map((t) => t.trim()).filter(Boolean);
      await createPost({
        title: title.trim(),
        description: description.trim(),
        tags,
        ...(imageFile ? { image: imageFile } : {}),
      });
      setTitle(""); setDescription(""); setTagsText(""); setImageFile(null);
      await loadPage(0, true);
    } catch (err) {
      setComposerError(errorMessage(err, "Could not create the post."));
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const startEdit = (post: ApiPost) => {
    setEditingId(post.id);
    setEditTitle(post.title);
    setEditDescription(post.description ?? "");
  };

  const saveEdit = async (postId: number) => {
    setComposerError(null);
    setBusy(true);
    try {
      await updatePost(postId, { title: editTitle.trim(), description: editDescription.trim() });
      setEditingId(null);
      await loadPage(0, true);
    } catch (err) {
      setComposerError(errorMessage(err, "Could not update the post."));
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const handleDelete = async (postId: number) => {
    setComposerError(null);
    try {
      await deletePost(postId);
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      setTotal((prev) => Math.max(0, prev - 1));
    } catch (err) {
      setComposerError(errorMessage(err, "Could not delete the post."));
    }
  };

  const toggleComments = async (postId: number) => {
    if (commentsFor === postId) { setCommentsFor(null); return; }
    setCommentsFor(postId);
    setCommentError(null);
    try {
      const list = await getPostComments(postId);
      if (alive.current) setComments(list);
    } catch (err) {
      if (alive.current) setCommentError(errorMessage(err, "Could not load comments."));
    }
  };

  const submitComment = async (event: FormEvent, postId: number) => {
    event.preventDefault();
    setCommentError(null);
    if (!commentText.trim()) return;
    try {
      const created = await addPostComment(postId, commentText.trim());
      setComments((prev) => [...prev, created]);
      setCommentText("");
    } catch (err) {
      setCommentError(errorMessage(err, "Could not add the comment."));
    }
  };

  if (loading && posts.length === 0) {
    return (
      <section className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20">
        <p className="text-sm text-slate-400">Loading your feed…</p>
      </section>
    );
  }

  return (
    <section className="space-y-4">
      <div className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Your feed</p>
            <h2 className="mt-2 text-2xl font-semibold text-white">Share something new</h2>
          </div>
          <div className="flex items-center gap-2">
            <div role="tablist" aria-label="Feed scope" className="flex rounded-full border border-slate-700 p-1">
              <button
                type="button"
                role="tab"
                aria-selected={scope === "all"}
                onClick={() => { setScope("all"); void loadPage(0, true, "all"); }}
                className={`rounded-full px-3 py-1 text-xs font-semibold ${scope === "all" ? "bg-indigo-500 text-white" : "text-slate-300"}`}
              >
                All
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scope === "following"}
                onClick={() => { setScope("following"); void loadPage(0, true, "following"); }}
                className={`rounded-full px-3 py-1 text-xs font-semibold ${scope === "following" ? "bg-indigo-500 text-white" : "text-slate-300"}`}
              >
                Following
              </button>
            </div>
            <button
              type="button"
              onClick={refresh}
              className="rounded-full border border-slate-700 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-800"
            >
              Refresh
            </button>
          </div>
        </div>

        <form onSubmit={handleCreate} className="mt-4 space-y-3">
          <input
            aria-label="Post title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={255}
            placeholder="Post title"
            className="w-full rounded-2xl border border-slate-700 bg-slate-900/80 px-4 py-3 text-sm text-white outline-none focus:border-indigo-400"
          />
          <textarea
            aria-label="Post description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            placeholder="What's on your mind?"
            className="w-full rounded-2xl border border-slate-700 bg-slate-900/80 px-4 py-3 text-sm text-white outline-none focus:border-indigo-400"
          />
          <input
            aria-label="Tags (comma separated)"
            value={tagsText}
            onChange={(e) => setTagsText(e.target.value)}
            placeholder="Tags (comma separated)"
            className="w-full rounded-2xl border border-slate-700 bg-slate-900/80 px-4 py-3 text-sm text-white outline-none focus:border-indigo-400"
          />
          <div className="flex flex-wrap items-center gap-3">
            <label className="cursor-pointer rounded-full border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:border-pink-400">
              <input
                type="file"
                accept="image/*,video/*,audio/*"
                className="hidden"
                onChange={(e) => setImageFile(e.target.files?.[0] ?? null)}
              />
              {imageFile ? `Media: ${imageFile.name}` : "Add media"}
            </label>
            {imageFile ? (
              <button type="button" onClick={() => setImageFile(null)} className="text-xs text-slate-400 underline">
                Remove
              </button>
            ) : null}
          </div>
          {composerError && (
            <p role="alert" className="text-sm text-rose-400">{composerError}</p>
          )}
          <button
            type="submit"
            disabled={busy}
            className="rounded-full bg-gradient-to-r from-indigo-500 to-pink-500 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Posting…" : "Create post"}
          </button>
        </form>
      </div>

      {error && (
        <div role="alert" className="rounded-[24px] border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-300">
          {error}
          <button type="button" onClick={refresh} className="ml-3 underline">Retry</button>
        </div>
      )}

      {!error && posts.length === 0 && (
        <div className="rounded-[24px] border border-slate-800 bg-slate-900/70 p-6 text-sm text-slate-400">
          No posts yet. Create the first one above.
        </div>
      )}

      <div className="space-y-4">
        {posts.map((post) => {
          const mine = legacyUserId !== null && post.authorId === legacyUserId;
          return (
            <article key={post.id} className="rounded-[28px] border border-white/10 bg-slate-950/80 p-5 shadow-xl shadow-black/20">
              {editingId === post.id ? (
                <div className="space-y-2">
                  <input
                    aria-label="Edit title"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full rounded-2xl border border-slate-700 bg-slate-900/80 px-4 py-2 text-sm text-white"
                  />
                  <textarea
                    aria-label="Edit description"
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    rows={2}
                    className="w-full rounded-2xl border border-slate-700 bg-slate-900/80 px-4 py-2 text-sm text-white"
                  />
                  <div className="flex gap-2">
                    <button type="button" disabled={busy} onClick={() => saveEdit(post.id)} className="rounded-full bg-indigo-500 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">Save</button>
                    <button type="button" onClick={() => setEditingId(null)} className="rounded-full border border-slate-700 px-4 py-2 text-xs text-slate-300">Cancel</button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-lg font-semibold text-white">{post.title}</h3>
                      {post.description && <p className="mt-1 text-sm text-slate-300">{post.description}</p>}
                      {post.postImage ? (
                        <img
                          src={post.postImage}
                          alt={post.title}
                          loading="lazy"
                          className="mt-3 max-h-96 w-full rounded-2xl object-cover"
                        />
                      ) : null}
                      {Array.isArray(post.tags) && post.tags.length > 0 && (
                        <p className="mt-2 text-xs text-indigo-300">{post.tags.map((t) => `#${t}`).join(" ")}</p>
                      )}
                    </div>
                    {mine && (
                      <div className="flex shrink-0 gap-2">
                        <button type="button" onClick={() => startEdit(post)} className="rounded-full border border-slate-700 px-3 py-1 text-xs text-slate-300">Edit</button>
                        <button type="button" onClick={() => void handleDelete(post.id)} className="rounded-full border border-rose-500/60 px-3 py-1 text-xs text-rose-300">Delete</button>
                      </div>
                    )}
                  </div>
                </>
              )}
              <div className="mt-3 flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => void handleToggleLike(post.id)}
                  disabled={Boolean(likePending[post.id]) || legacyUserId === null}
                  aria-pressed={likes[post.id]?.liked ?? false}
                  aria-label={likes[post.id]?.liked ? "Unlike post" : "Like post"}
                  className={`text-xs font-semibold ${likes[post.id]?.liked ? "text-pink-400" : "text-slate-400 hover:text-slate-200"} disabled:opacity-50`}
                >
                  {likes[post.id]?.liked ? "Liked" : "Like"}
                  {likes[post.id] ? ` (${likes[post.id].count})` : ""}
                </button>
                <button
                  type="button"
                  onClick={() => void toggleComments(post.id)}
                  className="text-xs font-semibold text-slate-400 hover:text-slate-200"
                >
                  {commentsFor === post.id ? "Hide comments" : "Comments"}
                </button>
              </div>
              {likeError && <p role="alert" className="mt-1 text-xs text-rose-400">{likeError}</p>}
              {commentsFor === post.id && (
                <div className="mt-3 space-y-2 border-t border-slate-800 pt-3">
                  {comments.length === 0 && <p className="text-xs text-slate-500">No comments yet.</p>}
                  {comments.map((comment) => (
                    <p key={comment.id} className="rounded-2xl bg-slate-900/80 px-3 py-2 text-sm text-slate-200">{comment.text}</p>
                  ))}
                  <form onSubmit={(e) => void submitComment(e, post.id)} className="flex gap-2">
                    <input
                      aria-label="Write a comment"
                      value={commentText}
                      onChange={(e) => setCommentText(e.target.value)}
                      placeholder="Write a comment"
                      className="flex-1 rounded-full border border-slate-700 bg-slate-900/80 px-4 py-2 text-sm text-white"
                    />
                    <button type="submit" className="rounded-full bg-indigo-500 px-4 py-2 text-xs font-semibold text-white">Send</button>
                  </form>
                  {commentError && <p role="alert" className="text-xs text-rose-400">{commentError}</p>}
                </div>
              )}
            </article>
          );
        })}
      </div>

      {posts.length < total && (
        <button
          type="button"
          disabled={loadingMore}
          onClick={() => void loadPage(posts.length, false)}
          className="w-full rounded-full border border-slate-700 px-4 py-3 text-sm font-semibold text-slate-200 disabled:opacity-50"
        >
          {loadingMore ? "Loading more…" : "Load more posts"}
        </button>
      )}
    </section>
  );
}
