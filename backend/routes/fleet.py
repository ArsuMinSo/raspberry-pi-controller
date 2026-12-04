"""Fleet actions (reboot, diagnostics) and the fleet summary."""
from datetime import datetime, timedelta, timezone
from statistics import median

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import case, func
from sqlalchemy.orm import Session

from backend.auth import Actor, require_role
from backend.config import get_settings
from backend.database import get_db
from backend.models import ActionLog, HealthSample, Pi
from backend.schemas import (
    ActionQueued, FleetHistoryPoint, FleetHistoryResponse, FleetPiValue, FleetSummary, MetricStats, PiSelection,
)
from backend.services import diagnostics
from backend.services.actions import start_ssh_action
from backend.utils.helpers import HISTORY_BUCKET_SECONDS, HISTORY_RANGE_SECONDS, bucket_expr, metric_stats

router = APIRouter()

TOP_N = 5


def _known_positions(db: Session, positions: list[str]) -> list[str]:
    """The requested positions, all known — else 422 (same rule as the other action endpoints)."""
    found = {p for (p,) in db.query(Pi.position).filter(Pi.position.in_(positions)).all()}
    missing = [pos for pos in positions if pos not in found]
    if missing:
        raise HTTPException(status_code=422, detail=f"Unknown positions: {missing}")
    return [pos for pos in dict.fromkeys(positions)]  # keep order, drop duplicates


@router.post("/pi/reboot", response_model=ActionQueued)
def reboot(body: PiSelection, actor: Actor = Depends(require_role("operator")), db: Session = Depends(get_db)):
    """Schedules a reboot a few seconds out, so the SSH command returns before the Pi goes down."""
    positions = _known_positions(db, body.pis)
    action_id = start_ssh_action(db, "reboot", positions, get_settings().pi_commands.reboot, actor,
                                 explain=diagnostics.reboot_error)
    return ActionQueued(action_id=action_id)


@router.post("/diagnostics", response_model=ActionQueued)
def run_diagnostics(body: PiSelection, actor: Actor = Depends(require_role("operator")),
                    db: Session = Depends(get_db)):
    """Throttling/undervoltage flags + root disk usage per Pi (results in action_results.details)."""
    positions = _known_positions(db, body.pis)
    cmds = get_settings().pi_commands
    command = diagnostics.build_command(cmds.throttled, cmds.disk)
    action_id = start_ssh_action(db, "diagnostics", positions, command, actor, parse=diagnostics.parse_output)
    return ActionQueued(action_id=action_id)


@router.get("/fleet/summary", response_model=FleetSummary, dependencies=[Depends(require_role("viewer"))])
def fleet_summary(stale_hours: int = Query(24, ge=1, le=24 * 365), db: Session = Depends(get_db)):
    """Database only (no SSH): counts, stale Pis and the top Pis by temperature / CPU / memory."""
    counts = dict(db.query(Pi.status, func.count()).group_by(Pi.status).all())

    # Compare in the database (now() - interval) — last_seen is written in the DB session's time zone
    cutoff = func.now() - timedelta(hours=stale_hours)
    stale = [p for (p,) in db.query(Pi.position).filter(Pi.last_seen < cutoff).order_by(Pi.position).all()]
    never = [p for (p,) in db.query(Pi.position).filter(Pi.last_seen.is_(None)).order_by(Pi.position).all()]

    def top(column) -> list[FleetPiValue]:
        rows = (
            db.query(Pi.position, Pi.hostname, column)
            .filter(column.isnot(None))
            .order_by(column.desc())
            .limit(TOP_N)
            .all()
        )
        return [FleetPiValue(position=p, hostname=h, value=v) for p, h, v in rows]

    last_health = db.query(func.max(ActionLog.timestamp)).filter(ActionLog.action == "health").scalar()
    return FleetSummary(
        total=sum(counts.values()),
        reachable=counts.get("reachable", 0),
        unreachable=counts.get("unreachable", 0),
        stale_hours=stale_hours,
        stale=stale,
        never_seen=never,
        hottest=top(Pi.temp_c),
        busiest_cpu=top(Pi.cpu_1m),
        highest_mem=top(Pi.mem_percent),
        last_health_check_at=last_health,
    )


