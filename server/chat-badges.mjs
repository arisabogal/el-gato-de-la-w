export function chatBadges(sender) {
  const source = sender?.identity?.badges;
  if (sender?.is_anonymous || !Array.isArray(source)) return null;

  const badges = new Map();
  for (const entry of source) {
    const { type, text, count } = entry ?? {};
    if (typeof type !== "string" || !/^[a-z][a-z0-9_-]{0,39}$/.test(type))
      continue;
    if (typeof text !== "string" || !text.trim() || badges.has(type)) continue;
    const badge = { type, text: text.trim().slice(0, 64) };
    if (Number.isSafeInteger(count) && count >= 0) badge.count = count;
    badges.set(type, badge);
    if (badges.size === 6) break;
  }
  return badges.size ? [...badges.values()] : null;
}
