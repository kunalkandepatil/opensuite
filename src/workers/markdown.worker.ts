import { marked, type Token, type MarkedToken } from 'marked';
import hljs from 'highlight.js/lib/common';
import pdfMake from 'pdfmake/build/pdfmake';
import fonts from 'pdfmake/build/vfs_fonts';
import type { Content, ContentCanvas, ContentText, TDocumentDefinitions } from 'pdfmake/interfaces';

import LoraRegular from '@expo-google-fonts/lora/400Regular/Lora_400Regular.ttf?inline';
import LoraBold from '@expo-google-fonts/lora/700Bold/Lora_700Bold.ttf?inline';
import LoraItalic from '@expo-google-fonts/lora/400Regular_Italic/Lora_400Regular_Italic.ttf?inline';
import LoraBoldItalic from '@expo-google-fonts/lora/700Bold_Italic/Lora_700Bold_Italic.ttf?inline';
import SourceCodeProRegular from '@expo-google-fonts/source-code-pro/400Regular/SourceCodePro_400Regular.ttf?inline';
import SourceCodeProBold from '@expo-google-fonts/source-code-pro/700Bold/SourceCodePro_700Bold.ttf?inline';
import SourceCodeProItalic from '@expo-google-fonts/source-code-pro/400Regular_Italic/SourceCodePro_400Regular_Italic.ttf?inline';
import SourceCodeProBoldItalic from '@expo-google-fonts/source-code-pro/700Bold_Italic/SourceCodePro_700Bold_Italic.ttf?inline';

const fontData = {
  Lora: { normal: LoraRegular, bold: LoraBold, italics: LoraItalic, bolditalics: LoraBoldItalic },
  SourceCodePro: { normal: SourceCodeProRegular, bold: SourceCodeProBold, italics: SourceCodeProItalic, bolditalics: SourceCodeProBoldItalic },
};

const layouts = {
  classic:   { margin: 48, leading: 1.28, gap: 8, title: 2.1, section: 1.55, cell: 3 },
  editorial: { margin: 60, leading: 1.36, gap: 10, title: 2.65, section: 1.65, cell: 4 },
  compact:   { margin: 32, leading: 1.1, gap: 4, title: 1.65, section: 1.25, cell: 2 },
};

export interface MarkdownOptions {
  style: keyof typeof layouts;
  font: 'Roboto' | keyof typeof fontData;
  source: string;
  paper: 'A4' | 'LETTER';
  size: number;
  numbers: boolean;
  dark: boolean;
  themeColor: string;
}

function channels(hex: string) {
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
}

function mix(base: string, tint: string, weight: number) {
  const rgb = channels(tint);
  return '#' + channels(base).map((v, i) =>
    Math.round(v + (rgb[i] - v) * weight).toString(16).padStart(2, '0')
  ).join('');
}

