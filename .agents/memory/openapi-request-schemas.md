---
name: OpenAPI request schemas
description: Avoid Orval duplicate exports from inline request-body schemas
---
Use named component schemas and `$ref` for new request bodies.

**Why:** This template re-exports generated Zod and DTO modules together. Inline request bodies can generate identically named inferred types in both modules and fail the shared-library typecheck.

**How to apply:** Fix the OpenAPI source and regenerate rather than hand-editing generated type definitions.
