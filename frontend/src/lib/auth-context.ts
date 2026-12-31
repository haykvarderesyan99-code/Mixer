import { createContext, useContext } from "react";
import type { Session, User } from "@supabase/supabase-js";

export type LegacyProvisioningStatus = "idle" | "provisioning" | "ready" | "failed";
export type AuthContextValue = {
  session: Session | null;
  user: User | null;
  loading: boolean;
  configured: boolean;
  /**
   * Numeric SQLite Users.id resolved server-side from the Supabase UUID by
   * POST /auth/supabase-provision. Display/compat only — never a credential.
   * The Supabase access token (session.access_token) is the only bearer.
   */
  legacyUserId: number | null;
  legacyProvisioningStatus: LegacyProvisioningStatus;
  legacyProvisioningError: string | null;
  retryLegacyProvisioning: () => Promise<void>;
  signOut: () => Promise<void>;
};
export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used within AuthProvider");
  return value;
}
