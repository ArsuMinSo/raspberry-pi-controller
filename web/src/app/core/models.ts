// Shapes returned by the backend (/api/v1). Mirrors backend/schemas.py.

export type Role = 'viewer' | 'operator' | 'admin';

export interface User {
  id: number;
  username: string;
  role: Role;
  is_active: boolean;
  must_change_password: boolean;
  created_at: string;
  last_login_at: string | null;
}

export interface LoginResponse {
  token: string;
  expires_at: string;
  user: User;
}

export interface Me {
  username: string;
  role: Role;
  user: User | null;
}

export interface SessionInfo {
  id: number;
  created_at: string;
  last_used_at: string;
  expires_at: string;
  ip: string | null;
  user_agent: string | null;
  current: boolean;
}

export interface PiSummary {
  mac: string;
  hostname: string | null;
  position: string;
  ip: string | null;
  pi_version: number | null;
  status: string;
  last_seen: string | null;
  tags: string[];
  cpu_1m: number | null;
  cpu_5m: number | null;
  cpu_15m: number | null;
  mem_percent: number | null;
  temp_c: number | null;
  uptime_s: number | null;
  pi_time: string | null;
}

export interface PiDetail {
  mac: string;
  hostname: string | null;
  position: string;
  ip: string | null;
  status: string;
  last_seen: string | null;
  tags: string[];
  serial: string | null;
  pi_version: number | null;
  created_at: string;
  updated_at: string;
}

export interface ActionQueued {
  action_id: number;
  status: string;
}

export interface ActionResult {
  position: string;
  exit_code: number | null;
  stdout: string | null;
  stderr: string | null;
  error: string | null;
  details: Record<string, unknown> | null;
  duration_ms: number | null;
  finished_at: string;
}

export interface DiscoveredPi {
  ip: string;
  mac: string | null;
  hostname: string | null;
  pi_version: number | null;
}

export interface DiscoveryScanResult {
  action_id: number;
  status: string;
  discovered: DiscoveredPi[];
  added: number;
  updated: number;
  started_at: string | null;
  completed_at: string | null;
}

export interface ActionProgress {
  action_id: number;
  action: string;
  status: string;
  finished: boolean;
  user: string;
  command: string | null;
  pis_selected: string[];
  total: number;
  done: number;
  results: ActionResult[];
  error: string | null;
  started_at: string;
  duration_ms: number | null;
}

export interface LogEntry {
  id: number;
  timestamp: string;
  user: string;
  pis_selected: string[];
  action: string;
  command: string | null;
  exit_code: number | null;
  status: string;
  stdout: string | null;
  stderr: string | null;
  duration_ms: number | null;
}

export interface AuditEvent {
  id: number;
  ts: string;
  username: string;
  event: string;
  target: string | null;
  details: Record<string, unknown> | null;
  ip: string | null;
}

export type HistoryRange = '24h' | '7d' | '30d';

export interface MetricStats {
  min: number | null;
  max: number | null;
  avg: number | null;
  median: number | null;
}

export interface FleetHistoryPoint {
  timestamp: string;
  avg_cpu_1m: number | null;
  min_cpu_1m: number | null;
  max_cpu_1m: number | null;
  med_cpu_1m: number | null;
  avg_mem_percent: number | null;
  min_mem_percent: number | null;
  max_mem_percent: number | null;
  med_mem_percent: number | null;
  avg_temp_c: number | null;
  min_temp_c: number | null;
  max_temp_c: number | null;
  med_temp_c: number | null;
  online: number;
  total: number;
}

export interface FleetHistoryResponse {
  range: HistoryRange;
  points: FleetHistoryPoint[];
  cpu: MetricStats;
  mem: MetricStats;
  temp: MetricStats;
  online: MetricStats;
}

