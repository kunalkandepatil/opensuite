import { Switch as UiSwitch } from '@unbrn/ui/Switch';
import type { ComponentPropsWithoutRef } from 'react';
import { useSettings } from '../context/SettingsContext';
import { playSwitchSound } from '../lib/outputSound';

export function Switch({ onChange, ...props }: ComponentPropsWithoutRef<typeof UiSwitch>) {
  const { settings } = useSettings();
  return <UiSwitch {...props} onChange={(checked: boolean) => {
    if (settings.soundEffects || (props.id === 'sound-effects' && checked)) {
      playSwitchSound(checked);
    }
    onChange?.(checked);
  }} />;
}
