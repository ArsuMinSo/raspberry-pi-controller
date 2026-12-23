-- ─── 019: persist the Pi's reported wall-clock time-of-day from the last health check ───

ALTER TABLE raspberries ADD COLUMN IF NOT EXISTS pi_time VARCHAR(8);
