<p align="center">
  <img src="../public/assets/icon-512.png" width="128" height="128" alt="OpenSuite logo">
</p>
<h1 align="center">Adding a new tool</h1>
<p align="center">One React page and <strong>one registry entry.</strong></p>

<p align="center">
  <a href="https://os.unbrn.tech/">Live</a> ·
  <a href="https://discord.gg/W8wTjESM3t">Join Discord</a>
</p>

<p align="center">
  <a href="../README.md">OpenSuite</a> ·
  <a href="#tool-page">Tool page</a> ·
  <a href="#registration">Registration</a> ·
  <a href="#integration">Integration</a> ·
  <a href="#checklist">Checklist</a> ·
  <a href="extensions.md">Extensions</a>
</p>

## Tool page

Start with [PDF to Images](../src/pages/PdfToImages.tsx) for a single-file workflow or [Split PDF](../src/pages/SplitPDF.tsx) for page selection and ranges. Create `src/pages/MyTool.tsx` with a named export.

```tsx
import { ToolShell } from '../core/shell/ToolShell';

export function MyTool() {
  return (
    <ToolShell category="pdf">
      <h1>My Tool</h1>
    </ToolShell>
  );
}
```

This starter renders a heading. Build the upload, workspace, and download steps with the shared components below.

| Task | Building block | How to use it |
| :--- | :--- | :--- |
| Apply the category color | [ToolShell](../src/core/shell/ToolShell.tsx) | Match the registry category to set `--category-accent`. |
| Accept uploads | [UploadPage](../src/components/UploadPage.tsx) | Pass the selected files to your tool through `onFiles`. |
| Open a PDF | [useToolFile](../src/core/hooks/useToolFile.ts) | Use `handleFileSelected` for PDF inspection, protected files, and thumbnails. |
| Select pages | [usePageSelection](../src/core/hooks/usePageSelection.ts) | Reuse the range input and selection presets. |
| Display settings | [WorkspaceLayout](../src/core/shell/WorkspaceLayout.tsx) | Share `renderOptionsContent()` between the sidebar and mobile sheet. Supply `mobileOptions` only when the layouts differ. |
| Protect unfinished work | [useLeaveGuard](../src/hooks/useLeaveGuard.ts) | Pair `useLeaveGuard(step === 'workspace', handleReset)` with `ConfirmLeaveModal`. |
| Receive a shared file | [useIncomingFile](../src/hooks/useIncomingFile.ts) | Pass a handler for files arriving from another tool or the system share menu. |
| Download the result | [useToolResult](../src/core/hooks/useToolResult.ts) and [ExportCard](../src/components/ExportCard.tsx) | Manage object URLs and use `downloadObjectUrl()` for downloads. |

Keep processing logic in [src/lib](../src/lib/). For expensive operations, run a Web Worker in `src/workers/MyTool/` using [createWorkerClient](../src/workers/shared/workerProtocol.ts). Report progress and yield between pages or items to keep the interface responsive.

## Registration

In [the tool registry](../src/registry/tools.ts), add `WandSparkles` to the Lucide imports and declare the page alongside the other lazy imports.

```ts
const MyToolPage = lazy(() =>
  import('../pages/MyTool').then(module => ({ default: module.MyTool }))
);
```

Add this entry to the `builtins` array. Choose a unique ID and route, and use a [registered category](../src/registry/categories.ts).

```ts
{
  id: 'my-tool',
  name: 'My Tool',
  category: 'pdf',
  description: 'Describe what the tool does in one sentence.',
  route: '/pdf/my-tool',
  icon: WandSparkles,
  component: MyToolPage,
},
```

The registry supplies the route, home card, search results, category counts, and badge color. You can leave `App.tsx` and `Home.tsx` unchanged.

## Integration

- **Workspace headers** — Pass `icon` and `accentColor` to the [sidebar and mobile headers](../src/components/WorkspaceHeader.tsx). See [PDF to Images](../src/pages/PdfToImages.tsx) for an example.
- **Continue with this file** — If the tool produces a PDF, update `PdfToolId`, `TOOL_META`, and `NEXT_TOOLS_BY_TOOL` in [toolChains.ts](../src/lib/toolChains.ts). Pass the result of `buildPdfChainActions` to `ExportCard` through `chainActions`.
- **Receive a PDF** — Add the tool ID to the relevant source tools in `NEXT_TOOLS_BY_TOOL`. In a single-file tool, call `useIncomingFile(handleFileSelected)` so shared files follow the same path as manual uploads. For multiple files, pass a second handler for the array.
- **Document the tool** — Add a row to the [README toolbox](../README.md#toolbox) with the same name and icon as the registry. Reuse an existing [icon](icons/) when possible.

## Checklist

- [ ] Find the tool through search and its category filter.
- [ ] Check the icon and accent on desktop and mobile.
- [ ] For protected PDFs, verify the handoff to `/pdf/unlock-pdf`.
- [ ] Test upload, settings, export, download, and reset.
- [ ] Open a result from another tool and confirm it loads once without a manual upload.
- [ ] Confirm that long tasks show progress and the interface stays responsive.
- [ ] Verify that reset and unmount release result URLs.
- [ ] Run `npm run build`. TypeScript checks for unused local variables, imports, and parameters.
