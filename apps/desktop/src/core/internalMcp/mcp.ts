export interface InternalMcp {
  name: string;
  actions: InternalMcpAction[];
  init: () => void;
}

export interface InternalMcpAction {
  name: string;
  run: () => void;
}

export const mcps = [];
