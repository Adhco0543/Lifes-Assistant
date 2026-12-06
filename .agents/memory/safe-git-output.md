---
name: Safe Git output
description: Keep Git network verification concise and avoid exposing low-level HTTP details.
---

For Git network commands, capture output and expose only the result summary, sanitized repository destination and verification hashes. Do not print HTTP traces.

**Why:** Setting `GIT_CURL_VERBOSE=0` still enables verbose HTTP output because Git treats any defined value as enabled. URL sanitization alone does not remove headers or other low-level details.

**How to apply:** Remove verbose/trace variables from the child environment instead of setting them to zero. Filter captured output to push-result lines and exit status, then verify the branch, tracking hash and clean tree separately.
