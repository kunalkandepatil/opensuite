import { InlineAlert } from './InlineAlert';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { PencilLine } from 'lucide-react';
import { Dropzone } from '@unbrn/ui/Dropzone';
import { Button } from '@unbrn/ui/Button';
import { getToolByRoute } from '../registry/tools';
import { getCategoryDefinition } from '../registry/categories';
import { FileTypeIcon } from './FileTypeIcon';
import { LoadingStatus } from './TopLoader';
import './WorkspaceHeader.css';
import './UploadPage.css';

interface UploadProps {
  onFiles: (files: File[]) => void;
  accept?: string;
  format?: string;
  multiple?: boolean;
  loading?: string | false;
  onWrite?: () => void;
  children?: ReactNode;
}

export function UploadPage({
  onFiles, accept = '.pdf,application/pdf', format = 'PDF', multiple = false,
  loading, onWrite, children,
}: UploadProps) {
  const { pathname } = useLocation();
  const tool = getToolByRoute(pathname.toLowerCase().replace(/\/+$/, ''));
  const [error, setError] = useState('');
  if (!tool) return null;

  const Icon = tool.icon;
  const accent = getCategoryDefinition(tool.category).color;
  const images = format === 'Images';
  const label = images ? 'images' : format === 'Markdown' ? 'a Markdown file'
    : multiple ? (format === 'PDF' ? 'PDFs' : format + ' images') : 'a PDF';
  const extension = images ? 'JPG' : format === 'Markdown' ? 'MD' : format.toUpperCase();
  const uploadLabel = images ? 'Upload images' : format === 'Markdown' ? 'Upload Markdown'
    : format === 'PDF' ? (multiple ? 'Upload PDFs' : 'Upload PDF') : 'Upload ' + format + ' images';
  // The Dropzone creates a badge for every accept token. Keep MIME aliases for filtering only.
  const fileTypes = accept === 'image/*' ? '.jpg,.png,.webp,image/*' : accept;
  const badgeCount = fileTypes.split(',').filter(type => type.startsWith('.')).length;

  return (
    <section className="upload-page" aria-labelledby="upload-title" style={{ '--accent': accent } as CSSProperties}>
      <header className="upload-heading">
        <span className="workspace-symbol" aria-hidden="true"><Icon /></span>
        <h1 id="upload-title">{tool.name}</h1>
        <p>{tool.description}</p>
      </header>
      {children}
      {error && <InlineAlert kind="error">{error}</InlineAlert>}
      <div className="upload-panel">
        {loading && <LoadingStatus label={loading} />}
        <Dropzone
          accept={fileTypes}
          className={'upload-formats-' + badgeCount}
          multiple={multiple}
          disabled={!!loading}
          showFileList={false}
          accentColor={accent}
          label={loading || uploadLabel}
          description={multiple ? 'Drag and drop your files here or click to browse' : 'Drag and drop your file here or click to browse'}
          icon={
            <span className="upload-stack" aria-hidden="true">
              <span /><span />
              <span><FileTypeIcon extension={extension} style={{ width: 29, height: 34 }} /></span>
            </span>
          }
          onFilesDrop={(files: File[]) => {
            if (!files.length) {
              setError('Choose ' + label + ' to use ' + tool.name + '.');
              return;
            }
            setError('');
            onFiles(multiple ? files : files.slice(0, 1));
          }}
        />
      </div>
      {onWrite && <Button variant="duo" size={2} accentColor="#ffffff" onClick={onWrite}
        style={{ justifySelf: 'center' }} icon={<PencilLine size={15} />}>Write Markdown</Button>}
    </section>
  );
}
