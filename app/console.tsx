"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpenCheck,
  Check,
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
  completed,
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
  ActionBadge,
  ParentQuote,
  Avatar,
  ChatBadges,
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
function Feed({
  s,
  t,
  select,
  reviewOnly = false,
}: {
  s: State;
  t: T;
  select: (d: Decision) => void;
  reviewOnly?: boolean;
}) {
  const [action, A] = useState(""),
    [rule, R] = useState(""),
    [min, M] = useState(0),
    [frozen, P] = useState<{
      decisions: Decision[];
      receiptIds: Set<string>;
    } | null>(null);
  const [history, Hist] = useState<Decision[] | null>(null),
    [more, More] = useState(false),
    [loading, Busy] = useState(false),
    [failed, Fail] = useState(false);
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
    reviewOnly;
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
      review: String(reviewOnly),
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
  const decisions = reviewOnly ? s.pending : s.recent;
  const receipts = !reviewOnly && s.receipt.enabled ? s.receipt.messages : [];
  const list = (history || frozen?.decisions || decisions).filter(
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
    history || action || rule || min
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
      <div className="panel-head">
        <div className="panel-title">
          <MessageSquare size={17} />
          <h2>
            {reviewOnly
              ? t("Pendientes de revisión", "Awaiting review")
              : t("Feed de moderación", "Moderation feed")}
          </h2>
          {!frozen && !history && <span className="pulse-dot" />}
        </div>
        <div className="row-buttons">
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
                      decisions,
                      receiptIds: new Set(receipts.map(({ id }) => id)),
                    },
              )
            }
          >
            {frozen ? <Play size={13} /> : <Pause size={13} />}
          </Button>
        </div>
      </div>
      {!reviewOnly && (s.receipt.active || receipts.length > 0) && (
        <div className="feed-receipt-status" role="status">
          {s.receipt.active
            ? t(
                "Prueba de Kick · Recepción sin IA ni sanciones",
                "Kick test · Receiving without AI or sanctions",
              )
            : t("Prueba de Kick finalizada", "Kick test ended")}
          {` · ${receipts.length}/${s.receipt.limit} `}
          {t("recibidos", "received")}
          {frozen && ` · ${t("Feed en pausa", "Feed paused")}`}
        </div>
      )}
      <div className="feed-columns cap">
        <span>{t("HORA", "TIME")}</span>
        <span>{t("MENSAJE", "MESSAGE")}</span>
        <span>{t("DECISIÓN", "DECISION")}</span>
      </div>
      {rows
        .slice(0, history ? rows.length : reviewOnly ? 100 : 25)
        .map((row) => {
          if (row.kind === "receipt") {
            const { message } = row;
            return (
              <div
                key={`receipt:${message.id}`}
                className="feed-row receipt-row"
              >
                <time>{clock(message.received)}</time>
                <div className="chat-content">
                  <div className="userline">
                    <Avatar name={s.channel.name} />
                    <b>{s.channel.name}</b>
                    <ChatBadges badges={message.badges} t={t} />
                  </div>
                  <span>{message.content}</span>
                </div>
                <span className="feed-outcome">
                  <span className="action-tag receipt">
                    <Radio size={12} />
                    {t("Recibido", "Received")}
                  </span>
                  <small>{t("Kick · Sin evaluar", "Kick · Unevaluated")}</small>
                </span>
              </div>
            );
          }
          const d = row.decision;
          return (
            <div key={d.id} className="feed-row decision-row">
              <Button
                type="button"
                className="feed-open"
                aria-label={t(
                  "Ver detalle del mensaje",
                  "View message details",
                )}
                onClick={() => select(d)}
              />
              <time>{clock(d.created)}</time>
              <div className="chat-content">
                <div className="userline">
                  <Avatar name={d.author || "viewer"} />
                  <b>{d.author || t("Espectador", "Viewer")}</b>
                  <ChatBadges badges={d.badges} t={t} />
                </div>
                <ParentQuote text={d.reply} t={t} />
                <span>
                  {d.content ??
                    t(
                      "Texto eliminado por retención",
                      "Text removed by retention",
                    )}
                </span>
              </div>
              <span className="feed-outcome">
                <ActionBadge action={d.action} status={d.status} t={t} />
                {d.status !== "allowed" && (
                  <small>
                    {completed(d.status)
                      ? statusName(d.status, t)
                      : actionName(d.action, t)}
                  </small>
                )}
              </span>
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
    [confirmBan, setConfirmBan] = useState(false),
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
  const act = async (op: string, propagateError = false) => {
    if (!drawer) return;
    try {
      await send("/decision", { id: drawer.id, op });
      setConfirmBan(false);
      D(null);
    } catch (error) {
      if (propagateError) throw error;
    }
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
  const navigation = (
    <>
      <div className="brand">
        <Mark />
        <b className="wordmark">
          El Gato <em>de la W</em>
        </b>
      </div>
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
      <aside className="sidebar">{navigation}</aside>
      {menu && (
        <Modal title={t("Menú", "Menu")} close={() => U(false)} side="start">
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
            <>
              <Metrics s={s} t={t} lang={lang} />
              <div className="dashboard-grid">
                <div className="left-stack">
                  <Feed key={ch.id} s={s} t={t} select={D} />
                </div>
                <div className="right-stack moderation-charts">
                  <Chart
                    s={s}
                    range={range}
                    setRange={setRange}
                    t={t}
                    lang={lang}
                  />
                  <Distribution s={s} t={t} lang={lang} />
                </div>
              </div>
            </>
          )}
          {view === "review" && (
            <Feed key={ch.id} s={s} t={t} select={D} reviewOnly />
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
            setConfirmBan(false);
            D(null);
          }}
          side="end"
        >
          <div className="pad">
            <div className="userline">
              <Avatar name={drawer.author || "viewer"} />
              <b>{drawer.author || t("Espectador", "Viewer")}</b>
              <ChatBadges badges={drawer.badges} t={t} />
              <time>{clock(drawer.created)}</time>
            </div>
            <ParentQuote text={drawer.reply} t={t} />
            <blockquote>{drawer.content || "—"}</blockquote>
            <ActionBadge action={drawer.action} status={drawer.status} t={t} />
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
                  batch?.ruleDetail?.name || drawer.rule || "—",
                ],
                [
                  t("Confianza", "Confidence"),
                  (drawer.confidence * 100).toFixed(1) + "%",
                ],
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
            <div className="row-buttons wrap">
              {drawer.status === "uncertain" && (
                <>
                  <Button onClick={() => act("confirmed")}>
                    {t("Operación confirmada", "Confirmed applied")}
                  </Button>
                  <Button onClick={() => act("absent")}>
                    {t("Sin efecto", "Confirmed absent")}
                  </Button>
                </>
              )}
              {drawer.status === "review" && (
                <>
                  <Button
                    variant="default"
                    onClick={() => {
                      if (drawer.action === "ban" && drawer.source === "live")
                        setConfirmBan(true);
                      else return act("approve");
                    }}
                  >
                    <Check size={14} />
                    {t("Aprobar", "Approve")}
                  </Button>
                  <Button onClick={() => act("reject")}>
                    {t("Rechazar", "Reject")}
                  </Button>
                </>
              )}
              {["timeout", "ban"].includes(drawer.action) &&
                ["simulated", "success"].includes(drawer.status) && (
                  <Button onClick={() => act("reverse")}>
                    {t("Revertir sanción", "Reverse sanction")}
                  </Button>
                )}
              <Button
                disabled={drawer.feedback === "incorrect"}
                onClick={() => act("incorrect")}
              >
                <Flag size={13} />
                {t("Falso positivo", "False positive")}
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {drawer && confirmBan && (
        <ConfirmDialog
          title={t("¿Aprobar el baneo permanente?", "Approve permanent ban?")}
          description={t(
            "Se autorizará un baneo permanente en Kick para el usuario de este mensaje.",
            "A permanent Kick ban will be authorized for the sender of this message.",
          )}
          cancelLabel={t("Cancelar", "Cancel")}
          confirmLabel={t("Aprobar baneo", "Approve ban")}
          errorLabel={t(
            "No se pudo aprobar el baneo. Revisa el estado de la decisión.",
            "Could not approve the ban. Check the decision status.",
          )}
          close={() => setConfirmBan(false)}
          onConfirm={() => act("approve", true)}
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
