# Architecture and operations

## A message through the system

1. The HTTP service authenticates the original Kick bytes, validates the envelope and resolves the broadcaster and subscription against one authorized workspace. The key cache refreshes from Kick. An invalid signature fails closed. A disabled deployment discards events before processing content.
2. A database transaction admits chat only while the authorized channel is live, then inserts the inbox job and stable delivery/message identifiers. The acknowledgment follows the commit. Inference runs independently. A full workspace queue returns 503, so overload is observable upstream.
3. An inference worker selects the least recently served eligible workspace, snapshots active policies, leases a bounded batch and reserves provider capacity. Leases survive restarts. The worker checks the grant, policy epoch and deadlines again. It sends one typed request and validates the complete response.
4. The worker commits accounting, normalized decisions and outbox states. The outbox resides in the decision table. A stale version, expired job or missing response cannot produce a new sanction. Decisions retain a versioned policy snapshot for inspection.
5. The execution loop claims pending actions, checks identity, scope, exemptions, deadlines, explicit action permissions and the per-minute breaker, and obtains a separate Kick reservation. It commits send intent before crossing the network. A final per-channel dispatch barrier synchronizes policy edits and emergency stop with the start of external work.
6. Dashboard subscribers receive a bounded initial snapshot and server-sent updates approximately every 1.25 seconds. Subscribers to the same workspace and range share one snapshot computation per service instance. Updates include changed feed rows and their order, aggregates and current status. Reconnect delivers a fresh snapshot. Access is rechecked on each publication.

## Infrastructure choices

Next.js exports the bilingual React/TypeScript console as static assets. A persistent Node service hosts HTTP, SSE and three independent loops for inference, actions and housekeeping. The reference production store is PostgreSQL on Neon over a direct TLS connection. Web and workers can be separate processes. The default local store is a disk-backed PGlite database using the same schema, queries and transaction API. It runs inside a single process. The production adapter uses connection pooling and database locks across processes.

PostgreSQL holds policies, tenant membership sessions, inboxes, pending actions, rate reservations, usage and feedback. A single transaction can commit a classification and its pending consequence, or a policy change and stale-action invalidation. Using one state store avoids cross-store coordination between Convex, a queue and a rate-limit service. Dedicated workers own subsecond collection windows and network dispatch. The reference deployment serves the console and API together from the Docker service. A Vercel Function relays authenticated typed requests to AI Gateway with runtime OIDC. Redis and Convex are unnecessary for this implementation.

Platform files are grouped by responsibility.

| Location | Responsibility |
| --- | --- |
| `app/` | Separate Next.js App Router pages for the live feed, review queue, rules and Kick connection |
| `server/livestream.mjs` | Signed stream transitions, session boundaries and expiration of old inbox items |
| `server/kick.mjs` | OAuth, AES-GCM token vault, health checks, subscriptions, signatures, access revocation and action transport |
| `server/queue.mjs` | Transactional enqueue, claim, leases, adaptive batch construction, request/token/concurrency reservations |
| `server/inference.mjs` | Provider interface, Vercel AI Gateway OIDC and fixture adapters, typed requests, response validation and policy resolution |
| `server/engine.mjs` | Decision finalization, billing, retry ownership, outbox lifecycle and human review |
| `server/stream.mjs` | Grouped SSE delivery with per-session authorization |
| `server/studio.mjs` | Metric queries and local historical simulation replay |
| `server/worker.mjs` | Independent processing loops, grant monitoring, retention and recovery |
| `server/http.mjs` | Tenant-scoped operator APIs, roles, CSRF protection, protected settings and privacy requests |

## Policy behavior

Rules are enabled and time-bounded. Larger priority wins. Equal priority favors an allow rule, followed by stable rule ID. A rule's explicit exceptions and examples are included in its judgment. A positive binary result is a match at probability 0.5 or higher. The winning rule must meet its own confidence threshold and the channel floor. Ambiguous positives and ambiguous negatives go to review. The server alone maps a rule to its configured sanction. Bans require human approval. Feedback is stored separately from policy text.

Owner and moderator exemptions use verified event identity. Broadcasters are always exempt. If moderator exemption is enabled and badge information is missing, execution is suppressed. Trusted viewer IDs can be configured per channel. The system refuses a cross-channel target or a nonpositive/unsafe integer user ID. The official ban endpoint accepts minutes. Message deletion is irreversible.

