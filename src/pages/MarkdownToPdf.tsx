import { InlineAlert } from '../components/InlineAlert';
import { beginLoading, useTopLoader } from '../components/TopLoader';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PencilLine } from 'lucide-react';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Select } from '@unbrn/ui/Select';
import { ColorPicker } from '@unbrn/ui/ColorPicker';
import { Textarea } from '@unbrn/ui/Textarea';
import { Modal } from '@unbrn/ui/Modal';
import { Button } from '@unbrn/ui/Button';
import { UploadPage } from '../components/UploadPage';
import { Switch } from '../components/Switch';
import { WorkspaceSidebarHeader, WorkspaceSheetHeader } from '../components/WorkspaceHeader';
import { ConfirmLeaveModal } from '../components/ConfirmLeaveModal';
import { ExportCard } from '../components/ExportCard';
import { PdfViewer } from '../components/PdfViewer';
import { ToolShell } from '../core/shell/ToolShell';
import { WorkspaceLayout } from '../core/shell/WorkspaceLayout';
import { useToolResult, downloadObjectUrl } from '../core/hooks/useToolResult';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { useSettings } from '../context/SettingsContext';
import { CATEGORY_THEMES } from '../lib/colorThemes';
import { formatBytes } from '../lib/formatBytes';
import { buildPdfChainActions } from '../lib/toolChains';
import type { MarkdownOptions } from '../workers/markdown.worker';
import './MarkdownToPdf.css';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
const accent = CATEGORY_THEMES.Convert;
const styleDescriptions = {
  classic: 'Shaded table headers, round bullets and quotes with a side rule.',
  editorial: 'Centered titles, pull quotes, open tables and circular checks.',
  compact: 'Striped rows, dash bullets and bracketed checks with tighter spacing.',
};
const focusEditor = (node: HTMLTextAreaElement | null) => node?.focus();
const selectProps = { accentColor: '#5b5b5b21', size: 2, classNames: { label: 'option-label option-inline' } } as const;
const defaults: MarkdownOptions = { source: '', style: 'classic', font: 'Roboto', paper: 'A4', size: 11, numbers: true, dark: false, themeColor: '#000000' };
type Preview = { options: MarkdownOptions; doc: pdfjs.PDFDocumentProxy; blob: Blob };

