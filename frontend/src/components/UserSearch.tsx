import { useEffect, useRef } from "react";
import { useUserSearch } from "../hooks/useUserSearch";
import type { Profile } from "../types/database";

type Props = {
  currentUserId?: string;
  onSelect?: (profile: Profile) => void;
  placeholder?: string;
  autoFocus?: boolean;
};

export default function UserSearch({ currentUserId, onSelect, placeholder = "Search users…", autoFocus = false }: Props) {
  const { results, loading, error, query, search, clear } = useUserSearch();
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!value.trim()) {
      clear();
      return;
    }
    debounceRef.current = setTimeout(() => {
      void search(value);
    }, 300);
  };

  const filtered = currentUserId
    ? results.filter((p) => p.id !== currentUserId)
    : results;

  return (
    <div className="relative">
      <div className="flex items-center gap-2 rounded-2xl border border-slate-700 bg-slate-800/80 px-3 py-2">
        <span className="text-slate-400">🔎</span>
        <input
          ref={inputRef}
          type="search"
          onChange={handleChange}
          placeholder={placeholder}
          autoComplete="off"
          className="flex-1 bg-transparent text-sm text-white outline-none placeholder:text-slate-500"
        />
        {loading && <span className="text-xs text-slate-400">…</span>}
        {query && !loading && (
          <button type="button" onClick={clear} className="text-slate-500 hover:text-slate-300" aria-label="Clear search">
            ✕
          </button>
        )}
      </div>

      {error && (
        <p className="mt-2 text-xs text-rose-400">{error}</p>
      )}

      {filtered.length > 0 && (
        <ul className="absolute left-0 right-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
          {filtered.map((profile) => (
            <li key={profile.id}>
              <button
                type="button"
                onClick={() => { onSelect?.(profile); clear(); }}
                className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-white/8"
              >
                {profile.avatar_url ? (
                  <img
                    src={profile.avatar_url}
                    alt={profile.display_name ?? profile.username ?? "User"}
                    className="h-9 w-9 rounded-full object-cover"
                  />
                ) : (
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-pink-500 text-sm font-bold text-white">
                    {(profile.display_name ?? profile.username ?? "?")[0].toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-white">
                    {profile.display_name ?? profile.username ?? "Unknown"}
                  </p>
                  {profile.username && (
                    <p className="truncate text-xs text-slate-400">@{profile.username}</p>
                  )}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      {query.length >= 2 && !loading && filtered.length === 0 && !error && (
        <div className="mt-2 rounded-2xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm text-slate-400">
          No users found for "{query}"
        </div>
      )}
    </div>
  );
}