The mock adapter supports the supplied examples, quoted phrases and a small set of moderation patterns. It is a deterministic tool for exercising the system. Arbitrary semantic policies, multilingual nuance and calibration require Jev evaluation. The adapter and fixtures are kept for engineering tests. The operator console exposes the real Kick flow.

## Livestream lifecycle

When the owner enables moderation, the service subscribes to `livestream.status.updated`. The worker reconciles the official channel state periodically and subscribes to `chat.message.sent` only while the channel is live. An ended stream closes admission and invalidates queued live work. Out-of-order transitions and delayed chat from before the current session cannot reopen processing. If the state is older than 150 seconds, chat processing pauses until Kick is reachable again. An in-flight request may complete after an end signal. The service and its database remain running outside streams to receive and reconcile lifecycle events.

## Throughput and provider limits

The normal collection window is 250 ms. A batch dispatches early when full. The worker adjusts the wait using observed inference latency, oldest message age and remaining deadline. Grouping never crosses workspace, source, session or policy version. Caps cover body bytes, conservative total/per-question context, configured question count and available account TPS ceiling. One viewer's message is private to its named questions. The feed and decision detail show up to 240 characters of the parent message. The signed Kick event supplies the optional replies_to object. A retained parent in the same channel takes precedence. An out-of-order reply can use the embedded excerpt when the parent sender is identifiable and has not opted out. Missing or cleared text is omitted.

The production maximum is 32 messages and 96 questions by default. Six active rules give a 16-message cap. The rate limiter reserves UTF-8 bytes plus framing overhead as a conservative token proxy, then reconciles against reported usage. Each provider has a database-serialized rolling one-second window. Global RPS, TPS, active slots and per-workspace RPS are enforced before dispatch. A configurable percentage of capacity stays unused as headroom. Least-recently-served scheduling prevents a continuously backlogged workspace from owning every claim. Multiple PostgreSQL workers share the same leases and quotas.

A Jev 429 or 529 installs shared cooldown. Other transient failures use bounded backoff and jitter within the message deadline. Invalid typed output produces an error job. The transport has no internal retry layer. Unknown provider billing is tracked as a conservative budget reserve. The per-session spend cap considers confirmed cost, uncertain cost and outstanding reservations. Another inference call may be deferred when the next conservative reservation would exceed the cap.

The default measure of reusable identity is the provider's stable message ID. Repeated text from different messages remains independently classified. Experiments compare an exact, policy/context/model-aware synthetic cache and an emote fast path. Live classifications use neither optimization. Identical text can change meaning with a reply or a live policy, and an emote-only rule is valid streamer policy.

## Faults and external effects

The lifecycle includes review, pending, sending, success, failed, expired and uncertain states. Other outcomes record simulation, shadow, rejection, exemption, suppression and reversal. An action 429 may be retried under a shared Kick cooldown. Transport loss, a server failure after dispatch or a crash with a committed send intent yields uncertainty. Further user sanctions against a known active/uncertain prior sanction are suppressed. The review queue lets an operator record what actually happened after checking Kick. Reversals use the same dispatch boundary.

An emergency stop persists per workspace, cancels pending actions and blocks new evaluations and actions. Clearing it requires owner confirmation. A remote request already accepted by Kick cannot be recalled. Permanent bans cannot be put on the autonomous allowlist. The action breaker stops a workspace once the configured per-minute dispatch count is reached.

## Scaling work before a major stream

The local measurements in the engineering handoff cover a single synthetic channel. Snapshot queries calculate exact percentiles over retained decisions and are shared per active dashboard group. At high multi-tenant volume, profile these queries, the scheduler lock, connection pool, indexes and the database write-ahead log on the intended database tier. Introduce persistent metric rollups or partitioning when those measurements justify them. Hundreds of simultaneous channels, prolonged provider brownouts, daily data retention volume and production recovery objectives require staging validation.

The accounting model apportions a batch's input cost equally across its messages. Per-batch details show total tokens, size and cost. Session, rolling hour and UTC month totals use recorded usage. A lost provider response can prevent exact billing attribution. Do a billing reconciliation before increasing budgets. Costs exclude hosting, egress and storage.