export function MarkdownToPdf() {
  const navigate = useNavigate();
  const { settings } = useSettings();
  const [editing, setEditing] = useState(false);
  const [options, setOptions] = useState(defaults);
  const [name, setName] = useState('document');
  const [sheet, setSheet] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const { result, setResult, clearResult } = useToolResult<{ url: string; blob: Blob; filename: string; pages: number }>();
  const active = editing && !result;
  const ready = preview?.options === options && !error;
  useTopLoader(active && !!options.source.trim() && !ready && !error);
  const guard = useLeaveGuard(active || !!draft?.trim(), reset);

  function openEditor() {
    setSheet(false);
    setDraft(options.source);
  }

  function applyDraft() {
    if (!draft?.trim()) return;
    if (draft !== options.source) change({ source: draft });
    setEditing(true);
    setDraft(null);
  }

  function reset() {
    clearResult();
    setDraft(null);
    setOptions(defaults);
    setName('document');
    setError('');
    setEditing(false);
    setSheet(false);
  }

  async function openFile(file?: File) {
    if (!file) return;
    if (!/\.(md|markdown|txt)$/i.test(file.name)) {
      setError('Choose a Markdown or plain text file.');
      return;
    }
    const done = beginLoading();
    try {
      const source = await file.text();
      if (!source.trim() || source.includes('\0')) {
        setError('Choose a non-empty UTF-8 text file.');
        return;
      }
      setOptions({ ...defaults, source });
      setName(file.name.replace(/\.[^.]+$/, ''));
      setError('');
      setEditing(true);
    } catch {
      setError('Unable to read this file. Try pasting the text instead.');
    } finally {
      done();
    }
  }

  useEffect(() => {
    if (!active || !options.source.trim()) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    let worker: Worker | undefined;
    let task: pdfjs.PDFDocumentLoadingTask | undefined;
    const fail = () => {
      if (!cancelled) setError('Could not format this Markdown. Check the source and try again.');
      worker?.terminate();
    };
    const timer = window.setTimeout(() => {
      try {
        worker = new Worker(new URL('../workers/markdown.worker.ts', import.meta.url), { type: 'module' });
        worker.onerror = fail;
        worker.onmessage = async ({ data: blob }: MessageEvent<Blob | null>) => {
          if (!blob) return fail();
          worker?.terminate();
          try {
            const data = await blob.arrayBuffer();
            if (cancelled) return;
            task = pdfjs.getDocument({ data });
            const doc = await task.promise;
            if (!cancelled) setPreview({ doc, blob, options });
          } catch { fail(); }
        };
        worker.postMessage(options);
      } catch { fail(); }
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      worker?.terminate();
      void task?.destroy();
    };
  }, [active, options]);

  function change(patch: Partial<MarkdownOptions>) {
    setError('');
    setOptions({ ...options, ...patch });
  }

  function exportPdf() {
    if (!preview || !ready) return;
    const filename = (name.trim().replace(/(?:\.pdf)+$/i, '').replace(/[\\/:*?"<>|]/g, '-') || 'document') + '.pdf';
    const url = URL.createObjectURL(preview.blob);
    setResult({ url, filename, blob: preview.blob, pages: preview.doc.numPages });
    if (settings.autoDownload) downloadObjectUrl(url, filename);
  }

  const header = {
    title: 'Markdown to PDF', accentColor: accent,
    summary: ready && preview ? preview.doc.numPages + (preview.doc.numPages === 1 ? ' page' : ' pages') + ' · ' + formatBytes(preview.blob.size) : 'Local preview',
  };
  const controls = (
    <div className="option-stack">
      <section className="option-card">
        <h3 className="option-heading">Markdown</h3>
        <div className="option-body">
          <Button fullWidth variant="duo" accentColor="#ffffff" icon={<PencilLine size={16} />} onClick={openEditor}>
            Edit Markdown
          </Button>
          <p>Images use their alt text. HTML is shown as text.</p>
          {/[^\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{P}\p{N}\s]/u.test(options.source.replace(/[\x00-\x7f]/g, '')) && (
            <InlineAlert kind="warning">Some characters may be missing from the PDF font. Check the preview before exporting.</InlineAlert>
          )}
        </div>
      </section>
      <section className="option-card">
        <h3 className="option-heading">Typography</h3>
        <div className="option-body">
          <Select {...selectProps} label="Style" value={options.style}
            options={[
              { value: 'classic', label: 'Classic' },
              { value: 'editorial', label: 'Editorial' },
              { value: 'compact', label: 'Compact' },
            ]}
            onChange={(style: MarkdownOptions['style']) => change({ style })} />
          <p>{styleDescriptions[options.style]}</p>
          <Select {...selectProps} label="Font" value={options.font}
            options={[
              { value: 'Roboto', label: 'Roboto' },
              { value: 'Lora', label: 'Lora' },
              { value: 'SourceCodePro', label: 'Source Code Pro' },
            ]}
            onChange={(font: MarkdownOptions['font']) => change({ font })} />
          <Select {...selectProps} label="Font size" value={String(options.size)}
            options={[10, 11, 12].map(size => ({ value: String(size), label: size + ' pt' }))}
            onChange={(value: string) => change({ size: Number(value) })} />
          {/* Let the picker keep partial hex input while the preview updates. */}
          <ColorPicker label={<span className="option-label option-inline">Theme color</span>}
            defaultValue={options.themeColor} showAlpha={false} align="center" accentColor="#5b5b5b21"
            classNames={{ trigger: 'md-theme-picker' }}
            onChange={(themeColor: string) => change({ themeColor: themeColor.slice(0, 7) })}
            styles={{
              root: { width: '100%' },
              trigger: { width: '100%', justifyContent: 'space-between' },
              popover: { maxWidth: 'calc(100vw - 32px)', boxSizing: 'border-box' },
            }} />
        </div>
      </section>
      <section className="option-card">
        <h3 className="option-heading">Page layout</h3>
        <div className="option-body">
          <Select {...selectProps} label="Page size" value={options.paper}
            options={[{ value: 'A4', label: 'A4' }, { value: 'LETTER', label: 'Letter' }]}
            onChange={(value: string) => change({ paper: value === 'LETTER' ? 'LETTER' : 'A4' })} />
          <Select {...selectProps} label="Page background" value={options.dark ? 'dark' : 'light'}
            options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]}
            onChange={(value: string) => change({ dark: value === 'dark' })} />
          <Switch label="Page numbers" size={1} variant="filled" checked={options.numbers}
            styles={{ root: { padding: '2px 0' }, label: { fontSize: 12, fontWeight: 500, color: '#fff' } }}
            onChange={(numbers: boolean) => change({ numbers })} accentColor={accent} />
        </div>
      </section>
    </div>
  );

  return (
    <ToolShell category="convert">
      {!editing && (
        <UploadPage
          format="Markdown" accept=".md,.markdown,.txt,text/markdown,text/plain"
          onFiles={files => void openFile(files[0])} onWrite={openEditor}
        >
          {error && <InlineAlert kind="error">{error}</InlineAlert>}
        </UploadPage>
      )}
      {active && (
        <WorkspaceLayout containerClassName="workspace-container watermark-workspace-container" hideMainWrapper
          sidebarHeader={<WorkspaceSidebarHeader {...header} />}
          sheetHeader={<WorkspaceSheetHeader {...header} onClose={() => setSheet(false)} />}
          options={controls} actionLabel="Create PDF" onAction={exportPdf} actionDisabled={!ready}
          actionAccentColor={accent} showMobileOptions={sheet}
          onShowMobileOptions={() => setSheet(true)} onCloseMobileOptions={() => setSheet(false)}
          footerExtra={error && <InlineAlert kind="error">{error}</InlineAlert>}>
          {preview && ready ? (
            <PdfViewer pdfDoc={preview.doc} pageCount={preview.doc.numPages} accentColor={accent}
              firstPageRatio={options.paper === 'A4' ? 595 / 842 : 612 / 792} />
          ) : (
            <main className="md-placeholder" role="status">
              {error || (options.source.trim() ? 'Preparing preview…' : 'Write or paste Markdown to preview your PDF.')}
            </main>
          )}
        </WorkspaceLayout>
      )}
      {result && (
        <ExportCard
          restart={{ label: "New document", onClick: reset }}
          edit={{ label: "Edit Markdown", onClick: clearResult }}
          filename={result.filename} meta={result.pages + (result.pages === 1 ? ' page' : ' pages') + ' · ' + formatBytes(result.blob.size)}
          accentColor={accent}
          onDownload={() => downloadObjectUrl(result.url, result.filename)}
          chainActions={buildPdfChainActions('markdown-to-pdf', result.blob, result.filename, navigate)} />
      )}
      {draft !== null && (
        <Modal opened title={editing ? 'Edit Markdown' : 'Write Markdown'}
          onClose={() => setDraft(null)} closeOnOverlayClick={false} accentColor={accent}
          styles={{ root: { width: 'min(960px, 94vw)', maxWidth: '94vw', maxHeight: '94dvh' } }}
          footer={
            <div style={{ display: 'flex', justifyContent: 'flex-end', width: '100%', gap: 10 }}>
              <Button variant="ghost" accentColor="#ffffff" onClick={() => setDraft(null)}>Cancel</Button>
              <Button variant="filled" accentColor={accent} disabled={!draft.trim()} onClick={applyDraft}>
                {editing ? 'Apply changes' : 'Preview PDF'}
              </Button>
            </div>
          }>
          <Textarea ref={focusEditor} id="md-source" fullWidth variant="outlined" accentColor="#ffffff5a"
            label="Markdown source"
            value={draft} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setDraft(e.target.value)}
            placeholder={'# Document title\n\nWrite or paste Markdown here…'}
            styles={{
              container: { height: 'min(64dvh, 720px)', maxHeight: 'max(120px, calc(94dvh - 180px))' },
              element: { flex: 1, minHeight: 0, fontSize: 16, lineHeight: 1.65 },
              label: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' },
              footer: { display: 'none' },
            }} />
        </Modal>
      )}
      <ConfirmLeaveModal opened={guard.isLeaveConfirmOpen} onCancel={guard.handleLeaveCancel} onConfirm={guard.handleLeaveConfirm} />
    </ToolShell>
  );
}
