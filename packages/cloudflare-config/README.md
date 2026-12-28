# @repo/cloudflare-config

## What

Shared `cloudflare.config.ts` builder (`defineWorkerConfig`, `productionSecret`) and Vite plugins (`dependencySourceMaps`) for Cloudflare Workers in this monorepo.

## Intent

Keep Worker defaults (compatibility date, compatibility flags, observability, preview transforms, and dependency sourcemaps) consistent across apps without duplicating boilerplate in every `cloudflare.config.ts` and `vite.config.ts`.
