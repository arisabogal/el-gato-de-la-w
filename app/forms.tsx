"use client";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Ellipsis,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  Unlink,
  X,
} from "lucide-react";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { Textarea } from "@ui-sdk/react/textarea";
import {
  actions,
  actionName,
  readableError,
  Action,
  Rule,
  Send,
  State,
  T,
} from "./types";
import { ActionBadge, actionIcons, KickIcon } from "./visuals";
import { Modal, ConfirmDialog } from "./ui/overlays";
import { SelectField } from "./ui/select";
import { Button } from "./ui/button";
import { Card } from "./ui/card";

type Props = { s: State; t: T; send: Send; canEdit: boolean };

function ActionPicker({
  value,
  onChange,
  t,
  minutes,
}: {
  value: Action;
  onChange: (action: Action) => void;
  t: T;
  minutes: number;
}) {
  const options = actions.map((action) => {
    const Icon = actionIcons[action];
    const label =
      action === "timeout"
        ? t(`Silenciar · ${minutes} min`, `Time out · ${minutes} min`)
        : action === "ban"
          ? t("Proponer baneo", "Recommend ban")
          : actionName(action, t);
    return {
      value: action,
      label,
      icon: <Icon size={15} aria-hidden="true" />,
    };
  });
  return (
    <SelectField
      label={t("Acción", "Action")}
      value={value}
      options={options}
      onChange={onChange}
      className="rule-action-trigger"
    />
  );
}

export function Rules({ s, t, send, canEdit }: Props) {
  const [edit, setEdit] = useState<{ rule: Rule; version: number } | null>(
    null,
  );
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const open = (rule: Rule) => {
    setEdit({ rule, version: s.channel.version });
    setDeleting(false);
  };
  function update(patch: Partial<Rule>) {
    setEdit(
      (current) =>
        current && { ...current, rule: { ...current.rule, ...patch } },
    );
  }
  async function save(
    rule: Rule,
    version: number,
    operation: "save" | "delete" = "save",
  ) {
    setBusy(true);
    const instruction = rule.instruction.trim();
    try {
      await send("/rules", {
        id: rule.id,
        operation,
        version,
        ...(operation === "save" && {
          rule: {
            ...rule,
            instruction,
            name: instruction.replace(/\s+/g, " ").slice(0, 70),
          },
        }),
      });
      setEdit(null);
    } catch (error) {
      if (operation === "delete") throw error;
    } finally {
      setBusy(false);
    }
  }
  const editingExisting = edit && s.rules.some(({ id }) => id === edit.rule.id);
  return (
    <>
      <div className="section-bar">
        <h1 className="compact-title">{t("Reglas", "Rules")}</h1>
        {canEdit && (
          <Button
            className="primary"
            onClick={() =>
              open({
                id: crypto.randomUUID(),
                name: "",
                instruction: "",
                examples: "",
                exceptions: "",
                action: "review",
                minutes: 5,
                threshold: 0.9,
                priority: 50,
                enabled: true,
                expires: null,
              })
            }
          >
            <Plus size={15} />
            {t("Nueva regla", "New rule")}
          </Button>
        )}
      </div>
      <Card className="rule-list">
        {s.rules.length === 0 && (
          <div className="empty">
            {t("Todavía no hay reglas.", "No rules yet.")}
          </div>
        )}
        {s.rules.map((rule) => (
          <article key={rule.id}>
            <div className="compact-rule-copy">
              <p>{rule.instruction}</p>
              <ActionBadge action={rule.action} t={t} />
            </div>
            <div className="row-buttons">
              <Switch
                checked={rule.enabled}
                aria-label={rule.instruction}
                className={"switch " + (rule.enabled ? "on" : "")}
                disabled={!canEdit || busy}
                onCheckedChange={(enabled) =>
                  void save({ ...rule, enabled }, s.channel.version)
                }
              >
                <SwitchThumb render={<i />} />
              </Switch>
              {canEdit && (
                <Button
                  className="icon-btn"
                  aria-label={t("Editar regla", "Edit rule")}
                  onClick={() => open(rule)}
                >
                  <Pencil size={15} />
                </Button>
              )}
            </div>
          </article>
        ))}
      </Card>
      {edit && (
        <Modal
          title={
            editingExisting
              ? t("Editar regla", "Edit rule")
              : t("Nueva regla", "New rule")
          }
          close={() => setEdit(null)}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy) void save(edit.rule, edit.version);
            }}
          >
            <Textarea
              aria-label={t("Regla de moderación", "Moderation rule")}
              required
              minLength={3}
              maxLength={640}
              rows={4}
              value={edit.rule.instruction}
              onValueChange={(instruction) => update({ instruction })}
              placeholder={t(
                "No permitir que promocionen otros canales…",
                "Do not allow promotion of other channels…",
              )}
            />
            <ActionPicker
              value={edit.rule.action}
              onChange={(action) => update({ action })}
              t={t}
              minutes={edit.rule.minutes}
            />
            <footer>
              {editingExisting && (
                <Button
                  variant="ghost"
                  className="danger-text"
                  disabled={busy}
                  onClick={() => setDeleting(true)}
                >
                  <Trash2 size={14} />
                  {t("Eliminar", "Delete")}
                </Button>
              )}
              <Button
                type="submit"
                variant="default"
                disabled={busy || edit.rule.instruction.trim().length < 3}
              >
                {t("Guardar regla", "Save rule")}
              </Button>
            </footer>
          </form>
        </Modal>
      )}
      {edit && deleting && (
        <ConfirmDialog
          title={t("¿Eliminar esta regla?", "Delete this rule?")}
          description={edit.rule.instruction}
          cancelLabel={t("Cancelar", "Cancel")}
          confirmLabel={t("Confirmar eliminación", "Confirm deletion")}
          errorLabel={t(
            "No se pudo eliminar la regla. Intenta de nuevo.",
            "Could not delete the rule. Try again.",
          )}
          close={() => setDeleting(false)}
          onConfirm={() => save(edit.rule, edit.version, "delete")}
          destructive
        />
      )}
    </>
  );
}

