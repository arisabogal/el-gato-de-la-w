import { one } from "./db.mjs";
import { snapshot } from "./studio.mjs";
import { now } from "./config.mjs";

// A single bounded snapshot query per workspace/range serves all its listeners.
export function streams(db, authorize) {
  const groups = new Map();
  async function pump(group) {
    if (group.running || !group.clients.size) return;
    group.running = true;
    try {
      const current = await snapshot(db, group.id, group.range),
        previous = group.last;
      const patch = {};
      for (const [key, value] of Object.entries(current)) {
        if (key === "recent" || key === "pending") continue;
        if (
          !previous ||
          JSON.stringify(value) !== JSON.stringify(previous[key])
        )
          patch[key] = value;
      }
      for (const key of ["recent", "pending"]) {
        const prev = new Map(
          (previous?.[key] || []).map((v) => [v.id, JSON.stringify(v)]),
        );
        const changed = current[key].filter(
          (v) => prev.get(v.id) !== JSON.stringify(v),
        );
        const order = current[key].map((v) => v.id);
        if (
          changed.length ||
          JSON.stringify(order) !==
            JSON.stringify((previous?.[key] || []).map((v) => v.id))
        )
          patch[key] = { changed, order };
      }
      group.last = current;
      for (const c of group.clients) {
        if (!(await authorize(c, group.id))) {
          c.res.end();
          continue;
        }
        if (c.res.writableLength > 256000) {
          c.res.destroy();
          continue;
        }
        c.res.write(
          c.fresh
            ? "event: snapshot\ndata: " + JSON.stringify(current) + "\n\n"
            : "event: update\ndata: " + JSON.stringify(patch) + "\n\n",
        );
        c.fresh = false;
      }
    } catch {
      for (const c of group.clients) c.res.end();
    } finally {
      group.running = false;
    }
  }
  return (req, res) => {
    const range = Number(req.query.range || 15);
    if (![5, 15, 60].includes(range)) {
      res.sendStatus(400);
      return;
    }
    const id = req.ch.id,
      key = id + "/" + range;
    let group = groups.get(key);
    if (!group) {
      group = { id, range, clients: new Set(), last: null, running: false };
      groups.set(key, group);
      group.timer = setInterval(() => pump(group), 1250);
      group.timer.unref();
    }
    res.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    const client = { res, session: req.session, fresh: true };
    group.clients.add(client);
    res.on("close", () => {
      group.clients.delete(client);
      if (!group.clients.size) {
        clearInterval(group.timer);
        groups.delete(key);
      }
    });
    void pump(group);
  };
}
