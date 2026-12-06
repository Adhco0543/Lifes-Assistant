---
name: Migration preservation
description: Non-obvious constraints for preserving the imported app in Vite
---
Preserve the original component-scoped CSS behavior, not just its text. Do not replace scoped style tags with plain global styles.

**Why:** Multiple original screens use overlapping class names; making their CSS global can change unrelated screens even when the initial sign-in screen looks correct.

**How to apply:** Keep a standalone scoped-style transform or an equivalent isolation mechanism when changing the frontend toolchain. Check both the public demo and private app components.

Custom link components do not automatically receive styled-jsx's scoped class on their rendered anchor.

**Why:** Public demo links looked like unstyled blue browser defaults even though their surrounding scoped layout rendered correctly.

**How to apply:** Use native anchors for simple public-page transitions, or target the rendered anchor through a scoped parent and an explicit global descendant selector. Inspect links in actual previews.

The user approved replacing Firebase with Replit-managed Clerk and PostgreSQL. Never touch, read, or delete anything in the old Firebase project.

**Why:** The user explicitly authorized the provider migration while prohibiting access to the previous cloud project.

**How to apply:** Preserve the existing app's screens, document shapes and safety rules. Do not fetch historical Firebase data or imply it has been transferred.

Keep external actions approval-first even when legacy saved preferences permit auto-send. Preserve existing integrations, Action Ledger, Git history and saved records when simplifying navigation.

**Why:** The user explicitly requested a coherent release candidate of the existing product, not a replacement, and required approval-first actions despite broad permission to improve the app.

**How to apply:** Treat broad design discretion as permission to improve the existing core flows, not permission to erase data, bypass approval, or present a fictional demo as a working live connection.
