import { useState, useCallback, useRef } from "react";
import { supabase, supabaseConfigured } from "../lib/supabase";
import type { Profile } from "../types/database";

type SearchState = {
  results: Profile[];
  loading: boolean;
  error: string | null;
  query: string;
};

export function useUserSearch() {
  const searchVersion = useRef(0);
  const [state, setState] = useState<SearchState>({
    results: [],
    loading: false,
    error: null,
    query: "",
  });

  const search = useCallback(async (q: string) => {
    const query = q.trim();
    const version = ++searchVersion.current;
    setState((prev) => ({ ...prev, query }));

    if (!query || query.length < 2) {
      setState((prev) => ({ ...prev, results: [], error: null }));
      return;
    }

    if (!supabaseConfigured) {
      setState((prev) => ({ ...prev, error: "Supabase is not configured." }));
      return;
    }

    setState((prev) => ({ ...prev, loading: true, error: null }));

    try {
      const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
      const [usernameResult, displayNameResult] = await Promise.all([
        supabase
          .from("profiles")
          .select("id, username, display_name, avatar_url, bio, created_at, is_private")
          .ilike("username", pattern)
          .limit(20),
        supabase
          .from("profiles")
          .select("id, username, display_name, avatar_url, bio, created_at, is_private")
          .ilike("display_name", pattern)
          .limit(20),
      ]);

      if (usernameResult.error) throw usernameResult.error;
      if (displayNameResult.error) throw displayNameResult.error;
      const profilesById = new Map(
        [...usernameResult.data, ...displayNameResult.data].map((profile) => [profile.id, profile]),
      );

      if (version !== searchVersion.current) return;
      setState((prev) => ({
        ...prev,
        results: [...profilesById.values()] as Profile[],
        loading: false,
      }));
    } catch (err) {
      if (version !== searchVersion.current) return;
      setState((prev) => ({
        ...prev,
        results: [],
        loading: false,
        error: err instanceof Error ? err.message : "Search failed",
      }));
    }
  }, []);

  const clear = useCallback(() => {
    searchVersion.current += 1;
    setState({ results: [], loading: false, error: null, query: "" });
  }, []);

  return { ...state, search, clear };
}

