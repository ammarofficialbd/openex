# OpenEX performance engineering audit and implementation

## Runtime findings (31 December 2026)

The local machine has an Intel Core i5-12400 (12 logical processors), approximately 15.77 GiB usable RAM, and Intel UHD Graphics 730. Ollama reported 100% CPU inference for both installed models. NVIDIA tooling was unavailable. Integrated GPU utilization was not independently measurable.

The audit observed:
- MySQL on port 3306, Qdrant on 6333, Ollama on 11434 and OpenEX on 3000.
- Qwen 3.5 4B (3.3 GB file), SaulLM Q4_K_M (4.4 GB file) and embeddinggemma 300M in Ollama's installed model list.
- SaulLM loaded with a 16,384-token context and 6.8 GB model residency.
- Qwen also observed with a 16,384-token context and approximately 3.7 GB residency. Both models were resident simultaneously during the existing backend's analysis, although the code ran their passes sequentially.
- A low-memory sample showed 166,576 KiB free RAM (approximately 163 MiB), with CPU utilization 83%. Later samples varied during inference.
- Current Ollama logs showed four embedding calls at roughly 1.35–1.66 seconds each and completed chat calls taking 2 minutes 40 seconds and 6 minutes. The old backend was actively processing additional inference during the audit. Logs lack OpenEX request correlation, so these measurements cannot establish the complete duration of a particular case.

## Root causes and old request lifecycle

1. SearchComposer reads attachments into base64; App creates an assistant placeholder and awaits two MySQL record writes before POSTing /api/search.
2. The server validates the request, resolves the owner, extracts PDFs, archives evidence, and retrieves semantic memory before initializing SSE.
3. Semantic memory could trigger an embedding model load, a query embedding and up to four batches of new document embeddings. It ran inside a MySQL transaction. PDF extraction was repeated when files were resubmitted. Only the most recent five evidence records were initially considered.
4. The intelligence queue serialized model inference only; preparation and embedding work could occur concurrently. A cancelled queue waiter remained behind preceding work until it acquired the slot.
5. ARGUS produced a hidden draft, SPECTRA produced a second hidden draft using the original input again, and a third SPECTRA pass produced the sole streamed answer. For general Dual requests, routing could invoke Qwen for all three passes. For a legal or study request the code selected Qwen, SaulLM, SaulLM, with a silent fallback on missing models. The UI model name alone did not prove inference.
6. Every intelligence pass requested a 16K context and had a ten-minute timeout. There was no explicit output token cap, overall request deadline or early stage heartbeat. Long CPU generation, repeated prefill and RAM pressure explain the extended wait. No evidence of a hard deadlock was found.
7. The UI consumed SSE rather than WebSockets. Before text arrived it showed animated skeletons. Failed/cancelled assistant messages were not reliably persisted, and an older request's finally block could clear a newer request's streaming state. The client attachment limits exceeded the server body limit.

## New OX-Core architecture

- A single FIFO inference slot covers local intelligence preparation, optional embeddings, and all model calls, as well as the local general-model bridge. Queued cancellations remove the waiter immediately. Measured hardware does not support enabling parallel inference.
- Routing explicitly maps ARGUS to configured Qwen and SPECTRA to configured SaulLM; the installed models are checked before execution. Intelligence calls no longer silently substitute the other model.
- Dual flow: stream ARGUS's structured evidence package, send the package to SPECTRA for legal analysis, stream ARGUS factual verification against source excerpts, then merge the three outputs in code. The final result includes human review requirements. The third pass compares the supplied reference outcome for a study.
- 4,096-token context with separate prompt/output budget and a conservative multilingual prompt estimate. Each evidence excerpt has a document label and offset. Long documents use relevance-ranked excerpts, and omissions are explicitly marked. The full original remains in the evidence archive. Outputs reaching the token cap are identified as incomplete. Quick mode has tighter output caps. This is excerpt-based analysis; an exhaustive review of every page requires focused additional requests.
- Model loading is lazy on this CPU and memory-constrained system. The first two Dual passes release their model at completion (keep_alive=0); the last model is retained for 30 seconds for immediate follow-ups. No eager warm-up or redundant loaded instances are deliberately introduced.
- PDF/text extraction cache is bounded to 32 owner-scoped records of at most 100,000 characters. Original evidence is deduplicated by hash in MySQL. File parsing is sequential and cancellation-aware.
- Fast keyword/chunk retrieval is the default. Qdrant remains available through OPENEX_INLINE_SEMANTIC=true, with a 15-second retrieval budget and MySQL fallback. This avoids embedding-model loads in normal interactive requests. Reviewed related-study methods are still supplied to the agents. Semantic ranking may differ when inline retrieval is disabled.
- SSE emits request progress as soon as the database session resolves, with 1.5-second heartbeat, queue position, stage, agent statuses, selected model and health. Preliminary text appears as each model generates it. No full-document evidence is sent to SaulLM. The final factual verification reads source excerpts again because it must check claims.
- Per-pass timeout is 180 seconds and the overall intelligence deadline is eight minutes. The UI has a nine-minute safety deadline, a 15-second database API deadline, cancellation and retry. A transient connection or 502/503 response before output receives a bounded retry. Partial streamed answers and errors are saved when possible.
- Performance telemetry is written to the assistant message and to the MySQL intelligence run. Its request ID is the run ID. The inline panel and Case Memory show elapsed time, first token, document processing time, model load time, per-pass prompt/output tokens and generation rate, CPU/RAM, Ollama-reported model VRAM residency, and extraction cache hits. GPU utilization is unavailable on the observed integrated-GPU setup; model residency is not GPU utilization. Token counts and token/s come from Ollama's terminal metrics, not estimates.

