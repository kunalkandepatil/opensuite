import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Modal } from '@unbrn/ui/Modal';
import { Button } from '@unbrn/ui/Button';
import { ALERT_THEMES } from '../lib/colorThemes';

interface ConfirmLeaveModalProps {
  opened: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  title?: string;
  description?: string;
  confirmLabel?: string;
}

export const ConfirmLeaveModal: React.FC<ConfirmLeaveModalProps> = ({
  opened,
  onConfirm,
  onCancel,
  title = 'Unsaved changes',
  description = 'Are you sure you want to go back? Your current work and configurations will be discarded.',
  confirmLabel = 'Discard & Leave',
}) => {
  return (
    <Modal
      opened={opened}
      onClose={onCancel}
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#ffffff', fontWeight: 600 }}>
          <AlertTriangle style={{ width: 20, height: 20, color: ALERT_THEMES.error.alert }} />
          <span>{title}</span>
        </div>
      }
      variant="outlined"
      size={2}
      accentColor={ALERT_THEMES.error.alert}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, width: '100%' }}>
          <Button
            variant="ghost"
            onClick={onCancel}
            style={{ borderRadius: 10, fontSize: 13, color: 'rgba(255,255,255,0.7)' }}
          >
            Stay
          </Button>
          <Button
            variant="filled"
            accentColor={ALERT_THEMES.error.alert}
            onClick={onConfirm}
            style={{ borderRadius: 10, fontSize: 13, fontWeight: 600 }}
          >
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <p style={{ fontSize: 14, lineHeight: 1.6, color: 'rgba(255,255,255,0.75)', margin: 0 }}>
        {description}
      </p>
    </Modal>
  );
};

