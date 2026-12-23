import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./styles.css";

// Loaded after the app's styles so the user's THEME_FILE overrides them.
const theme = document.createElement("link");
theme.id = "theme-css";
theme.rel = "stylesheet";
theme.href = "/theme.css";
document.head.append(theme);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
