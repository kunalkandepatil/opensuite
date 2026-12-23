import { lazy, type ComponentType, type CSSProperties } from 'react';
import {
  Merge,
  Split,
  FileDown,
  Lock,
  LockOpen,
  ArrowUpDown,
  RotateCw,
  Stamp,
  EyeOff,
  Contrast,
  Crop,
  Layers,
  Wrench,
  Images,
  FileImage,
  FileCode2,
  Aperture,
  Camera,
  CloudDownload,
  Globe,
  ImageDown,
  PenTool,
  Image as ImageIcon,
} from 'lucide-react';
import { extensions } from '../core/extensions/installed';
import { CATEGORY_DEFINITIONS, type ToolCategoryId } from './categories';
const MergePDF = lazy(() => import('../pages/MergePDF').then((m) => ({ default: m.MergePDF })));
const SplitPDF = lazy(() => import('../pages/SplitPDF').then((m) => ({ default: m.SplitPDF })));
const CompressPDF = lazy(() => import('../pages/CompressPDF').then((m) => ({ default: m.CompressPDF })));
const ProtectPDF = lazy(() => import('../pages/ProtectPDF').then((m) => ({ default: m.ProtectPDF })));
const UnlockPDF = lazy(() => import('../pages/UnlockPDF').then((m) => ({ default: m.UnlockPDF })));
const ReorderPDF = lazy(() => import('../pages/ReorderPDF').then((m) => ({ default: m.ReorderPDF })));
const RotatePDF = lazy(() => import('../pages/RotatePDF').then((m) => ({ default: m.RotatePDF })));
const WatermarkPDF = lazy(() => import('../pages/WatermarkPDF').then((m) => ({ default: m.WatermarkPDF })));
const RedactPDF = lazy(() => import('../pages/RedactPDF').then((m) => ({ default: m.RedactPDF })));
const GrayscalePDF = lazy(() => import('../pages/GrayscalePDF').then((m) => ({ default: m.GrayscalePDF })));
const CropPDF = lazy(() => import('../pages/CropPDF').then((m) => ({ default: m.CropPDF })));
const FlattenPDF = lazy(() => import('../pages/FlattenPDF').then((m) => ({ default: m.FlattenPDF })));
const RepairPDF = lazy(() => import('../pages/RepairPDF').then((m) => ({ default: m.RepairPDF })));
const PdfToImages = lazy(() => import('../pages/PdfToImages').then((m) => ({ default: m.PdfToImages })));
const ImagesToPdf = lazy(() => import('../pages/ImagesToPdf').then((m) => ({ default: m.ImagesToPdf })));
const MarkdownToPdf = lazy(() => import('../pages/MarkdownToPdf').then((m) => ({ default: m.MarkdownToPdf })));
const JpgToPng = lazy(() => import('../pages/ImageConverter').then((m) => ({ default: m.JpgToPng })));
const PngToJpg = lazy(() => import('../pages/ImageConverter').then((m) => ({ default: m.PngToJpg })));
const JpgToWebP = lazy(() => import('../pages/ImageConverter').then((m) => ({ default: m.JpgToWebP })));
const WebpToJpg = lazy(() => import('../pages/ImageConverter').then((m) => ({ default: m.WebpToJpg })));
const PngToWebP = lazy(() => import('../pages/ImageConverter').then((m) => ({ default: m.PngToWebP })));
const WebpToPng = lazy(() => import('../pages/ImageConverter').then((m) => ({ default: m.WebpToPng })));
const SvgToPng = lazy(() => import('../pages/ImageConverter').then((m) => ({ default: m.SvgToPng })));
const AvifToJpg = lazy(() => import('../pages/ImageConverter').then((m) => ({ default: m.AvifToJpg })));

export interface ToolDefinition {
  id: string;
  name: string;
  category: ToolCategoryId;
  shortDescription?: string;
  description: string;
  route: string;
  icon: ComponentType<{ className?: string; style?: CSSProperties }>;
  component: ComponentType;
  acceptsSharedPdf?: boolean;
}

