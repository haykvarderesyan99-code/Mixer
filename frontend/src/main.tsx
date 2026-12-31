import { lazy, StrictMode, Suspense, type ComponentType } from "react";
import { createRoot } from "react-dom/client";

import {
  createBrowserRouter,
  RouterProvider,
} from "react-router-dom";

import "./index.css";

import AuthGate from "./AuthGate";
import Layout from "./layout";

const pageFallback = (
  <main
    className="grid min-h-screen place-items-center bg-slate-950 text-sm text-slate-300"
    role="status"
    aria-live="polite"
  >
    Loading Mixer…
  </main>
);

function renderPage(importer: () => Promise<{ default: ComponentType }>) {
  const Page = lazy(importer);
  return (
    <Suspense fallback={pageFallback}>
      <Page />
    </Suspense>
  );
}

const router = createBrowserRouter([
  {
    path: "/",
    element: <Layout />,
    children: [
      {
        index: true,
        element: renderPage(() => import("./App")),
      },
      {
        path: "explore",
        element: renderPage(() => import("../pages/explore")),
      },
      {
        path: "post/:postId",
        element: renderPage(() => import("../pages/post")),
      },
      {
        path: "notifications",
        element: renderPage(() => import("../pages/notifications")),
      },

      {
        path: "messages",
        element: renderPage(() => import("../pages/messages")),
      },
      {
        path: "favorites",
        element: renderPage(() => import("../pages/favorites")),
      },
      {
        path: "bots",
        element: renderPage(() => import("../pages/bots")),
      },
      {
        path: "academy",
        element: renderPage(() => import("../pages/academy")),
      },
      {
        path: "profile",
        element: renderPage(() => import("../pages/profile")),
      },
      {
        path: "profile/:username",
        element: renderPage(() => import("../pages/profile")),
      },
      {
        path: "settings",
        element: renderPage(() => import("../pages/settings")),
      },
      {
        path: "about",
        element: renderPage(() => import("../pages/about")),
      },
    ],
  },
  {
    path: "/signup",
    element: renderPage(() => import("../pages/signup")),
  },
  {
    path: "/login",
    element: renderPage(() => import("../pages/login")),
  },
  {
    path: "*",
    element: renderPage(() => import("../pages/notfound")),
  },
]);


createRoot(
  document.getElementById("root")!
).render(

  <StrictMode>
    <AuthGate><RouterProvider router={router} /></AuthGate>
  </StrictMode>

);