"use client";

import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { X } from "lucide-react";
import { useState, type ReactNode } from "react";

export function Modal({
  title,
  close,
  children,
  side,
  dismissible = true,
}: {
  title: ReactNode;
  close: () => void;
  children: ReactNode;
  side?: "start" | "end";
  dismissible?: boolean;
}) {
  return (
    <Dialog
      defaultOpen
      closeOnOutsidePress={false}
      dismissible={dismissible}
      onOpenChangeComplete={(open) => {
        if (!open) close();
      }}
    >
      <DialogBackdrop className="ui-overlay" />
      <DialogContent className="modal ui-dialog" data-side-panel={side}>
        <header>
          <DialogTitle>{title}</DialogTitle>
          <DialogClose
            className="icon-btn"
            aria-label="Cerrar / Close"
            disabled={!dismissible}
          >
            <X size={18} aria-hidden="true" />
          </DialogClose>
        </header>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function ConfirmDialog({
  title,
  description,
  cancelLabel,
  confirmLabel,
  close,
  onConfirm,
  destructive,
  errorLabel,
}: {
  title: string;
  description: string;
  cancelLabel: string;
  confirmLabel: string;
  close: () => void;
  onConfirm: () => Promise<unknown>;
  destructive?: boolean;
  errorLabel: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <AlertDialog
      defaultOpen
      onOpenChangeComplete={(open) => {
        if (!open) close();
      }}
    >
      <AlertDialogBackdrop className="ui-overlay" />
      <AlertDialogContent className="modal ui-dialog ui-confirm">
        <header>
          <AlertDialogTitle>{title}</AlertDialogTitle>
        </header>
        <AlertDialogDescription className="pad">
          {description}
        </AlertDialogDescription>
        {failed && (
          <p className="ui-dialog-error" role="alert">
            {errorLabel}
          </p>
        )}
        <footer>
          <AlertDialogClose>{cancelLabel}</AlertDialogClose>
          <AlertDialogClose
            value="confirm"
            action={async () => {
              setFailed(false);
              try {
                await onConfirm();
              } catch (error) {
                setFailed(true);
                throw error;
              }
            }}
            className={destructive ? "danger" : "primary"}
            data-agent-confirm={description}
          >
            {confirmLabel}
          </AlertDialogClose>
        </footer>
      </AlertDialogContent>
    </AlertDialog>
  );
}
