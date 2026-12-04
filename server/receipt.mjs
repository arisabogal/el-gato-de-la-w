import { one, rows } from "./db.mjs";
import { now } from "./config.mjs";
import { chatBadges } from "./chat-badges.mjs";

export const receiptEnabled = () => process.env.KICK_RECEIPT_TEST === "true";
export const receiptWindow = 180000;
export const receiptLimit = 5;
export const receiptRetention = 10 * 60000;

export function receiving(ch) {
  return (
    receiptEnabled() && ch.mode === "simulation" && ch.receipt_until > now()
  );
}

// The caller holds the channel lock used by subscription and webhook writes.
export async function captureReceipt(tx, ch, event, deliveryId) {
  if (
    event.sender.user_id !== Number(ch.broadcaster) ||
    event.sender.is_anonymous ||
    (await one(tx, "SELECT 1 FROM optout WHERE channel=$1 AND subject=$2", [
      ch.id,
      String(ch.broadcaster),
    ]))
  )
    return;

  const received = now();
  const inserted = await one(
    tx,
    `INSERT INTO kick_receipt(channel,message_id,event_id,content,received,badges)
 VALUES($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT DO NOTHING RETURNING message_id`,
    [
      ch.id,
      event.message_id,
      deliveryId,
      event.content.slice(0, 500),
      received,
      JSON.stringify(chatBadges(event.sender)),
    ],
  );
  if (!inserted) return;
  const count = await one(
    tx,
    "SELECT count(*) AS count FROM kick_receipt WHERE channel=$1",
    [ch.id],
  );
  if (Number(count.count) >= receiptLimit)
    await tx.query("UPDATE channel SET receipt_until=$2 WHERE id=$1", [
      ch.id,
      received,
    ]);
}

export async function receiptSnapshot(db, ch) {
  return {
    enabled: receiptEnabled(),
    active: receiving(ch),
    cleanupPending: ch.receipt_until > 0 && !receiving(ch),
    limit: receiptLimit,
    until: Number(ch.receipt_until),
    messages: await rows(
      db,
      "SELECT message_id AS id,content,received,badges FROM kick_receipt WHERE channel=$1 AND received>$2 ORDER BY received,message_id",
      [ch.id, now() - receiptRetention],
    ),
  };
}