function luminance(hex: string) {
  const [r, g, b] = channels(hex).map(v => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function documentPalette({ themeColor, dark }: MarkdownOptions) {
  const paper = dark ? '#191b25' : '#ffffff';
  const ink = dark ? '#ffffff' : '#000000';
  let accent = themeColor;
  // Check the tinted header too, since it also hosts links and inline code.
  const panel = () => mix(paper, accent, dark ? 0.13 : 0.09);
  for (let step = 1; step <= 20; step++) {
    const a = luminance(accent) + 0.05;
    const b = luminance(panel()) + 0.05;
    if ((dark ? a / b : b / a) >= 4.5) break;
    accent = mix(themeColor, ink, step / 20);
  }
  return {
    paper, accent, panel: panel(), code: mix(paper, accent, 0.06), rule: mix(paper, accent, 0.32),
    text: dark ? '#e6e7ef' : '#26272b', muted: dark ? '#b4b7c9' : '#606473',
  };
}
type Palette = ReturnType<typeof documentPalette>;

// Map tokens to PDF primitives. Never inject source HTML or fetch external resources.
function inline(tokens: Token[], colors: Palette): ContentText[] {
  // In loose task lists Marked puts the checkbox inside the first paragraph.
  return tokens.filter(token => token.type !== 'checkbox').flatMap((item): ContentText | ContentText[] => {
    const t = item as MarkedToken;
    switch (t.type) {
      case 'strong': return inline(t.tokens, colors).map((run): ContentText => ({ ...run, bold: true }));
      case 'em': return inline(t.tokens, colors).map((run): ContentText => ({ ...run, italics: true }));
      case 'del': return inline(t.tokens, colors).map((run): ContentText => ({ ...run, decoration: 'lineThrough' }));
      case 'codespan': return { text: t.text, color: colors.accent, background: colors.panel };
      case 'link': return {
        text: inline(t.tokens, colors), color: colors.accent, decoration: 'underline',
        link: /^(https?:\/\/|mailto:)/i.test(t.href) ? t.href : undefined,
      };
      case 'image': return { text: t.text || '[Image]', italics: true, color: colors.muted };
      case 'br': return { text: '\n' };
      case 'text': return t.tokens ? inline(t.tokens, colors) : { text: t.text.replace(/\n/g, ' ') };
      case 'escape': return { text: t.text };
      default: return { text: t.raw };
    }
  });
}

// Syntax highlighting for code blocks: highlight.js tokenizes, we map its
// span classes to colors (GitHub-inspired, adapted for light/dark paper).
interface SyntaxStyle {
  color?: string;
  bold?: boolean;
  italics?: boolean;
  decoration?: ContentText['decoration'];
}

function syntaxStyleFor(className: string, dark: boolean): SyntaxStyle | undefined {
  const pick = (light: string, darkColor: string): SyntaxStyle => ({ color: dark ? darkColor : light });
  switch (className) {
    case 'hljs-comment':
    case 'hljs-quote':
      return { ...pick('#6a737d', '#8b949e'), italics: true };
    case 'hljs-keyword':
    case 'hljs-doctag':
    case 'hljs-selector-tag':
    case 'hljs-tag':
    case 'hljs-name':
      return pick('#cf222e', '#ff7b72');
    case 'hljs-string':
    case 'hljs-regexp':
    case 'hljs-meta-string':
      return pick('#1a7f37', '#7ee787');
    case 'hljs-number':
    case 'hljs-literal':
    case 'hljs-symbol':
    case 'hljs-bullet':
      return pick('#0550ae', '#79c0ff');
    case 'hljs-title':
    case 'hljs-title.function_':
      return pick('#8250df', '#d2a8ff');
    case 'hljs-title.class_':
    case 'hljs-type':
    case 'hljs-built_in':
      return pick('#953800', '#ffa657');
    case 'hljs-attr':
    case 'hljs-attribute':
    case 'hljs-property':
    case 'hljs-variable':
    case 'hljs-template-variable':
    case 'hljs-selector-id':
    case 'hljs-selector-class':
      return pick('#0550ae', '#79c0ff');
    case 'hljs-section':
      return { ...pick('#8250df', '#d2a8ff'), bold: true };
    case 'hljs-meta':
      return pick('#6a737d', '#8b949e');
    case 'hljs-addition':
      return pick('#1a7f37', '#7ee787');
    case 'hljs-deletion':
      return pick('#cf222e', '#ff7b72');
    case 'hljs-link':
      return { ...pick('#0550ae', '#79c0ff'), decoration: 'underline' };
    case 'hljs-strong':
      return { bold: true };
    case 'hljs-emphasis':
      return { italics: true };
    default:
      return undefined;
  }
}

function resolveSyntaxStyle(stack: string[][], dark: boolean): SyntaxStyle {
  const style: SyntaxStyle = {};
  for (const level of stack) {
    // highlight.js emits class="hljs-title class_" / "hljs-title function_":
    // fold the pair into the dotted token the switch above understands.
    const classes = [...level];
    if (classes.includes('hljs-title') && classes.includes('class_')) classes.push('hljs-title.class_');
    if (classes.includes('hljs-title') && classes.includes('function_')) classes.push('hljs-title.function_');
    for (const className of classes) {
      const syntax = syntaxStyleFor(className, dark);
      if (!syntax) continue;
      if (syntax.color) style.color = syntax.color;
      if (syntax.bold) style.bold = true;
      if (syntax.italics) style.italics = true;
      if (syntax.decoration) style.decoration = syntax.decoration;
    }
  }
  return style;
}

function decodeHtmlEntities(text: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return text.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (match, entity: string) => {
    if (entity.startsWith('#')) {
      const code = entity[1] === 'x' || entity[1] === 'X'
        ? parseInt(entity.slice(2), 16)
        : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return named[entity] ?? match;
  });
}

function highlightedRuns(code: string, lang: string | undefined, dark: boolean): ContentText[] {
  const language = lang && hljs.getLanguage(lang) ? lang : undefined;
  // Auto-detection is guessy and slow on huge blocks; only use it when small.
  if (!language && code.length > 20000) return [{ text: code }];
  let html: string;
  try {
    html = (language ? hljs.highlight(code, { language }) : hljs.highlightAuto(code)).value;
  } catch {
    return [{ text: code }];
  }
  const runs: ContentText[] = [];
  const stack: string[][] = [];
  const re = /<span[^>]*class="([^"]*)"[^>]*>|<\/span>|([^<]+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    if (match[1] !== undefined) {
      stack.push(match[1].split(/\s+/).filter(Boolean));
      continue;
    }
    if (match[0] === '</span>') {
      stack.pop();
      continue;
    }
    const text = decodeHtmlEntities(match[2] ?? '');
    if (!text) continue;
    const style = resolveSyntaxStyle(stack, dark);
    const run: ContentText = { text };
    if (style.color) run.color = style.color;
    if (style.bold) run.bold = true;
    if (style.italics) run.italics = true;
    if (style.decoration) run.decoration = style.decoration;
    runs.push(run);
  }
  return runs.length ? runs : [{ text: code }];
}

