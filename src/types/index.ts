export type CurrencyCode = 'GBP' | 'USD' | 'EUR' | 'CAD' | 'AUD';

export interface Tag {
  id: string;
  label: string;
  color: string; // Hex code or Tailwind class
}

// Interface for comments and subtask history notes
export interface Note {
  id: string;
  text: string;
  createdAt: string;
}

// Interface for file uploads
export interface Attachment {
  id: string;
  fileName: string;
  fileUrl: string;
  fileSize: number;
  mimeType: string;
  createdAt: string;
}

export interface Subtask {
  id: string;
  title: string;
  completed: boolean;
  notes?: Note[]; // Added for subtask notes history
  cost?: { estimatedCost: number; actualCost: number };
  time?: { estimatedHours: number; actualHours: number };
}

export interface TaskCost {
  currency: CurrencyCode;
  estimatedCost: number;
  actualCost: number;
}

export interface TaskTime {
  estimatedHours: number;
  actualHours: number;
}

export interface Task {
  id: string;
  columnId: string;
  title: string;
  quantity?: string | null;
  checked?: boolean;
  notes?: string;
  dueDate?: string; // ISO date string
  priority?: 'high' | 'medium' | 'low';
  tags: Tag[];
  color?: string;
  assignee?: {
    id: string;
    name: string;
    avatarUrl?: string;
  };
  subtasks: Subtask[];
  cost?: TaskCost;
  time?: TaskTime;
  comments?: Note[]; // Added for task comments
  attachments?: Attachment[]; // Added for file uploads
}

export interface Column {
  id: string;
  projectId: string;
  title: string;
  color?: string;
  wipLimit?: number; // 0 means no limit
}

export interface Project {
  id: string;
  name: string;
  color: string;
  tags: Tag[];
  category: 'work' | 'home' | 'personal' | 'general';
  boardType?: 'kanban' | 'shopping';
  archived?: boolean;
  ownerId?: string;
}

export interface TrashedItem {
  id: string;
  type: 'task' | 'project';
  originalData: Task | Project;
  shoppingItem?: boolean;
  deletedAt: string;
}

export interface BoardOfflineSettings {
  boardId: string;
  enabled: boolean;
  mode: 'snapshot' | 'always-ready';
  refreshIntervalMinutes: number;
  includeFiles: boolean;
  lastSnapshotAt: string | null;
}

export interface SyncQueueItem {
  id?: number;
  operation: 'create' | 'update' | 'delete';
  entityType: 'project' | 'column' | 'task' | 'attachment' | 'file';
  entityId: string;
  boardId: string;
  data: Record<string, unknown>;
  baseVersion: string | null;
  queuedAt: string;
  status: 'pending' | 'syncing' | 'done' | 'conflict' | 'failed';
  retries: number;
}

export interface FileCacheEntry {
  fileUrl: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  blob: ArrayBuffer;
  cachedAt: string;
}

export interface FieldConflict {
  field: string;
  label: string;
  baseValue: unknown;
  localValue: unknown;
  serverValue: unknown;
  resolution: 'local' | 'server' | null;
}

export interface ConflictVote {
  userId: string;
  username: string;
  choices: Record<string, 'local' | 'server'>; // field -> choice
  votedAt: string;
}

export interface ConflictVoteRecord {
  id: string;
  boardId: string;
  entityType: SyncQueueItem['entityType'];
  entityId: string;
  entityTitle: string;
  initiatorUserId: string;
  initiatorUsername: string;
  fields: FieldConflict[];
  votes: ConflictVote[];
  deadline: string;
  status: 'open' | 'resolved' | 'aborted';
  resolution: Record<string, 'local' | 'server'> | null;
  createdAt: string;
}

export interface SyncConflict {
  queueItemId: number;
  boardId: string;
  entityType: SyncQueueItem['entityType'];
  entityId: string;
  entityTitle: string;
  fields: FieldConflict[];
  createdAt: string;
}

export interface PrefetchResult {
  project: Project;
  columns: Column[];
  tasks: Task[];
  fileCount: number;
  totalFileSize: number;
  files: Array<{ fileUrl: string; fileName: string; mimeType: string; fileSize: number }>;
}