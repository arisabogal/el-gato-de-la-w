"use client";
import { useId, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { SelectField } from "./ui/select";
import { Card } from "./ui/card";
import {
  Activity,
  ChartNoAxesCombined,
  Check,
  Clock3,
  Flag,
  MessagesSquare,
  Timer,
  Trash2,
  Ban,
  BadgeCheck,
  CircleAlert,
  FlaskConical,
  Gift,
  Radio,
  Reply,
  Shield,
  Star,
  TriangleAlert,
} from "lucide-react";
import {
  State,
  T,
  Lang,
  Action,
  ChatBadge,
  Decision,
  number,
  clock,
  actionName,
  outcomeName,
  completed,
  statusName,
} from "./types";
export function Mark() {
  return (
    <img
      className="cat-mark"
      src="/el-gato-de-la-w.png"
      width="42"
      height="42"
      alt=""
    />
  );
}

// Official assets from https://about.kick.com/brand.
export function KickIcon({
  width = 14,
  black = false,
}: {
  width?: number;
  black?: boolean;
}) {
  return (
    <img
      className="kick-icon"
      src={black ? "/kick-icon-black.svg" : "/kick-icon-green.svg"}
      width={width}
      height={Math.round((width * 510.6) / 453.9)}
      alt=""
    />
  );
}

export function CatSignal() {
  return (
    <div className="cat-signal" aria-hidden="true">
      <div className="signal-orbit orbit-wide" />
      <div className="signal-orbit orbit-inner" />
      <span className="signal-cross cross-top">+</span>
      <span className="signal-cross cross-bottom">+</span>
      <span className="signal-w">W</span>
      <img src="/el-gato-de-la-w.png" width="152" height="152" alt="" />
    </div>
  );
}
const chatColors = [
  "#d3a5ff",
  "#71d9ee",
  "#ffb27d",
  "#9be086",
  "#f8a4d5",
  "#8badff",
  "#f5d26d",
  "#6eddb5",
  "#ff9d9e",
  "#c5d881",
  "#bcb7ff",
];

function chatNameHash(name: string) {
  return Array.from(name.normalize("NFC").toLowerCase()).reduce(
    (hash, character) => (hash * 33 + character.charCodeAt(0)) >>> 0,
    5381,
  );
}

export function ChatName({
  name,
  fallback,
}: {
  name: string | null;
  fallback?: string;
}) {
  const color = name
    ? chatColors[chatNameHash(name) % chatColors.length]
    : undefined;
  return <b style={color ? { color } : undefined}>{name || fallback}</b>;
}

export function Avatar({
  name,
  large = false,
}: {
  name: string | null;
  large?: boolean;
}) {
  const n = chatNameHash(name || "viewer");
  const color = name ? chatColors[n % chatColors.length] : "#b7a9c5";
  const bits = Array.from(
    { length: 15 },
    (_, i) => (n >> i) & 1 || i === 6 || i === 8,
  );
  return (
    <span
      className={"avatar " + (large ? "lg" : "")}
      style={{ background: color + "20", color }}
    >
      <svg viewBox="0 0 9 9" aria-hidden="true" shapeRendering="crispEdges">
        {bits.map(
          (on, i) =>
            on && (
              <g key={i} fill="currentColor">
                <rect
                  x={2 + (i % 3)}
                  y={2 + Math.floor(i / 3)}
                  width="1"
                  height="1"
                />
                <rect
                  x={6 - (i % 3)}
                  y={2 + Math.floor(i / 3)}
                  width="1"
                  height="1"
                />
              </g>
            ),
        )}
      </svg>
    </span>
  );
}
function ChatBadgeIcon({ badge, t }: { badge: ChatBadge; t: T }) {
  const roles = {
    moderator: [Shield, t("Moderador", "Moderator")],
    broadcaster: [Radio, t("Streamer", "Broadcaster")],
    subscriber: [Star, t("Suscriptor", "Subscriber")],
    sub_gifter: [Gift, t("Regaló suscripciones", "Subscription gifter")],
  } as const;
  const known = Object.hasOwn(roles, badge.type);
  const [Icon, label] = known
    ? roles[badge.type as keyof typeof roles]
    : [BadgeCheck, badge.text];
  return (
    <span className="chat-badge">
      <Tooltip delay={180} toggleable>
        <TooltipTrigger
          aria-label={label}
          className={"chat-badge-icon " + (known ? badge.type : "")}
        >
          <Icon size={12} aria-hidden="true" />
        </TooltipTrigger>
        <TooltipContent className="ui-tooltip" sideOffset={6}>
          {label}
          {badge.count !== undefined && ` · ${badge.count}`}
        </TooltipContent>
      </Tooltip>
    </span>
  );
}

export function ChatBadges({
  badges,
  t,
}: {
  badges?: ChatBadge[] | null;
  t: T;
}) {
  if (!badges?.length) return null;
  return (
    <span className="chat-badges">
      {badges.map((badge) => (
        <ChatBadgeIcon key={badge.type} badge={badge} t={t} />
      ))}
    </span>
  );
}

export const actionIcons = {
  allow: Check,
  review: Flag,
  delete: Trash2,
  timeout: Clock3,
  ban: Ban,
};
export function ActionBadge({
  action,
  t,
  status,
}: {
  action: Action;
  t: T;
  status?: string;
}) {
  const Icon = actionIcons[action];
  return (
    <span className={"action-tag " + action}>
      <Icon size={12} />
      {status ? outcomeName(action, status, t) : actionName(action, t)}
    </span>
  );
}
export function DecisionOutcome({
  decision: { action, status, source },
  t,
  compact = false,
}: {
  decision: Decision;
  t: T;
  compact?: boolean;
}) {
  let tone = "quiet";
  let Icon = actionIcons[action];
  let label = outcomeName(action, status, t);
  let detail = actionName(action, t);
  switch (status) {
    case "allowed":
      detail = "";
      break;
    case "simulated":
    case "tested":
      tone = "simulation";
      Icon = FlaskConical;
      label = statusName(status, t);
      break;
    case "success":
      tone = "executed";
      detail = t("Ejecutado en KICK", "Executed on KICK");
      break;
    case "reversed":
      if (source === "simulation") {
        tone = "simulation";
        Icon = FlaskConical;
        detail = statusName("simulated", t);
      } else {
        tone = "executed";
        detail = t("En KICK", "On KICK");
      }
      break;
    case "review":
    case "uncertain":
      tone = "attention";
      Icon = TriangleAlert;
      if (action === "review") detail = "";
      break;
    case "failed":
      tone = "error";
      Icon = CircleAlert;
      break;
  }

  if (compact && status === "allowed") return null;
  return (
    <span
      className="feed-outcome"
      data-tone={tone}
      data-compact={compact || undefined}
    >
      <span className={`action-tag ${action}`}>
        <Icon size={13} aria-hidden="true" />
        <span>
          {label}
          {compact && detail && (
            <span className="decision-qualifier">
              {" · "}
              {tone === "executed" ? "KICK" : detail}
            </span>
          )}
        </span>
      </span>
      {!compact && detail && (
        <small>
          {tone === "executed" && <KickIcon width={8} />}
          {detail}
        </small>
      )}
    </span>
  );
}

export function ParentQuote({
  text,
  t,
  compact = false,
}: {
  text: string | null;
  t: T;
  compact?: boolean;
}) {
  if (!text) return null;
  return (
    <div className="parent-quote" data-compact={compact || undefined}>
      {compact && <Reply size={13} aria-hidden="true" />}
      <span>{t("En respuesta a", "Replying to")}</span>
      <q>{text}</q>
    </div>
  );
}
function pathLine(values: number[], w: number, h: number, max: number) {
  return values
    .map(
      (v, i) =>
        (i ? "L" : "M") +
        ((i * w) / Math.max(1, values.length - 1)).toFixed(1) +
        "," +
        (h - (h * v) / max).toFixed(1),
    )
    .join(" ");
}
export function Chart({
  s,
  range,
  setRange,
  t,
  lang,
}: {
  s: State;
  range: number;
  setRange: (v: number) => void;
  t: T;
  lang: Lang;
}) {
  const id = useId().replaceAll(":", ""),
    [hover, setHover] = useState<number | null>(null);
  const pts = s.series,
    max = Math.max(4, Math.ceil(Math.max(...pts.map((x) => x.volume)) / 4) * 4),
    W = 650,
    H = 136;
  const main = pathLine(
      pts.map((x) => x.volume),
      W,
      H,
      max,
    ),
    sub = pathLine(
      pts.map((x) => x.flagged),
      W,
      H,
      max,
    );
  return (
    <Card className="chart-panel">
      <div className="panel-head">
        <div className="panel-title">
          <Activity size={17} />
          <h2>{t("Actividad del chat", "Chat activity")}</h2>
        </div>
        <SelectField
          label={t("Intervalo", "Time range")}
          value={String(range)}
          align="end"
          className="range"
          options={[5, 15, 60].map((minutes) => ({
            value: String(minutes),
            label: `${minutes} min`,
          }))}
          onChange={(value) => setRange(Number(value))}
        />
      </div>
      <div className="chart-legend">
        <span>
          <i className="line green" />
          {t("Mensajes", "Messages")}
        </span>
        <span>
          <i className="line amber" />
          {t("Infracciones", "Violations")}
        </span>
        <small>
          {t("por intervalo", "per interval")} · {range} s
        </small>
      </div>
      <div className="plot">
        <div className="ylabels">
          {[4, 3, 2, 1, 0].map((x) => (
            <span key={x}>{number((max * x) / 4, lang)}</span>
          ))}
        </div>
        <div
          className="graph"
          onMouseLeave={() => setHover(null)}
          onMouseMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setHover(
              Math.max(
                0,
                Math.min(59, Math.round((59 * (e.clientX - r.left)) / r.width)),
              ),
            );
          }}
        >
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            aria-label={t(
              "Volumen de mensajes e infracciones",
              "Message and violation volume",
            )}
            role="img"
          >
            <defs>
              <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="var(--green)" stopOpacity=".19" />
                <stop
                  offset="100%"
                  stopColor="var(--green)"
                  stopOpacity=".012"
                />
              </linearGradient>
            </defs>
            {[0, 1, 2, 3, 4].map((i) => (
              <line
                key={i}
                x1="0"
                x2={W}
                y1={(i * H) / 4}
                y2={(i * H) / 4}
                stroke="var(--line)"
                strokeDasharray="3 5"
              />
            ))}
            <path d={main + " L650,136 L0,136 Z"} fill={"url(#" + id + ")"} />
            <path
              d={main}
              stroke="var(--green)"
              fill="none"
              strokeWidth="2.1"
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
            <path
              d={sub}
              stroke="var(--purple)"
              fill="none"
              strokeWidth="1.6"
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
            {hover !== null && (
              <line
                x1={(hover * W) / 59}
                x2={(hover * W) / 59}
                y1="0"
                y2={H}
                stroke="#9b9e9b"
                strokeDasharray="2 3"
              />
            )}
          </svg>
          {hover !== null && (
            <div
              className="chart-tip"
              style={{ left: Math.min(74, (hover * 100) / 59) + "%" }}
            >
              {clock(pts[hover].time)} · {pts[hover].volume}{" "}
              {t("mensajes", "messages")}
            </div>
          )}
        </div>
      </div>
      <div className="xlabels">
        {[0, 12, 24, 36, 48, 59].map((i) => (
          <span key={i}>{clock(pts[i].time).slice(0, 5)}</span>
        ))}
      </div>
    </Card>
  );
}
export function Metrics({ s, t, lang }: { s: State; t: T; lang: Lang }) {
  const values = [
    {
      title: t("Mensajes procesados", "Processed messages"),
      v: number(s.totals.processed, lang),
      unit: "",
      icon: MessagesSquare,
      hint: t("En esta sesión", "This session"),
      color: "mint",
    },
    {
      title: t("Infracciones", "Violations"),
      v: number(s.totals.violations, lang),
      unit: "",
      icon: Flag,
      hint:
        number(
          (100 * s.totals.violations) / Math.max(1, s.totals.processed),
          lang,
        ) +
        "% " +
        t("del total", "of total"),
      color: "gold",
    },
    {
      title: t("Latencia p95", "p95 latency"),
      v: s.totals.processed ? number(s.totals.p95, lang) : "—",
      unit: s.totals.processed ? "ms" : "",
      icon: Timer,
      hint: t("Inferencia", "Inference"),
      color: "purple",
    },
  ];
  return (
    <div className="metrics">
      {values.map(({ title, v, unit, icon: Icon, hint, color }) => (
        <div className="metric" key={title}>
          <div className="metric-label">
            <span className={"metric-icon " + color}>
              <Icon size={15} />
            </span>
            {title}
          </div>
          <div className="metric-bottom">
            <strong>
              {v}
              <small>{unit}</small>
            </strong>
            <span>{hint}</span>
          </div>
        </div>
      ))}
    </div>
  );
}
export function Distribution({ s, t, lang }: { s: State; t: T; lang: Lang }) {
  const groups = new Map<
    string,
    { label: string; action: Action; count: number }
  >();
  for (const row of s.outcomes ?? []) {
    const label = outcomeName(row.action, row.status, t);
    const item = groups.get(label) ?? {
      label,
      action: completed(row.status) ? row.action : "review",
      count: 0,
    };
    item.count += Number(row.count);
    groups.set(label, item);
  }
  const buckets = [...groups.values()].sort((a, b) => b.count - a.count);
  const total = buckets.reduce((sum, row) => sum + row.count, 0);
  return (
    <Card className="distribution">
      <div className="panel-head">
        <div className="panel-title">
          <ChartNoAxesCombined size={17} />
          <h2>{t("Decisiones", "Decisions")}</h2>
        </div>
        <small className="cap">{t("SESIÓN", "SESSION")}</small>
      </div>
      <div className="stack">
        {buckets.map((row) => (
          <i
            key={row.label}
            className={row.action}
            style={{ width: (100 * row.count) / Math.max(total, 1) + "%" }}
          />
        ))}
      </div>
      <div className="distribution-rows">
        {!buckets.length && (
          <p className="muted">
            {t(
              "Aún no hay decisiones en esta sesión.",
              "No decisions in this session yet.",
            )}
          </p>
        )}
        {buckets.map((row) => (
          <div key={row.label}>
            <i className={"dot " + row.action} />
            <span>{row.label}</span>
            <b>{number(row.count, lang)}</b>
            <small>
              {number((100 * row.count) / Math.max(total, 1), lang)}%
            </small>
          </div>
        ))}
      </div>
    </Card>
  );
}
