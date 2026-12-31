import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { deleteAccount, getAccountPrivacy, getBlockedUsers, getUserSettings, setAccountPrivacy, unblockUser, updateUserSettings, type BlockedUserItem } from "../src/api";
import { useAuth } from "../src/lib/auth-context";
import { supabase, supabaseConfigured } from "../src/lib/supabase";
import type { SettingsData } from "../src/types";
import AccountLinkPanel from "../src/components/AccountLinkPanel";

const SETTINGS_STORAGE_KEY = "mixer-settings-v1";
const defaultSettings: SettingsData = {
  darkMode: true,
  motion: true,
  activityStatus: true,
  communityAlerts: true,
  emailNotifications: true,
  smsNotifications: false,
  profileVisibility: false,
};

export default function SettingsPage() {
  const navigate = useNavigate();
  const [settings, setSettings] = useState<SettingsData>(() => {
    if (typeof window === "undefined") return defaultSettings;
    try {
      const saved = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      return saved ? { ...defaultSettings, ...JSON.parse(saved) } : defaultSettings;
    } catch {
      return defaultSettings;
    }
  });
  const { legacyUserId, session, configured, signOut } = useAuth();
  const [blockedUsers, setBlockedUsers] = useState<BlockedUserItem[]>([]);
  const [blocksLoading, setBlocksLoading] = useState(false);
  const [blocksError, setBlocksError] = useState<string | null>(null);
  const [unblockingId, setUnblockingId] = useState<number | null>(null);
  const [accountPrivacy, setAccountPrivacyState] = useState<{ isAccountPrivate: boolean } | null>(null);
  const [privacyLoading, setPrivacyLoading] = useState(false);
  const [privacyError, setPrivacyError] = useState<string | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // Password change (Supabase identity). Only available when a session exists.
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  // Email change (Supabase identity). Requires email verification.
  const [newEmail, setNewEmail] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailSuccess, setEmailSuccess] = useState<string | null>(null);

  const handlePasswordChange = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPasswordError(null);
    setPasswordSuccess(null);
    if (newPassword.length < 8) { setPasswordError("Password must be at least 8 characters."); return; }
    if (newPassword !== confirmPassword) { setPasswordError("Passwords do not match."); return; }
    if (!session || !supabaseConfigured) { setPasswordError("Sign in to change your password."); return; }
    setPasswordBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setPasswordSuccess("Password updated successfully.");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : "Could not update the password.");
    } finally {
      setPasswordBusy(false);
    }
  };

  const handleEmailChange = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setEmailError(null);
    setEmailSuccess(null);
    const email = newEmail.trim();
    if (!email) { setEmailError("Email address is required."); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setEmailError("Please enter a valid email address."); return; }
    if (!session || !supabaseConfigured) { setEmailError("Sign in to change your email."); return; }
    setEmailBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ email });
      if (error) throw error;
      setEmailSuccess("A confirmation email has been sent to " + email + ". Please check your inbox and verify the new address before it takes effect.");
      setNewEmail("");
    } catch (err) {
      setEmailError(err instanceof Error ? err.message : "Could not change the email.");
    } finally {
      setEmailBusy(false);
    }
  };

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    }
  }, [settings]);

  useEffect(() => {
    if (legacyUserId === null) return;
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      setBlocksLoading(true);
      setBlocksError(null);
      try {
        const rows = await getBlockedUsers();
        if (active) setBlockedUsers(rows);
      } catch {
        if (active) setBlocksError("Could not load blocked users.");
      } finally {
        if (active) setBlocksLoading(false);
      }
    })();
    return () => { active = false; };
  }, [legacyUserId]);

  useEffect(() => {
    if (legacyUserId === null) return;
    let active = true;
    void (async () => {
      setPrivacyLoading(true);
      setPrivacyError(null);
      try {
        const privacy = await getAccountPrivacy();
        if (active) setAccountPrivacyState(privacy);
      } catch {
        if (active) setPrivacyError("Could not load profile visibility.");
      } finally {
        if (active) setPrivacyLoading(false);
      }
    })();
    return () => { active = false; };
  }, [legacyUserId]);

  useEffect(() => {
    if (legacyUserId === null) return;
    let active = true;
    void (async () => {
      setSettingsLoading(true);
      try {
        const serverSettings = await getUserSettings();
        if (active && serverSettings && typeof serverSettings === "object") {
          const merged = { ...defaultSettings, ...serverSettings };
          setSettings(merged as SettingsData);
        }
      } catch {
        // Fall back to localStorage seed already in state.
      } finally {
        if (active) setSettingsLoading(false);
      }
    })();
    return () => { active = false; };
  }, [legacyUserId]);

  const handleUnblock = async (blockedId: number) => {
    setBlocksError(null);
    setUnblockingId(blockedId);
    try {
      await unblockUser(blockedId);
      setBlockedUsers((prev) => prev.filter((b) => b.blockedId !== blockedId));
    } catch {
      setBlocksError("Could not unblock the user. Please try again.");
    } finally {
      setUnblockingId(null);
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmation !== "DELETE") return;
    setDeleteError(null);
    setDeleting(true);
    try {
      await deleteAccount();
      await signOut();
      try {
        window.localStorage.removeItem(SETTINGS_STORAGE_KEY);
      } catch {
        // Ignore localStorage cleanup failures.
      }
      navigate("/login", { replace: true });
    } catch (error) {
      setDeleting(false);
      if (error instanceof Error && error.message) {
        setDeleteError(error.message);
      } else {
        setDeleteError("Account deletion failed. Please try again.");
      }
    }
  };

  const toggle = async (key: keyof SettingsData) => {
    setSettings((prev: SettingsData) => ({ ...prev, [key]: !prev[key] }));
    if (legacyUserId === null) return;
    try {
      const next = { ...settings, [key]: !settings[key] };
      await updateUserSettings(next);
    } catch {
      // Server save failed; localStorage copy persists via the settings effect.
    }
  };

  return (
    <div className="space-y-6">
      {settingsLoading && (
        <p role="status" className="rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm text-slate-400">
          Loading your settings…
        </p>
      )}
      <section className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20">
        <div>
          <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Account settings</p>
          <h1 className="mt-2 text-3xl font-semibold text-white">Secure your Mixer account</h1>
          <p className="mt-3 text-sm text-slate-400">Update profile security, two-factor authentication, and account identity in one place.</p>
          <p className="mt-2 text-xs text-slate-500">
            Appearance, privacy and notification toggles below are saved in this browser. Blocked users are persisted on the server for your account.
          </p>
          <p className="mt-2 text-xs text-slate-400">
            Edit your bio, avatar, display name, and username on your{" "}
            <Link to="/profile" className="text-indigo-400 hover:text-indigo-300 underline">profile page</Link>.
          </p>
        </div>

        <div className="mt-6 grid gap-4 lg:grid-cols-3">
          <div className="rounded-[24px] border border-slate-800 bg-slate-900/80 p-5">
            <p className="text-sm font-semibold text-white">Change password</p>
            <p className="mt-3 text-sm text-slate-400">
              Updates the password on your Mixer identity. Requires an active session.
            </p>
            {!session || !configured ? (
              <p className="mt-4 text-sm text-slate-400">Sign in to change your password.</p>
            ) : (
              <form onSubmit={(event) => void handlePasswordChange(event)} className="mt-4 space-y-3">
                <label className="block text-sm text-slate-300">
                  New password
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    autoComplete="new-password"
                    minLength={8}
                    className="mt-1 w-full rounded-2xl border border-slate-700 bg-slate-900/80 px-4 py-2 text-sm text-white outline-none focus:border-indigo-400"
                  />
                </label>
                <label className="block text-sm text-slate-300">
                  Confirm password
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                    minLength={8}
                    className="mt-1 w-full rounded-2xl border border-slate-700 bg-slate-900/80 px-4 py-2 text-sm text-white outline-none focus:border-indigo-400"
                  />
                </label>
                {passwordError && <p role="alert" className="text-sm text-rose-400">{passwordError}</p>}
                {passwordSuccess && <p role="status" className="text-sm text-emerald-300">{passwordSuccess}</p>}
                <button
                  type="submit"
                  disabled={passwordBusy}
                  className="rounded-full bg-gradient-to-r from-indigo-500 to-pink-500 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {passwordBusy ? "Updating…" : "Update password"}
                </button>
              </form>
            )}
          </div>
          <div className="rounded-[24px] border border-slate-800 bg-slate-900/80 p-5">
            <p className="text-sm font-semibold text-white">Change email</p>
            <p className="mt-3 text-sm text-slate-400">
              Updates the email address on your Supabase identity. A confirmation email is sent to the new address.
            </p>
            {!session || !configured ? (
              <p className="mt-4 text-sm text-slate-400">Sign in to change your email.</p>
            ) : (
              <form onSubmit={(event) => void handleEmailChange(event)} className="mt-4 space-y-3">
                <label className="block text-sm text-slate-300">
                  New email address
                  <input
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    autoComplete="email"
                    className="mt-1 w-full rounded-2xl border border-slate-700 bg-slate-900/80 px-4 py-2 text-sm text-white outline-none focus:border-indigo-400"
                  />
                </label>
                {emailError && <p role="alert" className="text-sm text-rose-400">{emailError}</p>}
                {emailSuccess && <p role="status" className="text-sm text-emerald-300">{emailSuccess}</p>}
                <button
                  type="submit"
                  disabled={emailBusy}
                  className="rounded-full bg-gradient-to-r from-indigo-500 to-pink-500 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {emailBusy ? "Sending…" : "Change email"}
                </button>
              </form>
            )}
          </div>
          <AccountLinkPanel />
        </div>
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20">
          <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Appearance</p>
          <h2 className="mt-2 text-2xl font-semibold text-white">Customize the Mixer look</h2>
          <div className="mt-6 space-y-4">
            {[
              { label: "Dark mode", key: "darkMode" },
              { label: "Smooth motion", key: "motion" },
              { label: "Activity status", key: "activityStatus" },
            ].map((item) => (
              <div key={item.key} className="flex items-center justify-between rounded-3xl border border-slate-700 bg-slate-900/80 px-4 py-4">
                <div>
                  <p className="font-semibold text-white">{item.label}</p>
                  <p className="text-sm text-slate-400">Control your interface style.</p>
                </div>
                <button type="button" onClick={() => toggle(item.key as keyof typeof settings)} className={`h-10 w-16 rounded-full transition ${settings[item.key as keyof typeof settings] ? "bg-indigo-500" : "bg-slate-700"}`}>
                  <span className={`block h-8 w-8 rounded-full bg-white transition ${settings[item.key as keyof typeof settings] ? "translate-x-8" : "translate-x-0"}`} />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20">
          <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Privacy</p>
          <h2 className="mt-2 text-2xl font-semibold text-white">Manage profile visibility</h2>
          <div className="mt-6 space-y-4">
            <div className="rounded-3xl border border-slate-700 bg-slate-900/80 p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="font-semibold text-white">Profile visibility</p>
                  <p className="text-sm text-slate-400">Limit who can see your profile.</p>
                </div>
                <button
                  type="button"
                  disabled={privacyLoading}
                  onClick={async () => {
                    if (accountPrivacy === null) return;
                    setPrivacyError(null);
                    try {
                      const updated = await setAccountPrivacy(!accountPrivacy.isAccountPrivate);
                      setAccountPrivacyState(updated);
                      setSettings((prev) => ({ ...prev, profileVisibility: updated.isAccountPrivate }));
                    } catch {
                      setPrivacyError("Could not update profile visibility. Try again.");
                    }
                  }}
                  className={`h-10 w-16 rounded-full transition ${accountPrivacy?.isAccountPrivate ? "bg-indigo-500" : "bg-slate-700"} ${privacyLoading ? "opacity-50" : ""}`}
                >
                  <span className={`block h-8 w-8 rounded-full bg-white transition ${accountPrivacy?.isAccountPrivate ? "translate-x-8" : "translate-x-0"}`} />
                </button>
              </div>
              {privacyLoading && <p className="mt-2 text-xs text-slate-400">Updating…</p>}
              {privacyError && <p className="mt-2 text-xs text-rose-400">{privacyError}</p>}
            </div>
            <div className="rounded-3xl border border-slate-700 bg-slate-900/80 p-4">
              <div>
                <p className="font-semibold text-white">Message permissions</p>
                <p className="text-sm text-slate-400">
                  {accountPrivacy?.isAccountPrivate
             ? "Your account is private: people who are not already in a conversation with you cannot start a new one."
             : "Your account is public: people who can find your profile can start a new conversation with you."}
                </p>
                <p className="mt-1 text-xs text-slate-500">Controlled by the Profile visibility setting above.</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Notifications</p>
            <h2 className="mt-2 text-2xl font-semibold text-white">Stay informed with Mixer alerts</h2>
          </div>
        </div>

        <div className="mt-6 space-y-4">
          {[
            { label: "Community activity", key: "communityAlerts" },
            { label: "Email notifications", key: "emailNotifications" },
            { label: "SMS updates", key: "smsNotifications" },
          ].map((item) => (
            <div key={item.key} className="flex items-center justify-between rounded-3xl border border-slate-700 bg-slate-900/80 px-4 py-4">
              <div>
                <p className="font-semibold text-white">{item.label}</p>
                <p className="text-sm text-slate-400">Enable alerts for your selected channels.</p>
              </div>
              <button type="button" onClick={() => toggle(item.key as keyof typeof settings)} className={`h-10 w-16 rounded-full transition ${settings[item.key as keyof typeof settings] ? "bg-indigo-500" : "bg-slate-700"}`}>
                <span className={`block h-8 w-8 rounded-full bg-white transition ${settings[item.key as keyof typeof settings] ? "translate-x-8" : "translate-x-0"}`} />
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm uppercase tracking-[0.3em] text-pink-400">Blocked users</p>
            <h2 className="mt-2 text-2xl font-semibold text-white">Manage blocked contacts</h2>
          </div>
        </div>

        <div className="mt-6 space-y-3">
          {legacyUserId === null && <p className="text-sm text-slate-400">Sign in to manage blocked accounts.</p>}
          {blocksLoading && <p className="text-sm text-slate-400">Loading blocked accounts…</p>}
          {blocksError && (
            <p role="alert" className="text-sm text-rose-400">{blocksError}</p>
          )}
          {!blocksLoading && !blocksError && legacyUserId !== null && blockedUsers.length === 0 && (
            <p className="text-sm text-slate-400">You have not blocked anyone.</p>
          )}
          {blockedUsers.map((item) => (
            <div key={item.id} className="flex items-center justify-between rounded-3xl border border-slate-700 bg-slate-900/80 px-4 py-4">
              <div>
                <p className="font-semibold text-white">{item.user?.username ?? "Mixer user"}</p>
                <p className="text-sm text-slate-400">Blocked</p>
              </div>
              <button
                type="button"
                disabled={unblockingId === item.blockedId}
                onClick={() => void handleUnblock(item.blockedId)}
                className="rounded-full bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition disabled:opacity-50"
              >
                {unblockingId === item.blockedId ? "Working…" : "Unblock"}
              </button>
            </div>
          ))}
        </div>
      </section>

      {session && configured && (
        <section className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-2xl shadow-black/20">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm uppercase tracking-[0.3em] text-rose-400">Danger zone</p>
              <h2 className="mt-2 text-2xl font-semibold text-white">Delete your account</h2>
            </div>
          </div>
          <div className="mt-4 space-y-4">
            <p className="text-sm text-slate-300">
              Deactivating your account will soft-delete your profile and associated data. You will be signed out and will
              no longer be able to sign in with this account. This action cannot be undone from the app.
            </p>
            {deleteError && (
              <p role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
                {deleteError}
              </p>
            )}
            <button
              type="button"
              disabled={deleting}
              onClick={() => {
                setDeleteError(null);
                setDeleteConfirmation("");
                setShowDeleteConfirm(true);
              }}
              className={`w-full rounded-2xl border border-rose-500/50 px-4 py-3 text-sm font-semibold text-rose-300 hover:bg-rose-500/10 transition disabled:opacity-50`}
            >
              {deleting ? "Deleting…" : "Delete account"}
            </button>
            {showDeleteConfirm && (
              <div className="space-y-3 rounded-xl border border-rose-500/50 bg-rose-500/10 p-4">
                <p className="text-sm text-slate-300">
                  Type <span className="font-mono text-rose-300">DELETE</span> to confirm you want to delete your account:
                </p>
                <input
                  type="text"
                  value={deleteConfirmation}
                  onChange={(event) => setDeleteConfirmation(event.target.value)}
                  disabled={deleting}
                  maxLength={6}
                  className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-900/80 px-4 py-3 text-sm text-white outline-none focus:border-rose-500"
                />
                <button
                  type="button"
                  disabled={deleting || deleteConfirmation !== "DELETE"}
                  onClick={handleDeleteAccount}
                  className="w-full rounded-full border border-rose-500 bg-rose-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50 disabled:bg-slate-700 disabled:border-slate-700 transition"
                >
                  {deleting ? "Deleting…" : "Delete my account"}
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => {
             setShowDeleteConfirm(false);
             setDeleteConfirmation("");
                  }}
                  className="w-full rounded-full border border-slate-700 px-4 py-3 text-sm font-semibold text-slate-200 disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
