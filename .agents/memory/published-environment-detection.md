---
name: Published environment detection
description: Which Replit environment indicators are safe for development-only auth guards
---
Do not treat `REPLIT_ENVIRONMENT=production` as proof that code is running in a published app.

**Why:** This workspace exposes that platform value even though its managed database is development. Official Replit documentation identifies `REPLIT_DEPLOYMENT=1` as the published-app indicator.

**How to apply:** Development-only authentication must require an explicit opt-in and `NODE_ENV=development`, and refuse requests when `REPLIT_DEPLOYMENT` is present. Never weaken a published-app guard merely to make a test pass.
