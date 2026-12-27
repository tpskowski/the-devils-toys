/** Metadata shared with Management. No host paths, credentials or file lists. */
export type BackupProfile = "full" | "differential" | "compact" | "database";
export type BackupReason = "manual" | "room" | "scheduled" | "upgrade" | "system" | "import";
export interface BackupSchedule {
  id: string;
  profile: BackupProfile | "test";
  days: number[];
  time: string;
  keepDays: number;
  logs: boolean;
}

export interface BackupSettings {
  enabled: boolean;
  beforeUpgrade: boolean;
  beforeSystem: boolean;
  keepUpgrades: number;
  keepSystems: number;
  monthly: number;
  jobs: BackupSchedule[];
}

export interface BackupSystem {
  id: string;
  name: string;
  version: string | null;
  retired: boolean;
  hash: string;
  source?: { repository: string; ref: string; revision: string };
}
export interface BackupRoom {
  id: number;
  name: string;
  system: string;
}
export interface BackupSummary {
  /** Present in the dashboard. True for verified points from the running installation. */
  local?: boolean;
  id: string;
  created: string;
  profile: BackupProfile;
  reason: BackupReason;
  label: string;
  room?: BackupRoom;
  base?: string;
  size: number;
  encrypted: boolean;
  verified?: string;
  status: "complete" | "partial" | "invalid";
  problem?: string;
  mirrored?: boolean;
  protected: boolean;
  expires?: string;
  missing?: boolean;
}
export interface BackupPreview {
  id: string;
  digest: string;
  status: BackupSummary["status"];
  problem?: string;
  build: string;
  version: string;
  runtime?: { node: string; sqlite: string };
  schema: string;
  rooms: BackupRoom[];
  systems: BackupSystem[];
  counts: { accounts: number; characters: number; messages: number; uploads: number; includedUploads: number };
  logs: boolean;
  bytes: number;
  warnings: string[];
  room?: BackupRoom;
}
export interface RestoreRequest {
  id: string;
  digest: string;
  roomId?: number;
}
export interface BackupReport {
  at: string;
  action: string;
  ok: boolean;
  message: string;
}
export interface BackupDashboard {
  settings: BackupSettings;
  entries: BackupSummary[];
  history: BackupReport[];
  upcoming: { id: string; at: string; retry?: boolean }[];
  pending?: RestoreRequest & { until: string };
  build: string;
  encrypted: boolean;
  external: boolean;
  mirror: boolean;
  running?: string;
  sizes: { database: number; systems: number; uploads: number; logs: number; available: number };
}
