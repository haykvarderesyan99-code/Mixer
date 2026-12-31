import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import BrandMark from "./components/BrandMark";
import { useAuth } from "./lib/auth-context";
import { getUserSettings, updateUserSettings } from "./api";
import { useChats } from "./hooks/useChats";

type NavItem = { to: string; label: string; icon: string; end?: boolean };

/** One navigation model for the whole product. Order matches the user's mental flow. */
const primaryNav: NavItem[] = [
  { to: "/", label: "Home", icon: "🏠", end: true },
  { to: "/explore", label: "Explore", icon: "🔍" },
  { to: "/messages", label: "Messages", icon: "💬" },
  { to: "/notifications", label: "Notifications", icon: "🔔" },
  { to: "/bots", label: "AI Workspace", icon: "✦" },
  { to: "/academy", label: "Academy", icon: "🎓" },
  { to: "/favorites", label: "Saved", icon: "🔖" },
];

const accountNav: NavItem[] = [
  { to: "/profile", label: "Profile", icon: "👤" },
  { to: "/settings", label: "Settings", icon: "⚙️" },
];

const pageTitles: Array<{ match: string; title: string }> = [
  { match: "/explore", title: "Explore" },
  { match: "/post", title: "Post" },
  { match: "/messages", title: "Messages" },
  { match: "/notifications", title: "Notifications" },
  { match: "/bots", title: "AI Workspace" },
  { match: "/academy", title: "Academy" },
  { match: "/favorites", title: "Saved" },
  { match: "/profile", title: "Profile" },
  { match: "/settings", title: "Settings" },
  { match: "/about", title: "About" },
];

function NavEntry({ item, badge = 0 }: { item: NavItem; badge?: number }) {
  return (
    <NavLink
      to={item.to}
      end={item.end}
      className={({ isActive }) =>
        `group flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-medium transition focus-visible:outline-none ${isActive
          ? "bg-gradient-to-r from-indigo-500/25 to-pink-500/15 text-white shadow-inner shadow-white/5 ring-1 ring-white/10"
          : "text-slate-400 hover:bg-white/5 hover:text-white"
        }`
      }
    >
      <span aria-hidden="true" className="w-5 text-center text-base">{item.icon}</span>
      <span className="flex-1">{item.label}</span>
      {badge > 0 ? (
        <span
          className="rounded-full bg-pink-500 px-2 py-0.5 text-[10px] font-bold text-white"
          aria-label={`${badge} unread message${badge === 1 ? "" : "s"}`}
        >
          {badge > 99 ? "99+" : badge}
        </span>
      ) : null}
    </NavLink>
  );
}

export default function Layout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { signOut, loading, user, configured } = useAuth();
  const { totalUnread: unreadMessages } = useChats(configured && user?.id ? user.id : undefined);
  const [theme, setTheme] = useState<"dark" | "light">(() =>
    typeof window !== "undefined" ? ((window.localStorage.getItem("mixer-theme") as "dark" | "light") || "dark") : "dark",
  );
  const exploreQuery = location.pathname === "/explore"
    ? new URLSearchParams(location.search).get("q") ?? ""
    : "";

  const submitHeaderSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const query = String(data.get("q") ?? "").trim();
    navigate(query ? `/explore?q=${encodeURIComponent(query)}` : "/explore");
  };

  // Load cross-device theme preference from the backend on first mount.
  useEffect(() => {
    if (!user || !configured) return;
    let active = true;
    void (async () => {
      try {
        const serverSettings = await getUserSettings();
        if (active && serverSettings && typeof serverSettings === "object") {
          const darkMode = serverSettings.darkMode;
          if (typeof darkMode === "boolean") {
            setTheme(darkMode ? "dark" : "light");
          }
        }
      } catch {
        // Fall back to localStorage seed already in state.
      }
    })();
    return () => { active = false; };
  }, [user, configured]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem("mixer-theme", theme);
    if (user) {
      void updateUserSettings({ darkMode: theme === "dark" }).catch(() => {
        // Server save failed; localStorage copy persists.
      });
    }
  }, [theme, user]);

  useEffect(() => {
    if (configured && !loading && !user) navigate("/login", { replace: true });
  }, [configured, loading, navigate, user]);

  const title = useMemo(() => {
    const hit = pageTitles.find((entry) => location.pathname.startsWith(`/${entry.match.slice(1)}`));
    return hit?.title ?? "Home";
  }, [location.pathname]);

  const handleLogout = async () => {
    await signOut();
    navigate("/login");
  };

  const displayName = user?.user_metadata?.display_name || user?.user_metadata?.username || user?.email?.split("@")[0] || null;

  return (
    <div className="min-h-screen text-slate-100">
      <div className="mx-auto flex min-h-screen max-w-[1400px] flex-col gap-4 p-3 sm:p-4 lg:flex-row lg:p-6">
        <aside className="flex w-full flex-col gap-6 rounded-[28px] border border-white/10 bg-slate-950/80 p-5 shadow-2xl shadow-black/30 backdrop-blur lg:sticky lg:top-6 lg:h-[calc(100vh-3rem)] lg:w-64 lg:shrink-0">
          <div className="flex items-center gap-3">
            <BrandMark size="md" />
            <div className="min-w-0">
              <p className="truncate text-base font-semibold tracking-tight text-white">Mixer</p>
              <p className="truncate text-xs text-slate-400">Hyperversa</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => navigate("/messages?new=1")}
            className="flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-indigo-500 to-pink-500 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/20 transition hover:opacity-95 focus-visible:outline-none"
          >
            <span aria-hidden="true">+</span> New chat
          </button>

          <nav aria-label="Primary" className="space-y-1">
            {primaryNav.map((item) => (
              <NavEntry
                key={item.to}
                item={item}
                badge={item.to === "/messages" ? unreadMessages : 0}
              />
            ))}
          </nav>

          <nav aria-label="Account" className="mt-auto space-y-1 border-t border-white/10 pt-4">
            {accountNav.map((item) => <NavEntry key={item.to} item={item} />)}
          </nav>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <header className="flex flex-wrap items-center justify-between gap-3 rounded-[24px] border border-white/10 bg-slate-950/70 px-5 py-3 backdrop-blur">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-[0.28em] text-pink-400">{title}</p>
              {displayName ? <p className="truncate text-sm text-slate-300">Signed in as {displayName}</p> : null}
            </div>
            <div className="flex items-center gap-2">
              <form onSubmit={submitHeaderSearch} role="search" className="hidden sm:block">
                <input
                  key={exploreQuery}
                  type="search"
                  name="q"
                  defaultValue={exploreQuery}
                  placeholder="Search people and posts…"
                  aria-label="Search people and posts"
                  className="w-48 rounded-full border border-slate-700 bg-slate-900/70 px-4 py-1.5 text-xs text-white outline-none placeholder:text-slate-500 focus:border-indigo-400 lg:w-64"
                />
              </form>
              <button
                type="button"
                onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
                className="rounded-full border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-white/5"
              >
                {theme === "dark" ? "Light" : "Dark"} theme
              </button>
              {user ? (
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="rounded-full border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-white/5"
                >
                  Sign out
                </button>
              ) : null}
            </div>
          </header>

          <main className="min-w-0">
            {configured === false ? (
              <div role="status" className="mb-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
                Mixer is running in preview mode. Some features need an account connection.
              </div>
            ) : null}
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
