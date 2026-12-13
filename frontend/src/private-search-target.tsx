import { useEffect, useId, useRef, type CSSProperties } from "react";
import { useSearchParams } from "react-router-dom";

/** Resolve only metadata already returned by an owner-scoped collection request. */
export function usePrivateSearchTarget(
  parameter: string,
  ownerId: string | undefined,
  items: readonly { id?: string }[],
  loaded: boolean,
) {
  const [params] = useSearchParams();
  const requestedId = params.get(parameter) ?? "";
  const targetId =
    loaded && items.some((item) => item.id === requestedId) ? requestedId : "";
  const elementId = useId();
  const target = useRef<HTMLElement>(null);
  const focused = useRef("");
  useEffect(() => {
    const key = `${ownerId}:${parameter}:${targetId}`;
    if (!targetId || focused.current === key) return;
    const frame = requestAnimationFrame(() => {
      if (!target.current) return;
      if (
        document.querySelector(
          'dialog[open], [role="dialog"][aria-modal="true"]',
        ) ||
        document.activeElement?.matches(
          'input, textarea, select, [contenteditable="true"]',
        )
      )
        return;
      focused.current = key;
      target.current.scrollIntoView?.({ block: "center", behavior: "auto" });
      target.current.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [ownerId, parameter, targetId]);
  return {
    requested: Boolean(requestedId),
    targetId,
    loaded,
    attributes: (id: string) =>
      targetId && id === targetId
        ? {
            id: elementId,
            ref: target,
            tabIndex: -1,
            "data-search-target": "true",
            style: {
              outline: "2px solid var(--focus-ring)",
              outlineOffset: "3px",
            } as CSSProperties,
          }
        : {},
  };
}
export function PrivateSearchNotice({
  target,
}: {
  target: { requested: boolean; targetId: string; loaded: boolean };
}) {
  if (!target.requested || !target.loaded) return null;
  return (
    <p className="inline-notice private-search-notice" role="status">
      {target.targetId
        ? "Search result highlighted and kept visible across filters. Open or edit it explicitly; your current drafts are kept."
        : "This result is not in the saved items loaded for this account. Your drafts are kept."}
    </p>
  );
}