function checkbox(style: MarkdownOptions['style'], checked: boolean, box: number, colors: Palette): ContentCanvas {
  const { accent, paper } = colors;
  const half = box / 2;
  // pdfmake resets line endpoints on a pagination retry, but not polyline points.
  const line = (x1: number, y1: number, x2: number, y2: number, color = accent) =>
    ({ type: 'line' as const, x1, y1, x2, y2, lineColor: color, lineWidth: 1.1 });
  if (style === 'compact') {
    return { canvas: [
      line(2, 0, 0, 0), line(0, 0, 0, box), line(0, box, 2, box),
      line(box - 2, 0, box, 0), line(box, 0, box, box), line(box, box, box - 2, box),
      ...(checked ? [{ type: 'rect' as const, x: 2, y: 2, w: box - 4, h: box - 4, color: accent }] : []),
    ] };
  }
  const filled = checked;
  const paint = { lineColor: accent, lineWidth: 1, color: filled ? accent : paper };
  const mark: ContentCanvas = { canvas: [style === 'editorial'
    ? { type: 'ellipse', x: half, y: half, r1: half, ...paint }
    : { type: 'rect', x: 0, y: 0, w: box, h: box, r: 1.5, ...paint },
  ] };
  if (checked) {
    const ink = filled ? paper : accent;
    mark.canvas.push(
      line(box * 0.2, half, box * 0.46, box * 0.76, ink),
      line(box * 0.38, box * 0.76, box * 0.82, box * 0.26, ink),
    );
  }
  return mark;
}

