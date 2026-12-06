---
name: Browser text zoom simulation
description: Enlarged text regression testing without merely scaling the page image
---
Use a computed-font-size snapshot for text-only zoom checks rather than a CSS transform or only changing the root font size.

**Why:** This preserved UI mixes rem-based typography with fixed-pixel component styles and important mobile input font rules. Root-only enlargement does not exercise all of its text; image scaling does not test reflow or target reachability.

**How to apply:** Snapshot all computed sizes before applying changes, double them with inline important priority, restore original inline declarations before the next snapshot, and repeat after changed content is mounted. Real browser accessibility/device text-size behavior still requires separate physical-device verification.
