import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase, supabaseConfigured } from "./supabase";
import { AuthContext } from "./auth-context";
import type { LegacyProvisioningStatus } from "./auth-context";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:4002";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(supabaseConfigured);
  const [legacyUserId, setLegacyUserId] = useState<number | null>(null);
  const [legacyProvisioningStatus, setLegacyProvisioningStatus] =
    useState<LegacyProvisioningStatus>("idle");
  const provisioningRef = useRef<{
    accessToken: string;
    status: LegacyProvisioningStatus;
  } | null>(null);

  useEffect(() => {
    if (!supabaseConfigured) return;
    let active = true;
    const provision = (nextSession: Session | null) => {
      if (!active) return;
      setSession(nextSession);
      if (!nextSession?.access_token) {
        setLegacyUserId(null);
        setLegacyProvisioningStatus("idle");
        provisioningRef.current = null;
        return;
      }

      const accessToken = nextSession.access_token;
      if (
        provisioningRef.current?.accessToken === accessToken &&
        provisioningRef.current.status !== "failed"
      ) {
        return;
      }

      setLegacyUserId(null);
      setLegacyProvisioningStatus("provisioning");
      provisioningRef.current = { accessToken, status: "provisioning" };
      void (async () => {
        try {
          const response = await fetch(`${API_URL}/auth/supabase-provision`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
          });
          if (!response.ok) throw new Error("Legacy provisioning failed.");
          const result = await response.json() as { userId?: number };
          if (typeof result.userId !== "number") {
            throw new Error("Legacy provisioning identity is missing.");
          }
          if (!active || provisioningRef.current?.accessToken !== accessToken) return;
          provisioningRef.current = { accessToken, status: "ready" };
          setLegacyUserId(result.userId);
          setLegacyProvisioningStatus("ready");
        } catch {
          if (!active || provisioningRef.current?.accessToken !== accessToken) return;
          provisioningRef.current = { accessToken, status: "failed" };
          setLegacyUserId(null);
          setLegacyProvisioningStatus("failed");
        }
      })();
    };

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => provision(nextSession));
    void supabase.auth.getSession().then(({ data, error }) => {
      if (error) console.error("Supabase session restoration failed", error);
      provision(data.session);
      if (active) setLoading(false);
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const value = useMemo(() => ({
    session,
    user: session?.user ?? null,
    loading,
    configured: supabaseConfigured,
    legacyUserId,
    legacyProvisioningStatus,
    signOut: async () => {
      await supabase.auth.signOut();
      setSession(null);
      setLegacyUserId(null);
      setLegacyProvisioningStatus("idle");
      provisioningRef.current = null;
    },
  }), [loading, session, legacyUserId, legacyProvisioningStatus]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
