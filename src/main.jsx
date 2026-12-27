import React from "react";
import { createRoot } from "react-dom/client";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import App from "./App.jsx";
import "./styles.css";

const convexUrl = import.meta.env.VITE_CONVEX_URL;
if (!convexUrl) {
  // Vite dev without Convex: show a clear hint instead of a blank page.
  document.getElementById("root").innerHTML =
    '<div style="max-width:560px;margin:80px auto;font-family:system-ui;padding:0 20px;line-height:1.6">' +
    "<h1>ClauseDiff</h1><p>Missing <code>VITE_CONVEX_URL</code>. Run <code>npx convex dev</code> in the project root " +
    "to create a Convex deployment and write <code>.env.local</code>, then reload.</p></div>";
} else {
  const convex = new ConvexReactClient(convexUrl);
  createRoot(document.getElementById("root")).render(
    <React.StrictMode>
      <ConvexProvider client={convex}>
        <App />
      </ConvexProvider>
    </React.StrictMode>,
  );
}
