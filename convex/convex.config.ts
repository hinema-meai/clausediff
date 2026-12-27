import { defineApp } from "convex/server";
import { v } from "convex/values";
import staticHosting from "@convex-dev/static-hosting/convex.config";

// The static-hosting component owns "/" and serves the built Vite app from
// https://<deployment>.convex.site (see `npm run deploy`).
// FIRECRAWL_API_KEY is optional: convex/ingest.ts calls Firecrawl /v2/scrape
// with the key when set, and keyless (lower rate limits) when it is not.
const app = defineApp({
  httpPrefix: "/api",
  env: { FIRECRAWL_API_KEY: v.optional(v.string()) },
});
app.use(staticHosting, { httpPrefix: "/" });

export default app;
