import { useState, useCallback } from "react";
import { supabase, supabaseConfigured } from "../lib/supabase";
import type { Profile } from "../types/database";

type SearchState = {
  results: Profile[];
  loading: boolean;
  error: string | null;
  query: string;
};

export function useUserSearch() {
  const [state, setState] = useState<SearchState>({
    results: [],
    loading: false,
    error: null,
    query: "",
  });

  const search = useCallback(async (q: string) => {
    const query = q.trim();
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
      const { data, error: qErr } = await supabase
        .from("profiles")
        .select("id, username, display_name, avatar_url, bio, created_at")
        .or(`username.ilike.%${query}%,display_name.ilike.%${query}%`)
        .limit(20);

      if (qErr) throw qErr;

      setState((prev) => ({
        ...prev,
        results: (data as Profile[]) ?? [],
        loading: false,
      }));
    } catch (err) {
      setState((prev) => ({
        ...prev,
        results: [],
        loading: false,
        error: err instanceof Error ? err.message : "Search failed",
      }));
    }
  }, []);

  const clear = useCallback(() => {
    setState({ results: [], loading: false, error: null, query: "" });
  }, []);

  return { ...state, search, clear };
}

