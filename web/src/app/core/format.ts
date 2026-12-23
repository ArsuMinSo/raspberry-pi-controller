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

/** How far the Pi's own clock (`pi_time`, "HH:MM:SS") was from the server's clock at the
 * moment of the last health check (`last_seen`), in seconds — wrapped to ±12h so a reading
 * near midnight doesn't look like a ~24h drift. Assumes both clocks are the same timezone
 * (true for a single-site LAN kiosk fleet); null if either reading is missing/unparseable. */
export function clockDriftSeconds(piTime: string | null | undefined, lastSeen: string | null | undefined): number | null {
  if (!piTime || !lastSeen) {
    return null;
  }
  const [h, m, s] = piTime.split(':').map(Number);
  if ([h, m, s].some((n) => isNaN(n))) {
    return null;
  }
  const seen = new Date(lastSeen);
  if (isNaN(seen.getTime())) {
    return null;
  }
  const piSecondsOfDay = h * 3600 + m * 60 + s;
  const serverSecondsOfDay = seen.getHours() * 3600 + seen.getMinutes() * 60 + seen.getSeconds();
  const diff = piSecondsOfDay - serverSecondsOfDay;
  return (((diff + 43200) % 86400 + 86400) % 86400) - 43200;
}

/** The Pi's own clock as of its last health check (`pi_time`, "HH:MM:SS") — a real reading
 * from the Pi itself, not extrapolated, so it's exactly as fresh as the last check. */
export function actualTime(piTime: string | null | undefined): string {
  return piTime ?? '—';
}
