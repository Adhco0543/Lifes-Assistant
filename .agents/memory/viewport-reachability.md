---
name: Full-screen action reachability
description: Why short-height and enlarged-text checks are required for the locked-document app
---
Full-screen flows must be tested at short heights and enlarged text, with action bounding boxes and hit-testing before clicking—not only Playwright visibility or successful auto-scrolled clicks.

**Why:** The owner was blocked after selecting mixed mode: the document could not scroll and onboarding's minimum height placed Continue below the visible screen. Tall desktop/phone smoke tests had passed.

**How to apply:** Keep actions outside any independently scrolling content area, constrain flex/grid minimum sizes, account for the visible viewport and safe areas, and test keyboard overlays as well as narrow widths. Auth, legal, recovery screens and dialogs need reachable actions too. Preserve deliberate choice confirmation; selecting a mode must not auto-advance.