@router.get("/fleet/history", response_model=FleetHistoryResponse, dependencies=[Depends(require_role("viewer"))])
def fleet_history(range: str = Query("24h", pattern="^(24h|7d|30d)$"), db: Session = Depends(get_db)):
    """Bucketed avg CPU/RAM/temp + online count from health_samples, for the dashboard graphs."""
    since = datetime.now(timezone.utc) - timedelta(seconds=HISTORY_RANGE_SECONDS[range])
    bucket_s = HISTORY_BUCKET_SECONDS[range]
    bucket = bucket_expr(HealthSample.timestamp, bucket_s)

    # Distinct Pi count, not row count — a bucket can hold several health checks for the
    # same Pi (manual re-runs stacking on the daily cron), which would otherwise inflate
    # "online" with every extra check instead of reflecting how many Pis actually answered.
    online_pi = case((HealthSample.cpu_1m.isnot(None), HealthSample.pi_rid))
    med_cpu = func.percentile_cont(0.5).within_group(HealthSample.cpu_1m.asc())
    med_mem = func.percentile_cont(0.5).within_group(HealthSample.mem_percent.asc())
    med_temp = func.percentile_cont(0.5).within_group(HealthSample.temp_c.asc())
    rows = (
        db.query(
            bucket.label("bucket"),
            func.avg(HealthSample.cpu_1m), func.min(HealthSample.cpu_1m), func.max(HealthSample.cpu_1m), med_cpu,
            func.avg(HealthSample.mem_percent), func.min(HealthSample.mem_percent), func.max(HealthSample.mem_percent), med_mem,
            func.avg(HealthSample.temp_c), func.min(HealthSample.temp_c), func.max(HealthSample.temp_c), med_temp,
            func.count(func.distinct(online_pi)),
            func.count(func.distinct(HealthSample.pi_rid)),
        )
        .filter(HealthSample.timestamp >= since)
        .group_by("bucket")
        .order_by("bucket")
        .all()
    )
    points = [
        FleetHistoryPoint(
            timestamp=ts,
            avg_cpu_1m=avg_cpu, min_cpu_1m=min_cpu, max_cpu_1m=max_cpu, med_cpu_1m=med_cpu_v,
            avg_mem_percent=avg_mem, min_mem_percent=min_mem, max_mem_percent=max_mem, med_mem_percent=med_mem_v,
            avg_temp_c=avg_temp, min_temp_c=min_temp, max_temp_c=max_temp, med_temp_c=med_temp_v,
            online=online, total=total,
        )
        for ts, avg_cpu, min_cpu, max_cpu, med_cpu_v, avg_mem, min_mem, max_mem, med_mem_v,
            avg_temp, min_temp, max_temp, med_temp_v, online, total in rows
    ]

    # Stat tiles (min/max/avg/median): computed over the raw samples in range, not the
    # buckets above, so they reflect real extremes instead of averaged-away spikes.
    stats_base = db.query(HealthSample).filter(HealthSample.timestamp >= since)
    cpu_stats = MetricStats(**metric_stats(stats_base, HealthSample.cpu_1m))
    mem_stats = MetricStats(**metric_stats(stats_base, HealthSample.mem_percent))
    temp_stats = MetricStats(**metric_stats(stats_base, HealthSample.temp_c))
    online_counts = [p.online for p in points]
    online_stats = MetricStats(
        min=min(online_counts) if online_counts else None,
        max=max(online_counts) if online_counts else None,
        avg=(sum(online_counts) / len(online_counts)) if online_counts else None,
        median=median(online_counts) if online_counts else None,
    )

    return FleetHistoryResponse(range=range, points=points, cpu=cpu_stats, mem=mem_stats, temp=temp_stats, online=online_stats)
