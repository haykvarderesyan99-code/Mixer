import PersistentChatWorkspace from "../src/components/PersistentChatWorkspace";
import { useAuth } from "../src/lib/auth-context";

/**
 * Dedicated messaging page. New Chat opens this workspace: the user searches for
 * a public profile and starts a real direct conversation through the Supabase
 * `create_direct_chat` RPC. It does not route to the AI assistant.
 */
export default function MessagesPage() {
  const { configured, loading, user } = useAuth();

  if (!configured) {
    return (
      <section className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 text-sm text-slate-400">
        Messaging requires a connected Mixer account. Configure Supabase to enable conversations.
      </section>
    );
  }

  if (loading) {
    return (
      <section role="status" className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 text-sm text-slate-400">
        Checking your session…
      </section>
    );
  }

  if (!user?.id) {
    return (
      <section className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 text-sm text-slate-400">
        Sign in to open your conversations.
      </section>
    );
  }

  return <PersistentChatWorkspace userId={user.id} />;
}
