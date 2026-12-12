// A native <dialog> opened with showModal() while `open` is true. Escape closes it natively; onClose
// reports every close (Escape, a button, the open flag) so the store can follow.
import { useLayoutEffect, useRef, type ReactNode } from 'react';

export interface ModalDialogProps {
  id: string;
  labelledBy: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}

export function ModalDialog({ id, labelledBy, open, onClose, children }: ModalDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog ref={ref} id={id} aria-labelledby={labelledBy} onClose={onClose}>
      {children}
    </dialog>
  );
}
