"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpenCheck,
  Check,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  ChevronsUpDown,
  Clock3,
  Flag,
  Globe2,
  Inbox,
  ListFilter,
  LogOut,
  Menu as MenuIcon,
  MessageSquare,
  PanelLeft,
  Pause,
  Play,
  Radio,
  Settings2,
  X,
} from "lucide-react";
import {
  actionName,
  actions,
  clock,
  Decision,
  Lang,
  readableError,
  ModeratorTeam,
  Send,
  Session,
  State,
  statusName,
  T,
} from "./types";
import {
  DecisionOutcome,
  ParentQuote,
  Avatar,
  ChatBadges,
  ChatName,
  KickIcon,
  Mark,
  Metrics,
  Chart,
  Distribution,
} from "./visuals";
import { Config, Rules } from "./forms";
import { Moderators } from "./moderators";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover";
import { Input } from "@ui-sdk/react/input";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { Button } from "./ui/button";
import { SelectField } from "./ui/select";
import { ConfirmDialog, Modal } from "./ui/overlays";
import { Card } from "./ui/card";
type View = "live" | "review" | "rules" | "settings";
const views: View[] = ["live", "review", "rules", "settings"];
const links: Record<View, string> = {
  live: "/",
  review: "/revision/",
  rules: "/reglas/",
  settings: "/configuracion/",
};
const icons = [Radio, Inbox, BookOpenCheck, Settings2];
async function api<R>(path: string, body?: unknown): Promise<R> {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers:
      body === undefined
        ? {}
        : { "Content-Type": "application/json", "X-Gato-Request": "1" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error || "request_failed");
  return data;
}
type ReviewOperation = "approve" | "reject";
type ReviewDecision = (
  decision: Decision,
  operation: ReviewOperation,
) => void | Promise<unknown>;

function ReviewActions({
  decision,
  review,
  t,
}: {
  decision: Decision;
  review: ReviewDecision;
  t: T;
}) {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  async function submit(operation: ReviewOperation) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      await review(decision, operation);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <div className="row-buttons feed-review-actions">
      <Button
        size="sm"
        variant="default"
        disabled={pending}
        onClick={() => submit("approve")}
      >
        <Check size={14} aria-hidden="true" />
        {t("Aprobar", "Approve")}
      </Button>
      <Button size="sm" disabled={pending} onClick={() => submit("reject")}>
        {t("Rechazar", "Reject")}
      </Button>
    </div>
  );
}

