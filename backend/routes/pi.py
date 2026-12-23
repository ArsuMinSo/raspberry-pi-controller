import os
import socket
from datetime import datetime, timedelta, timezone

import paramiko
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from backend.auth import Actor, record_event, require_role
from backend.config import effective_ssh_settings
from backend.database import get_db
from backend.models import HealthSample, Pi
from backend.schemas import (
    BulkPiCreateItemResult, BulkPiCreateRequest, BulkPiCreateResponse,
    DeployKeyRequest, DeployKeyResponse, DeployKeyResult,
    MetricStats, PiCreateRequest, PiDetail, PiHistoryPoint, PiHistoryResponse, PiSummary, PiUpdateRequest,
)
from backend.utils.helpers import HISTORY_BUCKET_SECONDS, HISTORY_RANGE_SECONDS, bucket_expr, metric_stats, paginate, validate_position

router = APIRouter()


def _pi_to_summary(pi: Pi) -> PiSummary:
    return PiSummary(
        mac=pi.mac,
        hostname=pi.hostname,
        position=pi.position,
        ip=str(pi.current_ip) if pi.current_ip else None,
        pi_version=pi.pi_version,
        status=pi.status,
        last_seen=pi.last_seen,
        tags=pi.tags or [],
        cpu_1m=pi.cpu_1m,
        cpu_5m=pi.cpu_5m,
        cpu_15m=pi.cpu_15m,
        mem_percent=pi.mem_percent,
        temp_c=pi.temp_c,
        uptime_s=pi.uptime_s,
        pi_time=pi.pi_time,
    )


def _pi_to_detail(pi: Pi) -> PiDetail:
    return PiDetail(
        mac=pi.mac,
        hostname=pi.hostname,
        position=pi.position,
        ip=str(pi.current_ip) if pi.current_ip else None,
        status=pi.status,
        last_seen=pi.last_seen,
        tags=pi.tags or [],
        serial=pi.serial,
        pi_version=pi.pi_version,
        created_at=pi.created_at,
        updated_at=pi.updated_at,
    )


@router.get("/list", response_model=list[PiSummary], dependencies=[Depends(require_role("viewer"))])
def list_pis(
    status: str | None = Query(None),
    tags: list[str] | None = Query(None),
    version: int | None = Query(None),
    page: int = Query(1, ge=1),
    limit: int = Query(50, ge=1, le=500),
    db: Session = Depends(get_db),
):
    q = db.query(Pi)
    if status:
        q = q.filter(Pi.status == status)
    if tags:
        q = q.filter(Pi.tags.contains(tags))
    if version:
        q = q.filter(Pi.pi_version == version)
    q = q.order_by(Pi.position)
    rows = paginate(q, page, limit).all()
    return [_pi_to_summary(p) for p in rows]


@router.get("/{position}/status", response_model=PiDetail, dependencies=[Depends(require_role("viewer"))])
def get_pi_status(position: str, db: Session = Depends(get_db)):
    try:
        pos = validate_position(position)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    pi = db.query(Pi).filter(Pi.position == pos).first()
    if not pi:
        raise HTTPException(status_code=404, detail=f"Pi at position {position} not found")
    return _pi_to_detail(pi)


