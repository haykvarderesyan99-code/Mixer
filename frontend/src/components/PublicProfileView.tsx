import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getPublicProfile, type PublicProfile } from "../api";
import { useAuth } from "../lib/auth-context";
import FollowButton from "./FollowButton";

type Props = { username: string };

function errorStatus(error: unknown): number | null {
  if (typeof error === "object" && error && "response" in error) {
    const response = (error as { response?: { status?: number } }).response;
    return response?.status ?? null;
  }
  return null;
}

/**
 * Read-only public profile for another user. Privacy redaction, block
 * enforcement and relationship flags are applied server-side by
 * GET /account/:username; this view only renders what the API returns.
 */
export default function PublicProfileView({ username }: Props) {
  const { legacyUserId } = useAuth();
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [denied, setDenied] = useState<"unauthorized" | "forbidden" | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Single request lifecycle. `cancelled` discards a response that arrives
  // after the username changed or a retry started, so stale data never shows.
  useEffect(() => {
    let cancelled = false;
    getPublicProfile(username)
      .then((result) => {
        if (cancelled) return;
        setProfile(result);
        setError(null);
        setNotFound(false);
        setDenied(null);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setProfile(null);
        const status = errorStatus(err);
        setNotFound(status === 404);
        setDenied(status === 401 ? "unauthorized" : status === 403 ? "forbidden" : null);
        setError(status === 404 || status === 401 || status === 403 ? null : "Could not load this profile. Try again.");
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [username, attempt]);

  const retry = useCallback(() => {
    setLoading(true);
    setError(null);
    setNotFound(false);
    setDenied(null);
    setAttempt((n) => n + 1);
  }, []);

  if (loading) {
    return (
      <section role="status" className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 text-sm text-slate-400">
        Loading profile…
      </section>
    );
  }

  if (notFound) {
    return (
      <section className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 text-sm text-slate-400">
        <p className="text-lg font-semibold text-white">Profile unavailable</p>
        <p className="mt-2">This account does not exist or is not available.</p>
        <Link to="/explore" className="mt-4 inline-flex rounded-full border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-white/5">
          Back to Explore
        </Link>
      </section>
    );
  }

  if (denied) {
    return (
      <section role="alert" className="rounded-[32px] border border-amber-500/40 bg-amber-500/10 p-6 text-sm text-amber-200">
        <p className="text-lg font-semibold text-white">
          {denied === "unauthorized" ? "Sign in to view this profile" : "Access denied"}
        </p>
        <p className="mt-2">
          {denied === "unauthorized"
            ? "Your session has expired or you are not signed in."
            : "Your account is not allowed to view this profile."}
        </p>
        <Link to="/login" className="mt-4 inline-flex rounded-full border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-white/5">
          {denied === "unauthorized" ? "Sign in" : "Back to Explore"}
        </Link>
      </section>
    );
  }

  if (error || !profile) {
    return (
      <section role="alert" className="rounded-[32px] border border-rose-500/40 bg-rose-500/10 p-6 text-sm text-rose-300">
        {error ?? "Could not load this profile."}
        <button type="button" onClick={retry} className="ml-3 underline">Retry</button>
      </section>
    );
  }

  const user = profile.user;
  const displayName = [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username;
  const isSelf = legacyUserId !== null && legacyUserId === user.id;
  const isPrivate = user.isAccountPrivate === true || user.isAccountPrivate === 1 || user.isAccountPrivate === "1";
  const canSeePosts = !isPrivate || profile.followStatus || isSelf;
  const posts = Array.isArray(user.posts) ? user.posts : [];

  return (
    <div className="space-y-6">
      <section className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-center gap-4">
            <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-indigo-500 via-violet-600 to-pink-500 text-2xl font-bold text-white">
              {user.avatar ? (
                <img src={user.avatar} alt={displayName} className="h-full w-full object-cover" />
              ) : (
                (displayName[0] ?? "?").toUpperCase()
              )}
            </div>
            <div>
              <h1 className="text-2xl font-semibold text-white">{displayName}</h1>
              <p className="text-sm text-slate-400">@{user.username}</p>
              {isPrivate && <p className="mt-1 text-xs uppercase tracking-[0.2em] text-amber-300">Private account</p>}
            </div>
          </div>
          {!isSelf && <FollowButton targetLegacyId={user.id} viewerLegacyId={legacyUserId} />}
        </div>

        {user.bio && <p className="mt-4 text-sm leading-6 text-slate-300">{user.bio}</p>}

        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          <div className="rounded-3xl border border-white/10 bg-slate-900/70 p-4 text-center">
            <p className="text-2xl font-semibold text-white">{profile.counts.followers}</p>
            <p className="mt-1 text-xs uppercase tracking-[0.3em] text-slate-400">Followers</p>
          </div>
          <div className="rounded-3xl border border-white/10 bg-slate-900/70 p-4 text-center">
            <p className="text-2xl font-semibold text-white">{profile.counts.following}</p>
            <p className="mt-1 text-xs uppercase tracking-[0.3em] text-slate-400">Following</p>
          </div>
          <div className="rounded-3xl border border-white/10 bg-slate-900/70 p-4 text-center">
            <p className="text-2xl font-semibold text-white">{canSeePosts ? posts.length : "—"}</p>
            <p className="mt-1 text-xs uppercase tracking-[0.3em] text-slate-400">Posts</p>
          </div>
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-300">Posts</h2>
        {!canSeePosts ? (
          <p className="rounded-[24px] border border-slate-800 bg-slate-900/70 p-6 text-sm text-slate-400">
            This account is private. Follow to see their posts.
          </p>
        ) : posts.length === 0 ? (
          <p className="rounded-[24px] border border-slate-800 bg-slate-900/70 p-6 text-sm text-slate-400">
            No posts yet.
          </p>
        ) : (
          posts.map((post) => (
            <article key={post.id} className="rounded-[28px] border border-white/10 bg-slate-950/80 p-5 shadow-xl shadow-black/20">
              <h3 className="text-lg font-semibold text-white">{post.title}</h3>
              {post.description && <p className="mt-1 text-sm text-slate-300">{post.description}</p>}
              {Array.isArray(post.tags) && post.tags.length > 0 && (
                <p className="mt-2 text-xs text-indigo-300">{post.tags.map((t) => `#${t}`).join(" ")}</p>
              )}
            </article>
          ))
        )}
      </section>
    </div>
  );
}
