import React from 'react';
import { Command } from 'lucide-react';
import { Modal } from '@unbrn/ui/Modal';
import { Button } from '@unbrn/ui/Button';

interface ShortcutsModalProps {
  opened?: boolean;
  isOpen?: boolean;
  onClose: () => void;
}

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({
  opened,
  isOpen,
  onClose,
}) => {
  const isModalOpen = opened !== undefined ? opened : Boolean(isOpen);

  const shortcuts = [
    { key: '⌘ / Ctrl + K', description: 'Search & jump to any tool' },
    { key: '⌘ / Ctrl + /', description: 'Show keyboard shortcuts' },
    { key: '⌘ / Ctrl + V', description: 'Paste file directly from clipboard' },
    { key: 'Esc', description: 'Close modal, popup, or return home' },
    { key: 'Tab', description: 'Navigate through inputs & buttons' },
    { key: 'Space / Enter', description: 'Activate selected item' },
  ];

  return (
    <Modal
      opened={isModalOpen}
      onClose={onClose}
      variant="outlined"
      size={2}
      accentColor="#ffffff"
      showCloseButton
      closeOnOverlayClick
      closeOnEscape
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#ffffff', fontWeight: 600 }}>
          <Command style={{ width: 18, height: 18, color: 'rgba(255,255,255,0.7)' }} />
          <span>Keyboard Shortcuts</span>
        </div>
      }
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', width: '100%' }}>
          <Button
            variant="duo"
            accentColor="#ffffff"
            size={1}
            onClick={onClose}
            style={{ borderRadius: 10, fontSize: 13 }}
          >
            Close
          </Button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '4px 0' }}>
        {shortcuts.map((s, idx) => (
          <div
            key={idx}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '10px 14px',
              borderRadius: 12,
              background: 'rgba(255, 255, 255, 0.03)',
              border: '1px solid rgba(255, 255, 255, 0.06)',
            }}
          >
            <span style={{ fontSize: 13, color: 'rgba(255, 255, 255, 0.75)' }}>
              {s.description}
            </span>
            <kbd
              style={{
                padding: '3px 8px',
                fontSize: 11,
                fontFamily: 'monospace',
                background: 'rgba(255, 255, 255, 0.08)',
                color: 'rgba(255, 255, 255, 0.95)',
                borderRadius: 6,
                border: '1px solid rgba(255, 255, 255, 0.14)',
                whiteSpace: 'nowrap',
              }}
            >
              {s.key}
            </kbd>
          </div>
        ))}
      </div>
    </Modal>
  );
};
