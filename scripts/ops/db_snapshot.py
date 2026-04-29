"""Auto-snapshot helper for bulk-update scripts.

Any script that runs UPDATE/DELETE against data/bpc_pipeline.db MUST call
snapshot_db() as its first DB action. Keeps last N days of backups, prunes
older ones so disk usage doesn't drift.

Usage:
    from db_snapshot import snapshot_db
    backup_path = snapshot_db()  # before any UPDATE
    # ... bulk updates ...

Triggered automatically by relink_citations.py and any new retroactive-fix
scripts. Do NOT run bulk writes without this.
"""
from __future__ import annotations

import shutil
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent.parent.parent / "data" / "bpc_pipeline.db"
BACKUP_DIR = Path(__file__).resolve().parent.parent.parent / "data" / "_backups"
DEFAULT_RETENTION_DAYS = 7


def snapshot_db(
    db_path: Path = DB_PATH,
    retention_days: int = DEFAULT_RETENTION_DAYS,
    tag: str = "",
) -> Path:
    """Copy the SQLite DB to data/_backups/<name>_<ts>[_tag].db.
    Returns the backup path. Also prunes backups older than retention_days.
    """
    db_path = Path(db_path)
    if not db_path.exists():
        raise FileNotFoundError(f"DB not found: {db_path}")

    BACKUP_DIR.mkdir(parents=True, exist_ok=True)

    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    suffix = f"_{tag}" if tag else ""
    dest = BACKUP_DIR / f"{db_path.stem}_{ts}{suffix}{db_path.suffix}"

    # SQLite .backup via file copy is fine if no concurrent writer. We flush
    # WAL first by connecting read-only to force checkpoint.
    try:
        import sqlite3
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        conn.close()
    except Exception:
        pass  # best-effort checkpoint

    shutil.copy2(db_path, dest)

    _prune_old_backups(retention_days)

    size_mb = dest.stat().st_size / (1024 * 1024)
    print(f"[snapshot] {dest.name}  ({size_mb:.1f} MB)")
    return dest


def _prune_old_backups(retention_days: int) -> None:
    if retention_days <= 0:
        return
    cutoff = time.time() - retention_days * 86400
    for f in BACKUP_DIR.glob("*.db"):
        try:
            if f.stat().st_mtime < cutoff:
                f.unlink()
                print(f"[snapshot] pruned old backup: {f.name}")
        except FileNotFoundError:
            continue


def list_backups() -> list[Path]:
    if not BACKUP_DIR.exists():
        return []
    return sorted(BACKUP_DIR.glob("*.db"), key=lambda p: p.stat().st_mtime, reverse=True)


def latest_backup() -> Path | None:
    backups = list_backups()
    return backups[0] if backups else None


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description="Snapshot or list DB backups.")
    sub = ap.add_subparsers(dest="cmd")
    sub.add_parser("snapshot", help="create a new snapshot")
    sub.add_parser("list", help="list existing snapshots newest-first")
    args = ap.parse_args()

    if args.cmd == "list" or args.cmd is None:
        backups = list_backups()
        if not backups:
            print("(no backups)")
            sys.exit(0)
        for b in backups:
            mtime = datetime.fromtimestamp(b.stat().st_mtime)
            size_mb = b.stat().st_size / (1024 * 1024)
            print(f"  {b.name:<45} {size_mb:>6.1f} MB   {mtime:%Y-%m-%d %H:%M}")
    elif args.cmd == "snapshot":
        p = snapshot_db(tag="manual")
        print(f"OK → {p}")
