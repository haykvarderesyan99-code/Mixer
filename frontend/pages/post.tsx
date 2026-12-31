import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import {
  addPostComment,
  deletePostComment,
  getPost,
  getPostComments,
  getPostLikes,
  signPostMedia,
  togglePostLike,
  type ApiComment,
  type ApiPost,
} from "../src/api";
import { useAuth } from "../src/lib/auth-context";
import {
  buttonPrimary,
  buttonSecondary,
  eyebrow,
  inputBase,
  PageHeader,
  StateNotice,
  subtleSurface,
  surface,
} from "../src/components/ui";

function errorStatus(error: unknown): number | null {
  if (typeof error === "object" && error && "response" in error) {
    const response = (error as { response?: { status?: number } }).response;
    if (typeof response?.status === "number") return response.status;
  }
  return null;
}

function errorMessage(error: unknown, fallback: string): string {
  if (typeof error === "object" && error && "response" in error) {
    const response = (error as { response?: { data?: { message?: string } } }).response;
    if (response?.data?.message) return response.data.message;
  }
  return fallback;
}

/**
 * Post detail destination (`/post/:postId`). Reachable from notification links
 * and the feed. The backend returns 404 for both missing and inaccessible
 * posts, so restricted posts never disclose their existence.
 */
export default function PostDetailPage() {
  const { postId: rawPostId } = useParams<{ postId?: string }>();
  const postId = /^[1-9]\d*$/.test(rawPostId ?? "") ? Number(rawPostId) : null;
  const { legacyUserId, legacyProvisioningStatus } = useAuth();
  const ready = legacyProvisioningStatus === "ready" && legacyUserId !== null && postId !== null;

  const [post, setPost] = useState<ApiPost | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [likes, setLikes] = useState<{ count: number; liked: boolean } | null>(null);
  const [likePending, setLikePending] = useState(false);
  const [likeError, setLikeError] = useState<string | null>(null);

  const [comments, setComments] = useState<ApiComment[]>([]);
  const [commentsError, setCommentsError] = useState<string | null>(null);
  const [commentText, setCommentText] = useState("");
  const [commentPending, setCommentPending] = useState(false);

  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [mediaPending, setMediaPending] = useState(false);
  const mediaRefreshUsed = useRef(false);

  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const load = useCallback(async () => {
    if (postId === null) return;
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const fetched = await getPost(postId);
      if (!alive.current) return;
      setPost(fetched);
      const [reactions, commentList] = await Promise.all([
        getPostLikes(postId),
        getPostComments(postId),
      ]);
      if (!alive.current) return;
      setLikes({
        count: reactions.length,
        liked: legacyUserId !== null && reactions.some((reaction) => reaction.userId === legacyUserId),
      });
      setComments(commentList);
      setCommentsError(null);
    } catch (err) {
      if (!alive.current) return;
      if (errorStatus(err) === 404) {
        setNotFound(true);
        setPost(null);
      } else {
       l setError(errorMessage(err, "Could not load this post."));
      }
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [postId, legacyUserId]);

  useEffect(() => {
    if (!ready) return;
    void Promise.resolve().then(load);
  }, [ready, load]);

  // Sign the stored media path on demand; the endpoint re-checks visibility.
  useEffect(() => {
    if (!ready || !post || !post.postImage) return;
    if (mediaUrl || mediaPending || mediaError) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMediaPending(true);
    void signPostMedia(post.id)
      .then((url) => {
        if (!cancelled && alive.current) setMediaUrl(url);
      })
      .catch((err) => {
        if (!cancelled && alive.current) setMediaError(errorMessage(err, "Could not load image."));
      })
      .finally(() => {
        if (!cancelled && alive.current) setMediaPending(false);
      });
    return () => { cancelled = true; };
  }, [ready, post, mediaUrl, mediaPending, mediaError]);

  // One bounded re-sign on image failure (expired or revoked URL), then error.
  const handleMediaError = useCallback(() => {
    if (mediaRefreshUsed.current) {
      setMediaUrl(null);
      setMediaError("Could not load image.");
      return;
    }
    mediaRefreshUsed.current = true;
    setMediaUrl(null);
  }, []);

  const retryMedia = useCallback(() => {
    mediaRefreshUsed.current = false;
    setMediaError(null);
  }, []);

  const handleToggleLike = async () => {
    if (postId === null || likePending || legacyUserId === null) return;
    setLikePending(true);
    setLikeError(null);
    try {
      await togglePostLike(postId);
      const reactions = await getPostLikes(postId);
      if (!alive.current) return;
      setLikes({
        count: reactions.length,
        liked: reactions.some((reaction) => reaction.userId === legacyUserId),
      });
    } catch (err) {
      if (alive.current) setLikeError(errorMessage(err, "Could not update like."));
    } finally {
      if (alive.current) setLikePending(false);
    }
  };

  const submitComment = async (event: FormEvent) => {
    event.preventDefault();
    if (postId === null || !commentText.trim() || commentPending) return;
    setCommentsError(null);
    setCommentPending(true);
    try {
      const created = await addPostComment(postId, commentText.trim());
      if (!alive.current) return;
      setComments((prev) => [...prev, created]);
      setCommentText("");
    } catch (err) {
      if (alive.current) setCommentsError(errorMessage(err, "Could not add the comment."));
    } finally {
      if (alive.current) setCommentPending(false);
    }
  };

  // The server rejects deletes of comments the viewer does not own; the local
  // list only changes after the server confirms success.
  const removeComment = async (commentId: number) => {
    if (postId === null) return;
    setCommentsError(null);
    try {
      await deletePostComment(postId, commentId);
      if (alive.current) setComments((prev) => prev.filter((comment) => comment.id !== commentId));
    } catch (err) {
      if (alive.current) setCommentsError(errorMessage(err, "Could not delete the comment."));
    }
  };

  const backLink = (
    <Link to="/" className={buttonSecondary}>Back to feed</Link>
  );

  if (postId === null || notFound) {
    return (
      <div className="space-y-4">
        <PageHeader
          eyebrowText="Post"
          title="Post not available"
          description="This post does not exist or you do not have permission to view it."
          actions={backLink}
        />
      </div>
    );
  }

  if (!ready) {
    return (
      <StateNotice role="status">
        {legacyProvisioningStatus === "failed"
          ? "Your account could not be linked to the Mixer API."
          : "Checking your Mixer account…"}
      </StateNotice>
    );
  }

  if (loading && !post) {
    return <StateNotice role="status">Loading post…</StateNotice>;
  }

  if (error && !post) {
    return (
      <div className="space-y-3">
        <StateNotice tone="error" role="alert">{error}</StateNotice>
        <div className="flex gap-2">
          <button type="button" onClick={() => void load()} className={buttonPrimary}>Retry</button>
          {backLink}
        </div>
      </div>
    );
  }

  if (!post) {
    return <StateNotice role="status">Post not available.</StateNotice>;
  }

  const authorName = post.author?.username ? `@${post.author.username}` : "Mixer user";
  const authorDisplay = [post.author?.firstName, post.author?.lastName].filter(Boolean).join(" ") || post.author?.username || "Mixer user";

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrowText="Post"
        title={post.title}
        description={authorName}
        actions={backLink}
      />

      <article className={`${surface} p-6`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {post.author?.username ? (
              <Link
                to={`/profile/${encodeURIComponent(post.author.username)}`}
                className="text-sm font-semibold text-indigo-300 hover:underline"
              >
                {authorDisplay}
              </Link>
            ) : (
              <p className="text-sm font-semibold text-slate-200">{authorDisplay}</p>
            )}
            {post.createdAt ? (
              <time className="mt-1 block text-xs text-slate-500" dateTime={post.createdAt}>
                {new Date(post.createdAt).toLocaleString()}
              </time>
            ) : null}
          </div>
          {post.location ? <span className="text-xs text-slate-400">{post.location}</span> : null}
        </div>

        {post.description ? (
          <p className="mt-4 whitespace-pre-wrap text-sm leading-7 text-slate-300">{post.description}</p>
        ) : null}

        {post.postImage ? (
          <div className="mt-4 overflow-hidden rounded-2xl border border-white/10 bg-slate-950/50">
            {mediaUrl ? (
              <img
                src={mediaUrl}
                alt={post.title}
                onError={handleMediaError}
                className="max-h-[520px] w-full object-contain"
              />
            ) : mediaError ? (
              <div className="p-4 text-sm text-rose-300" role="alert">
                {mediaError}
                <button type="button" onClick={retryMedia} className="ml-2 underline">Retry</button>
              </div>
            ) : (
              <div className="h-64 w-full animate-pulse bg-slate-800" aria-label="Loading image" />
            )}
          </div>
        ) : null}

        {Array.isArray(post.tags) && post.tags.length > 0 ? (
          <p className="mt-3 text-xs text-indigo-300">{post.tags.map((tag) => `#${tag}`).join(" ")}</p>
        ) : null}

        <div className="mt-5 flex items-center gap-4">
          <button
            type="button"
            onClick={() => void handleToggleLike()}
            disabled={likePending || legacyUserId === null}
            aria-pressed={likes?.liked ?? false}
            aria-label={likes?.liked ? "Unlike post" : "Like post"}
            className={`text-xs font-semibold ${likes?.liked ? "text-pink-400" : "text-slate-400 hover:text-slate-200"} disabled:opacity-50`}
          >
            {likes?.liked ? "Liked" : "Like"}
            {likes ? ` (${likes.count})` : ""}
          </button>
        </div>
        {likeError ? <p role="alert" className="mt-1 text-xs text-rose-400">{likeError}</p> : null}
      </article>

      <section className={`${surface} p-6`} aria-label="Comments">
        <div className="flex items-center justify-between gap-3">
          <p className={eyebrow}>Comments</p>
          <span className="text-xs text-slate-400">{comments.length} total</span>
        </div>

        {comments.length === 0 ? (
          <p className="mt-4 text-sm text-slate-400">No comments yet.</p>
        ) : (
          <ul className="mt-4 space-y-2">
            {comments.map((comment) => (
              <li key={comment.id} className={`${subtleSurface} flex items-start justify-between gap-2 px-3 py-2`}>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-300">
                    {comment.user?.username ? `@${comment.user.username}` : "Mixer user"}
                  </p>
                  <p className="mt-0.5 break-words text-sm text-slate-200">{comment.text}</p>
                </div>
                {legacyUserId !== null && comment.userId === legacyUserId ? (
                  <button
                    type="button"
                    onClick={() => void removeComment(comment.id)}
                    className="shrink-0 text-xs text-rose-300 underline"
                  >
                    Delete
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={(event) => void submitComment(event)} className="mt-4 flex gap-2">
          <label htmlFor="post-detail-comment" className="sr-only">Write a comment</label>
          <input
            id="post-detail-comment"
            value={commentText}
            onChange={(event) => setCommentText(event.target.value)}
            maxLength={4096}
            placeholder="Write a comment"
            className={inputBase}
          />
          <button
            type="submit"
            disabled={!commentText.trim() || commentPending}
            className={buttonPrimary}
          >
            {commentPending ? "Sending…" : "Send"}
          </button>
        </form>
        {commentsError ? <p role="alert" className="mt-2 text-xs text-rose-400">{commentsError}</p> : null}
      </section>
    </div>
  );
}