@router.get("/{position}/history", response_model=PiHistoryResponse, dependencies=[Depends(require_role("viewer"))])
def pi_history(position: str, range: str = Query("24h", pattern="^(24h|7d|30d)$"), db: Session = Depends(get_db)):
    try:
        pos = validate_position(position)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    pi = db.query(Pi).filter(Pi.position == pos).first()
    if not pi:
        raise HTTPException(status_code=404, detail=f"Pi at position {position} not found")

    since = datetime.now(timezone.utc) - timedelta(seconds=HISTORY_RANGE_SECONDS[range])
    base = db.query(HealthSample).filter(HealthSample.pi_rid == pi.rid, HealthSample.timestamp >= since)

    bucket_s = HISTORY_BUCKET_SECONDS[range]
    bucket = bucket_expr(HealthSample.timestamp, bucket_s)
    med_cpu = func.percentile_cont(0.5).within_group(HealthSample.cpu_1m.asc())
    med_mem = func.percentile_cont(0.5).within_group(HealthSample.mem_percent.asc())
    med_temp = func.percentile_cont(0.5).within_group(HealthSample.temp_c.asc())
    rows = (
        base.with_entities(
            bucket.label("bucket"),
            func.avg(HealthSample.cpu_1m), func.min(HealthSample.cpu_1m), func.max(HealthSample.cpu_1m), med_cpu,
            func.avg(HealthSample.mem_percent), func.min(HealthSample.mem_percent), func.max(HealthSample.mem_percent), med_mem,
            func.avg(HealthSample.temp_c), func.min(HealthSample.temp_c), func.max(HealthSample.temp_c), med_temp,
            func.avg(HealthSample.uptime_s),
        )
        .group_by("bucket")
        .order_by("bucket")
        .all()
    )
    points = [
        PiHistoryPoint(
            timestamp=ts,
            avg_cpu_1m=avg_cpu, min_cpu_1m=min_cpu, max_cpu_1m=max_cpu, med_cpu_1m=med_cpu_v,
            avg_mem_percent=avg_mem, min_mem_percent=min_mem, max_mem_percent=max_mem, med_mem_percent=med_mem_v,
            avg_temp_c=avg_temp, min_temp_c=min_temp, max_temp_c=max_temp, med_temp_c=med_temp_v,
            avg_uptime_s=avg_uptime,
        )
        for ts, avg_cpu, min_cpu, max_cpu, med_cpu_v, avg_mem, min_mem, max_mem, med_mem_v,
            avg_temp, min_temp, max_temp, med_temp_v, avg_uptime in rows
    ]

    cpu_stats = MetricStats(**metric_stats(base, HealthSample.cpu_1m))
    mem_stats = MetricStats(**metric_stats(base, HealthSample.mem_percent))
    temp_stats = MetricStats(**metric_stats(base, HealthSample.temp_c))
    return PiHistoryResponse(range=range, points=points, cpu=cpu_stats, mem=mem_stats, temp=temp_stats)


@router.post("", response_model=PiDetail, status_code=201)
def create_pi(body: PiCreateRequest, actor: Actor = Depends(require_role("admin")), db: Session = Depends(get_db)):
    mac = body.mac.lower()
    if db.query(Pi).filter(Pi.position == body.position).first():
        raise HTTPException(status_code=409, detail=f"Position {body.position} already exists")
    if db.query(Pi).filter(Pi.mac == mac).first():
        raise HTTPException(status_code=409, detail=f"MAC {mac} already registered")
    pi = Pi(
        position=body.position,
        mac=mac,
        hostname=body.hostname,
        current_ip=body.ip,
        pi_version=body.pi_version,
        tags=body.tags,
        status=body.status,
    )
    db.add(pi)
    db.commit()
    db.refresh(pi)
    record_event(db, actor, "pi_created", target=pi.position, details={"mac": mac, "ip": body.ip})
    return _pi_to_detail(pi)


@router.patch("/{position}", response_model=PiDetail)
def update_pi(position: str, body: PiUpdateRequest, actor: Actor = Depends(require_role("admin")), db: Session = Depends(get_db)):
    try:
        pos = validate_position(position)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    pi = db.query(Pi).filter(Pi.position == pos).first()
    if not pi:
        raise HTTPException(status_code=404, detail=f"Pi at position {position} not found")
    if body.position is not None and body.position != pos:
        if db.query(Pi).filter(Pi.position == body.position).first():
            raise HTTPException(status_code=409, detail=f"Position {body.position} already exists")
        pi.position = body.position
    if body.mac is not None:
        new_mac = body.mac.lower()
        if new_mac != pi.mac and db.query(Pi).filter(Pi.mac == new_mac).first():
            raise HTTPException(status_code=409, detail=f"MAC {new_mac} already registered")
        pi.mac = new_mac
    if body.hostname is not None:
        pi.hostname = body.hostname
    if body.ip is not None:
        pi.current_ip = body.ip
    if body.pi_version is not None:
        pi.pi_version = body.pi_version
    if body.tags is not None:
        pi.tags = body.tags
    if body.status is not None:
        pi.status = body.status
    db.commit()
    db.refresh(pi)
    record_event(db, actor, "pi_updated", target=pos, details=body.model_dump(exclude_none=True))
    return _pi_to_detail(pi)


