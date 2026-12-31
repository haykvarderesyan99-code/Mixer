import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../src/lib/auth-context";
import {
  getFeed,
  searchPosts,
  searchUsers,
  type ApiPost,
  type FeedScope,
  type UserSearchResult,
} from "../src/api";
import FollowButton from "../src/components/FollowButton";

const PAGE_SIZE = 20;

export default function ExplorePage() {
  const { user, configured, loading: authLoading, legacyUserId } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [posts, setPosts] = useState<ApiPost[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [users, setUsers] = useState<UserSearchResult[]>([]);
  const [usersTotal, setUsersTotal] = useState(0);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersLoadingMore, setUsersLoadingMore] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [postResults, setPostResults] = useState<ApiPost[]>([]);
  const [postResultsTotal, setPostResultsTotal] = useState(0);
  const [postSearchLoading, setPostSearchLoading] = useState(false);
  const [postSearchLoadingMore, setPostSearchLoadingMore] = useState(false);
  const [postSearchError, setPostSearchError] = useState<string | null>(null);
  const alive = useRef(true);
  const searchEpoch = useRef(0);
  useEffect(() => () => { alive.current = false; }, []);

  const searchQuery = (searchParams.get("q") ?? "").trim();
  const scope = (searchParams.get("scope") as FeedScope) || "all";

  const loadFeed = useCallback(async (offset: number, replace: boolean) => {
    if (!legacyUserId) return;
    if (replace) setLoading(true);
    setError(null);
    try {
      const page = await getFeed(PAGE_SIZE, offset, scope);
      if (!alive.current) return;
      setPosts((prev) => (replace ? page.posts : [...prev, ...page.posts.filter((p) => !prev.some((x) => x.id === p.id))]));
      setTotal(page.total);
    } catch {
      if (alive.current) setError("Could not load public feed.");
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [legacyUserId, scope]);

  useEffect(() => {
    const id = setTimeout(() => void loadFeed(0, true), 0);
    return () => clearTimeout(id);
  }, [scope, loadFeed]);

  const runUserSearch = useCallback(async (query: string) => {
    if (!query.trim()) {
      setUsers([]);
      setUsersTotal(0);
      setUsersError(null);
      return;
    }
    setUsersLoading(true);
    setUsersError(null);
    const epoch = searchEpoch.current;
    try {
      const page = await searchUsers(query, PAGE_SIZE, 0);
      if (!alive.current || epoch !== searchEpoch.current) return;
      setUsers(page.users);
      setUsersTotal(page.total);
    } catch {
      if (!alive.current || epoch !== searchEpoch.current) return;
      setUsers([]);
      setUsersTotal(0);
      setUsersError("Could not search people.");
    } finally {
      if (alive.current && epoch === searchEpoch.current) setUsersLoading(false);
    }
  }, []);

  const runPostSearch = useCallback(async (query: string) => {
    if (!query.trim()) {
      setPostResults([]);
      setPostResultsTotal(0);
      setPostSearchError(null);
      return;
    }
    setPostSearchLoading(true);
    setPostSearchError(null);
    const epoch = searchEpoch.current;
    try {
      const page = await searchPosts(query, PAGE_SIZE, 0);
      if (!alive.current || epoch !== searchEpoch.current) return;
      setPostResults(page.posts);
      setPostResultsTotal(page.total);
    } catch {
      if (!alive.current || epoch !== searchEpoch.current) return;
      setPostResults([]);
      setPostResultsTotal(0);
      setPostSearchError("Could not search posts.");
    } finally {
      if (alive.current && epoch === searchEpoch.current) setPostSearchLoading(false);
    }
  }, []);

  useEffect(() => {
    searchEpoch.current += 1;
    const id = setTimeout(() => {
      void runUserSearch(searchQuery);
      void runPostSearch(searchQuery);
    }, 300);
    return () => clearTimeout(id);
  }, [searchQuery, runUserSearch, runPostSearch]);

  const loadMoreUsers = useCallback(async () => {
    if (!searchQuery.trim() || usersLoadingMore) return;
    setUsersLoadingMore(true);
    setUsersError(null);
    const epoch = searchEpoch.current;
    try {
      const page = await searchUsers(searchQuery, PAGE_SIZE, users.length);
      if (!alive.current || epoch !== searchEpoch.current) return;
      setUsers((prev) => [
        ...prev,
        ...page.users.filter((user) => !prev.some((existing) => existing.id === user.id)),
      ]);
      setUsersTotal(page.total);
    } catch {
      if (alive.current && epoch === searchEpoch.current) setUsersError("Could not load more people.");
    } finally {
      if (alive.current) setUsersLoadingMore(false);
    }
  }, [searchQuery, users.length, usersLoadingMore]);

  const loadMorePosts = useCallback(async () => {
    if (!searchQuery.trim() || postSearchLoadingMore) return;
    setPostSearchLoadingMore(true);
    setPostSearchError(null);
    const epoch = searchEpoch.current;
    try {
      const page = await searchPosts(searchQuery, PAGE_SIZE, postResults.length);
      if (!alive.current || epoch !== searchEpoch.current) return;
      setPostResults((prev) => [
        ...prev,
        ...page.posts.filter((post) => !prev.some((existing) => existing.id === post.id)),
      ]);
      setPostResultsTotal(page.total);
    } catch {
      if (alive.current && epoch === searchEpoch.current) setPostSearchError("Could not load more posts.");
    } finally {
      if (alive.current) setPostSearchLoadingMore(false);
    }
  }, [searchQuery, postResults.length, postSearchLoadingMore]);

  if (!configured) {
    return (
      <section className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 text-sm text-slate-400">
        Explore public profiles and content. Configure your Mixer account to begin.
      </section>
    );
  }

  if (authLoading) {
    return (
      <section role="status" className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 text-sm text-slate-400">
        Checking your session…
      </section>
    );
  }

  if (!user) {
    return (
      <section className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 text-sm text-slate-400">
        Sign in to explore Mixer.
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-[28px] border border-white/10 bg-slate-900/80 p-6 shadow-2xl shadow-black/20">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Explore</p>
            <h1 className="mt-2 text-3xl font-semibold text-white sm:text-4xl">Discover people and posts</h1>
            <p className="mt-3 max-w-2xl text-sm text-slate-400 sm:text-base">
              Find creators, follow interesting profiles, and see public content across Mixer.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative flex-1 max-w-md">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchParams((prev) => { prev.set("q", e.target.value); return prev; });
                }}
                placeholder="Search people and posts…"
                aria-label="Search people and posts"
                className="w-full rounded-2xl border border-slate-700 bg-slate-900/80 px-4 py-3 text-sm text-white outline-none focus:border-indigo-400"
              />
            </div>
            <div role="tablist" aria-label="Feed scope" className="flex rounded-full border border-slate-700 p-1 ml-4">
              <button
                type="button"
                role="tab"
                aria-selected={scope === "all"}
                onClick={() => setSearchParams((prev) => { prev.set("scope", "all"); return prev; })}
                className={`rounded-full px-3 py-1 text-xs font-semibold ${scope === "all" ? "bg-indigo-500 text-white" : "text-slate-300"}`}
              >
                All
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scope === "following"}
                onClick={() => setSearchParams((prev) => { prev.set("scope", "following"); return prev; })}
                className={`rounded-full px-3 py-1 text-xs font-semibold ${scope === "following" ? "bg-indigo-500 text-white" : "text-slate-300"}`}
              >
                Following
              </button>
            </div>
          </div>
        </div>
      </section>

      {searchQuery && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-300 uppercase tracking-[0.2em]">People</h2>
            {usersLoading && <span className="text-xs text-slate-500">Searching…</span>}
          </div>
          {usersError ? (
            <p role="alert" className="text-sm text-rose-300">{usersError}</p>
          ) : users.length === 0 && !usersLoading ? (
            <p className="text-sm text-slate-500">No people found matching “{searchQuery}”.</p>
          ) : (
            <div className="space-y-2">
              {users.map((person) => (
                <div
                  key={person.id}
                  className="flex items-center justify-between rounded-2xl border border-slate-700 bg-slate-900/80 px-4 py-3"
                >
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-full bg-gradient-to-br from-indigo-500 to-pink-500 flex items-center justify-center text-sm font-bold text-white">
                      {(person.firstName || person.username || "?")[0]?.toUpperCase()}
                    </div>
                    <div>
                      <Link
                        to={`/profile/${encodeURIComponent(person.username)}`}
                        className="text-sm font-medium text-white hover:text-indigo-300"
                      >
                        {[person.firstName, person.lastName].filter(Boolean).join(" ") || person.username}
                      </Link>
                      <p className="text-xs text-slate-400">@{person.username}</p>
                    </div>
                  </div>
                  <FollowButton targetLegacyId={person.id} viewerLegacyId={legacyUserId} />
                </div>
              ))}
              {users.length < usersTotal && (
                <div className="flex items-center justify-between gap-3">
           <p className="text-xs text-slate-500">Showing {users.length} of {usersTotal} people.</p>
                  <button
             type="button"
             onClick={() => void loadMoreUsers()}
             disabled={usersLoadingMore}
             className="rounded-full border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-200 disabled:opacity-50"
           >
             {usersLoadingMore ? "Loading…" : "Load more people"}
           </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {searchQuery && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-300 uppercase tracking-[0.2em]">Posts</h2>
            {postSearchLoading && <span className="text-xs text-slate-500">Searching…</span>}
          </div>
          {postSearchError ? (
            <p role="alert" className="text-sm text-rose-300">{postSearchError}</p>
          ) : postResults.length === 0 && !postSearchLoading ? (
            <p className="text-sm text-slate-500">No posts found matching “{searchQuery}”.</p>
          ) : (
            <div className="space-y-4">
              {postResults.map((post) => (
                <article key={post.id} className="rounded-[28px] border border-white/10 bg-slate-950/80 p-5 shadow-xl shadow-black/20">
                  <h3 className="text-lg font-semibold text-white">{post.title}</h3>
                  {post.description && <p className="mt-1 text-sm text-slate-300">{post.description}</p>}
                  {Array.isArray(post.tags) && post.tags.length > 0 && (
                    <p className="mt-2 text-xs text-indigo-300">{post.tags.map((t) => `#${t}`).join(" ")}</p>
                  )}
                  <p className="mt-2 text-xs text-slate-500">by {post.author?.username ?? "Mixer user"} · {post.createdAt ? new Date(post.createdAt).toLocaleDateString() : ""}</p>
                </article>
              ))}
              {postResults.length < postResultsTotal && (
                <div className="flex items-center justify-between gap-3">
           <p className="text-xs text-slate-500">Showing {postResults.length} of {postResultsTotal} posts.</p>
                  <button
             type="button"
             onClick={() => void loadMorePosts()}
             disabled={postSearchLoadingMore}
             className="rounded-full border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-200 disabled:opacity-50"
                  >
             {postSearchLoadingMore ? "Loading…" : "Load more posts"}
           </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {error && (
        <div role="alert" className="rounded-[24px] border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-300">
          {error}
          <button type="button" onClick={() => void loadFeed(0, true)} className="ml-3 underline">Retry</button>
        </div>
      )}

      {!error && posts.length === 0 && !searchQuery && (
        <div className="rounded-[24px] border border-slate-800 bg-slate-900/70 p-6 text-sm text-slate-400">
          <p>No public posts yet. Be the first to share something.</p>
        </div>
      )}

      <div className="space-y-4">
        {posts.map((post) => (
          <article key={post.id} className="rounded-[28px] border border-white/10 bg-slate-950/80 p-5 shadow-xl shadow-black/20">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold text-white">{post.title}</h3>
                {post.description && <p className="mt-1 text-sm text-slate-300">{post.description}</p>}
                {Array.isArray(post.tags) && post.tags.length > 0 && (
                  <p className="mt-2 text-xs text-indigo-300">{post.tags.map((t) => `#${t}`).join(" ")}</p>
                )}
                <p className="mt-2 text-xs text-slate-500">by {post.author?.username ?? "Mixer user"} · {post.createdAt ? new Date(post.createdAt).toLocaleDateString() : ""}</p>
              </div>
            </div>
          </article>
        ))}
      </div>

      {posts.length < total && (
        <button
          type="button"
          onClick={() => void loadFeed(posts.length, false)}
          disabled={loading}
          className="w-full rounded-full border border-slate-700 px-4 py-3 text-sm font-semibold text-slate-200 disabled:opacity-50"
        >
          {loading ? "Loading more…" : "Load more posts"}
        </button>
      )}
    </div>
  );
}
