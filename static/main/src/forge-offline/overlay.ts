// The offline host's in-page overlay root: one fixed, full-viewport container
// that modals (modal.ts) and, later, toasts and the toolbar append layers to.
// Plain DOM with inline styles, so the harness needs no stylesheet or React.

/** The overlay root's element id. */
export const OVERLAY_ROOT_ID = "forge-offline-overlay-root";

/** Above anything the app renders (Atlaskit layers top out far below this). */
export const OVERLAY_Z_INDEX = 2147483000;

/**
 * The overlay root in `doc`, created on demand and appended to `body`. It
 * lets clicks through (`pointer-events: none`); each layer turns them back on.
 */
export function getOverlayRoot(doc: Document): HTMLElement {
  const existing = doc.getElementById(OVERLAY_ROOT_ID);
  if (existing) return existing;
  const root = doc.createElement("div");
  root.id = OVERLAY_ROOT_ID;
  root.setAttribute("data-forge-offline", "overlay-root");
  Object.assign(root.style, {
    position: "fixed",
    top: "0",
    right: "0",
    bottom: "0",
    left: "0",
    zIndex: String(OVERLAY_Z_INDEX),
    pointerEvents: "none",
  });
  doc.body.appendChild(root);
  return root;
}

/** Removes the overlay root once its last layer has gone. */
export function removeOverlayRootIfEmpty(doc: Document): void {
  const root = doc.getElementById(OVERLAY_ROOT_ID);
  if (root && root.childElementCount === 0) root.remove();
}