## Measured benchmark

The same synthetic prompt was sent directly to SaulLM before and after the context adjustment, with a 24-token output limit. A separate actual Qwen request used the same prompt and new context. These are real Ollama responses. The installed model names and reported model IDs were preserved.

| Measurement | SaulLM 16K, before (warm) | SaulLM 4K, after (cold) | Qwen 4K, after (cold) |
|---|---:|---:|---:|
| Ollama total duration | 10.84 s | 13.99 s | 12.00 s |
| Time to first token | unavailable (nonstream probe) | 8.64 s | 9.56 s |
| Model load time | 0.026 s | 7.34 s | 8.70 s |
| Prompt tokens | 54 | 54 | 36 |
| Output tokens | 24 | 24 | 14 |
| Generation rate | 4.19 tok/s | 4.38 tok/s | 5.72 tok/s |

The cold and warm samples are not directly comparable for total latency. The sample establishes actual model throughput and the cold-loading cost, not a percentage improvement for a complete case. The observed 160-second old chat pass illustrates why the former hidden multi-pass workflow took minutes. The new architecture removes the hidden draft wait and repeated full-prompt prefill for SPECTRA, but a three-pass case still takes real CPU inference time.

A separate end-to-end regression used real Express/SSE and MySQL with a deterministic **mock Ollama** service, two synthetic evidence files, and a second request including a simulated transient 503. The latest measured first-progress event was 23 ms, first streamed output 66 ms and total 239 ms; the repeated request recovered from the injected failure in 547 ms and had 2/2 extraction cache hits. These measure the application plumbing under simulated inference, not real model generation speed.

Once the old backend became idle, it was restarted and a real Quick Dual request was run against the new backend with two synthetic text attachments. The first progress event took 20 ms, document processing 8 ms, first model output 10.71 s and total request 143.99 s. The actual pass order was:

| Agent / model | Duration | Model load | Prompt tokens | Output tokens | Generation rate |
|---|---:|---:|---:|---:|---:|
| ARGUS / Qwen | 37.36 s | 6.64 s | 375 | 123 | 4.60 tok/s |
| SPECTRA / SaulLM | 67.16 s | 6.80 s | 526 | 200 | 4.06 tok/s |
| ARGUS / Qwen verification | 39.38 s | 5.34 s | 712 | 180 | 6.73 tok/s |

Ollama reported SaulLM residency of 5.0 GB at 4K context compared with 6.8 GB at 16K, approximately 26% less. All three calls succeeded and the final two reached their output cap, as explicitly marked in the result. Their Quick-mode prompts were subsequently shortened to reduce truncation. Research mode retains its detailed study sections.

### Matched Quick-mode benchmark after prompt refinement

The identical synthetic request and two attachments were submitted again on the final backend, using the same two installed models and 4K context. All passes finished without reaching their output limits.

| Measurement | Initial OX-Core Quick profile | Refined final Quick profile |
|---|---:|---:|
| First progress event | 20 ms | 17 ms |
| First model output | 10.71 s | 8.93 s |
| ARGUS extraction | 37.36 s | 19.90 s |
| SPECTRA legal analysis | 67.16 s | 37.72 s |
| ARGUS verification | 39.38 s | 17.21 s |
| Total response | 143.99 s | 74.90 s |
| Output tokens across passes | 503 | 219 |
| Passes reaching output cap | 2 | 0 |

The matched Quick-mode response took approximately 48% less wall time after prompt refinement. The final per-pass prompt token counts were 360 / 474 / 541, generation rates 7.16 / 4.01 / 7.11 tok/s, and model loading times 5.35 / 7.06 / 5.09 seconds. Document preparation took 9 ms. Final telemetry reported 66% CPU and zero model VRAM residency. The actual synthetic answer correctly identified the payment date with both source IDs E1 and E2, and identified the absence of evidence for additional claims. This result verifies the short synthetic case only; a longer case or Research mode will take more time.

A matched full-case before/after benchmark using the same private case was not run. The old analysis remained uninterrupted. The live synthetic case and the earlier direct model probes establish actual model calls and observed timing, while the old server logs establish historical latency. They do not support a precise percentage improvement for the user's full case.

## Regression verification

- TypeScript: npm run lint.
- Production build: npm run build.
- Ten tests: node --import tsx --test intelligence/ox-core.test.ts intelligence/ox-core.integration.test.ts
- Coverage includes FIFO queue, cancellation, routing, sequential agent order, early streaming, evidence package isolation, original file caching and scope, excerpt selection, prompt fitting, compact Quick prompts, request trace, real MySQL persistence, simulated transient retry, error handling and end-to-end SSE.
- Integration test starts a temporary local server with synthetic inputs and mock Ollama, then deletes its test case.

## Activation

After the earlier request disconnected and the port was idle, the old workspace server was restarted. The new backend is listening on port 3000. No model downloads or .env secret changes were required. Full Dual investigations remain CPU-bound; use Quick mode for shorter requests.
