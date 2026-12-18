<p align="center">
  <img src="../public/assets/icon-512.png" width="128" height="128" alt="OpenSuite logo">
</p>
<h1 align="center">Build-time extensions</h1>
<p align="center">Customize a downstream build of <strong>OpenSuite.</strong></p>

<p align="center">
  <a href="https://os.unbrn.tech/">Live</a> ·
  <a href="https://discord.gg/W8wTjESM3t">Join Discord</a>
</p>

<p align="center">
  <a href="../README.md">OpenSuite</a> ·
  <a href="#setup">Setup</a> ·
  <a href="#extension-api">Extension API</a> ·
  <a href="#example">Example</a> ·
  <a href="#checklist">Checklist</a> ·
  <a href="adding-a-tool.md">Adding a tool</a>
</p>

## Setup

OpenSuite ships with an [empty extension list](../src/core/extensions/installed.ts). Use an extension when a feature belongs in a separate build. For a tool included in the public catalog, follow [Adding a new tool](adding-a-tool.md).

1. Keep your extension source in the downstream project, outside the OpenSuite checkout.
2. Configure Vite in that project to resolve both `./core/extensions/installed` and `../core/extensions/installed` to the same replacement module. The app and registries import it from different directories.
3. Export a named `extensions` array typed with [OpenSuiteExtension](../src/core/extensions/types.ts). Use `import type` for registry types to avoid circular initialization.

> [!IMPORTANT]
> Browser bundles expose client-side extension code. Keep secrets and privileged operations on the server.

## Extension API

Each extension requires a unique `id`. The remaining fields are optional.

| Field | Purpose |
| :--- | :--- |
| `categories` | Register new [categories](../src/registry/categories.ts) with a unique ID, label, and accent color. |
| `tools` | Add [tool definitions](../src/registry/tools.ts) with unique IDs and absolute routes. Register any new categories first. |
| `Provider` | Wrap the app inside the router and settings context. |
| `HomeAction` | Render an action on the home page. |
| `SettingsSection` | Add a section to Settings. |
| `pdfChains` | Add destinations under **Continue with this file**. Map each source tool ID to an array of registered target tool IDs. |

The [home page](../src/pages/Home.tsx) uses `acceptsSharedPdf` to decide which tools to offer when someone shares a PDF from their device. PDF-category tools and **PDF to Images** appear by default. Set `acceptsSharedPdf` to `true` or `false` on a tool to override that default.

For either entry point, use [useIncomingFile](../src/hooks/useIncomingFile.ts) in the destination page to open the file. See the [handoff instructions](adding-a-tool.md#integration).

## Example

This extension adds a category to a downstream build. The example assumes `@opensuite` resolves to the public project's `src` directory.

```ts
import type { OpenSuiteExtension } from '@opensuite/core/extensions/types';

export const extensions: OpenSuiteExtension[] = [
  {
    id: 'studio-tools',
    categories: [
      { id: 'studio', label: 'Studio', color: '#248675' },
    ],
  },
];
```

To populate the category, add a `tools` array to the same extension and set each tool's `category` to `'studio'`. The [tool registration example](adding-a-tool.md#registration) shows the required fields.

## Checklist

- [ ] Build the public checkout with its default empty extension list.
- [ ] Build the downstream project with the replacement module enabled.
- [ ] Check the new tools in search and open their routes directly.
- [ ] Test any added home actions, settings sections, or PDF handoffs.