export interface PiHistoryPoint {
  timestamp: string;
  avg_cpu_1m: number | null;
  min_cpu_1m: number | null;
  max_cpu_1m: number | null;
  med_cpu_1m: number | null;
  avg_mem_percent: number | null;
  min_mem_percent: number | null;
  max_mem_percent: number | null;
  med_mem_percent: number | null;
  avg_temp_c: number | null;
  min_temp_c: number | null;
  max_temp_c: number | null;
  med_temp_c: number | null;
  avg_uptime_s: number | null;
}

export interface PiHistoryResponse {
  range: HistoryRange;
  points: PiHistoryPoint[];
  cpu: MetricStats;
  mem: MetricStats;
  temp: MetricStats;
}

// ── Fleet ────────────────────────────────────────────────────────────────────

export interface FleetPiValue {
  position: string;
  hostname: string | null;
  value: number;
}

export interface FleetSummary {
  total: number;
  reachable: number;
  unreachable: number;
  stale_hours: number;
  stale: string[];
  never_seen: string[];
  hottest: FleetPiValue[];
  busiest_cpu: FleetPiValue[];
  highest_mem: FleetPiValue[];
  last_health_check_at: string | null;
}

// ── Settings ─────────────────────────────────────────────────────────────────

export interface SSHSettings {
  key_path: string;
  username: string;
  timeout_s: number;
  retry_count: number;
  retry_delay_s: number;
  parallel_limit: number;
}

export interface NetworkSettings {
  subnet: string;
  probe_ssh: boolean;
  probe_timeout_s: number;
  probe_username: string;
  probe_backup_username: string;
  probe_auth: 'key' | 'password';
  probe_deploy_key: boolean;
}

export interface RetentionSettings {
  enabled: boolean;
  health_samples_days: number;
  wifi_scans_days: number;
  ble_scans_days: number;
}

export interface Settings {
  ssh: SSHSettings;
  network: NetworkSettings;
  retention: RetentionSettings;
}

export interface SSHTestResult {
  ip: string;
  success: boolean;
  settings_used: SSHSettings;
  error: string | null;
  error_type: string | null;
  stdout: string | null;
}

// ── Scheduled Tasks ─────────────────────────────────────────────────────────

export type TaskType = 'command' | 'health' | 'discovery';

export interface ScheduledTask {
  id: number;
  name: string;
  cron: string;
  task_type: TaskType;
  command: string | null;
  pis: string[];
  enabled: boolean;
  last_run: string | null;
  last_status: string | null;
  last_action_id: number | null;
  created_at: string;
  created_by: string | null;
  last_edited_by: string | null;
}

export interface ScheduledTaskCreate {
  name: string;
  cron: string;
  task_type: TaskType;
  command?: string | null;
  pis?: string[];
  enabled?: boolean;
}

export interface ScheduledTaskUpdate {
  name?: string;
  cron?: string;
  task_type?: TaskType;
  command?: string | null;
  pis?: string[];
  enabled?: boolean;
}

// ── Floor Map ────────────────────────────────────────────────────────────────

export interface AccessPointOut {
  bssid: string;
  ssid: string | null;
  ssids: string[];
  group_name: string | null;
  x: number | null;
  y: number | null;
  pinned: boolean;
  updated_at: string;
}

export interface FloorMapPiNode {
  position: string;
  mac: string;
  ip: string | null;
  x: number | null;
  y: number | null;
  pinned: boolean;
  last_scan_at: string | null;
}

export interface FloorMapEdge {
  position: string;
  bssid: string;
  rssi: number;
}

export interface PiBleEdge {
  position_a: string;
  position_b: string;
  rssi: number;
}

export interface FloorMapResponse {
  access_points: AccessPointOut[];
  pis: FloorMapPiNode[];
  edges: FloorMapEdge[];
  pi_ble_edges: PiBleEdge[];
  /** Shared across every user, not a per-browser preference — see backend FloorMapSettings. */
  plan_visible: boolean;
}

export interface BleDeviceSeen {
  device_mac: string;
  device_name: string | null;
  rssi: number | null;
  timestamp: string;
}
