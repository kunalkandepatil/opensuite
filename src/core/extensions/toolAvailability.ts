import { createContext } from 'react';

export const DisabledTools = createContext<ReadonlyMap<string, string>>(new Map());