function blocks(tokens: Token[], options: MarkdownOptions, colors: Palette, nested = false): Content[] {
  const { size, style } = options;
  const layout = layouts[style];
  const compact = style === 'compact';
  const editorial = style === 'editorial';
  const content: Content[] = [];
  for (const item of tokens) {
    const t = item as MarkedToken;
    switch (t.type) {
      case 'space':
      case 'checkbox':
      case 'def': break;
      case 'heading': {
        const title = t.depth === 1;
        const heading: ContentText = {
          text: inline(t.tokens, colors), bold: true,
          fontSize: size * [1, layout.title, layout.section, 1.2, 1.1, 1, 1][t.depth],
          alignment: editorial && title ? 'center' : 'left',
          color: colors.accent, margin: [0, content.length ? layout.gap + 2 : 0, 0, layout.gap * 0.75],
          headlineLevel: t.depth,
        };
        if (compact && t.depth === 2) heading.characterSpacing = 0.5;
        if (editorial && t.depth === 2) heading.italics = true;
        content.push(heading);
        break;
      }
      case 'list': {
        const rows: Content[] = [];
        let items: Content[] = [];
        const flush = (end: number) => {
          if (!items.length) return;
          const start = (t.start || 1) + end - items.length;
          rows.push(t.ordered
            ? { ol: items, markerColor: colors.accent, start,
                type: editorial ? 'lower-roman' : 'decimal',
                separator: compact ? ')' : '.' }
            : { ul: items, markerColor: colors.accent, type: editorial ? 'circle' : 'disc' });
          items = [];
        };
        t.items.forEach((entry, index) => {
          const body = blocks(entry.tokens, options, colors, true);
          if (compact && !entry.task && !t.ordered) {
            rows.push({ columns: [{ width: size, text: '–', color: colors.accent }, { stack: body }] });
            return;
          }
          if (!entry.task) {
            items.push({ stack: body });
            return;
          }
          flush(index);
          // Draw the marker independently of font coverage. A fixed first column
          // keeps wrapped text and nested lists aligned under the label.
          const box = size * (compact ? 0.74 : editorial ? 0.95 : 0.82);
          const mark = checkbox(style, !!entry.checked, box, colors);
          rows.push({
            columns: [{ ...mark, width: box, margin: [0, size * 0.18, 0, 0] }, { stack: body }],
            columnGap: size * 0.6, margin: [1, 0, 0, 1],
            unbreakable: body.length === 1 && entry.text.length < 240,
          });
        });
        flush(t.items.length);
        content.push({ stack: rows, margin: [0, 0, 0, layout.gap / 2] });
        break;
      }
      case 'blockquote': {
        const alert = /^\[!(NOTE|INFO|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/i.exec(t.text);
        const body = blocks(alert ? marked.lexer(t.text.slice(alert[0].length)) : t.tokens, options, colors, true);
        const label = alert?.[1].toUpperCase();
        if (editorial) {
          content.push({
            columns: [
              { text: label || '“', color: colors.accent, width: label ? 'auto' : 24, fontSize: label ? size * 0.85 : size * 3, bold: true, lineHeight: 0.8 },
              { stack: body, italics: true, fontSize: size * 1.08 },
            ], columnGap: 8, margin: [16, 4, 16, layout.gap],
          });
        } else {
          if (label) body.unshift({ text: label, color: colors.accent, bold: true, fontSize: size * 0.85 });
          content.push({
            table: { widths: ['*'], body: [[{ stack: body, margin: compact ? [4, 2, 4, 0] : [9, 5, 5, 3],
              italics: !compact, fillColor: compact ? colors.code : undefined }]] },
            layout: { hLineWidth: () => 0, vLineWidth: i => !compact && i === 0 ? 3 : 0, vLineColor: () => colors.accent },
            margin: [0, 0, 0, layout.gap],
          });
        }
        break;
      }
      case 'code': {
        const codeText = t.text.replace(/\t/g, '    ');
        content.push({
          table: { widths: ['*'], body: [[{
            text: highlightedRuns(codeText, t.lang?.trim().split(/\s+/)[0], options.dark), preserveLeadingSpaces: true, wordBreak: 'break-all',
            fontSize: size * 0.9, fillColor: editorial ? undefined : colors.code,
            margin: compact ? 4 : 9,
          }]] }, layout: {
            hLineWidth: () => editorial ? 0.7 : 0, hLineColor: () => colors.rule,
            vLineWidth: () => 0, vLineColor: () => colors.accent,
          }, margin: [0, 0, 0, layout.gap],
        });
        break;
      }
      case 'hr':
        if (editorial) {
          content.push({ text: '•    •    •', alignment: 'center', color: colors.accent, margin: [0, 2, 0, 6] });
          break;
        }
        content.push({
          table: { widths: ['*'], body: [[{ text: '' }]] },
          layout: { hLineWidth: i => i === 0 ? 1 : 0, hLineColor: () => colors.rule, vLineWidth: () => 0 },
          margin: [0, layout.gap / 2, 0, layout.gap],
        });
        break;
      case 'table': {
        content.push({
          table: {
            headerRows: 1, widths: t.header.map(() => '*'),
            body: [t.header, ...t.rows].map((row, rowIndex) => row.map(cell => ({
              text: inline(cell.tokens, colors), bold: cell.header, alignment: cell.align || 'left',
              color: cell.header ? colors.accent : colors.text,
              fillColor: cell.header ? (editorial || compact ? undefined : colors.panel)
                : compact && rowIndex % 2 === 0 ? colors.code : undefined,
              margin: [2, layout.cell, 2, layout.cell],
            }))),
          },
          fontSize: size * 0.9,
          layout: {
            hLineWidth: i => {
              if (editorial) return i === 1 || i === t.rows.length + 1 ? 1 : 0;
              if (compact) return i === 1 ? 0.7 : 0;
              return 0.6;
            },
            hLineColor: i => i === 1 ? colors.accent : colors.rule,
            vLineWidth: () => 0, vLineColor: () => colors.rule,
          },
          margin: [0, 2, 0, layout.gap],
        });
        break;
      }
      default:
        content.push({
          text: inline((t.type === 'paragraph' || t.type === 'text') && t.tokens ? t.tokens : [t], colors),
          margin: [0, 0, 0, nested ? layout.gap * 0.4 : layout.gap],
        });
    }
  }
  return content;
}

// pdfmake can reject asynchronously after getBlob returns.
self.addEventListener('unhandledrejection', () => self.postMessage(null));

self.onmessage = ({ data }: MessageEvent<MarkdownOptions>) => {
  const colors = documentPalette(data);
  const { margin, leading } = layouts[data.style];
  const content = blocks(marked.lexer(data.source), data, colors);
  if (!content.length) throw new Error('No printable content');
  const definition: TDocumentDefinitions = {
    content, pageSize: data.paper, pageMargins: [margin, margin, margin, Math.max(44, margin)],
    background: data.dark ? (_, page) => ({
      canvas: [{ type: 'rect', x: 0, y: 0, w: page.width, h: page.height, color: colors.paper }],
    }) : undefined,
    defaultStyle: { font: data.font, fontSize: data.size, lineHeight: leading, color: colors.text },
    footer: data.numbers ? (page, total) => ({
      text: page + ' / ' + total, alignment: data.style === 'editorial' ? 'center' : 'right', margin: [margin, 10, margin, 0], color: colors.muted, fontSize: 9,
    }) : undefined,
    // A banner's own cells count as following nodes. Reserve room for body text too.
    pageBreakBefore: (node, following) => !!node.headlineLevel &&
      (following.length === 0 || (node.startPosition?.verticalRatio ?? 0) > 0.91),
  };
  const send = (blob: Blob) => self.postMessage(blob);
  if (data.font === 'Roboto') {
    pdfMake.createPdf(definition, undefined, undefined, fonts).getBlob(send);
    return;
  }
  const styles = { normal: 'regular.ttf', bold: 'bold.ttf', italics: 'italic.ttf', bolditalics: 'bold-italic.ttf' };
  const files = fontData[data.font];
  const vfs: Record<string, string> = {};
  for (const key of Object.keys(styles) as (keyof typeof styles)[]) {
    vfs[styles[key]] = files[key].split(',')[1];
  }
  pdfMake.createPdf(definition, undefined, { [data.font]: styles }, vfs).getBlob(send);
};
