import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase, supabaseConfigured } from "./supabase";
import { AuthContext } from "./auth-context";
import type { LegacyProvisioningStatus } from "./auth-context";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:4002";
const PROVISION_TIMEOUT_MS = 15000;

async function readErrorMessage(response: Response): Promise<string | null> {
  try {
    const payload = await response.json() as { message?: unknown };
    return typeof payload?.message === "string" && payload.message.trim()
      ? payload.message.trim()
      : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(supabaseConfigured);
  const [legacyUserId, setLegacyUserId] = useState<number | null>(null);
  const [legacyProvisioningStatus, setLegacyProvisioningStatus] =
    useState<LegacyProvisioningStatus>("idle");
  const [legacyProvisioningError, setLegacyProvisioningError] = useState<string | null>(null);
  const provisioningRef = useRef<{
    accessToken: string;
    status: LegacyProvisioningStatus;
    requestKey: number;
  } | null>(null);
  const requestSeqRef = useRef(0);
  const activeRef = useRef(true);
  const sessionRef = useRef<Session | null>(null);

  const provision = useCallback(async (nextSession: Session | null, force = false) => {
    if (!activeRef.current) return;
    sessionRef.current = nextSession;
    setSession(nextSession);
    if (!nextSession?.access_token) {
      setLegacyUserId(null);
      setLegacyProvisioningStatus("idle");
      setLegacyProvisioningError(null);
      provisioningRef.current = null;
      return;
    }

    const accessToken = nextSession.access_token;
    if (!force && provisioningRef.current?.accessToken === accessToken) return;
    if (!force && provisioningRef.current?.status === "provisioning") return;

    const requestKey = ++requestSeqRef.current;
    setLegacyUserId(null);
    setLegacyProvisioningError(null);
    setLegacyProvisioningStatus("provisioning");
    provisioningRef.current = { accessToken, status: "provisioning", requestKey };
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), PROVISION_TIMEOUT_MS);

    try {
      const response = await fetch(`${API_URL}/auth/supabase-provision`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        signal: controller.signal,
      });
      if (!response.ok) {
        const message = await readErrorMessage(response);
        throw new Error(message ?? `Account linking failed (${response.status}).`);
      }
      const result = await response.json() as { userId?: unknown };
      if (typeof result.userId !== "number" || !Number.isSafeInteger(result.userId) || result.userId <= 0) {
        throw new Error("The backend did not return a valid linked account.");
      }
      if (!activeRef.current || provisioningRef.current?.requestKey !== requestKey) return;
      provisioningRef.current = { accessToken, status: "ready", requestKey };
      setLegacyUserId(result.userId);
      setLegacyProvisioningStatus("ready");
      setLegacyProvisioningError(null);
    } catch (error) {
      if (!activeRef.current || provisioningRef.current?.requestKey !== requestKey) return;
      provisioningRef.current = { accessToken, status: "failed", requestKey };
      setLegacyUserId(null);
      setLegacyProvisioningStatus("failed");
      setLegacyProvisioningError(
        error instanceof Error && error.name === "AbortError"
          ? "Account linking timed out. Check the backend and try again."
          : error instanceof TypeError
            ? "The Mixer API is unreachable. Check your connection and try again."
            : error instanceof Error && error.message
              ? error.message
              : "The account could not be linked to the Mixer API.",
      );
    } finally {
      window.clearTimeout(timeout);
    }
  }, []);

  useEffect(() => {
    if (!supabaseConfigured) return;
    activeRef.current = true;
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      void provision(nextSession);
    });
    void supabase.auth.getSession().then(({ data, error }) => {
      if (error) console.error("Supabase session restoration failed", error);
      void provision(data.session);
      if (activeRef.current) setLoading(false);
    });
    return () => {
      activeRef.current = false;
      listener.subscription.unsubscribe();
    };
  }, [provision]);

  const value = useMemo(() => ({
    session,
    user: session?.user ?? null,
    loading,
    configured: supabaseConfigured,
    legacyUserId,
    legacyProvisioningStatus,
    legacyProvisioningError,
    retryLegacyProvisioning: async () => {
      try {
        setLegacyProvisioningError(null);
        const { data: refreshed } = await supabase.auth.refreshSession();
        const { data } = refreshed.session ? { data: refreshed } : await supabase.auth.getSession();
        if (!data.session?.access_token) {
          throw new Error("Your session is no longer available. Sign in again and retry.");
        }
        await provision(data.session, true);
      } catch (error) {
        if (!activeRef.current) return;
        setLegacyProvisioningStatus("failed");
        setLegacyProvisioningError(
          error instanceof Error && error.message
            ? error.message
            : "Your session could not be refreshed. Sign in again and retry.",
        );
      }
    },
    signOut: async () => {
      await supabase.auth.signOut();
      setSession(null);
      setLegacyUserId(null);
      setLegacyProvisioningStatus("idle");
      setLegacyProvisioningError(null);
      provisioningRef.current = null;
    },
  }), [loading, session, legacyUserId, legacyProvisioningStatus, legacyProvisioningError, provision]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