export function Config({ s, t, send, canEdit }: Props) {
  const ch = s.channel;
  const [intent, setIntent] = useState<"link" | "moderate" | "renew" | null>(
    null,
  );
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    const url = new URL(location.href);
    const result = url.searchParams.get("kick");
    if (!result) return;
    const outcomes = [
      "connected",
      "oauth_state",
      "kick_consent_denied",
      "kick_grant_incomplete",
      "channel_identity",
      "kick_channel_conflict",
      "kick_authorization_failed",
    ];
    if (outcomes.includes(result)) setNotice(result);
    url.searchParams.delete("kick");
    url.searchParams.delete("channel");
    window.history.replaceState(window.history.state, "", url);
  }, []);
  const title =
    intent === "moderate"
      ? t("Autorizar moderación", "Authorize moderation")
      : intent === "renew"
        ? t("Renovar acceso a Kick", "Renew Kick access")
        : t("Vincular canal de Kick", "Link Kick channel");
  const actions = intent === "moderate" || ch.kickModeration;
  const attention = ch.health === "degraded";
  const label = !ch.connected
    ? t("Sin conectar", "Disconnected")
    : attention
      ? t("Revisar conexión", "Check connection")
      : t("Conectado", "Connected");
  const successful = notice === "connected" && ch.connected;

  async function authorize() {
    setNotice(null);
    setBusy(true);
    try {
      const { url } = await send<{ url: string }>("/connect", { actions });
      location.assign(url);
    } catch {
      setBusy(false);
      setIntent(null);
    }
  }

  return (
    <Card className="pad connection-panel">
      <div className="connection-heading">
        <div className="panel-title">
          <Link2 size={18} aria-hidden="true" />
          <h1 className="compact-title">
            {t("Conexión con Kick", "Kick connection")}
          </h1>
        </div>
        <span
          className="connection-status"
          data-tone={
            ch.connected && !attention
              ? "connected"
              : attention
                ? "warning"
                : "idle"
          }
        >
          <span aria-hidden="true" />
          {label}
        </span>
      </div>
      {notice && (notice !== "connected" || successful) && (
        <div
          className="connection-notice"
          role={successful ? "status" : "alert"}
          data-tone={successful ? "connected" : "warning"}
        >
          {successful
            ? t(
                `Kick está conectado a @${ch.name}.`,
                `Kick is connected to @${ch.name}.`,
              )
            : readableError(notice, t)}
          <Button
            className="icon-btn"
            variant="ghost"
            aria-label={t("Cerrar aviso", "Dismiss notice")}
            onClick={() => setNotice(null)}
          >
            <X size={14} aria-hidden="true" />
          </Button>
        </div>
      )}
      {ch.connected ? (
        <>
          <a
            className="connection-channel"
            href={"https://kick.com/" + encodeURIComponent(ch.name)}
            target="_blank"
            rel="noreferrer"
          >
            <span className="connection-mark" aria-hidden="true">
              <KickIcon width={16} />
            </span>
            <span>
              <strong>@{ch.name}</strong>
              <small>{t("Canal vinculado", "Linked channel")}</small>
            </span>
            <ArrowUpRight size={16} aria-hidden="true" />
          </a>
          <dl className="connection-steps">
            <div>
              <dt>
                <Check size={16} aria-hidden="true" />
                {t(
                  "Acceso al canal y a sus eventos",
                  "Channel and event access",
                )}
              </dt>
              <dd>{t("Autorizado", "Authorized")}</dd>
            </div>
            <div>
              <dt>
                {ch.kickModeration ? (
                  <Check size={16} aria-hidden="true" />
                ) : (
                  <Shield size={16} aria-hidden="true" />
                )}
                {t("Permisos de moderación", "Moderation permissions")}
              </dt>
              <dd>
                {ch.kickModeration
                  ? t("Autorizados", "Authorized")
                  : t("Pendientes", "Pending")}
              </dd>
            </div>
          </dl>
          <p className="connection-note">
            {ch.mode === "autonomous"
              ? ch.stopped
                ? t(
                    "La moderación automática está pausada.",
                    "Automatic moderation is paused.",
                  )
                : t(
                    "La activación de la moderación se gestiona desde Moderación.",
                    "Manage automatic moderation from Moderation.",
                  )
              : t(
                  "La moderación automática se activa por separado desde Moderación.",
                  "Automatic moderation is enabled separately from Moderation.",
                )}
          </p>
        </>
      ) : (
        <p className="connection-description">
          {t(
            "Vincula el canal con la cuenta de Kick de su propietario. Después podrás autorizar las acciones de moderación.",
            "Link the channel using its broadcaster’s Kick account. You can authorize moderation actions afterward.",
          )}
        </p>
      )}
      {!canEdit && (
        <p className="connection-note">
          {t(
            "El propietario del espacio gestiona la conexión con Kick.",
            "The workspace owner manages the Kick connection.",
          )}
        </p>
      )}
      {canEdit && !ch.kickReady && (
        <p className="connection-note">
          {t(
            "El responsable de la instalación debe configurar la aplicación de Kick antes de continuar.",
            "The installation administrator must configure the Kick application first.",
          )}
        </p>
      )}
      {canEdit && (
        <div className="row-buttons connection-actions">
          {(!ch.connected || !ch.kickModeration) && (
            <Button
              className="primary"
              disabled={!ch.kickReady}
              onClick={() => setIntent(ch.connected ? "moderate" : "link")}
            >
              {!ch.connected && <KickIcon black />}
              {ch.connected
                ? t("Autorizar moderación", "Authorize moderation")
                : t("Conectar Kick", "Connect Kick")}
              <ArrowRight size={15} aria-hidden="true" />
            </Button>
          )}
          {ch.connected && (
            <Menu
              onAction={(value) => {
                if (value === "renew") setIntent("renew");
                if (value === "disconnect") setConfirm(true);
              }}
            >
              <MenuTrigger className="small">
                <Ellipsis size={16} aria-hidden="true" />
                {t("Administrar conexión", "Manage connection")}
              </MenuTrigger>
              <MenuContent align="end" sideOffset={7} className="ui-popup">
                <MenuItem
                  value="renew"
                  className="ui-popup-item"
                  disabled={!ch.kickReady}
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  {t("Renovar acceso", "Renew access")}
                </MenuItem>
                <MenuItem value="disconnect" className="ui-popup-item">
                  <Unlink size={15} aria-hidden="true" />
                  {t("Desconectar", "Disconnect")}
                </MenuItem>
              </MenuContent>
            </Menu>
          )}
        </div>
      )}
      {intent && (
        <Modal title={title} close={() => setIntent(null)} dismissible={!busy}>
          <div className="pad connection-consent">
            <p>
              {ch.connected
                ? t(
                    `Continúa con la cuenta propietaria de @${ch.name}.`,
                    `Continue with the broadcaster account for @${ch.name}.`,
                  )
                : t(
                    "Inicia sesión en Kick con la cuenta dueña del canal que quieres vincular.",
                    "Sign in to Kick with the broadcaster account for the channel you want to link.",
                  )}
            </p>
            <ul>
              <li>
                <Check size={15} aria-hidden="true" />
                {t(
                  "Consultar el canal y suscribirse a sus eventos.",
                  "Read channel information and subscribe to its events.",
                )}
              </li>
              {actions && (
                <li>
                  <Shield size={15} aria-hidden="true" />
                  {t(
                    "Eliminar mensajes, silenciar usuarios y aplicar baneos aprobados.",
                    "Delete messages, time out users, and apply approved bans.",
                  )}
                </li>
              )}
            </ul>
            <p className="connection-note">
              {t(
                "Esta autorización por sí sola no inicia la moderación automática.",
                "This authorization alone does not start automatic moderation.",
              )}
            </p>
          </div>
          <footer>
            <Button disabled={busy} onClick={() => setIntent(null)}>
              {t("Cancelar", "Cancel")}
            </Button>
            <Button
              className="primary"
              disabled={busy}
              onClick={() => void authorize()}
            >
              <KickIcon black />
              {busy
                ? t("Abriendo Kick…", "Opening Kick…")
                : t("Continuar a Kick", "Continue to Kick")}
              <ArrowUpRight size={15} aria-hidden="true" />
            </Button>
          </footer>
        </Modal>
      )}
      {confirm && (
        <ConfirmDialog
          title={t("Desconectar Kick", "Disconnect Kick")}
          description={t(
            "Se revocará el acceso, se cerrarán las suscripciones y se eliminará el historial de chat de Kick de este espacio.",
            "Access will be revoked, subscriptions will be closed, and this workspace’s Kick chat history will be removed.",
          )}
          cancelLabel={t("Cancelar", "Cancel")}
          confirmLabel={t("Desconectar y revocar", "Disconnect and revoke")}
          errorLabel={t(
            "No se pudo desconectar Kick. Intenta de nuevo.",
            "Could not disconnect Kick. Try again.",
          )}
          close={() => setConfirm(false)}
          onConfirm={async () => {
            await send("/disconnect", {});
            setNotice(null);
          }}
          destructive
        />
      )}
    </Card>
  );
}
