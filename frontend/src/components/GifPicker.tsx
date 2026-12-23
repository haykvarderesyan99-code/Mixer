import { GiphyFetch } from "@giphy/js-fetch-api";
import type { IGif } from "@giphy/js-types";
import { useEffect, useMemo, useState } from "react";

type GifPickerProps = {
  onSelect: (gif: IGif) => void;
};

const apiKey = import.meta.env.VITE_GIPHY_API_KEY;

export default function GifPicker({ onSelect }: GifPickerProps) {
  const [term, setTerm] = useState("");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [gifs, setGifs] = useState<IGif[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(true);
  const [offset, setOffset] = useState(0);
  const fetcher = useMemo(() => apiKey ? new GiphyFetch(apiKey) : null, []);

  useEffect(() => {
    let cancelled = false;
    if (!fetcher) return;

    const request = query
      ? fetcher.search(query, { offset: 0, limit: 18, rating: "pg", type: "gifs" })
      : fetcher.trending({ offset: 0, limit: 18, rating: "pg", type: "gifs" });

    request
      .then(({ data, pagination }) => {
        if (cancelled) return;
        setGifs(data);
        setOffset(data.length);
        setHasMore(Boolean(pagination.total_count > data.length));
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setError(reason instanceof Error ? reason.message : "GIPHY could not load GIFs.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [fetcher, query]);

  if (!apiKey || !fetcher) {
    return (
      <div className="rounded-3xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm text-amber-100">
        Add <strong>VITE_GIPHY_API_KEY</strong> to <strong>.env.local</strong> to enable GIF search.
      </div>
    );
  }

  const loadMore = async () => {
    if (!fetcher || loading) return;
    setLoading(true);
    try {
      const request = query
        ? fetcher.search(query, { offset, limit: 18, rating: "pg", type: "gifs" })
        : fetcher.trending({ offset, limit: 18, rating: "pg", type: "gifs" });
      const { data, pagination } = await request;
      setGifs((current) => [...current, ...data]);
      setOffset((current) => current + data.length);
      setHasMore(pagination.total_count > offset + data.length);
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "GIPHY could not load GIFs.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-[28px] border border-pink-400/20 bg-slate-900 p-4 shadow-2xl shadow-black/30">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-white">GIFs for every mood</p>
          <p className="mt-1 text-xs text-slate-400">Trending now · PG rated</p>
        </div>
        <span className="text-xs font-semibold text-slate-400">Powered By GIPHY</span>
      </div>
      <form
        className="mt-4 flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setError("");
          setLoading(true);
          setQuery(term.trim());
        }}
      >
        <input
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          placeholder="Search GIPHY"
          className="min-w-0 flex-1 rounded-2xl border border-white/10 bg-slate-950 px-4 py-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-pink-400/50"
        />
        <button type="submit" className="rounded-2xl bg-pink-500 px-4 text-sm font-semibold text-white">
          Search
        </button>
      </form>
        {error ? (
          <div className="mt-3 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-3 text-sm text-rose-100">
            <p>GIFs are temporarily unavailable.</p>
            <button type="button" onClick={() => setQuery((value) => value)} className="mt-2 font-semibold underline">Try again</button>
          </div>
        ) : null}
        <div className="mt-4 max-h-80 overflow-y-auto rounded-2xl bg-slate-950/60 p-2">
          {gifs.length ? (
            <div className="grid grid-cols-3 gap-1.5">
              {gifs.map((gif) => (
                <button
                  key={gif.id}
                  type="button"
                  onClick={() => onSelect(gif)}
                  className="overflow-hidden rounded-xl bg-slate-900"
                  aria-label={`Send GIF ${gif.title || gif.id}`}
                >
                  <img
                    src={gif.images.fixed_width_small?.url ?? gif.images.fixed_width?.url}
                    alt={gif.title || "GIF"}
                    className="h-24 w-full object-cover"
                    loading="lazy"
                  />
                </button>
              ))}
            </div>
          ) : (
            <p className="p-6 text-center text-sm text-slate-400">
              {loading ? "Loading GIFs..." : "No GIFs found. Try another search."}
            </p>
          )}
          {hasMore ? (
            <button
              type="button"
              onClick={loadMore}
              disabled={loading}
              className="mt-2 w-full rounded-xl border border-white/10 py-2 text-xs font-semibold text-slate-300 disabled:opacity-50"
            >
              {loading ? "Loading..." : "Load more"}
            </button>
          ) : null}
        </div>
      <p className="mt-3 text-center text-[11px] text-slate-500">Select a GIF to send it to this chat</p>
    </div>
  );
}