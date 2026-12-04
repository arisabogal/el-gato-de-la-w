import { now, uid } from "./config.mjs";

// The caller holds the channel row lock. `checked` orders snapshots against webhooks.
export async function recordStream(tx, ch, started, checked, eventAt) {
  if (Number(ch.stream_checked) > checked || eventAt < ch.stream_event_at)
    return;
  const changed = (ch.stream_started ?? null) !== started;
  if (changed) {
    await tx.query(
      "UPDATE job SET state='expired',lease=NULL WHERE channel=$1 AND source='live' AND state IN ('queued','leased')",
      [ch.id],
    );
    await tx.query(
      "UPDATE decision SET status='expired',reason='stream_changed' WHERE channel=$1 AND source='live' AND status IN ('pending','review')",
      [ch.id],
    );
  }
  await tx.query(
    `UPDATE channel SET stream_started=$2,stream_checked=$3,stream_event_at=$4,
      session=COALESCE($5,session),started=CASE WHEN $5::text IS NULL THEN started ELSE $2 END WHERE id=$1`,
    [ch.id, started, checked, eventAt, changed && started ? uid() : null],
  );
}

export async function recordStreamEvent(tx, ch, event) {
  const started = Date.parse(event.started_at);
  const ended = Date.parse(event.ended_at);
  if (
    typeof event.is_live !== "boolean" ||
    !Number.isFinite(started) ||
    started <= 0 ||
    (!event.is_live && (!Number.isFinite(ended) || ended < started))
  )
    return;
  if (!event.is_live && ch.stream_started && started < ch.stream_started)
    return;
  const occurred = event.is_live ? started : ended;
  // Duplicate lifecycle deliveries must not extend a live state after a missed end.
  if (
    occurred < ch.stream_event_at ||
    (occurred === ch.stream_event_at &&
      (event.is_live || !ch.stream_started)) ||
    occurred > now() + 60000
  )
    return;
  await recordStream(tx, ch, event.is_live ? started : null, now(), occurred);
}
