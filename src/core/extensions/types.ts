import type { ComponentType, PropsWithChildren } from 'react';
import type { CategoryDefinition } from '../../registry/categories';
import type { ToolDefinition } from '../../registry/tools';

/** Build-time contributions. Providers run inside the router and settings context. */
export interface OpenSuiteExtension {
  id: string;
  categories?: CategoryDefinition[];
  tools?: ToolDefinition[];
  Provider?: ComponentType<PropsWithChildren>;
  HomeAction?: ComponentType;
  SettingsSection?: ComponentType;
  pdfChains?: Record<string, string[]>;
}
