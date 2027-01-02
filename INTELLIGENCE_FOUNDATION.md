# OpenEX Phase 1 — 10,000-case Intelligence Foundation

## Pre-implementation audit

The existing system already provides React/Vite UI, Express SSE streaming, MySQL case/file/run ownership, local Ollama models (Qwen and SaulLM), a one-slot inference queue, bounded local EmbeddingGemma jobs, SQLite FTS5, RRF, page-aware chunks, hash-based extraction reuse, reviewed methods and resumable inference checkpoints. Existing source and study records have owner identity and review status. Private case requests are server-restricted to intelligence agents. Previous actual benchmark: 74.90 s Quick Dual, 13.76 s ARGUS, 836 ms semantic retrieval and 2 ms cached query. Existing regression suite: 13 tests.

Gaps for a 10,000-case foundation: no durable bulk-intake queue or DOCX extraction, no privileged corpus management or evaluation catalog, no deliberately authorized cross-case raw-reference corpus (existing cross-case search is reviewed methods only), no stable local owner administration identity, no source/organization/access-scope foundation for bulk resources, and no recoverable corpus backup. Current Express listener binds all interfaces; the owner console and local-only strategy require loopback binding. Existing model and account functions will be preserved.

Plan: extend the current SQLite hybrid index with an owner-private durable corpus and ingestion queue, reusable typed RAG and case citations, owner console protected by a generated local credential, future ownership fields, manual source review and evaluation records, corpus/audit inspection and SQLite backup/restore validation. Reuse the existing inference queue and local extraction; avoid changing models or creating public-registration/organization/subscription systems.
