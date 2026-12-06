---
name: Frontend dependency cache
description: Distinguish installed React versions from stale Vite-optimized output after catalog changes
---
When a browser reports incompatible React versions after a workspace dependency change, compare actual root and artifact resolutions before changing versions again.

**Why:** The workspace's unit tests and fresh production build can use matching installed packages while an existing Vite optimizer cache still serves the previous React DOM.

**How to apply:** If installed versions match, clear only the affected artifact's generated `node_modules/.vite` cache and restart its managed workflow. Do not delete the lockfile or downgrade working dependencies to match stale browser output.
