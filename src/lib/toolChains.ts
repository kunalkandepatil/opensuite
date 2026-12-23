import { extensions } from '../core/extensions/installed';
import { getToolById } from '../registry/tools';
import React from 'react';
import { ArrowUpDown, Contrast, Crop, EyeOff, FileCode2, FileDown, FileImage, Layers, Lock, LockOpen, Merge, RotateCw, Split, Stamp, Wrench } from 'lucide-react';
import type { NavigateFunction } from 'react-router-dom';
import type { ExportChainAction } from '../components/ExportCard';

export type PdfToolId =
  | 'merge-pdf'
  | 'split-pdf'
  | 'compress-pdf'
  | 'protect-pdf'
  | 'unlock-pdf'
  | 'reorder-pdf'
  | 'rotate-pdf'
  | 'watermark-pdf'
  | 'redact-pdf'
  | 'grayscale-pdf'
  | 'crop-pdf'
  | 'flatten-pdf'
  | 'repair-pdf'
  | 'images-to-pdf'
  | 'markdown-to-pdf';

interface ChainTargetMeta {
  id: PdfToolId;
  label: string;
  path: string;
  Icon: React.ComponentType<{ style?: React.CSSProperties }>;
}

const TOOL_META: Record<PdfToolId, ChainTargetMeta> = {
  'repair-pdf': { id: 'repair-pdf', label: 'Repair', path: '/pdf/repair-pdf', Icon: Wrench },
  'compress-pdf': { id: 'compress-pdf', label: 'Compress', path: '/pdf/compress-pdf', Icon: FileDown },
  'reorder-pdf': { id: 'reorder-pdf', label: 'Reorder', path: '/pdf/reorder-pdf', Icon: ArrowUpDown },
  'rotate-pdf': { id: 'rotate-pdf', label: 'Rotate', path: '/pdf/rotate-pdf', Icon: RotateCw },
  'split-pdf': { id: 'split-pdf', label: 'Split', path: '/pdf/split-pdf', Icon: Split },
  'protect-pdf': { id: 'protect-pdf', label: 'Protect', path: '/pdf/protect-pdf', Icon: Lock },
  'merge-pdf': { id: 'merge-pdf', label: 'Merge', path: '/pdf/merge-pdf', Icon: Merge },
  'unlock-pdf': { id: 'unlock-pdf', label: 'Unlock', path: '/pdf/unlock-pdf', Icon: LockOpen },
  'watermark-pdf': { id: 'watermark-pdf', label: 'Watermark', path: '/pdf/watermark-pdf', Icon: Stamp },
  'redact-pdf': { id: 'redact-pdf', label: 'Redact', path: '/pdf/redact-pdf', Icon: EyeOff },
  'grayscale-pdf': { id: 'grayscale-pdf', label: 'Grayscale', path: '/pdf/grayscale-pdf', Icon: Contrast },
  'crop-pdf': { id: 'crop-pdf', label: 'Crop', path: '/pdf/crop-pdf', Icon: Crop },
  'flatten-pdf': { id: 'flatten-pdf', label: 'Flatten', path: '/pdf/flatten-pdf', Icon: Layers },
  'images-to-pdf': { id: 'images-to-pdf', label: 'Images to PDF', path: '/convert/images-to-pdf', Icon: FileImage },
  'markdown-to-pdf': { id: 'markdown-to-pdf', label: 'Markdown to PDF', path: '/convert/markdown-to-pdf', Icon: FileCode2 },
};

const NEXT_TOOLS_BY_TOOL: Record<PdfToolId, PdfToolId[]> = {
  'merge-pdf': ['compress-pdf', 'redact-pdf', 'watermark-pdf', 'rotate-pdf', 'reorder-pdf', 'split-pdf', 'protect-pdf'],
  'split-pdf': ['compress-pdf', 'redact-pdf', 'watermark-pdf', 'rotate-pdf', 'reorder-pdf', 'protect-pdf', 'merge-pdf'],
  'compress-pdf': ['redact-pdf', 'protect-pdf', 'watermark-pdf', 'rotate-pdf', 'reorder-pdf', 'split-pdf', 'merge-pdf'],
  'reorder-pdf': ['compress-pdf', 'redact-pdf', 'watermark-pdf', 'rotate-pdf', 'split-pdf', 'protect-pdf', 'merge-pdf'],
  'rotate-pdf': ['compress-pdf', 'redact-pdf', 'watermark-pdf', 'reorder-pdf', 'split-pdf', 'protect-pdf'],
  'unlock-pdf': ['compress-pdf', 'redact-pdf', 'watermark-pdf', 'rotate-pdf', 'reorder-pdf', 'split-pdf', 'protect-pdf', 'merge-pdf', 'repair-pdf'],
  'repair-pdf': ['reorder-pdf', 'compress-pdf', 'split-pdf', 'merge-pdf', 'rotate-pdf', 'protect-pdf'],
  'protect-pdf': ['unlock-pdf'],
  'watermark-pdf': ['compress-pdf', 'flatten-pdf', 'redact-pdf', 'protect-pdf', 'rotate-pdf', 'reorder-pdf', 'split-pdf'],
  'redact-pdf': ['compress-pdf', 'protect-pdf', 'watermark-pdf', 'crop-pdf', 'rotate-pdf', 'split-pdf'],
  'grayscale-pdf': ['compress-pdf', 'protect-pdf', 'watermark-pdf', 'crop-pdf', 'split-pdf', 'merge-pdf'],
  'crop-pdf': ['compress-pdf', 'grayscale-pdf', 'watermark-pdf', 'rotate-pdf', 'protect-pdf', 'split-pdf'],
  'flatten-pdf': ['compress-pdf', 'protect-pdf', 'grayscale-pdf', 'watermark-pdf', 'redact-pdf', 'split-pdf'],
  'images-to-pdf': ['compress-pdf', 'protect-pdf', 'merge-pdf', 'rotate-pdf', 'reorder-pdf', 'split-pdf', 'watermark-pdf'],
  'markdown-to-pdf': ['compress-pdf', 'protect-pdf', 'merge-pdf', 'split-pdf', 'watermark-pdf'],
};

export function buildPdfChainActions(
  currentTool: string,
  blob: Blob,
  filename: string,
  navigate: NavigateFunction
): ExportChainAction[] {
  const defaults = Object.hasOwn(NEXT_TOOLS_BY_TOOL, currentTool) ? NEXT_TOOLS_BY_TOOL[currentTool as PdfToolId] : [];
  const targets = new Set([...defaults, ...extensions.flatMap(ext => ext.pdfChains?.[currentTool] ?? [])]);
  return Array.from(targets, targetId => {
    const tool = getToolById(targetId);
    if (!tool) throw new Error('Unknown PDF chain target: ' + targetId);
    const { route: path, icon: Icon } = tool;
    const label = TOOL_META[targetId as PdfToolId]?.label ?? tool.name;
    return {
      id: targetId,
      label,
      icon: React.createElement(Icon, { style: { width: 14, height: 14 } }),
      onClick: () => {
        const nextFile = new File([blob], filename, { type: 'application/pdf' });
        navigate(path, { state: { file: nextFile } });
      },
    };
  });
}