@router.post("/bulk", response_model=BulkPiCreateResponse, status_code=200)
def bulk_create_pis(body: BulkPiCreateRequest, actor: Actor = Depends(require_role("admin")), db: Session = Depends(get_db)):
    results: list[BulkPiCreateItemResult] = []
    created = 0
    skipped = 0

    for item in body.pis:
        # Position conflict
        if db.query(Pi).filter(Pi.position == item.position).first():
            results.append(BulkPiCreateItemResult(
                position=item.position, created=False, skipped=True,
                reason=f"position {item.position} already exists",
            ))
            skipped += 1
            continue

        # MAC conflict
        mac = item.mac.lower()
        existing_mac = db.query(Pi).filter(Pi.mac == mac).first()
        if existing_mac:
            results.append(BulkPiCreateItemResult(
                position=item.position, created=False, skipped=True,
                reason=f"MAC {mac} already registered at {existing_mac.position}",
            ))
            skipped += 1
            continue

        pi = Pi(
            position=item.position,
            mac=mac,
            hostname=item.hostname,
            current_ip=item.ip,
            pi_version=item.pi_version,
            tags=item.tags,
            status=item.status,
        )
        db.add(pi)
        db.flush()
        results.append(BulkPiCreateItemResult(
            position=item.position, created=True, skipped=False, reason=None,
        ))
        created += 1

    db.commit()
    record_event(db, actor, "pi_bulk_created", details={
        "created": [r.position for r in results if r.created], "skipped": skipped,
    })
    return BulkPiCreateResponse(results=results, created=created, skipped=skipped)


@router.post("/deploy-key", response_model=DeployKeyResponse)
def deploy_key(body: DeployKeyRequest, actor: Actor = Depends(require_role("admin")), db: Session = Depends(get_db)):
    ssh = effective_ssh_settings()
    pub_key_path = ssh.private_key_path + ".pub"
    if not os.path.exists(pub_key_path):
        raise HTTPException(status_code=400, detail=f"Public key not found: {pub_key_path}")
    pub_key = open(pub_key_path).read().strip()

    # Shell command equivalent to ssh-copy-id
    install_cmd = (
        "mkdir -p ~/.ssh && chmod 700 ~/.ssh && "
        f"grep -qF '{pub_key}' ~/.ssh/authorized_keys 2>/dev/null || "
        f"echo '{pub_key}' >> ~/.ssh/authorized_keys && "
        "chmod 600 ~/.ssh/authorized_keys"
    )

    pis = db.query(Pi).filter(Pi.position.in_(body.pis)).all()
    found = {p.position for p in pis}
    missing = [pos for pos in body.pis if pos not in found]
    if missing:
        raise HTTPException(status_code=422, detail=f"Unknown positions: {missing}")

    results: list[DeployKeyResult] = []
    for pi in pis:
        ip = str(pi.current_ip) if pi.current_ip else None
        if not ip:
            results.append(DeployKeyResult(
                position=pi.position, ip=None, success=False, error="no IP recorded"
            ))
            continue

        client = paramiko.SSHClient()
        client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
        try:
            client.connect(
                ip,
                username=ssh.username,
                password=body.password,
                timeout=ssh.timeout_s,
                banner_timeout=ssh.timeout_s,
                auth_timeout=ssh.timeout_s,
                look_for_keys=False,
                allow_agent=False,
            )
            _, stdout_fh, stderr_fh = client.exec_command(install_cmd, timeout=15)
            stdout_fh.channel.recv_exit_status()
            stderr = stderr_fh.read().decode(errors="replace").strip()
            results.append(DeployKeyResult(
                position=pi.position, ip=ip, success=True,
                error=stderr if stderr else None,
            ))
        except paramiko.AuthenticationException:
            results.append(DeployKeyResult(
                position=pi.position, ip=ip, success=False, error="Authentication failed — wrong password?"
            ))
        except (paramiko.SSHException, OSError, socket.timeout) as e:
            results.append(DeployKeyResult(
                position=pi.position, ip=ip, success=False, error=str(e)
            ))
        finally:
            client.close()

    succeeded = sum(1 for r in results if r.success)
    record_event(db, actor, "deploy_key", details={  # never the password
        "succeeded": [r.position for r in results if r.success],
        "failed": [r.position for r in results if not r.success],
    })
    return DeployKeyResponse(results=results, succeeded=succeeded, failed=len(results) - succeeded)


@router.delete("/{position}", status_code=204)
def delete_pi(position: str, actor: Actor = Depends(require_role("admin")), db: Session = Depends(get_db)):
    try:
        pos = validate_position(position)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    pi = db.query(Pi).filter(Pi.position == pos).first()
    if not pi:
        raise HTTPException(status_code=404, detail=f"Pi at position {position} not found")
    details = {"mac": pi.mac, "ip": str(pi.current_ip) if pi.current_ip else None, "hostname": pi.hostname}
    db.delete(pi)
    db.commit()
    record_event(db, actor, "pi_deleted", target=pos, details=details)
