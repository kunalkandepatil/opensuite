import React from 'react';
import { getCategoryDefinition, type ToolCategoryId } from '../../registry/categories';

interface ToolShellProps {
  /** Tool category whose colour drives `--category-accent` for CSS-keyed accents. */
  category?: ToolCategoryId;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

/**
 * Root element for a tool page. Sets the `--category-accent` CSS variable
 * from the tool's category so class-based accents (selected cards, badges,
 * headings) follow the category theme without per-page wiring.
 */
export const ToolShell: React.FC<ToolShellProps> = ({ category, style, children }) => {
  return (
    <div
      style={{
        width: '100%',
        minHeight: '100vh',
        ...(category
          ? { ['--category-accent' as string]: getCategoryDefinition(category).color }
          : {}),
        ...style,
      }}
    >
      {children}
    </div>
  );
};
