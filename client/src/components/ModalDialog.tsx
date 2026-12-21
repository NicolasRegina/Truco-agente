import React, { useEffect, useRef } from 'react';

interface ModalDialogProps {
  open?: boolean;
  onClose: () => void;
  labelledBy?: string;
  ariaLabel?: string;
  lightDismiss?: boolean;
  className?: string;
  children: React.ReactNode;
}

export const ModalDialog: React.FC<ModalDialogProps> = ({
  open = true,
  onClose,
  labelledBy,
  ariaLabel,
  lightDismiss = false,
  className = '',
  children
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onCloseRef.current();
    };

    dialog.addEventListener('close', handleClose);
    return () => {
      dialog.removeEventListener('close', handleClose);
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !lightDismiss || 'closedBy' in HTMLDialogElement.prototype) return;
    // Fallback for browsers without native <dialog closedby="any"> (e.g. Safari)
    const outside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
    };
    let pressed = false;
    const onDown = (e: PointerEvent) => { pressed = outside(e); };
    const onUp = (e: PointerEvent) => { if (pressed && outside(e) && dialog.open) dialog.close(); pressed = false; };
    const onCancel = () => { pressed = false; };
    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    dialog.addEventListener('pointercancel', onCancel);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
      dialog.removeEventListener('pointercancel', onCancel);
    };
  }, [lightDismiss]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={labelledBy}
      aria-label={ariaLabel}
      className={`truco-dialog ${className}`.trim()}
      {...({ closedby: lightDismiss ? 'any' : 'closerequest' } as Record<string, string>)}
    >
      {children}
    </dialog>
  );
};
