import { Link } from "react-router-dom";
import { useAuth } from "./lib/auth-context";
import PersistentFeed from "./components/PersistentFeed";

export default function App() {
  const { user, configured, loading: authLoading } = useAuth();

  // Session contract §8: never render the sign-in card while the initial
  // session restoration is still in flight.
  if (configured && authLoading) {
    return (
      <main className="grid min-h-[60vh] place-items-center px-6 text-center text-slate-300" role="status" aria-live="polite">
        <p className="text-sm">Restoring your session…</p>
      </main>
    );
  }

  if (configured && !user) {
    return (
      <main className="grid min-h-[60vh] place-items-center px-6 text-center text-slate-200">
        <div className="max-w-md rounded-3xl border border-slate-700 bg-slate-950/80 p-8">
          <h1 className="text-2xl font-semibold text-white">Sign in to Mixer</h1>
          <p className="mt-3 text-sm text-slate-400">Your account is required to see your feed and send messages.</p>
          <Link to="/login" className="mt-6 inline-flex rounded-full bg-gradient-to-r from-indigo-500 to-pink-500 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/20">
            Go to sign in
          </Link>
        </div>
      </main>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-[28px] border border-white/10 bg-slate-900/80 p-6 shadow-2xl shadow-black/20">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Mixer Home</p>
            <h1 className="mt-2 text-3xl font-semibold text-white sm:text-4xl">Your feed</h1>
            <p className="mt-3 max-w-2xl text-sm text-slate-400 sm:text-base">
              See posts from people you follow and discover public content.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link to="/messages?new=1" className="rounded-full bg-gradient-to-r from-indigo-500 to-pink-500 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/20 transition hover:opacity-95">
              New message
            </Link>
          </div>
        </div>
      </section>

      <div className="relative">
        <PersistentFeed />
      </div>
    </div>
  );
}
