# Engineering verification

## Handoff revision

The December 4 revision passed the production Next.js build and 27 automated contract and persistence checks on both embedded PostgreSQL and PostgreSQL 17, including signed lifecycle ordering, offline admission, moderation authorization, and authentication of the Vercel relay. The Docker image built locally and returned HTTP 200 for `/readyz` and all four dashboard routes with a fresh PostgreSQL 17 database. The connected local console was checked through the browser extension for navigation, deep-link reload, rule creation and removal, Kick connection status, and the Moderation graphs. No new provider usage was required. The team still needs to verify the production domain, OIDC, provider costs and live Kick lifecycle in its own authorized accounts.

The UI SDK update built the Next.js export and the Docker image and passed the 27 existing checks. Browser extension verification on the connected console covered channel and language menus, filter popover with a nested select, chart ranges, Escape and focus restoration, rule save and cancellation, destructive confirmation with a temporary local rule, and navigation at a 390 px viewport.

## Neon storage check

A new Development database on Neon PostgreSQL 18 accepted the direct connection with TLS certificate verification. The application initialized the schema, then a local production-mode process returned HTTP 200 on `/readyz` with its worker connected. Operator login and an isolated workspace loaded successfully with live processing disabled and zero chat messages. The temporary operator session and workspace were removed after the check.

## Historical engineering results

Verified locally on December 2, 2026 using Node 24.22.2 on macOS arm64. All chat, identity, grant and external-action test fixtures were synthetic.

## Results

| Check | Observed result |
| --- | --- |
| Production web build | Next.js static export and strict TypeScript checks passed. |
| Integration and fault suite | 21/21 passed with embedded PostgreSQL. The same 21/21 passed with an isolated PostgreSQL server using the pooled production adapter. |
| Chrome end-to-end | Passed on a 1440 px desktop viewport and a 390 px mobile viewport. The journey covered pausing and filtering the feed, inspection, review rejection, creating a natural-language rule, testing it, recording feedback, emergency-stop persistence, blocked live activation, switching languages and channels, and mobile navigation. |
| Ingress security | Signed raw bytes accepted. Modified bytes, stale timestamps and mismatched subscriptions failed the corresponding checks. Repeated event and message IDs produced one durable job. Replays remained idempotent when the inbox was full. |
| Fault handling | Covered expired grants, PKCE state reuse, refresh rotation, unsubscribe/revoke, grant revocation, held leases, disk database reopen, policy changes during inference, malformed answers, exhausted quotas and shared cooldown. |
| Action safety | Covered mode gating, human approval, exemptions, competing dispatchers, timeout reversal, lost replies, manual outcome reconciliation, duplicate-user suppression, mass-action breaker and emergency stop. The controlled dispatch race emitted one successful sanction. |
| Cost accounting | The real Jev adapter was invoked against a synthetic HTTP contract double reporting 420 input tokens. A matching batch charge and one allocated message charge were recorded. Actual external provider spend during verification was **USD 0**. |

The dashboard screenshot is a capture of the working application. Historical points in the default workspace come from generated chat evaluated with a logical replay clock. The ongoing feed uses the durable worker.

## Single-channel load

Each rate ran for 30 seconds against a fresh disk-backed PGlite store. The producer generated unique messages on an open-loop schedule. One worker used the six default policies and the local fixture provider. No external service received traffic. The measurement starts at local receipt and ends when the worker finalizes the classification timestamp. It excludes Kick delivery time, public-network transit, final database commit time, moderation HTTP requests and dashboard refresh. Queue peaks are sampled.

| Offered msg/s | Accepted and decided | Achieved ingest msg/s | p95 decision ms | p99 decision ms | Peak sampled queue |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 300 | 10.0 | 262.05 | 265.01 | 3 |
| 25 | 750 | 25.0 | 260 | 263.51 | 7 |
| 100 | 3,000 | 100.0 | 157 | 168 | 17 |
| 500 | 15,000 | 499.9 | 43 | 46 | 22 |

All 19,050 accepted jobs reached a recorded decision. There were zero rejected or expired jobs in these runs. At higher arrival rates, full batches dispatch ahead of the collection timer. That accounts for much of the lower local p95 at 500 msg/s. The evidence covers a two-minute set of runs and one machine. Real provider latency, public webhook throughput, long soaks and hundreds of active channels remain unmeasured. [Load results](load-results.json)

