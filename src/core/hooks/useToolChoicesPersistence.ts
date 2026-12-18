import { useEffect } from 'react';
import { useSettings } from '../../context/SettingsContext';
import { saveToolChoices } from '../../lib/toolChoices';

/**
 * Saves a tool page's reusable option values whenever they change, but only
 * while the global "Remember my choices in each tool" setting is on.
 * Passwords and file-specific state must never be passed in.
 */
export function useToolChoicesPersistence(
  toolId: string,
  choices: Record<string, unknown>
): void {
  const { settings } = useSettings();
  const enabled = settings.rememberToolChoices;
  const serialized = JSON.stringify(choices);

  useEffect(() => {
    if (!enabled) return;
    saveToolChoices(toolId, JSON.parse(serialized) as Record<string, unknown>);
  }, [toolId, serialized, enabled]);
}