const builtins: ToolDefinition[] = [
  {
    id: 'merge-pdf',
    name: 'Merge PDF',
    category: 'pdf',
    shortDescription: 'Combine PDFs into one.',
    description: 'Combine multiple PDF files into a single organized document.',
    route: '/pdf/merge-pdf',
    icon: Merge,
    component: MergePDF,
  },
  {
    id: 'split-pdf',
    name: 'Split PDF',
    category: 'pdf',
    shortDescription: 'Extract or separate pages.',
    description: 'Split a PDF by page ranges or extract specific pages.',
    route: '/pdf/split-pdf',
    icon: Split,
    component: SplitPDF,
  },
  {
    id: 'compress-pdf',
    name: 'Compress PDF',
    category: 'pdf',
    shortDescription: 'Reduce PDF file size.',
    description: 'Reduce PDF file size while keeping text and images clear.',
    route: '/pdf/compress-pdf',
    icon: FileDown,
    component: CompressPDF,
  },
  {
    id: 'protect-pdf',
    name: 'Protect PDF',
    category: 'pdf',
    shortDescription: 'Set a password for your PDF.',
    description: 'Encrypt your PDF with a password to restrict access.',
    route: '/pdf/protect-pdf',
    icon: Lock,
    component: ProtectPDF,
  },
  {
    id: 'unlock-pdf',
    name: 'Unlock PDF',
    category: 'pdf',
    shortDescription: 'Remove password protection.',
    description: 'Remove password protection and restrictions from your PDF.',
    route: '/pdf/unlock-pdf',
    icon: LockOpen,
    component: UnlockPDF,
  },
  {
    id: 'reorder-pdf',
    name: 'Reorder PDF',
    category: 'pdf',
    shortDescription: 'Rearrange PDF pages.',
    description: 'Drag and drop pages to rearrange your PDF order.',
    route: '/pdf/reorder-pdf',
    icon: ArrowUpDown,
    component: ReorderPDF,
  },
  {
    id: 'rotate-pdf',
    name: 'Rotate PDF',
    category: 'pdf',
    shortDescription: 'Adjust page orientation.',
    description: 'Rotate selected pages or the entire document to fix orientation.',
    route: '/pdf/rotate-pdf',
    icon: RotateCw,
    component: RotatePDF,
  },
  {
    id: 'watermark-pdf',
    name: 'Watermark PDF',
    category: 'pdf',
    shortDescription: 'Add a text or image watermark.',
    description: 'Stamp custom text or image watermarks onto your PDF pages.',
    route: '/pdf/watermark-pdf',
    icon: Stamp,
    component: WatermarkPDF,
  },
  {
    id: 'redact-pdf',
    name: 'Redact PDF',
    category: 'pdf',
    shortDescription: 'Remove sensitive content.',
    description: 'Permanently black out and remove sensitive text or areas.',
    route: '/pdf/redact-pdf',
    icon: EyeOff,
    component: RedactPDF,
  },
  {
    id: 'grayscale-pdf',
    name: 'Grayscale PDF',
    category: 'pdf',
    shortDescription: 'Convert pages to grayscale.',
    description: 'Convert color PDF pages to grayscale or crisp black and white.',
    route: '/pdf/grayscale-pdf',
    icon: Contrast,
    component: GrayscalePDF,
  },
  {
    id: 'crop-pdf',
    name: 'Crop PDF',
    category: 'pdf',
    shortDescription: 'Trim page margins.',
    description: 'Trim unwanted margins and adjust the visible page area.',
    route: '/pdf/crop-pdf',
    icon: Crop,
    component: CropPDF,
  },
  {
    id: 'flatten-pdf',
    name: 'Flatten PDF',
    category: 'pdf',
    shortDescription: 'Make forms and notes read-only.',
    description: 'Merge interactive forms and annotations into static, read-only pages.',
    route: '/pdf/flatten-pdf',
    icon: Layers,
    component: FlattenPDF,
  },
  {
    id: 'repair-pdf',
    name: 'Repair PDF',
    category: 'pdf',
    shortDescription: 'Recover a damaged PDF.',
    description: 'Rebuild a damaged PDF and recover readable pages.',
    route: '/pdf/repair-pdf',
    icon: Wrench,
    component: RepairPDF,
  },
  {
    id: 'pdf-to-images',
    name: 'PDF to Images',
    category: 'convert',
    shortDescription: 'Save pages as PNG or JPG.',
    description: 'Export PDF pages as high-quality PNG or JPG images.',
    route: '/convert/pdf-to-images',
    icon: Images,
    component: PdfToImages,
  },
  {
    id: 'images-to-pdf',
    name: 'Images to PDF',
    category: 'convert',
    shortDescription: 'Combine images into a PDF.',
    description: 'Convert and combine multiple images into a single PDF file.',
    route: '/convert/images-to-pdf',
    icon: FileImage,
    component: ImagesToPdf,
  },
  {
    id: 'markdown-to-pdf',
    name: 'Markdown to PDF',
    category: 'convert',
    shortDescription: 'Format Markdown as a PDF.',
    description: 'Turn Markdown files or pasted text into a formatted PDF.',
    route: '/convert/markdown-to-pdf',
    icon: FileCode2,
    component: MarkdownToPdf,
  },
  {
    id: 'jpg-to-png',
    name: 'JPG to PNG',
    category: 'convert',
    shortDescription: 'Save JPG images as PNG.',
    description: 'Convert JPG images to high-quality lossless PNG format.',
    route: '/convert/jpg-to-png',
    icon: ImageDown,
    component: JpgToPng,
  },
  {
    id: 'png-to-jpg',
    name: 'PNG to JPG',
    category: 'convert',
    shortDescription: 'Create compact JPG images.',
    description: 'Convert PNG images to compact JPG format.',
    route: '/convert/png-to-jpg',
    icon: Camera,
    component: PngToJpg,
  },
  {
    id: 'jpg-to-webp',
    name: 'JPG to WebP',
    category: 'convert',
    shortDescription: 'Optimize JPGs for the web.',
    description: 'Convert JPG images to WebP for smaller files.',
    route: '/convert/jpg-to-webp',
    icon: Globe,
    component: JpgToWebP,
  },
  {
    id: 'webp-to-jpg',
    name: 'WebP to JPG',
    category: 'convert',
    shortDescription: 'Save WebP images as JPG.',
    description: 'Convert WebP images to JPG for wider compatibility.',
    route: '/convert/webp-to-jpg',
    icon: FileImage,
    component: WebpToJpg,
  },
  {
    id: 'png-to-webp',
    name: 'PNG to WebP',
    category: 'convert',
    shortDescription: 'Optimize PNGs for the web.',
    description: 'Convert PNG images to WebP for smaller web files.',
    route: '/convert/png-to-webp',
    icon: CloudDownload,
    component: PngToWebP,
  },
  {
    id: 'webp-to-png',
    name: 'WebP to PNG',
    category: 'convert',
    shortDescription: 'Save WebP images as PNG.',
    description: 'Convert WebP images to lossless PNG format.',
    route: '/convert/webp-to-png',
    icon: ImageIcon,
    component: WebpToPng,
  },
  {
    id: 'svg-to-png',
    name: 'SVG to PNG',
    category: 'convert',
    shortDescription: 'Choose a size for your PNG.',
    description: 'Convert SVG vector graphics to PNG images at any size.',
    route: '/convert/svg-to-png',
    icon: PenTool,
    component: SvgToPng,
  },
  {
    id: 'avif-to-jpg',
    name: 'AVIF to JPG',
    category: 'convert',
    shortDescription: 'Save AVIF images as JPG.',
    description: 'Convert AVIF images to JPG for wider compatibility.',
    route: '/convert/avif-to-jpg',
    icon: Aperture,
    component: AvifToJpg,
  },
];

export const TOOLS = [...builtins, ...extensions.flatMap(ext => ext.tools ?? [])];
const ids = new Set<string>();
const routes = new Set(['/', '/settings', '/about']);
for (const tool of TOOLS) {
  const route = tool.route.toLowerCase().replace(/\/+$/, '') || '/';
  if (!tool.id || ids.has(tool.id) || routes.has(route) || !/^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(route)
      || !Object.hasOwn(CATEGORY_DEFINITIONS, tool.category)) {
    throw new Error('Invalid or duplicate tool: ' + tool.id + ' at ' + tool.route);
  }
  ids.add(tool.id);
  routes.add(route);
}

export function getToolById(id: string): ToolDefinition | undefined {
  return TOOLS.find((t) => t.id === id);
}

export function getToolByRoute(route: string): ToolDefinition | undefined {
  return TOOLS.find((t) => t.route === route);
}
