import { extensions } from '../core/extensions/installed';
import { CATEGORY_THEMES } from '../lib/colorThemes';

/**
 * Canonical tool categories. Home filters, catalog badges and the
 * `--category-accent` CSS variable all derive from these definitions.
 */
export type ToolCategoryId = 'pdf' | 'convert' | (string & {});

export interface CategoryDefinition {
  id: ToolCategoryId;
  label: string;
  color: string;
}

export const CATEGORY_DEFINITIONS: Record<ToolCategoryId, CategoryDefinition> = {
  pdf: { id: 'pdf', label: 'PDF', color: CATEGORY_THEMES.PDF },
  convert: { id: 'convert', label: 'Convert', color: CATEGORY_THEMES.Convert },
};

for (const category of extensions.flatMap(ext => ext.categories ?? [])) {
  if (!category.id || category.id === 'ALL' || category.id in CATEGORY_DEFINITIONS) {
    throw new Error('Invalid or duplicate category: ' + category.id);
  }
  CATEGORY_DEFINITIONS[category.id] = category;
}

export const CATEGORY_LIST: CategoryDefinition[] = Object.values(CATEGORY_DEFINITIONS);

export function getCategoryDefinition(id: ToolCategoryId): CategoryDefinition {
  return CATEGORY_DEFINITIONS[id];
}
