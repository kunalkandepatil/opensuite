import type { CSSProperties, ReactNode } from 'react';
import { X } from 'lucide-react';
import { CATEGORY_THEMES } from '../lib/colorThemes';
import { TOOLS } from '../registry/tools';
import './WorkspaceHeader.css';

interface HeaderProps {
  title: string;
  summary: string;
  accentNote?: string;
  accentColor?: string;
  icon?: ReactNode;
}

function WorkspaceHeading({ title, summary, accentNote, accentColor = CATEGORY_THEMES.PDF, icon }: HeaderProps) {
  const tool = TOOLS.find(({ name }) => name.toUpperCase() === title.toUpperCase());
  const Icon = tool?.icon;
  const details = accentNote ? `${summary} · ${accentNote}` : summary;

  return (
    <div className="workspace-heading" style={{ '--accent': accentColor } as CSSProperties}>
      {(Icon || icon) && (
        <span className="workspace-symbol" aria-hidden="true">
          {Icon ? <Icon style={{ width: 19, height: 19 }} /> : icon}
        </span>
      )}
      <div className="workspace-heading-copy">
        <h3>{tool?.name ?? title}</h3>
        <p title={details}>{details}</p>
      </div>
    </div>
  );
}

export function WorkspaceSidebarHeader({ children, ...props }: HeaderProps & { children?: ReactNode }) {
  return (
    <div className="workspace-sidebar-header">
      <WorkspaceHeading {...props} />
      {children}
    </div>
  );
}

interface SheetHeaderProps extends HeaderProps {
  onClose: () => void;
  marginBottom?: number;
}

export function WorkspaceSheetHeader({ onClose, marginBottom = 20, ...props }: SheetHeaderProps) {
  return (
    <div className="workspace-sheet-heading" style={{ marginBottom }}>
      <WorkspaceHeading {...props} />
      <button type="button" aria-label="Close options" onClick={onClose}>
        <X size={16} />
      </button>
    </div>
  );
}
