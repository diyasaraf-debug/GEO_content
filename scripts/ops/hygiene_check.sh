#!/bin/zsh
# Hygiene check — assert every critical service + scheduler is healthy.
# Run this:
#   - after any service restart
#   - after editing .env
#   - before bulk operations (publish, regen)
#   - in CI / pre-deploy if/when one exists
#
# Exits 0 only if EVERY check passes. Exits non-zero with a list of what's
# wrong, so it's safe to chain in a script:
#   bash hygiene_check.sh && python3 -m pipeline.cron --job publish ...
# Note: `set -e` is intentionally OFF — each check must run regardless of
# others (a failed curl shouldn't abort the script before later checks).

ROOT="/Users/diyasaraf/Documents/Claude/Projects/FAQ content pipeline"
fail=0
pass() { print -P "%F{green}✓%f $1"; }
warn() { print -P "%F{yellow}!%f $1"; fail=$((fail+1)); }

print -P "%F{cyan}=== Service health ===%f"

# 1. FAQ Python API
api=$(curl -s --max-time 3 http://localhost:8000/api/health 2>/dev/null) || true
if echo "$api" | grep -qE '"status"[[:space:]]*:[[:space:]]*"ok"'; then
  pass "FAQ API (:8000) /api/health = ok"
else
  warn "FAQ API (:8000) /api/health failing or unreachable: ${api:-no response}"
fi

# 2. WebOps Node backend
ops=$(curl -s --max-time 3 http://localhost:3000/api/health 2>/dev/null) || true
if echo "$ops" | grep -qE '"status"[[:space:]]*:[[:space:]]*"ok"'; then
  pass "WebOps (:3000) /api/health = ok"
else
  warn "WebOps (:3000) /api/health failing or unreachable: ${ops:-no response}"
fi

# 3. UI dev server (FAQ pipeline UI on :5175)
if curl -s --max-time 2 -o /dev/null -w '%{http_code}' http://localhost:5175/ | grep -q 200; then
  pass "FAQ pipeline UI (:5175) reachable"
else
  warn "FAQ pipeline UI (:5175) not reachable — run: cd UI && npm run dev -- --port 5175"
fi

print -P "\n%F{cyan}=== Scheduler health ===%f"

# 4. LaunchAgents loaded (10 expected)
loaded=$(launchctl list 2>/dev/null | grep -c "com.contentus")
if [[ $loaded -eq 10 ]]; then
  pass "LaunchAgents loaded: $loaded/10"
else
  warn "LaunchAgents loaded: $loaded/10 — run: zsh scripts/ops/install_launchagents.sh"
fi

# 5. crontab should be EMPTY (we migrated to launchd; double-firing causes dupes)
if [[ -z "$(crontab -l 2>/dev/null)" ]]; then
  pass "crontab is empty (no double-fire risk)"
else
  warn "crontab has entries — these will fire alongside launchd: crontab -r"
fi

# 6. WebOps blog-refresh — schedule is enabled
br=$(curl -s --max-time 3 http://localhost:3000/api/blogs/status 2>/dev/null) || true
if echo "$br" | grep -qE '"enabled"[[:space:]]*:[[:space:]]*true'; then
  pass "blog-refresh scheduler enabled"
else
  warn "blog-refresh scheduler is disabled: $(echo "$br" | head -c 200)"
fi

print -P "\n%F{cyan}=== DB hygiene ===%f"

# 7. answers approved+unpublished should be ~0 in steady state
unpub=$(/usr/bin/python3 -c "
import sqlite3
con = sqlite3.connect('$ROOT/data/bpc_pipeline.db')
print(con.execute(\"SELECT count(*) FROM answers WHERE review_status='approved' AND (published_url IS NULL OR published_url='')\").fetchone()[0])
" 2>/dev/null)
if [[ ${unpub:-0} -lt 50 ]]; then
  pass "approved+unpublished answers: $unpub (under 50, healthy backlog)"
else
  warn "approved+unpublished answers: $unpub (high — publish job may be stuck)"
fi

# 8. recent eval_failed blogs
ef=$(/usr/bin/python3 -c "
import sqlite3
con = sqlite3.connect('$ROOT/data/bpc_pipeline.db')
print(con.execute(\"SELECT count(*) FROM blog_posts WHERE status='eval_failed'\").fetchone()[0])
" 2>/dev/null)
if [[ ${ef:-0} -lt 20 ]]; then
  pass "eval_failed blogs: $ef"
else
  warn "eval_failed blogs: $ef (high — blog quality may have regressed)"
fi

print
if [[ $fail -eq 0 ]]; then
  print -P "%F{green}HYGIENE OK — all checks passed%f"
  exit 0
else
  print -P "%F{red}$fail check(s) failed%f"
  exit 1
fi
