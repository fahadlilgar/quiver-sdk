# SDK Update — Resilient Client (v0.1.1)

**Branch:** `update-1-resilient-client`
**Package:** `@quiverdepin/sdk`

## Summary
The SDK client is now resilient to flaky networks and rate limits. Integrations no longer fall over on a single dropped request or a momentary provider hiccup.

## What's new
- **Request timeouts** — every call is bounded by a configurable `timeoutMs` (default **30s**), implemented via `AbortController`. No more requests hanging forever.
- **Automatic retries for reads** — idempotent `GET` requests are retried on network errors, timeouts, `429`, and `5xx`, using exponential backoff with jitter (≈200ms → 2s). Default **2 retries** (configurable).
- **Writes stay safe** — `POST`/mutating calls are **never** auto-retried, so a job submission can't be accidentally duplicated.
- **Clearer errors** — `QuiverApiError` now carries the HTTP status and body; `status = 0` signals a network failure or timeout, so callers can distinguish transport issues from API errors.

## Usage
```ts
const quiver = new QuiverClient({
  baseUrl: "https://api.quivergpu.com",
  timeoutMs: 30_000, // optional
  retries: 2,        // optional
});
```

## Why it matters
Production integrations and AI agents get reliable behavior out of the box — transient failures are absorbed automatically, while writes remain exactly-once.
