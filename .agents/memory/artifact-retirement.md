---
name: Retiring unused artifacts
description: Why a retired Canvas can retain registration metadata but no source package or service.
---

When removing an unused artifact runtime, retire its services through the validated artifact update workflow rather than manually deleting its registration metadata.

**Why:** During cleanup the available artifact callbacks had no unregister operation, and identity metadata was immutable. A validated `services = []` update successfully removed the sandbox's managed workflow while retaining the required artifact identity. The empty metadata directory was intentional, not an overlooked runnable app.

**How to apply:** First prove the source/package is unreferenced. Check current artifact tooling for a supported unregister operation; if still unavailable, validate an empty service list before removing unused source/dependencies. Do not create replacement workflows or edit the artifact manifest directly.
