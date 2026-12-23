import { getToolByRoute } from '../registry/tools';
import type { PdfReturn } from '../lib/pdfRecovery';
import { InlineAlert } from '../components/InlineAlert';
import { PdfUploadAlert } from '../components/PdfUploadAlert';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { protectedPdfError, type ToolUploadError } from '../core/hooks/useToolFile';
import { ExportCard } from '../components/ExportCard';
import { UploadPage } from '../components/UploadPage';
import { useSettings } from '../context/SettingsContext';
import { downloadObjectUrl, useToolResult } from '../core/hooks/useToolResult';
import { ToolShell } from '../core/shell/ToolShell';
import { useIncomingFile } from '../hooks/useIncomingFile';
import { usePdfUploadShortcuts } from '../hooks/usePdfUploadShortcuts';
import { CATEGORY_THEMES } from '../lib/colorThemes';
import { formatBytes } from '../lib/formatBytes';
import { buildPdfChainActions } from '../lib/toolChains';
import { createWorkerClient } from '../workers/shared/workerProtocol';
import type { RepairRequest, RepairResult } from '../workers/RepairPDF/repair.worker';

const createRepairClient = () => createWorkerClient<RepairRequest>(
  () => new Worker(new URL('../workers/RepairPDF/repair.worker.ts', import.meta.url), { type: 'module' }),
  'Repair PDF'
);

type Output = {
  filename: string; url: string; blob: Blob; pages: number; recovered: boolean;
  warning?: string; target?: PdfReturn;
};

function pageList(numbers: number[]) {
  const ranges: string[] = [];
  for (let i = 0; i < numbers.length; i++) {
    const start = numbers[i];
    while (numbers[i + 1] === numbers[i] + 1) i++;
    ranges.push(start === numbers[i] ? String(start) : start + '–' + numbers[i]);
  }
  return ranges.join(', ');
}

export function RepairPDF() {
  const location = useLocation();
  const navigate = useNavigate();
  const { settings } = useSettings();
  const { result, setResult, clearResult } = useToolResult<Output>();
  const [busy, setBusy] = useState('');
  const abort = useRef<AbortController | null>(null);
  const [uploadError, setUploadError] = useState<ToolUploadError | null>(null);
  const active = useRef<ReturnType<typeof createRepairClient> | null>(null);

  useEffect(() => () => {
    abort.current?.abort();
    active.current?.terminate();
    active.current = null;
  }, []);

  function resume(target: PdfReturn, blob: Blob, filename: string) {
    const repaired = new File([blob], filename, { type: blob.type });
    navigate(target.path, { replace: true, state: { file: repaired, mergeResume: target.merge } });
  }

  async function repair(file: File, target?: PdfReturn) {
    if (!file || active.current) return;
    setUploadError(null);
    setBusy('Repairing PDF…');
    const controller = new AbortController();
    abort.current = controller;
    const client = createRepairClient();
    active.current = client;
    const timer = window.setTimeout(() => {
      controller.abort();
      client.terminate();
    }, 90000);
    try {
      const result = await client.send<RepairResult>({
        id: 'repair', file, scrubMetadata: settings.scrubMetadata,
      }).catch(error => {
        if (error.message !== 'DAMAGED') throw error;
        return undefined;
      });
      if (active.current !== client) return;
      client.terminate();
      let warning = '';
      let output: { buffer: ArrayBuffer | Uint8Array; pages: number } | undefined = result;
      if (!result || result.partial) {
        setBusy('Looking for readable pages…');
        const { recoverVisiblePages } = await import('../lib/recoverVisiblePages');
        try {
          const recovered = await recoverVisiblePages(file, result, settings.scrubMetadata, controller.signal,
            (page, total) => setBusy('Recovering page ' + page + ' of ' + total + '…'));
          output = recovered;
          warning = [
            'Recovered ' + recovered.pages + ' of ' + recovered.total + ' pages.',
            recovered.skipped.length ? 'Skipped pages: ' + pageList(recovered.skipped) + '.' : '',
            recovered.images.length ? 'Saved as images: ' + pageList(recovered.images) + '.' : '',
          ].filter(Boolean).join(' ');
        } catch (error) {
          if (!result?.partial || (error instanceof Error && error.message === 'PROTECTED')) throw error;
          warning = 'Recovered source pages ' + pageList(result.partial.kept) + '.';
        }
      }
      if (!output || active.current !== client) return;
      const destination = target && target.path !== location.pathname && getToolByRoute(target.path) ? target : undefined;
      const filename = file.name.replace(/\.pdf$/i, '') + (warning ? '-recovered.pdf' : '-repaired.pdf');
      const blob = new Blob([output.buffer], { type: 'application/pdf' });
      if (destination && !warning) {
        resume(destination, blob, filename);
        return;
      }
      const url = URL.createObjectURL(blob);
      setResult({ filename, blob, url, pages: output.pages, recovered: result?.recovered ?? true, warning, target: destination });
      if (!warning && settings.autoDownload) downloadObjectUrl(url, filename);
    } catch (err) {
      if (active.current !== client) return;
      const reason = err instanceof Error ? err.message : '';
      if (reason === 'PROTECTED') {
        setUploadError(protectedPdfError(file));
      } else if (controller.signal.aborted) {
        setUploadError({ message: 'Recovery timed out. Try a smaller file or an earlier copy.' });
      } else if (reason === 'INVALID') {
        setUploadError({ message: 'No PDF header found. Choose a PDF file or try another copy.' });
      } else {
        setUploadError({ message: 'Could not recover a valid PDF. No readable pages were recovered. Try an earlier copy or export the document again.' });
      }
    } finally {
      window.clearTimeout(timer);
      client.terminate();
      if (active.current === client) {
        abort.current = null;
        active.current = null;
        setBusy('');
      }
    }
  }

  useIncomingFile(file => repair(file, location.state?.pdfReturn));
  usePdfUploadShortcuts(!result && !busy, repair, () => navigate('/'));

  return (
    <ToolShell category="pdf">
      {result ? (
        <ExportCard
          filename={result.filename}
          meta={`${result.pages} ${result.pages === 1 ? 'page' : 'pages'} · ${formatBytes(result.blob.size)}`}
          notice={result.warning && <InlineAlert kind="warning">{result.warning + ' Check the recovered PDF for missing content before continuing.'}</InlineAlert>}
          edit={result.target && {
            label: 'Return to ' + getToolByRoute(result.target.path)?.name,
            onClick: () => result.target && resume(result.target, result.blob, result.filename),
          }}
          summary={result.warning ? 'Partial recovery' : result.recovered ? 'Rebuilt the PDF structure. Review the recovered pages for missing content.'
            : 'No structural damage detected. A rebuilt copy is ready.'}
          accentColor={CATEGORY_THEMES.PDF}
          onDownload={() => downloadObjectUrl(result.url, result.filename)}
          restart={{ label: 'Repair another PDF', onClick: clearResult }}
          chainActions={result.target ? [] : buildPdfChainActions('repair-pdf', result.blob, result.filename, navigate)}
        />
      ) : (
        <UploadPage onFiles={files => repair(files[0])} loading={busy || false}>
          {uploadError && <PdfUploadAlert error={uploadError} />}
        </UploadPage>
      )}
    </ToolShell>
  );
}
