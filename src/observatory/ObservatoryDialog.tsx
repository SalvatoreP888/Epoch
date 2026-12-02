import { useLayoutEffect, useRef, type ReactNode } from "react";

export default function ObservatoryDialog({
  label,
  className,
  onDismiss,
  children,
}: {
  label: string;
  className: string;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const surface = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = surface.current!;
    const source = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-dialog-close]")?.focus({
      preventScroll: true,
    });
    return () => {
      dialog.close();
      if (source instanceof HTMLElement && source.isConnected) {
        requestAnimationFrame(() => {
          const open = Array.from(document.querySelectorAll("dialog[open]"));
          if (
            source.isConnected &&
            (!open.length || open[open.length - 1].contains(source))
          )
            source.focus({ preventScroll: true });
        });
      }
    };
  }, []);

  return (
    <dialog
      ref={surface}
      className={className}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const stops = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            "button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex='0']",
          ),
        ).filter(
          (element) => element.tabIndex >= 0 && element.getClientRects().length,
        );
        const first = stops[0];
        const last = stops[stops.length - 1];
        if (event.target !== (event.shiftKey ? first : last)) return;
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < bounds.left ||
          event.clientX > bounds.right ||
          event.clientY < bounds.top ||
          event.clientY > bounds.bottom
        )
          onDismiss();
      }}
    >
      {children}
    </dialog>
  );
}
