---
name: Real AI verification quota
description: Provider-level limits can make otherwise passing real-AI smoke suites fail
---

Treat upstream AI quota as app-wide verification capacity, not an individual fictional user's allowance. A successful mocked/unit run does not prove sufficient capacity for a rapid real-provider suite, and changing fictional users or trying the fallback model does not necessarily bypass a shared limit.

**Why:** Real tool flows in this workspace reached upstream `429 RATELIMIT_EXCEEDED` on both models while database/unit checks passed; slower independent runs then completed the same flows.

**How to apply:** Avoid parallel AI-heavy browser suites and pace real-provider checks. Keep stable request/receipt IDs when recovering committed actions. Report unpaced failures and distinguish a paced functional pass from a throughput benchmark; do not weaken app limits or print provider error bodies.
