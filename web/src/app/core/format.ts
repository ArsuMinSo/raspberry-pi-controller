/** Ionic colour for a Pi status or an action status. */
export function statusColor(status: string | null | undefined): string {
  switch (status) {
    case 'reachable':
    case 'success':
      return 'success';
    case 'partial_fail':
    case 'running':
    case 'queued':
      return 'warning';
    case 'unreachable':
    case 'fail':
    case 'interrupted':
      return 'danger';
    default:
      return 'medium';
  }
}

export function pct(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : `${value.toFixed(0)} %`;
}

export function temp(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : `${value.toFixed(1)} °C`;
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) {
    return '—';
  }
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/** Number from an untyped JSON details object (health results). */
export function num(details: Record<string, unknown> | null | undefined, key: string): number | null {
  const v = details?.[key];
  return typeof v === 'number' ? v : null;
}

export function uptime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) {
    return '—';
  }
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** The Pi's own clock, ticking live from its last health check (`pi_time`, "HH:MM:SS")
 * plus elapsed time since that check (`last_seen`) — not just a stale once-a-day reading. */
export function actualTime(piTime: string | null | undefined, lastSeen: string | null | undefined, nowMs: number): string {
  if (!piTime || !lastSeen) {
    return '—';
  }
  const seenMs = new Date(lastSeen).getTime();
  if (isNaN(seenMs)) {
    return '—';
  }
  const [h, m, s] = piTime.split(':').map(Number);
  if ([h, m, s].some((n) => isNaN(n))) {
    return piTime;
  }
  const atCheckMs = (h * 3600 + m * 60 + s) * 1000;
  const elapsedMs = Math.max(0, nowMs - seenMs);
  const totalS = Math.floor((atCheckMs + elapsedMs) / 1000) % 86400;
  const hh = Math.floor(totalS / 3600);
  const mm = Math.floor((totalS % 3600) / 60);
  const ss = totalS % 60;
  return [hh, mm, ss].map((n) => n.toString().padStart(2, '0')).join(':');
}
