import { Alert } from '@unbrn/ui/Alert';
import { Button } from '@unbrn/ui/Button';
import { AlertCircle, Info, LockOpen, Wrench } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { ToolUploadError } from '../core/hooks/useToolFile';
import { ALERT_THEMES } from '../lib/colorThemes';

import type { MergeResume, PdfReturn } from '../lib/pdfRecovery';

interface Props {
  merge?: MergeResume;
  error: ToolUploadError;
  onClose?: () => void;
}

export function PdfUploadAlert({ error: { protectedFile, damagedFile, message }, onClose, merge }: Props) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const file = protectedFile ?? damagedFile;
  const Icon = damagedFile ? Wrench : LockOpen;
  const route = damagedFile ? '/pdf/repair-pdf' : '/pdf/unlock-pdf';
  return (
    <Alert
      variant="duo"
      accentColor={file ? ALERT_THEMES.info.alert : ALERT_THEMES.error.alert}
      icon={file ? <Info /> : <AlertCircle />}
      title={damagedFile ? 'Damaged PDF' : protectedFile ? 'Protected PDF' : 'Cannot open PDF'}
      description={message}
      onClose={file ? undefined : onClose}
      actions={file && (
        <Button
          variant="duo"
          accentColor={ALERT_THEMES.info.button}
          size={1}
          icon={<Icon style={{ width: 14, height: 14 }} />}
          onClick={() => navigate(route, {
            state: { file, pdfReturn: { path: pathname, merge } satisfies PdfReturn },
          })}
        >
          {damagedFile ? 'Repair PDF' : 'Unlock PDF'}
        </Button>
      )}
      style={{ width: '100%' }}
      styles={{
        root: { padding: '12px 16px', borderRadius: 14 },
        icon: { marginTop: 1 },
        title: { fontSize: 13 },
        description: { fontSize: 12, overflowWrap: 'anywhere' },
        actions: { marginTop: 12, paddingTop: 12 },
      }}
    />
  );
}
