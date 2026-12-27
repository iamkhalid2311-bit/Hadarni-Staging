/**
 * Minimal pure keyboard-dismissal handler shared by the isolated visual-prototype
 * preview clients so Escape dismissal is behaviorally testable in Node Vitest
 * without adding jsdom/testing-library dependencies.
 */
export function handlePreviewEscapeKey(
  event: Pick<KeyboardEvent, "key">,
  onDismiss: () => void
): boolean {
  if (event.key !== "Escape") {
    return false;
  }
  onDismiss();
  return true;
}
