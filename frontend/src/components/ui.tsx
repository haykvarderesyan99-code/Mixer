/**
 * Mixer — Hyperversa shared design primitives.
 *
 * One visual language for every screen: a dark glass surface, indigo-to-pink
 * brand accents, consistent radii, spacing and focus rings. Pages compose these
 * instead of re-declaring their own panel and button styles.
 */
import type { ReactNode } from "react";

export const surface =
  "rounded-[28px] border border-white/10 bg-slate-950/70 shadow-2xl shadow-black/20 backdrop-blur";
export const subtleSurface = "rounded-2xl border border-slate-800 bg-slate-900/60";

export const brandGradient = "bg-gradient-to-r from-indigo-500 to-pink-500";

export const buttonBase =
  "inline-flex items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50";
export const buttonPrimary = `${buttonBase} ${brandGradient} text-white shadow-lg shadow-indigo-500/20 hover:opacity-95`;
export const buttonSecondary = `${buttonBase} border border-slate-700 text-slate-200 hover:bg-white/5`;

export const inputBase =
  "w-full rounded-2xl border border-slate-700 bg-slate-900/80 px-4 py-3 text-sm text-white placeholder:text-slate-500 outline-none transition focus:border-indigo-400";

export const eyebrow = "text-xs font-semibold uppercase tracking-[0.28em] text-pink-400";

/** Page header used by every top-level destination. */
export function PageHeader({
  eyebrowText,
  title,
  description,
  actions,
}: {
  eyebrowText: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className={`${surface} flex flex-col gap-4 p-6 sm:flex-row sm:items-end sm:justify-between`}>
      <div className="min-w-0">
        <p className={eyebrow}>{eyebrowText}</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl">{title}</h1>
        {description ? <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-400">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </header>
  );
}

/** Empty, loading and error states share one presentation. */
export function StateNotice({
  tone = "neutral",
  children,
  role,
}: {
  tone?: "neutral" | "error" | "success";
  children: ReactNode;
  role?: "status" | "alert";
}) {
  const toneClass =
    tone === "error"
      ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
      : tone === "success"
        ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-200"
        : "border-slate-800 bg-slate-900/60 text-slate-400";
  return (
    <div role={role} className={`rounded-2xl border px-5 py-4 text-sm ${toneClass}`}>
      {children}
    </div>
  );
}
