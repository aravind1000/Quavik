import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { ToastProvider, ThemeProvider } from "./ui";
import App from "./App";
import { ApiError } from "./api";
import "@fontsource-variable/instrument-sans";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/fraunces/wght-italic.css";
import "./styles.css";
import "./theme.css";
import "./design.css";
import "./shell-polish.css";
import "./reference.css";
import "./reference-landing.css";
import "./enterprise.css";
import "./learner-shell.css";
import "./app-typography.css";
import "./app-density.css";
import "./workspace-glass.css";
import "./paper-theme.css";
import "./sidebar-reference.css";
const client = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, error) =>
        count < 1 &&
        !(
          error instanceof ApiError &&
          [401, 403, 404, 429].includes(error.status)
        ),
      staleTime: 15000,
      refetchOnWindowFocus: false,
    },
  },
});
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <ThemeProvider>
          <ToastProvider>
            <App />
          </ToastProvider>
        </ThemeProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