function Feed({
  s,
  t,
  select,
  review,
  reviewRevision,
  reviewOnly = false,
}: {
  s: State;
  t: T;
  select: (d: Decision) => void;
  review?: ReviewDecision;
  reviewRevision: number;
  reviewOnly?: boolean;
}) {
  const [action, A] = useState(""),
    [rule, R] = useState(""),
    [min, M] = useState(0),
    [attentionOnly, setAttentionOnly] = useState(false),
    [frozen, P] = useState<{
      recent: Decision[];
      receiptIds: Set<string>;
    } | null>(null);
  const [history, Hist] = useState<Decision[] | null>(null),
    [more, More] = useState(false),
    [loading, Busy] = useState(false),
    [failed, Fail] = useState(false);
  const needsReview = reviewOnly || attentionOnly;
  const pendingCount = Number(s.totals.pending);
  const scope =
    s.channel.id +
    "|" +
    s.channel.started +
    "|" +
    action +
    "|" +
    rule +
    "|" +
    min +
    "|" +
    (needsReview ? reviewRevision : "chat");
  const latest = useRef(scope);
  latest.current = scope;
  useEffect(() => {
    Hist(null);
    More(false);
    Fail(false);
  }, [scope]);
  async function pageHistory() {
    Busy(true);
    Fail(false);
    const query = new URLSearchParams({
      action,
      rule,
      min: String(min),
      review: String(needsReview),
    });
    const end = history?.at(-1);
    if (end) {
      query.set("before", String(end.created));
      query.set("last", end.id);
    }
    try {
      const result = await api<{ items: Decision[]; more: boolean }>(
        "/api/ch/" + s.channel.id + "/history?" + query,
      );
      if (latest.current === scope) {
        Hist((old) => [...(old || []), ...result.items]);
        More(result.more);
      }
    } catch {
      Fail(true);
    } finally {
      Busy(false);
    }
  }
  const decisions = needsReview ? s.pending : (frozen?.recent ?? s.recent);
  const receipts = !reviewOnly && s.receipt.enabled ? s.receipt.messages : [];
  const list = (history || decisions).filter(
    (d) =>
      (!action || d.action === action) &&
      (!rule || d.rule === rule) &&
      d.confidence >= min,
  );
  const feedRows = list.map((decision) => ({
    kind: "decision" as const,
    time: decision.created,
    decision,
  }));
  const receiptRows =
    history || needsReview || action || rule || min
      ? []
      : frozen
        ? receipts.filter(({ id }) => frozen.receiptIds.has(id))
        : receipts;
  const rows = [
    ...feedRows,
    ...receiptRows.map((message) => ({
      kind: "receipt" as const,
      time: message.received,
      message,
    })),
  ].sort((a, b) => b.time - a.time);
  const filterCount = Number(!!action) + Number(!!rule) + Number(!!min);
  const unset = ":all";
  return (
    <Card className="feed">
      <div className="feed-head">
        <div className="panel-head">
          <div className="panel-title">
            <MessageSquare size={17} />
            <h2>
              {reviewOnly
                ? t("Pendientes de revisión", "Awaiting review")
                : t("Feed de moderación", "Moderation feed")}
            </h2>
            {!needsReview && !frozen && !history && (
              <span className="pulse-dot" />
            )}
          </div>
          {!reviewOnly && (
            <div
              className="feed-modes"
              role="group"
              aria-label={t("Vista del feed", "Feed view")}
            >
              <Button
                className="small"
                aria-pressed={!attentionOnly}
                onClick={() => setAttentionOnly(false)}
              >
                {t("Chat", "Chat")}
              </Button>
              <Button
                className="small"
                aria-pressed={attentionOnly}
                onClick={() => setAttentionOnly(true)}
              >
                {t("Atención", "Attention")}
                {pendingCount > 0 && <b>{pendingCount}</b>}
              </Button>
            </div>
          )}
          <div className="row-buttons feed-tools">
            <Popover>
              <PopoverTrigger
                className={"small " + (filterCount ? "selected" : "")}
              >
                <ListFilter size={14} aria-hidden="true" />
                {t("Filtros", "Filters")}
                {filterCount > 0 && (
                  <span className="filter-count">{filterCount}</span>
                )}
              </PopoverTrigger>
              <PopoverContent
                align="end"
                sideOffset={7}
                className="ui-popup ui-filter-popover"
              >
                <PopoverTitle>
                  {t("Filtros del chat", "Chat filters")}
                </PopoverTitle>
                <div className="ui-filter-fields">
                  <div>
                    <span>{t("Acción", "Action")}</span>
                    <SelectField
                      label={t("Filtrar por acción", "Filter by action")}
                      value={action || unset}
                      options={[
                        {
                          value: unset,
                          label: t("Todas las acciones", "All actions"),
                        },
                        ...actions.map((value) => ({
                          value,
                          label: actionName(value, t),
                        })),
                      ]}
                      onChange={(value) => A(value === unset ? "" : value)}
                    />
                  </div>
                  <div>
                    <span>{t("Regla", "Policy")}</span>
                    <SelectField
                      label={t("Filtrar por regla", "Filter by policy")}
                      value={rule || unset}
                      options={[
                        {
                          value: unset,
                          label: t("Todas las reglas", "All rules"),
                        },
                        ...s.rules.map(({ id, name }) => ({
                          value: id,
                          label: name,
                        })),
                      ]}
                      onChange={(value) => R(value === unset ? "" : value)}
                    />
                  </div>
                  <div>
                    <span>{t("Confianza", "Confidence")}</span>
                    <SelectField
                      label={t("Filtrar por confianza", "Filter by confidence")}
                      value={String(min)}
                      options={[
                        {
                          value: "0",
                          label: t("Cualquier confianza", "Any confidence"),
                        },
                        { value: "0.95", label: "≥ 95%" },
                        { value: "0.98", label: "≥ 98%" },
                      ]}
                      onChange={(value) => M(Number(value))}
                    />
                  </div>
                </div>
                <div className="ui-filter-actions">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!filterCount}
                    onClick={() => {
                      A("");
                      R("");
                      M(0);
                    }}
                  >
                    {t("Limpiar filtros", "Clear filters")}
                  </Button>
                  <PopoverClose className="small">
                    {t("Listo", "Done")}
                  </PopoverClose>
                </div>
              </PopoverContent>
            </Popover>
            {!needsReview && (
              <Button
                className="small icon-btn"
                aria-label={
                  frozen
                    ? t("Reanudar feed", "Resume feed")
                    : t("Pausar feed", "Pause feed")
                }
                onClick={() =>
                  P(
                    frozen
                      ? null
                      : {
                          recent: s.recent,
                          receiptIds: new Set(receipts.map(({ id }) => id)),
                        },
                  )
                }
              >
                {frozen ? <Play size={13} /> : <Pause size={13} />}
              </Button>
            )}
          </div>
        </div>
        <div className="feed-columns cap" aria-hidden="true">
          <span>{t("MENSAJE", "MESSAGE")}</span>
          <span>{t("DECISIÓN", "DECISION")}</span>
        </div>
      </div>
      {!needsReview && s.receipt.active && (
        <div className="feed-receipt-status" role="status">
          {t(
            "Prueba de Kick · Recepción sin IA ni sanciones",
            "Kick test · Receiving without AI or sanctions",
          )}
          {` · ${receipts.length}/${s.receipt.limit} `}
          {t("recibidos", "received")}
          {frozen && ` · ${t("Feed en pausa", "Feed paused")}`}
        </div>
      )}
      {rows
        .slice(0, history ? rows.length : needsReview ? 100 : 25)
        .map((row) => {
          if (row.kind === "receipt") {
            const { message } = row;
            return (
              <div
                key={`receipt:${message.id}`}
                className="feed-row receipt-row"
              >
                <div className="chat-content">
                  <div className="userline">
                    <ChatName name={s.channel.name} />
                    <ChatBadges badges={message.badges} t={t} />
                    <time>{clock(message.received)}</time>
                  </div>
                  <p className="chat-message">{message.content}</p>
                </div>
                <span className="feed-outcome" data-compact>
                  <span className="action-tag receipt">
                    <Radio size={12} aria-hidden="true" />
                    <span>
                      {t("Recibido · Sin evaluar", "Received · Unevaluated")}
                    </span>
                  </span>
                </span>
              </div>
            );
          }
          const d = row.decision;
          const author = d.author || t("Espectador", "Viewer");
          const time = clock(d.created);
          const ruleName =
            d.ruleName ||
            (d.version === s.channel.version
              ? s.rules.find(({ id }) => id === d.rule)?.name
              : undefined);
          return (
            <div
              key={d.id}
              className="feed-row decision-row"
              data-attention={needsReview || undefined}
            >
              <Button
                type="button"
                className="feed-open"
                aria-label={t(
                  `Ver mensaje de ${author} a las ${time}`,
                  `View message from ${author} at ${time}`,
                )}
                onClick={() => select(d)}
              />
              <div className="chat-content">
                <div className="userline">
                  <ChatName name={d.author} fallback={author} />
                  <ChatBadges badges={d.badges} t={t} />
                  <time>{time}</time>
                </div>
                <ParentQuote text={d.reply} t={t} compact />
                <p
                  className="chat-message"
                  data-removed={d.content === null || undefined}
                >
                  {d.content ??
                    t(
                      "Texto eliminado por retención",
                      "Text removed by retention",
                    )}
                </p>
                {needsReview && (
                  <div className="feed-review-context">
                    <span>{t("Regla", "Rule")}</span>
                    {" · "}
                    {ruleName ||
                      (d.rule
                        ? t("Regla no disponible", "Rule unavailable")
                        : t("Sin regla específica", "No specific rule"))}
                  </div>
                )}
              </div>
              <DecisionOutcome decision={d} t={t} compact />
              {needsReview && review && d.status === "review" && (
                <ReviewActions decision={d} review={review} t={t} />
              )}
              {needsReview && review && d.status === "uncertain" && (
                <div className="feed-review-actions">
                  <Button size="sm" onClick={() => select(d)}>
                    {t("Verificar resultado", "Verify outcome")}
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      {!rows.length && (
        <div className="empty">
          <Inbox />
          {t(
            "Sin mensajes con estos filtros.",
            "No messages match these filters.",
          )}
        </div>
      )}
      <div className="feed-footer">
        {history ? (
          <>
            <Button
              onClick={() => {
                Hist(null);
                P(null);
              }}
            >
              {t("Volver al directo", "Back to live")}
            </Button>
            {more && (
              <Button disabled={loading} onClick={pageHistory}>
                {t("Cargar anteriores", "Load older")}
              </Button>
            )}
          </>
        ) : (
          <Button disabled={loading} onClick={pageHistory}>
            {t("Ver historial", "View history")}
            <ArrowRight size={13} />
          </Button>
        )}
        {failed && (
          <small>
            {t("No se pudo cargar el historial.", "Could not load history.")}
          </small>
        )}
      </div>
    </Card>
  );
}
export default function Console({ view }: { view: View }) {
  const [lang, L] = useState<Lang>("es"),
    [range, setRange] = useState(15),
    [session, Sess] = useState<Session | null>(null),
    [channel, C] = useState(""),
    [s, S] = useState<State | null>(null),
    [err, E] = useState(""),
    [login, Login] = useState(false),
    [signInMethods, setSignInMethods] = useState<{
      workos: boolean;
      operatorKey: boolean;
    } | null>(null),
    [key, K] = useState(""),
    [drawer, D] = useState<Decision | null>(null),
    [confirmBan, setConfirmBan] = useState<{
      channel: string;
      decision: Decision;
    } | null>(null),
    [reviewRevision, setReviewRevision] = useState(0),
    [halt, H] = useState(false),
    [activating, setActivating] = useState(false),
    [menu, U] = useState(false),
    [batch, Batch] = useState<{
      count: number;
      tokens: number;
      cost: number;
      ruleDetail: { name: string; instruction: string } | null;
    } | null>(null);
  const mounted = useRef(0),
    current = useRef(channel);
  current.current = channel;
  const t: T = (es, en) => (lang === "es" ? es : en);
  const names = [
    t("Moderación", "Moderation"),
    t("Revisión", "Review"),
    t("Reglas", "Rules"),
    t("Configuración", "Settings"),
  ];
  const init = useCallback(async () => {
    try {
      const session = await api<Session>("/api/session");
      Sess(session);
      const returnedChannel = new URLSearchParams(location.search).get(
        "channel",
      );
      const linked = session.channels.find(
        (entry) => entry.id === returnedChannel,
      );
      if (linked) localStorage.setItem("gato-channel", linked.id);
      const previous =
        localStorage.getItem("gato-channel") ??
        localStorage.getItem("vigia-channel");
      C(
        linked?.id ||
          session.channels.find((c) => c.id === previous)?.id ||
          session.channels.find((c) => session.demo && c.id === "canal-demo")
            ?.id ||
          session.channels[0]?.id ||
          "",
      );
      Login(false);
    } catch (e) {
      Login(true);
    }
  }, []);
  useEffect(() => {
    const saved =
      localStorage.getItem("gato-lang") ?? localStorage.getItem("vigia-lang");
    L(saved === "en" ? "en" : "es");
    const authError = new URLSearchParams(location.search).get("auth");
    if (
      authError === "workos_denied" ||
      authError === "workos_expired" ||
      authError === "workos_unavailable"
    )
      E(authError);
    init();
  }, [init]);
  useEffect(() => {
    if (!login) return;
    let valid = true;
    api<{ workos: boolean; operatorKey: boolean }>("/api/auth/options")
      .then((methods) => {
        if (valid) setSignInMethods(methods);
      })
      .catch(() => {
        if (valid) E("sign_in_unavailable");
      });
    return () => {
      valid = false;
    };
  }, [login]);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const refresh = useCallback(async () => {
    if (!channel) return;
    const n = ++mounted.current;
    try {
      const d = await api<State>(
        "/api/ch/" + channel + "/state?range=" + range,
      );
      if (n === mounted.current && current.current === channel) S(d);
    } catch (e) {
      if (current.current === channel) {
        const reason = (e as Error).message;
        if (reason === "sign_in") {
          C("");
          S(null);
          Sess(null);
          D(null);
          Login(true);
        } else if (reason === "channel_access") {
          C("");
          S(null);
          D(null);
          void init();
        } else E(reason);
      }
    }
  }, [channel, range, init]);
  useEffect(() => {
    if (!channel) return;
    void refresh();
    const stream = new EventSource(
      "/api/ch/" + channel + "/events?range=" + range,
    );
    stream.addEventListener("snapshot", (event) => {
      if (current.current === channel) S(JSON.parse(event.data));
    });
    stream.addEventListener("update", (event) => {
      if (current.current !== channel) return;
      const patch = JSON.parse(event.data);
      S((prev) => {
        if (!prev || prev.channel.id !== channel || Number(patch.ts) < prev.ts)
          return prev;
        const next = { ...prev, ...patch };
        for (const key of ["recent", "pending"] as const) {
          if (!patch[key]) continue;
          const byId = new Map(prev[key].map((d) => [d.id, d]));
          for (const d of patch[key].changed as Decision[]) byId.set(d.id, d);
          next[key] = patch[key].order
            .map((id: string) => byId.get(id))
            .filter(Boolean);
        }
        return next;
      });
    });
    stream.onerror = () => {
      if (current.current === channel) void refresh();
    };
    return () => stream.close();
  }, [channel, range, refresh]);
  const send: Send = async (path, body) => {
    try {
      const r = await api<any>("/api/ch/" + channel + path, body);
      E("");
      await refresh();
      return r;
    } catch (e) {
      E((e as Error).message);
      throw e;
    }
  };
  const loadModerators = useCallback(
    () => api<ModeratorTeam>("/api/ch/" + channel + "/moderators"),
    [channel],
  );
  const changeModerator = useCallback(
    (operation: "authorize" | "revoke", email: string) =>
      api<ModeratorTeam>("/api/ch/" + channel + "/moderators", {
        operation,
        email,
      }),
    [channel],
  );
  const selectLanguage = (l: Lang) => {
    L(l);
    localStorage.setItem("gato-lang", l);
  };
  useEffect(() => {
    let valid = true;
    Batch(null);
    if (drawer)
      api<{
        count: number;
        tokens: number;
        cost: number;
        ruleDetail: { name: string; instruction: string } | null;
      }>("/api/ch/" + channel + "/batch/" + encodeURIComponent(drawer.id))
        .then((r) => {
          if (valid) Batch(r);
        })
        .catch(() => {});
    return () => {
      valid = false;
    };
  }, [drawer, channel]);
  const act = async (
    decision: Decision,
    op: string,
    propagateError = false,
  ) => {
    try {
      await send("/decision", { id: decision.id, op });
      if (current.current !== channel) return;
      if (["approve", "reject", "confirmed", "absent"].includes(op))
        setReviewRevision((revision) => revision + 1);
      D((open) => (open?.id === decision.id ? null : open));
    } catch (error) {
      if (propagateError) throw error;
    }
  };
  const requestReview: ReviewDecision = (decision, operation) => {
    if (operation === "approve" && decision.action === "ban") {
      setConfirmBan({ channel, decision });
      return;
    }
    return act(decision, operation);
  };
  if (!s || !session)
    return (
      <main className="loading">
        <Mark />
        <h1>El Gato de la W</h1>
        {login && signInMethods?.workos && (
          <Button
            variant="default"
            onClick={() =>
              location.assign(
                "/api/auth/workos/login?returnTo=" +
                  encodeURIComponent(links[view]),
              )
            }
          >
            {t("Iniciar sesión con WorkOS", "Sign in with WorkOS")}
          </Button>
        )}
        {login && signInMethods?.operatorKey && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api("/api/login", { key });
                E("");
                await init();
              } catch (e) {
                E((e as Error).message);
              }
            }}
          >
            <label>
              {t("Clave de operador", "Operator key")}
              <Input type="password" required value={key} onValueChange={K} />
            </label>
            <Button
              type="submit"
              variant={signInMethods.workos ? "outline" : "default"}
            >
              {t("Entrar", "Sign in")}
            </Button>
          </form>
        )}
        {!login && <p>{t("Abriendo la consola…", "Opening console…")}</p>}
        {login && !signInMethods && !err && (
          <p>{t("Cargando opciones de acceso…", "Loading sign-in options…")}</p>
        )}
        {login &&
          signInMethods &&
          !signInMethods.workos &&
          !signInMethods.operatorKey && (
            <p>
              {t(
                "No hay un método de acceso configurado.",
                "No sign-in method is configured.",
              )}
            </p>
          )}
        {err && <p role="alert">{readableError(err, t)}</p>}
      </main>
    );
  const ch = s.channel,
    role = session.channels.find((c) => c.id === channel)?.role,
    idx = views.indexOf(view);
  const armed = ch.mode === "autonomous";
  const canEdit = role === "owner";
  const canModerate =
    channel === ch.id && (role === "owner" || role === "moderator");
  const canActivate =
    canEdit && ch.connected && ch.approved && ch.kickModeration && !armed;
  const canStop = armed && (canEdit || (!ch.stopped && role === "moderator"));
  const activationLabel = t("Activar moderación", "Enable moderation");
  const stopLabel = ch.stopped
    ? t("Reanudar moderación", "Resume moderation")
    : t("Parada de emergencia", "Emergency stop");
  const pending = Number(s.totals.pending);
  const operatorName = session.demo
    ? t("Operador local", "Local operator")
    : session.actor;
  const roleLabel =
    role === "owner"
      ? t("Propietario", "Owner")
      : role === "moderator"
        ? t("Moderador", "Moderator")
        : t("Solo lectura", "Read only");
  const workspaceIdentity = (
    <>
      <span
        className="channel-icon"
        data-kick={ch.connected || undefined}
        aria-hidden="true"
      >
        {ch.connected ? <KickIcon /> : ch.name.charAt(0).toUpperCase()}
      </span>
      <b title={ch.name}>{ch.name}</b>
    </>
  );
  const profileIdentity = (
    <>
      <span className="operator-icon" aria-hidden="true">
        {operatorName
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((part) => part.charAt(0))
          .join("")
          .toUpperCase()}
      </span>
      <b title={operatorName}>{operatorName}</b>
    </>
  );
  async function signOut() {
    try {
      const { redirect } = await api<{ redirect?: string }>("/api/logout", {});
      if (redirect) location.assign(redirect);
      else location.reload();
    } catch (error) {
      E((error as Error).message);
    }
  }
  function sideLink(v: View) {
    const i = views.indexOf(v),
      Icon = icons[i];
    const hasPending = v === "review" && pending > 0;
    return (
      <Link
        key={v}
        className={"navlink " + (view === v ? "active" : "")}
        aria-current={view === v ? "page" : undefined}
        aria-label={
          hasPending
            ? t(
                `Revisión, ${pending} ${pending === 1 ? "pendiente" : "pendientes"}`,
                `Review, ${pending} pending`,
              )
            : undefined
        }
        href={links[v]}
        onClick={() => U(false)}
      >
        <Icon size={17} aria-hidden="true" />
        <span>{names[i]}</span>
        {hasPending && <small aria-hidden="true">{pending}</small>}
      </Link>
    );
  }
  const brand = (
    <span className="brand">
      <Mark />
      <span className="wordmark">
        El Gato <em>de la W</em>
      </span>
    </span>
  );
  const navigation = (
    <>
      <div className="workspace">
        {session.channels.length > 1 ? (
          <Menu
            onAction={(id) => {
              if (
                id !== channel &&
                session.channels.some((item) => item.id === id)
              ) {
                S(null);
                localStorage.setItem("gato-channel", id);
                C(id);
                D(null);
                setConfirmBan(null);
                E("");
                U(false);
              }
            }}
          >
            <MenuTrigger
              className="workspace-btn"
              aria-label={t("Cambiar canal", "Switch channel") + `: ${ch.name}`}
            >
              {workspaceIdentity}
              <ChevronsUpDown size={14} aria-hidden="true" />
            </MenuTrigger>
            <MenuContent
              align="start"
              sideOffset={7}
              className="ui-popup ui-workspace-menu"
            >
              {session.channels.map(({ id }) => (
                <MenuItem
                  key={id}
                  value={id}
                  className="ui-popup-item"
                  aria-current={id === channel ? "true" : undefined}
                >
                  <span>{id === channel ? ch.name : id}</span>
                  {id === channel && <Check size={14} aria-hidden="true" />}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        ) : (
          <div className="workspace-label">{workspaceIdentity}</div>
        )}
      </div>
      <nav
        className="sidebar-nav"
        aria-label={t("Navegación principal", "Main navigation")}
      >
        {views.map(sideLink)}
      </nav>
      <div className="side-bottom">
        {!s.worker && (
          <div className="side-health" role="status">
            <span className="pulse-dot off" aria-hidden="true" />
            {t(
              "Servicio de moderación sin señal",
              "Moderation service offline",
            )}
          </div>
        )}
        {session.demo ? (
          <div className="operator">{profileIdentity}</div>
        ) : (
          <Menu
            onAction={(value) => {
              if (value === "logout") return signOut();
            }}
          >
            <MenuTrigger
              className="operator"
              aria-label={t(
                `Cuenta de ${operatorName}`,
                `Account for ${operatorName}`,
              )}
            >
              {profileIdentity}
              <ChevronUp size={14} aria-hidden="true" />
            </MenuTrigger>
            <MenuContent
              align="start"
              side="top"
              sideOffset={7}
              className="ui-popup ui-workspace-menu"
            >
              <MenuGroup>
                <MenuGroupLabel className="operator-role">
                  {roleLabel}
                </MenuGroupLabel>
                <MenuItem value="logout" className="ui-popup-item">
                  <LogOut size={15} aria-hidden="true" />
                  <span>{t("Cerrar sesión", "Sign out")}</span>
                </MenuItem>
              </MenuGroup>
            </MenuContent>
          </Menu>
        )}
      </div>
    </>
  );
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="sidebar-heading">{brand}</div>
        {navigation}
      </aside>
      {menu && (
        <Modal title={brand} close={() => U(false)} side="start">
          <div className="ui-mobile-navigation">{navigation}</div>
        </Modal>
      )}

      <main className="main">
        <header className="topbar">
          <div className="crumb">
            <Button
              className="mobile-toggle icon-btn"
              onClick={() => U(true)}
              aria-label={t("Menú", "Menu")}
            >
              <MenuIcon size={18} aria-hidden="true" />
            </Button>
            <PanelLeft size={15} />
            <span>{t("Consola", "Console")}</span>
            <ChevronRight size={12} />
            <b>{names[idx]}</b>
          </div>
          <div className="top-tools">
            {view === "live" && channel === ch.id && canActivate && (
              <Button
                className="primary stream-control"
                aria-label={activationLabel}
                onClick={() => setActivating(true)}
              >
                <span className="stream-control-label">{activationLabel}</span>
                <span className="stream-control-short" aria-hidden="true">
                  {t("Activar", "Enable")}
                </span>
              </Button>
            )}
            {view === "live" && channel === ch.id && canStop && (
              <Button
                className={
                  "stop stream-control" + (ch.stopped ? " blocked" : "")
                }
                aria-label={stopLabel}
                onClick={() => H(true)}
              >
                <span className="stop-glyph" aria-hidden="true" />
                <span className="stream-control-label">{stopLabel}</span>
                <span className="stream-control-short" aria-hidden="true">
                  {ch.stopped ? t("Reanudar", "Resume") : t("Parar", "Stop")}
                </span>
              </Button>
            )}
            <span className="time">
              <Clock3 size={13} />
              {clock(s.ts)}
            </span>
            <i />
            <Menu
              onAction={(value) => {
                if (value === "es" || value === "en") selectLanguage(value);
              }}
            >
              <MenuTrigger
                className="lang"
                aria-label={t("Cambiar idioma", "Change language")}
              >
                <Globe2 size={14} aria-hidden="true" />
                {lang.toUpperCase()}
              </MenuTrigger>
              <MenuContent align="end" sideOffset={6} className="ui-popup">
                <MenuItem
                  value="es"
                  className="ui-popup-item"
                  aria-current={lang === "es" ? "true" : undefined}
                >
                  <span>Español</span>
                  {lang === "es" && <Check size={14} aria-hidden="true" />}
                </MenuItem>
                <MenuItem
                  value="en"
                  className="ui-popup-item"
                  aria-current={lang === "en" ? "true" : undefined}
                >
                  <span>English</span>
                  {lang === "en" && <Check size={14} aria-hidden="true" />}
                </MenuItem>
              </MenuContent>
            </Menu>
          </div>
        </header>
        <div className="content">
          {err && (
            <div className="alert" role="alert">
              {readableError(err, t)}
              <Button
                className="icon-btn"
                onClick={() => E("")}
                aria-label="Cerrar"
              >
                <X size={14} />
              </Button>
            </div>
          )}
          {view === "live" && (
            <div className="moderation-layout">
              <Feed
                key={ch.id}
                s={s}
                t={t}
                select={D}
                review={canModerate ? requestReview : undefined}
                reviewRevision={reviewRevision}
              />
              <section
                className="moderation-summary"
                aria-label={t("Estadísticas del chat", "Chat statistics")}
              >
                <Metrics s={s} t={t} lang={lang} />
                <div className="moderation-charts">
                  <Chart
                    s={s}
                    range={range}
                    setRange={setRange}
                    t={t}
                    lang={lang}
                  />
                  <Distribution s={s} t={t} lang={lang} />
                </div>
              </section>
            </div>
          )}
          {view === "review" && (
            <Feed
              key={ch.id}
              s={s}
              t={t}
              select={D}
              review={canModerate ? requestReview : undefined}
              reviewRevision={reviewRevision}
              reviewOnly
            />
          )}
          {view === "rules" && (
            <Rules key={ch.id} s={s} t={t} send={send} canEdit={canEdit} />
          )}
          {view === "settings" && (
            <>
              <Config key={ch.id} s={s} t={t} send={send} canEdit={canEdit} />
              {canEdit && channel === ch.id && (
                <Moderators
                  key={ch.id}
                  load={loadModerators}
                  change={changeModerator}
                  t={t}
                />
              )}
            </>
          )}
        </div>
      </main>
      {drawer && (
        <Modal
          title={t("Detalle de la decisión", "Decision details")}
          close={() => {
            setConfirmBan(null);
            D(null);
          }}
          side="end"
        >
          <div className="pad">
            <div className="userline">
              <Avatar name={drawer.author} />
              <ChatName
                name={drawer.author}
                fallback={t("Espectador", "Viewer")}
              />
              <ChatBadges badges={drawer.badges} t={t} />
              <time>{clock(drawer.created)}</time>
            </div>
            <ParentQuote text={drawer.reply} t={t} />
            <blockquote>{drawer.content || "—"}</blockquote>
            <DecisionOutcome decision={drawer} t={t} />
            <dl>
              {[
                [t("Estado", "Status"), statusName(drawer.status, t)],
                [
                  t("Acción propuesta", "Proposed action"),
                  actionName(drawer.action, t),
                ],
                [
                  t("Origen", "Source"),
                  drawer.source === "simulation"
                    ? t("Chat sintético", "Synthetic chat")
                    : drawer.source,
                ],
                [
                  t("Regla", "Rule"),
                  batch?.ruleDetail?.name ||
                    drawer.ruleName ||
                    drawer.rule ||
                    "—",
                ],
                [
                  t("Confianza", "Confidence"),
                  (drawer.confidence * 100).toFixed(1) + "%",
                ],
              ].map(([k, v]) => (
                <div className="dl-pair" key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            {batch?.ruleDetail && <p>{batch.ruleDetail.instruction}</p>}
            {drawer.status === "uncertain" && (
              <div className="alert">
                {t(
                  "Verifica el resultado en Kick. Registra si se aplicó la operación solicitada.",
                  "Verify the outcome in Kick. Record whether the requested operation took effect.",
                )}
              </div>
            )}
            {canModerate && (
              <div className="row-buttons wrap">
                {drawer.status === "uncertain" && (
                  <>
                    <Button onClick={() => act(drawer, "confirmed")}>
                      {t("Operación confirmada", "Confirmed applied")}
                    </Button>
                    <Button onClick={() => act(drawer, "absent")}>
                      {t("Sin efecto", "Confirmed absent")}
                    </Button>
                  </>
                )}
                {drawer.status === "review" && (
                  <ReviewActions
                    decision={drawer}
                    review={requestReview}
                    t={t}
                  />
                )}
                {["timeout", "ban"].includes(drawer.action) &&
                  ["simulated", "success"].includes(drawer.status) && (
                    <Button onClick={() => act(drawer, "reverse")}>
                      {t("Revertir sanción", "Reverse sanction")}
                    </Button>
                  )}
                <Button
                  disabled={drawer.feedback === "incorrect"}
                  onClick={() => act(drawer, "incorrect")}
                >
                  <Flag size={13} />
                  {t("Falso positivo", "False positive")}
                </Button>
              </div>
            )}
            <Collapsible className="decision-technical">
              <CollapsibleTrigger className="small">
                {t("Detalle técnico", "Technical details")}
                <ChevronDown size={14} aria-hidden="true" />
              </CollapsibleTrigger>
              <CollapsiblePanel>
                <dl>
                  {[
                    [t("Política", "Policy"), "v" + drawer.version],
                    [t("Modelo", "Model"), drawer.model],
                    [
                      t("Inferencia / total", "Inference / total"),
                      drawer.latency + " / " + drawer.elapsed + " ms",
                    ],
                    [
                      t("Costo asignado", "Allocated cost"),
                      "USD " + Number(drawer.cost).toFixed(8),
                    ],
                    ...(batch
                      ? [
                          [
                            t(
                              "Lote · mensajes / tokens",
                              "Batch · messages / tokens",
                            ),
                            batch.count + " / " + batch.tokens,
                          ],
                          [
                            t("Costo del lote", "Batch cost"),
                            "USD " + Number(batch.cost).toFixed(8),
                          ],
                        ]
                      : []),
                  ].map(([name, value]) => (
                    <div className="dl-pair" key={name}>
                      <dt>{name}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              </CollapsiblePanel>
            </Collapsible>
          </div>
        </Modal>
      )}
      {confirmBan?.channel === channel && canModerate && (
        <ConfirmDialog
          title={t("¿Aprobar el baneo permanente?", "Approve permanent ban?")}
          description={
            confirmBan.decision.source === "simulation"
              ? t(
                  "Se registrará un baneo simulado para este mensaje.",
                  "A simulated ban will be recorded for this message.",
                )
              : t(
                  "Se autorizará un baneo permanente en KICK para el usuario de este mensaje.",
                  "A permanent KICK ban will be authorized for the sender of this message.",
                )
          }
          cancelLabel={t("Cancelar", "Cancel")}
          confirmLabel={t("Aprobar baneo", "Approve ban")}
          errorLabel={t(
            "No se pudo aprobar el baneo. Revisa el estado de la decisión.",
            "Could not approve the ban. Check the decision status.",
          )}
          close={() => setConfirmBan(null)}
          onConfirm={() => act(confirmBan.decision, "approve", true)}
          destructive
        />
      )}
      {activating && (
        <ConfirmDialog
          title={t(
            "Activar moderación automática",
            "Enable automatic moderation",
          )}
          description={t(
            "El Gato moderará el chat cuando Kick detecte que estás en directo. Los baneos permanentes requieren aprobación.",
            "The Gato will moderate chat while Kick shows you as live. Permanent bans require approval.",
          )}
          cancelLabel={t("Cancelar", "Cancel")}
          confirmLabel={t("Activar moderación", "Enable moderation")}
          errorLabel={t(
            "No se pudo activar la moderación. Revisa la conexión y los permisos.",
            "Could not enable moderation. Check the connection and permissions.",
          )}
          close={() => setActivating(false)}
          onConfirm={() => send("/automation", { confirm: true })}
        />
      )}
      {halt && (
        <ConfirmDialog
          title={
            ch.stopped
              ? t("Reanudar moderación", "Resume moderation")
              : t("Parada de emergencia", "Emergency stop")
          }
          description={
            ch.stopped
              ? t(
                  "La moderación continuará mientras el canal esté en directo.",
                  "Moderation will resume while the channel is live.",
                )
              : t(
                  "Se bloquearán de inmediato las nuevas acciones automáticas de este canal.",
                  "New automated actions for this channel will be blocked immediately.",
                )
          }
          cancelLabel={t("Cancelar", "Cancel")}
          confirmLabel={t("Confirmar", "Confirm")}
          errorLabel={t(
            "No se pudo cambiar el estado de moderación.",
            "Could not change the moderation state.",
          )}
          close={() => H(false)}
          onConfirm={() =>
            send("/stop", { stopped: !ch.stopped, confirm: true })
          }
          destructive={!ch.stopped}
        />
      )}
    </div>
  );
}
