import { lazy, Suspense, type ReactNode } from "react";

const AuthProvider = lazy(async () => {
  const { AuthProvider: provider } = await import("./lib/auth");
  return { default: provider };
});

export default function AuthGate({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <main
          className="grid min-h-screen place-items-center bg-slate-950 text-sm text-slate-300"
          role="status"
          aria-live="polite"
        >
          Restoring your session...
        </main>
      }
    >
      <AuthProvider>{children}</AuthProvider>
    </Suspense>
  );
}
