"use client";

import { Input } from "@ui-sdk/react/input";
import { UserPlus, UsersRound, UserMinus } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { ConfirmDialog, Modal } from "./ui/overlays";
import { readableError, type ModeratorTeam, type T } from "./types";

export function Moderators({
  load,
  change,
  t,
}: {
  load: () => Promise<ModeratorTeam>;
  change: (
    operation: "authorize" | "revoke",
    email: string,
  ) => Promise<ModeratorTeam>;
  t: T;
}) {
  const [team, setTeam] = useState<ModeratorTeam | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [adding, setAdding] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revoking, setRevoking] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    load()
      .then((data) => {
        if (current) setTeam(data);
      })
      .catch(() => {
        if (current) setLoadError(true);
      });
    return () => {
      current = false;
    };
  }, [load, attempt]);

  async function authorize() {
    setBusy(true);
    setError("");
    try {
      const updated = await change("authorize", email);
      setTeam(updated);
      setNotice(t("Moderador autorizado.", "Moderator authorized."));
      setAdding(false);
    } catch (cause) {
      const code = (cause as Error).message;
      setError(
        code === "moderator_configured" || code === "workos_required"
          ? readableError(code, t)
          : t(
              "No se pudo autorizar el correo.",
              "Could not authorize this email.",
            ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="pad connection-panel moderator-panel">
      <div className="connection-heading">
        <div className="panel-title">
          <UsersRound size={18} aria-hidden="true" />
          <h2 className="compact-title">{t("Moderadores", "Moderators")}</h2>
        </div>
        <Button
          className="small"
          disabled={!team?.workosReady}
          onClick={() => {
            setEmail("");
            setError("");
            setNotice("");
            setAdding(true);
          }}
        >
          <UserPlus size={15} aria-hidden="true" />
          {t("Autorizar moderador", "Authorize moderator")}
        </Button>
      </div>
      {loadError ? (
        <div className="connection-notice" role="alert" data-tone="warning">
          {t("No se pudo cargar el equipo.", "Could not load the team.")}
          <Button
            className="small"
            onClick={() => {
              setLoadError(false);
              setAttempt(attempt + 1);
            }}
          >
            {t("Reintentar", "Retry")}
          </Button>
        </div>
      ) : !team ? (
        <p className="connection-note" role="status">
          {t("Cargando moderadores…", "Loading moderators…")}
        </p>
      ) : (
        <>
          {!team.workosReady && (
            <p className="connection-note">
              {readableError("workos_required", t)}
            </p>
          )}
          {!team.managed.length && !team.configured.length && (
            <p className="connection-note">
              {t(
                "Este canal todavía no tiene moderadores autorizados.",
                "This channel has no authorized moderators yet.",
              )}
            </p>
          )}
          {(team.managed.length > 0 || team.configured.length > 0) && (
            <ul className="moderator-list">
              {team.managed.map((member) => (
                <li key={member.email}>
                  <span>
                    <strong>{member.email}</strong>
                    <small>
                      {member.active
                        ? t("Acceso verificado", "Access verified")
                        : t(
                            "Pendiente del primer inicio de sesión",
                            "Awaiting first sign-in",
                          )}
                    </small>
                  </span>
                  <Button
                    className="icon-btn"
                    variant="ghost"
                    aria-label={t(
                      `Revocar acceso a ${member.email}`,
                      `Revoke access for ${member.email}`,
                    )}
                    onClick={() => {
                      setNotice("");
                      setRevoking(member.email);
                    }}
                  >
                    <UserMinus size={16} aria-hidden="true" />
                  </Button>
                </li>
              ))}
              {team.configured.map((member, i) => (
                <li key={member.name + i}>
                  <span>
                    <strong>{member.email || member.name}</strong>
                    <small>
                      {t(
                        "Acceso gestionado desde el servidor",
                        "Access managed on the server",
                      )}
                    </small>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {notice && (
            <p className="connection-note" role="status">
              {notice}
            </p>
          )}
        </>
      )}
      {adding && (
        <Modal
          title={t("Autorizar moderador", "Authorize moderator")}
          close={() => setAdding(false)}
          dismissible={!busy}
        >
          <form
            className="moderator-form"
            onSubmit={(event) => {
              event.preventDefault();
              void authorize();
            }}
          >
            <div className="pad">
              <p>
                {t(
                  "Podrá entrar a este canal con su cuenta de WorkOS y revisar decisiones de moderación.",
                  "They can use their WorkOS account to access this channel and review moderation decisions.",
                )}
              </p>
              <label>
                {t("Correo de WorkOS", "WorkOS email")}
                <Input
                  type="email"
                  value={email}
                  onValueChange={setEmail}
                  required
                  maxLength={254}
                  autoComplete="off"
                />
              </label>
              {error && (
                <p className="ui-dialog-error" role="alert">
                  {error}
                </p>
              )}
            </div>
            <footer>
              <Button
                type="button"
                disabled={busy}
                onClick={() => setAdding(false)}
              >
                {t("Cancelar", "Cancel")}
              </Button>
              <Button
                type="submit"
                className="primary"
                disabled={busy || !email.trim()}
              >
                {busy
                  ? t("Autorizando…", "Authorizing…")
                  : t("Autorizar", "Authorize")}
              </Button>
            </footer>
          </form>
        </Modal>
      )}
      {revoking && (
        <ConfirmDialog
          title={t("Revocar acceso", "Revoke access")}
          description={t(
            `${revoking} perderá el acceso a este canal en el panel.`,
            `${revoking} will lose dashboard access to this channel.`,
          )}
          cancelLabel={t("Cancelar", "Cancel")}
          confirmLabel={t("Revocar acceso", "Revoke access")}
          errorLabel={t(
            "No se pudo revocar el acceso.",
            "Could not revoke access.",
          )}
          close={() => setRevoking(null)}
          onConfirm={async () => {
            setTeam(await change("revoke", revoking));
            setNotice(t("Acceso revocado.", "Access revoked."));
          }}
          destructive
        />
      )}
    </Card>
  );
}
