import React from 'react';
import { useLocation } from 'react-router-dom';
import { getToolByRoute } from '../registry/tools';
import './ExportCard.css';
import { ArrowLeft, ArrowUpRight, Download, Plus } from 'lucide-react';
import './WorkspaceHeader.css';
import { Button } from '@unbrn/ui/Button';

import { FileTypeIcon } from './FileTypeIcon';

export interface ExportChainAction {
  id: string;
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
}

type ExportAction = Pick<ExportChainAction, 'label' | 'onClick'>;

export interface ExportCardProps {
  restart: ExportAction;
  edit?: ExportAction;
  summary?: React.ReactNode;
  notice?: React.ReactNode;
  includedFiles?: { name: string }[];
  filename: string;
  meta: string;
  accentColor: string;
  onDownload: () => void;
  downloadLabel?: string;
  chainActions?: ExportChainAction[];
  children?: React.ReactNode;
}

export const ExportCard: React.FC<ExportCardProps> = ({
  restart, edit, summary, notice, includedFiles,
  filename, meta, accentColor, onDownload, downloadLabel,
  chainActions, children,
}) => {
  const { pathname } = useLocation();
  const tool = getToolByRoute(pathname.toLowerCase().replace(/\/+$/, ''));
  const Icon = tool?.icon ?? Download;
  const extension = filename.slice(filename.lastIndexOf('.') + 1).toUpperCase();
  const archive = extension === 'ZIP';

  return (
    <section className="export-page" aria-labelledby="export-title"
      style={{ '--export-accent': accentColor } as React.CSSProperties}>
      <header className="export-heading">
        <span className="workspace-symbol" aria-hidden="true" style={{ '--accent': accentColor } as React.CSSProperties}>
          <Icon style={{ width: 19, height: 19 }} />
        </span>
        <div>
          <h1 id="export-title" aria-live="polite">{tool?.name ?? 'Download'}</h1>
          {summary && <p>{summary}</p>}
        </div>
      </header>
      {notice}
      <div className="export-panel">
        <div className="export-file">
          <div className="export-art" aria-hidden="true">
            <FileTypeIcon extension={extension} />
          </div>
          <div className="export-details">
            <h2>{filename}</h2>
            <p>{meta}</p>
          </div>
          <Button variant="filled" accentColor={accentColor} size={3} icon={<Download size={18} />}
            onClick={onDownload} style={{ height: 46, borderRadius: 14, fontWeight: 600, fontSize: 15 }}>
            {downloadLabel ?? ('Download ' + extension)}
          </Button>
        </div>
        {!!includedFiles?.length && (
          <details className="export-included">
            <summary>{archive ? 'Included files' : 'Source images'} ({includedFiles.length})</summary>
            <ol>{includedFiles.map((file, index) => <li key={index}>{file.name}</li>)}</ol>
          </details>
        )}
        {children}
        <div className="export-actions">
          {edit && <Button variant="duo" accentColor="#ffffff" size={2} onClick={edit.onClick}
            icon={<ArrowLeft size={15} />}>{edit.label}</Button>}
          <Button variant="duo" accentColor="#ffffff" size={2} onClick={restart.onClick}
            icon={<Plus size={16} />}>{restart.label}</Button>
        </div>
      </div>

      {!!chainActions?.length && (
        <section className="export-next" aria-labelledby="export-next-label">
          <h2 id="export-next-label">Continue with this file</h2>
          <div className="export-tools">
            {chainActions.map(action => (
              <button key={action.id} type="button" onClick={action.onClick}>
                {action.icon}<span>{action.label}</span><ArrowUpRight size={15} />
              </button>
            ))}
          </div>
        </section>
      )}
    </section>
  );
};