## Classification and cost experiments

The dataset contains 48 distinct labeled examples. Each strategy saw the set twice to give the exact-cache experiment realistic repeated inputs and identical comparison traffic. The local fixture provider scored **84.6% violation precision, 50.0% recall, 7.7% false-positive rate and 50.0% false-negative rate**. Exact winning-rule accuracy was 70.8%. Brier score was 0.260 and ten-bin expected calibration error was 0.249. The Colombian-tagged subset had 52 correct violation/non-violation decisions out of 64 replayed cases. The mock missed indirect references, novel phrasing and obfuscations. These figures describe the fixture adapter. Jev accuracy and calibration require a paid synthetic run and human review.

| Strategy | Requests for 96 messages | Actual billed USD | Illustrative USD / 1,000 messages |
| --- | ---: | ---: | ---: |
| Individual Noul | 96 | 0 | 0.02904 |
| Question-local messages, shared policies | 12 | 0 | 0.01616 |
| Shared viewer state, experimental | 12 | 0 | 0.01389 |
| Binary Choice, shared policies | 12 | 0 | 0.02013 |
| Exact cache, 48 synthetic hits | 6 | 0 | 0.00808 |
| Synthetic emote fast path | 12 | 0 | 0.01559 |

The last column converts serialized request bytes at an assumed four bytes per token, then applies USD 0.042 per million input tokens. Billing uses the provider's actual input-token field when available. UTF-8 size, model encoding, repeated question framing and Colombian Spanish can change the estimate materially. Source JSON includes request bytes, per-rule results, language/pattern slices, latency and disagreement. [Evaluation results](evaluation-results.json) · [Official model pricing](https://docs.typesafe.ai/models)

The mock produced identical decisions across the experiment variants. Its implementation reads local message objects, so this result provides no empirical evidence about Jev's resistance to cross-message interference. The opt-in paid harness submits the different actual Jev request shapes, including shared viewer state for the synthetic interference experiment. Production keeps candidate content local to each question. A deterministic repeated-text spam rule could misclassify crowds celebrating a goal or using an emote. Only delivery identity is deduplicated in live traffic. The synthetic emote shortcut and classification cache remain experiments.

## Capacity assumptions

The capacity script builds actual request shapes for six policies and applies the configurable simulated limits. With 250 ms windows, a 96-question cap, an assumed 200 ms provider latency and the same illustrative token conversion, it projects the following.

| Workload | Batch size | Provider requests/s | Estimated input tokens/s | Estimated USD/hour |
| --- | ---: | ---: | ---: | ---: |
| 35,000 messages/hour | 3 | 3.2 | 4,461 | 0.67 |
| 80,000 messages/hour | 6 | 3.7 | 8,859 | 1.34 |
| 100 messages/s | 16 | 6.3 | 36,078 | 5.46 |
| 500 messages/s | 16 | 31.3 | 180,391 | 27.28 |
| 100 channels at 35,000/hour each | 3 per channel | 324.1 | 446,088 | 67.45 |

The 500 msg/s and 100-channel scenarios exceed at least one provisional quota. The worker's conservative preflight token reservation can constrain traffic earlier than a four-bytes-per-token estimate. The warm local mock bypasses external-provider reservations because it bills no tokens and makes no network requests. The service bounds backlog and expires stale work under constrained capacity. Real capability depends on measured usage, latency and negotiated limits. [Capacity results](capacity-results.json)

## Outstanding production validation

- Obtain written transfer authorization, processor and retention terms, approved hosting, appropriate notice/consent and a workable downstream deletion process.
- Validate official Kick OAuth, grant scopes, refreshed tokens, actual signed deliveries, action responses, reversals and throttling in an authorized environment.
- Measure Jev on held-out Colombian Spanish examples, including changes in accuracy across batch shapes and a sufficiently large set of sanction-bearing cases.
- Rehearse a review-only ruleset before enabling automatic actions, backup restoration, uncertain-outcome reconciliation and the stop control with the actual operators. Establish acceptable per-rule precision and operational thresholds before autonomous sanctions.
- Run a production-shaped PostgreSQL soak with multiple worker processes, expected tenant skew and actual dashboard subscribers. Verify the provider's real quotas and invoices.

The Dockerfile and Vercel hosting instructions are supplied for deployment. Neither a public deployment nor a live streamer connection formed part of this verification.
