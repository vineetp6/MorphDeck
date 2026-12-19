import type { ConvertOptions, Format, JobStatus } from '../shared/types.js';
import { detectFormat, targetsFor } from '../shared/formats.js';

export interface QueueItem {
  localId: string;
  file: File;
  from?: Format;
  to?: Format;
  options: ConvertOptions;
  status: JobStatus;
  progress: number;
  error?: string;
  serverId?: string;
  notices: string[];
  savedPath?: string; // desktop only
}

export type QueueState = readonly QueueItem[];

export type QueueAction =
  | { type: 'addFiles'; files: readonly File[]; ids?: readonly string[] }
  | { type: 'setTarget'; localId: string; to: Format }
  | { type: 'setTargetForAll'; to: Format }
  | {
      type: 'jobUpdate';
      localId: string;
      patch: Partial<Pick<QueueItem, 'status' | 'progress' | 'error' | 'serverId' | 'notices' | 'savedPath'>>;
    }
  | { type: 'remove'; localId: string };

export const initialState: QueueState = [];

let counter = 0;
function newId(): string {
  counter += 1;
  return `item-${Date.now().toString(36)}-${counter}`;
}

function extensionOf(name: string): string {
  const base = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i) : '';
}

/** Build one queue item for a file (Requirements 2.2, 2.3, 2.4). */
export function makeItem(file: File, localId: string = newId()): QueueItem {
  const base = { localId, file, options: {}, progress: 0, notices: [] as string[] };
  const from = detectFormat(file.name, file.type);
  if (!from) {
    const ext = extensionOf(file.name);
    return { ...base, status: 'error', error: `Unsupported format: ${ext || file.name}` };
  }
  return { ...base, from, to: targetsFor(from)[0], status: 'pending' };
}

export function queueReducer(state: QueueState, action: QueueAction): QueueState {
  switch (action.type) {
    case 'addFiles':
      return [...state, ...action.files.map((f, i) => makeItem(f, action.ids?.[i]))];
    case 'setTarget':
      return state.map((it) =>
        it.localId === action.localId && it.from && targetsFor(it.from).includes(action.to)
          ? { ...it, to: action.to }
          : it,
      );
    case 'setTargetForAll':
      return state.map((it) =>
        it.from && targetsFor(it.from).includes(action.to) ? { ...it, to: action.to } : it,
      );
    case 'jobUpdate':
      return state.map((it) => (it.localId === action.localId ? { ...it, ...action.patch } : it));
    case 'remove':
      return state.filter((it) => it.localId !== action.localId);
  }
}
