import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ClientProvider, createAppClient } from "./client.tsx";
import { router } from "./router.tsx";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("index.html is missing #root");

const client = createAppClient();

createRoot(root).render(
  <StrictMode>
    <ClientProvider client={client}>
      <RouterProvider router={router} />
    </ClientProvider>
  </StrictMode>,
);
