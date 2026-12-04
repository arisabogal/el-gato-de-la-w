"use client";
import { useState } from "react";
import { Link2, Pencil, Plus, Trash2 } from "lucide-react";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { Textarea } from "@ui-sdk/react/textarea";
import { actions, actionName, Action, Rule, Send, State, T } from "./types";
import { ActionBadge, actionIcons } from "./visuals";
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
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Card className="pad connection-panel">
      <div className="panel-title">
        <Link2 size={18} />
        <h1 className="compact-title">
          {t("Conexión con Kick", "Kick connection")}
        </h1>
      </div>
      <dl>
        {ch.connected && (
          <div className="dl-pair">
            <dt>{t("Canal", "Channel")}</dt>
            <dd>{ch.name}</dd>
          </div>
        )}
        <div className="dl-pair">
          <dt>{t("Estado", "Status")}</dt>
          <dd>
            {ch.connected
              ? ch.health === "degraded"
                ? t(
                    "Conectado · revisar conexión",
                    "Connected · check connection",
                  )
                : t("Conectado", "Connected")
              : t("Sin conectar", "Disconnected")}
          </dd>
        </div>
      </dl>
      {canEdit && (
        <div className="row-buttons">
          <Button
            className="primary"
            disabled={busy || !ch.kickReady}
            onClick={async () => {
              setBusy(true);
              try {
                const { url } = await send<{ url: string }>("/connect", {
                  actions: true,
                });
                location.assign(url);
              } catch {
                setBusy(false);
              }
            }}
          >
            {ch.connected
              ? t("Renovar conexión", "Renew connection")
              : t("Conectar Kick", "Connect Kick")}
          </Button>
          {ch.connected && (
            <Button disabled={busy} onClick={() => setConfirm(true)}>
              {t("Desconectar", "Disconnect")}
            </Button>
          )}
        </div>
      )}
      {!ch.kickReady && (
        <p>
          {t(
            "Faltan las credenciales de la app de Kick en el servidor.",
            "The server needs its Kick application credentials.",
          )}
        </p>
      )}
      {confirm && (
        <ConfirmDialog
          title={t("Desconectar Kick", "Disconnect Kick")}
          description={t(
            "Se revocará el acceso de la aplicación y se cerrarán las suscripciones.",
            "The app’s access will be revoked and its subscriptions will be closed.",
          )}
          cancelLabel={t("Cancelar", "Cancel")}
          confirmLabel={t("Desconectar y revocar", "Disconnect and revoke")}
          errorLabel={t(
            "No se pudo desconectar Kick. Intenta de nuevo.",
            "Could not disconnect Kick. Try again.",
          )}
          close={() => setConfirm(false)}
          onConfirm={() => send("/disconnect", {})}
          destructive
        />
      )}
    </Card>
  );
}
