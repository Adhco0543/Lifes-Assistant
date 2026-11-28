---
name: Migration preservation
description: Non-obvious constraints for preserving the imported app in Vite
---
Preserve the original component-scoped CSS behavior, not just its text. Do not replace scoped style tags with plain global styles.

**Why:** Multiple original screens use overlapping class names; making their CSS global can change unrelated screens even when the initial sign-in screen looks correct.

**How to apply:** Keep a standalone scoped-style transform or an equivalent isolation mechanism when changing the frontend toolchain. Check both the public demo and private app components.

Keep the original Firebase project for authentication and saved data until the user explicitly requests a provider migration.

**Why:** This import is a preservation port, not permission to replace the existing identity and data store.

**How to apply:** Restore matching client/server configuration rather than creating a different account or data backend to make sign-in appear functional.
