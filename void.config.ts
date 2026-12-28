// The tools as a Void app: pages/ serves the pages, routes/ the JSON, middleware/
// rate-limits the runs. The Worker keeps its name, rate limit and custom domain.

import { defineConfig } from "void/config"

export default defineConfig({
  worker: {
    compatibility_date: "2026-09-30",
    // No nodejs_compat. Void adds nodejs_als itself, for its request context.
    compatibility_flags: [],
  },
  head: {
    titleTemplate: "%s · tools",
    htmlAttrs: { lang: "en" },
    meta: [{ charset: "utf-8" }, { name: "viewport", content: "width=device-width, initial-scale=1" }],
    link: [
      {
        rel: "icon",
        href: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' rx='3' fill='%230066cc'/%3E%3C/svg%3E",
      },
    ],
  },
  routing: {
    // Every page is rendered per request; there is nothing to cache or prerender.
    isr: false,
    // Void does not answer unknown paths itself; pages/_not-found.tsx is the 404 page.
    notFound: "none",
  },
  cloudflare: {
    name: "tools",
    ratelimits: [{ name: "RATE_LIMIT", namespace_id: "1004", simple: { limit: 60, period: 60 } }],
    routes: [{ pattern: "tools.mikepage.nl", custom_domain: true }],
    // As the Worker has them in Cloudflare; Void won't republish visibility it can't see.
    workers_dev: true,
    preview_urls: false,
    observability: { enabled: true },
  },
})
