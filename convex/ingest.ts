import { v } from "convex/values";
import { action, env } from "./_generated/server";
import { api } from "./_generated/api";

// Build Break partner: Firecrawl (https://docs.firecrawl.dev/api-reference/endpoint/scrape).
// Scrapes a rules page to clean markdown, then hands the text to the same
// deterministic analyzer as a pasted document. FIRECRAWL_API_KEY is optional:
// Firecrawl's /v2/scrape also answers keyless with lower rate limits, and the
// Free plan (1,000 credits/month) needs no card.
const FIRECRAWL_SCRAPE_URL = "https://api.firecrawl.dev/v2/scrape";

export const scanUrl = action({
  args: { url: v.string(), title: v.optional(v.string()) },
  handler: async (ctx, args): Promise<{ documentId: string; chars: number }> => {
    const url = args.url.trim();
    if (!/^https?:\/\//i.test(url)) throw new Error("Enter a full http(s) URL");
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const apiKey = env.FIRECRAWL_API_KEY;
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetch(FIRECRAWL_SCRAPE_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({ url, formats: ["markdown"] }),
    });
    if (!res.ok) {
      throw new Error(`Firecrawl returned ${res.status} for that page`);
    }
    const data: any = await res.json();
    const markdown: string | undefined = data?.data?.markdown ?? data?.markdown;
    if (!markdown || typeof markdown !== "string") {
      throw new Error("Firecrawl returned no page text for that URL");
    }
    let host = url;
    try { host = new URL(url).hostname; } catch { /* keep raw url */ }
    const title = ((args.title ?? "").trim() || data?.data?.metadata?.title || host).slice(0, 140);
    const text = markdown.slice(0, 60000);

    const documentId: string = await ctx.runMutation(api.documents.analyzeNew, {
      title,
      url,
      text,
      source: "Firecrawl scrape",
    });
    return { documentId, chars: markdown.length };
  },
});
