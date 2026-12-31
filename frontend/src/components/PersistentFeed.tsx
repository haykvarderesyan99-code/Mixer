import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  addPostComment,
  createPost,
  deletePost,
  deletePostComment,
  getFeed,
  getPostComments,
  getPostLikes,
  getSavedPosts,
  savePost,
  signPostMedia,
  togglePostLike,
  unsavePost,
  updatePost,
  type ApiComment,
  type ApiPost,
  type FeedScope,
} from "../api";
import { useAuth } from "../lib/auth-context";
import FollowButton from "./FollowButton";

const PAGE_SIZE = 10;
// Must not exceed the backend cap on GET /posts/saved (see savedPosts.test.js).
const SAVED_PAGE_MAX = 50;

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
  const {
    legacyUserId,
    legacyProvisioningStatus,
    legacyProvisioningError,
    retryLegacyProvisioning,
  } = useAuth();
  const [posts, setPosts] = useState<ApiPost[]>([]);
  const [total, setTotal] = useState(0);
  const [feedLoading, setFeedLoading] = useState(false);
  const [loadedForUser, setLoadedForUser] = useState<number | null>(null);
  const [retryingProvisioning, setRetryingProvisioning] = useState(false);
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
  // Persisted saved state driven by the canonical saved-posts API (not localStorage).
  const [savedSet, setSavedSet] = useState<Set<number>>(new Set());
  const [savedLoading, setSavedLoading] = useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // On-demand signed media URLs keyed by post id; never a raw storage path.
  const [mediaUrls, setMediaUrls] = useState<Record<number, string>>({});
  const [mediaPending, setMediaPending] = useState<Set<number>>(new Set());
  const [mediaErrors, setMediaErrors] = useState<Record<number, string>>({});
  // Tracks posts whose image failed to load and already spent their single
  // automatic re-sign retry. Prevents infinite refresh loops on broken URLs.
  const mediaRefreshUsed = useRef<Set<number>>(new Set());

  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const loadLikesFor = useCallback(async (ids: number[], userId: number | null) => {
    if (ids.length === 0 || !alive.current) return;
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

  const loadSaved = useCallback(async () => {
    if (legacyUserId === null || legacyProvisioningStatus !== "ready") return;
    try {
      setSavedLoading(true);
      // The server caps page size (SAVED_PAGE_MAX = 50) and reports the total.
      // Page with the server's cap until every saved id is collected, so the
      // saved state is complete. A failed page aborts the whole load instead of
      // leaving a partial set that would show saved posts as unsaved.
      const ids = new Set<number>();
      let offset = 0;
      for (;;) {
        const page = await getSavedPosts(SAVED_PAGE_MAX, offset);
        if (!alive.current) return;
        for (const post of page.posts) ids.add(post.id);
        offset += page.posts.length;
        if (page.posts.length === 0 || offset >= page.total) break;
      }
      if (!alive.current) return;
      setSavedSet(ids);
    } catch {
      // Saved state is non-critical; leave unknown rather than faking.
    } finally {
      if (alive.current) setSavedLoading(false);
    }
  }, [legacyUserId, legacyProvisioningStatus]);

  const handleSave = useCallback(async (postId: number) => {
    if (legacyUserId === null) return;
    const wasSaved = savedSet.has(postId);
    setSavedSet((prev) => {
      const next = new Set(prev);
      if (wasSaved) next.delete(postId); else next.add(postId);
      return next;
    });
    try {
      if (wasSaved) await unsavePost(postId); else await savePost(postId);
      setSaveError(null);
    } catch {
      setSavedSet((prev) => {
        const next = new Set(prev);
        if (wasSaved) next.add(postId); else next.delete(postId);
        return next;
      });
      setSaveError("Could not update saved state. Try again.");
      setTimeout(() => setSaveError(null), 4000);
    }
  }, [savedSet, legacyUserId]);

  const loading = feedLoading || (
    legacyProvisioningStatus === "ready"
    && legacyUserId !== null
    && !error
    && posts.length === 0
    && loadedForUser !== legacyUserId
  );

  const loadPage = useCallback(async (offset: number, replace: boolean, activeScope: FeedScope = scope) => {
    if (!alive.current) return;
    if (replace) { setFeedLoading(true); setError(null); }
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
      if (alive.current) {
        setFeedLoading(false);
        setLoadingMore(false);
        // Mark the load as complete even when the feed is empty, so a successful
        // empty response leaves the loading state and shows the empty state.
        if (replace && legacyUserId !== null) setLoadedForUser(legacyUserId);
      }
    }
  }, [scope, legacyUserId, loadLikesFor]);

  useEffect(() => {
    // Only fetch after the backend has confirmed the Supabase identity mapping.
    if (legacyUserId === null || legacyProvisioningStatus !== "ready") return;
    void Promise.resolve().then(() => loadPage(0, true));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadSaved();
  }, [legacyUserId, legacyProvisioningStatus, loadPage, loadSaved]);

  // Sign media on demand for posts that carry a storage path. Cached per post
  // id to avoid repeated signing during rerenders; retries only after error.
  useEffect(() => {
    if (legacyUserId === null || legacyProvisioningStatus !== "ready") return;
    const toSign = posts.filter(
      (p) => p.postImage && !mediaUrls[p.id] && !mediaPending.has(p.id) && !mediaErrors[p.id],
    );
    if (toSign.length === 0) return;
    let cancelled = false;
    for (const post of toSign) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMediaPending((prev) => new Set(prev).add(post.id));
      void signPostMedia(post.id)
        .then((url) => {
          if (cancelled || !alive.current) return;
          setMediaUrls((prev) => ({ ...prev, [post.id]: url }));
        })
        .catch((err) => {
          if (cancelled || !alive.current) return;
          setMediaErrors((prev) => ({
            ...prev,
            [post.id]: errorMessage(err, "Could not load image."),
          }));
        })
        .finally(() => {
          if (cancelled || !alive.current) return;
          setMediaPending((prev) => {
            const next = new Set(prev);
            next.delete(post.id);
            return next;
          });
        });
    }
    return () => { cancelled = true; };
  }, [posts, legacyUserId, legacyProvisioningStatus, mediaUrls, mediaPending, mediaErrors]);

  // Bounded image-load recovery: a failed <img> (e.g. an expired signed URL)
  // triggers exactly one re-sign through the authorization-checked endpoint.
  // A second failure surfaces an error state instead of looping.
  const handleMediaError = useCallback((postId: number) => {
    if (!alive.current) return;
    const dropUrl = () => setMediaUrls((prev) => {
      if (!(postId in prev)) return prev;
      const next = { ...prev };
      delete next[postId];
      return next;
    });
    if (mediaRefreshUsed.current.has(postId)) {
      dropUrl();
      setMediaErrors((prev) => ({ ...prev, [postId]: "Could not load image." }));
      return;
    }
    mediaRefreshUsed.current.add(postId);
    // Removing the stale URL lets the signing effect request one fresh URL.
    dropUrl();
  }, []);

  const retryMedia = useCallback((postId: number) => {
    mediaRefreshUsed.current.delete(postId);
    setMediaErrors((prev) => {
      const rest = { ...prev };
      delete rest[postId];
      return rest;
    });
  }, []);

  const refresh = () => {
    if (legacyProvisioningStatus !== "ready" || legacyUserId === null) return;
    void loadPage(0, true);
  };

  const retryLinking = async () => {
    setRetryingProvisioning(true);
    try {
      await retryLegacyProvisioning();
    } finally {
      setRetryingProvisioning(false);
    }
  };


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

  // The server is authoritative: it rejects deletes of comments the viewer does
  // not own. Only the local list is updated after the server confirms success.
  const removeComment = async (postId: number, commentId: number) => {
    setCommentError(null);
    try {
      await deletePostComment(postId, commentId);
      if (alive.current) setComments((prev) => prev.filter((c) => c.id !== commentId));
    } catch (err) {
      if (alive.current) setCommentError(errorMessage(err, "Could not delete the comment."));
    }
  };

  const isProvisioning = legacyProvisioningStatus === "idle" || legacyProvisioningStatus === "provisioning";
  const provisionFailed = legacyProvisioningStatus === "failed" || legacyUserId === null;

  if (isProvisioning) {
    return (
      <section
        className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20"
        role="status"
        aria-live="polite"
      >
        <p className="text-sm text-slate-300">Checking your Mixer account…</p>
        <p className="mt-1 text-xs text-slate-500">Authenticating your session and linking your account.</p>
      </section>
    );
  }

  if (provisionFailed) {
    return (
      <section
        className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20"
        role="alert"
      >
        <p className="text-sm text-rose-300">
          {legacyProvisioningError ?? "Your account could not be linked to the Mixer API."}
        </p>
        <button
          type="button"
          onClick={() => void retryLinking()}
          disabled={retryingProvisioning}
          className="mt-3 rounded-full bg-indigo-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {retryingProvisioning ? "Retrying account link…" : "Retry account link"}
        </button>
      </section>
    );
  }

  if (loading && posts.length === 0) {
    return (
      <section
        className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20"
        role="status"
        aria-live="polite"
      >
        <p className="text-sm text-slate-300">Account linked. Loading your feed…</p>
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
                accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,audio/mpeg,audio/wav,audio/ogg"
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
          <p>No posts yet. Create the first one above.</p>
          <button type="button" onClick={refresh} className="mt-2 underline text-slate-300">
            Refresh feed
          </button>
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
                      <h3 className="text-lg font-semibold text-white">
                        <Link to={`/post/${post.id}`} className="hover:underline">{post.title}</Link>
                      </h3>
                      {!mine && (
                        <div className="mt-1 flex items-center gap-2 text-xs text-slate-400">
                          <span>{post.author?.username ? `@${post.author.username}` : "Mixer user"}</span>
                          <FollowButton targetLegacyId={post.authorId} viewerLegacyId={legacyUserId} />
                        </div>
                      )}
                      {post.description && <p className="mt-1 text-sm text-slate-300">{post.description}</p>}
{post.postImage ? (
                          mediaUrls[post.id] ? (
                            <img
                              src={mediaUrls[post.id]}
                              alt={post.title}
                              loading="lazy"
                              onError={() => handleMediaError(post.id)}
                              className="mt-3 max-h-96 w-full rounded-2xl object-cover"
                            />
                          ) : mediaErrors[post.id] ? (
                            <p role="alert" className="mt-3 text-xs text-rose-400">
                              {mediaErrors[post.id]}
                              <button
                  type="button"
                  onClick={() => retryMedia(post.id)}
                  className="ml-2 underline"
                              >
                                Retry
                              </button>
                            </p>
                          ) : (
                            <div className="mt-3 h-48 w-full animate-pulse rounded-2xl bg-slate-800" aria-label="Loading image" />
                   )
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
                  onClick={() => void handleSave(post.id)}
                  disabled={savedLoading || legacyUserId === null}
                  aria-pressed={savedSet.has(post.id)}
                  aria-label={savedSet.has(post.id) ? "Unsave post" : "Save post"}
                  className={`text-xs font-semibold ${
                    savedSet.has(post.id) ? "text-indigo-400" : "text-slate-400 hover:text-slate-200"
                  } disabled:opacity-50`}
                >
                  {savedSet.has(post.id) ? "Saved" : "Save"}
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
              {saveError && <p role="alert" className="mt-1 text-xs text-rose-400">{saveError}</p>}
              {commentsFor === post.id && (
                <div className="mt-3 space-y-2 border-t border-slate-800 pt-3">
                  {comments.length === 0 && <p className="text-xs text-slate-500">No comments yet.</p>}
                  {comments.map((comment) => (
                    <div key={comment.id} className="flex items-start justify-between gap-2 rounded-2xl bg-slate-900/80 px-3 py-2">
                      <p className="text-sm text-slate-200">{comment.text}</p>
                      {legacyUserId !== null && comment.userId === legacyUserId && (
                        <button type="button" onClick={() => void removeComment(post.id, comment.id)} className="shrink-0 text-xs text-rose-300 underline">Delete</button>
                      )}
                    </div>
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
