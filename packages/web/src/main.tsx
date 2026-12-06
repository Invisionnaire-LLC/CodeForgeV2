import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ClientProvider, createAppClient, desktop } from "./client.tsx";
import { loadLanguage } from "./i18n/locale.ts";
import { router } from "./router.tsx";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("index.html is missing #root");

const client = createAppClient();

// The macOS desktop window has no title bar: the top bar moves the window and leaves room for
// its buttons, except in full screen, where macOS hides them.
if (desktop?.insetTitleBar) {
  const html = document.documentElement;
  html.classList.add("inset-title-bar");
  desktop.onFullScreen?.((fullScreen) => html.classList.toggle("full-screen", fullScreen));
}

// The chosen language's catalog loads before the first render (M8); English needs no load.
void loadLanguage().then(() => {
  createRoot(root).render(
    <StrictMode>
      <ClientProvider client={client}>
        <RouterProvider router={router} />
      </ClientProvider>
    </StrictMode>,
  );
});
