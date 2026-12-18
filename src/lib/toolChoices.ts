/**
 * Per-tool remembered choices (e.g. PDF to Images format/DPI, Watermark text).
 *
 * Stored only on this device, never sent anywhere. Callers must never store
 * passwords, files, or anything file-specific here — only reusable option
 * values. Saving is gated by the global `rememberToolChoices` setting in
 * `useToolChoicesPersistence`; turning that setting off clears this storage.
 */

const STORAGE_KEY = 'opensuite_tool_choices_v1';

type ToolChoicesMap = Record<string, Record<string, unknown>>;

function readAllToolChoices(): ToolChoicesMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as ToolChoicesMap) : {};
  } catch {
    return {};
  }
}

export function loadToolChoices<T extends object>(toolId: string): Partial<T> {
  const choices = readAllToolChoices()[toolId];
  return choices && typeof choices === 'object' ? (choices as Partial<T>) : {};
}

export function saveToolChoices(toolId: string, choices: Record<string, unknown>): void {
  try {
    const all = readAllToolChoices();
    all[toolId] = { ...all[toolId], ...choices };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Storage full/blocked: remembering choices is best-effort only.
  }
}

export function clearAllToolChoices(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore: nothing else to clean up.
  }
}
