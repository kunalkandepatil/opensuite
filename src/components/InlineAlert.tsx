import { Alert } from '@unbrn/ui/Alert';
import { AlertCircle, Check, Info } from 'lucide-react';
import { ALERT_THEMES } from '../lib/colorThemes';

type Kind = 'info' | 'warning' | 'error' | 'success';

export function InlineAlert({ children, kind = 'info', onClose }: {
  children: string;
  kind?: Kind;
  onClose?: () => void;
}) {
  const Icon = kind === 'info' ? Info : kind === 'success' ? Check : AlertCircle;
  const alert = (
    <Alert
      variant="duo"
      accentColor={kind === 'info' ? '#a8a8b3' : ALERT_THEMES[kind].alert}
      icon={<Icon size={16} aria-hidden="true" />}
      description={children}
      onClose={onClose}
      styles={{
        root: { padding: '12px 14px', borderRadius: 14, marginTop: 0 },
        icon: { marginTop: 0, height: 20, alignSelf: 'center' },
        description: { fontSize: 13, marginTop: 0, lineHeight: '20px', color: '#c6c6cf', overflowWrap: 'anywhere' },
      }}
    />
  );
  if (kind === 'info') return alert;
  return <div role={kind === 'error' ? 'alert' : 'status'}>{alert}</div>;
}
