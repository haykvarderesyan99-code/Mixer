import { useState, type FormEvent } from "react";
import {
  AccountLinkConflictError,
  AccountLinkInvalidCredentialsError,
  linkLegacyAccount,
  unlinkLegacyAccount,
} from "../api";
import { useAuth } from "../lib/auth-context";

type LinkState = "idle" | "submitting" | "linked" | "error";

/**
 * Explicit legacy-account linking (identity contract D5/D5a).
 * A signed-in Supabase user attaches a historical SQLite account by proving
 * ownership with legacy username + password. Linking discloses that it grants
 * access to that numeric account's historical data.
 */
export default function AccountLinkPanel() {
  const { legacyUserId, legacyProvisioningStatus } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [state, setState] = useState<LinkState>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [unlinked, setUnlinked] = useState(false);

  const canSubmit = username.trim().length > 0 && password.length > 0 && state !== "submitting";
  const isLinked = legacyUserId !== null && legacyProvisioningStatus === "ready" && !unlinked;

  const handleLink = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    setState("submitting");
    setMessage(null);
    try {
      const result = await linkLegacyAccount(username, password);
      setState("linked");
      setPassword("");
      setMessage(`Linked. Legacy account id ${result.userId} is now attached to this sign-in.`);
    } catch (error) {
      setState("error");
      if (error instanceof AccountLinkInvalidCredentialsError) {
        setMessage("Those legacy credentials were not accepted. Check the username and password.");
      } else if (error instanceof AccountLinkConflictError) {
        setMessage(error.message);
      } else {
        setMessage("Account linking failed. Please try again.");
      }
    }
  };

  const handleUnlink = async () => {
    setState("submitting");
    setMessage(null);
    try {
      await unlinkLegacyAccount();
      setUnlinked(true);
      setState("idle");
      setMessage("Your legacy account is no longer linked to this sign-in.");
    } catch (error) {
      setState("error");
      setMessage(error instanceof AccountLinkConflictError ? error.message : "Account unlinking failed. Please try again.");
    }
  };

  return (
    <div className="rounded-[24px] border border-slate-800 bg-slate-900/80 p-5">
      <p className="text-sm font-semibold text-white">Legacy account linking</p>
      <p className="mt-2 text-sm text-slate-400">
        Attach your original Mixer account to this sign-in to keep your existing posts, followers,
        and chats. Linking grants this sign-in access to that account&apos;s historical data.
      </p>

      {isLinked && !unlinked ? (
        <div className="mt-4 space-y-3">
          <p className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
            A legacy account is linked to this sign-in.
          </p>
          <button
            type="button"
            onClick={handleUnlink}
            disabled={state === "submitting"}
            className="rounded-full border border-rose-500/60 px-4 py-2 text-sm font-semibold text-rose-300 transition hover:bg-rose-500/10 disabled:opacity-50"
          >
            {state === "submitting" ? "Working…" : "Unlink legacy account"}
          </button>
        </div>
      ) : (
        <form className="mt-4 space-y-3" onSubmit={handleLink}>
          <label className="block text-sm text-slate-300" htmlFor="legacy-username">
            Legacy username
            <input
              id="legacy-username"
              value={username}
              autoComplete="username"
              onChange={(event) => setUsername(event.target.value)}
              className="mt-1 w-full rounded-2xl border border-slate-700 bg-slate-950/80 px-4 py-3 text-sm text-white outline-none focus:border-indigo-400"
              placeholder="Your original Mixer username"
            />
          </label>
          <label className="block text-sm text-slate-300" htmlFor="legacy-password">
            Legacy password
            <input
              id="legacy-password"
              type="password"
              value={password}
              autoComplete="current-password"
              onChange={(event) => setPassword(event.target.value)}
              className="mt-1 w-full rounded-2xl border border-slate-700 bg-slate-950/80 px-4 py-3 text-sm text-white outline-none focus:border-indigo-400"
              placeholder="Password of the original account"
            />
          </label>
          <button
            type="submit"
            disabled={!canSubmit}
            className="rounded-full bg-gradient-to-r from-indigo-500 to-pink-500 px-5 py-3 text-sm font-semibold text-white transition disabled:opacity-50"
          >
            {state === "submitting" ? "Linking…" : "Link legacy account"}
          </button>
        </form>
      )}

      {message && (
        <p
          role="status"
          className={`mt-3 rounded-2xl border px-4 py-3 text-sm ${state === "error"
              ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
              : "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
            }`}
        >
          {message}
        </p>
      )}
    </div>
  );
}
