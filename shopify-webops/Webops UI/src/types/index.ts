export type NavItem = 'operate' | 'review' | 'catalog' | 'blogs' | 'config';

export interface Operation {
  id: string;
  name: string;
  desc: string;
  scope: string;
  count: number;
  countLabel: string;
  status: 'issues' | 'ready' | 'none';
  lastRun?: string;
  pinned?: boolean;
}

export interface OperationCategory {
  id: string;
  label: string;
  icon: React.ElementType;
  operations: Operation[];
}

export interface FieldChange {
  field: string;
  from: string | null;
  to: string;
  confidence: number;
  queueId?: string;
  rationale?: string;
}

export interface ReviewProduct {
  id: string;
  name: string;
  type: string;
  changes: FieldChange[];
  avgConfidence: number;
  operationType: string;
}

export interface MetafieldDef {
  key: string;
  namespace: string;
  valueType: string;
  fillMethod: 'AI' | 'OCR' | 'Manual';
  frontendVisible: boolean;
  usedIn: string[];
  stability: 'one-time' | 'periodic';
}
