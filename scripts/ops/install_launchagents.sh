#!/bin/zsh
# Convert the crontab pipeline jobs into launchd LaunchAgents.
#
# Why: macOS cron silently skips jobs while the system is asleep. launchd
# fires missed jobs when the system wakes, so a closed laptop or overnight
# sleep doesn't cause days of lost crons.
#
# Each job becomes a .plist in ~/Library/LaunchAgents/com.contentus.<job>.plist.
# Stdout+stderr go to /tmp/contentus_cron.log (same as crontab today).
#
# Usage:
#   bash install_launchagents.sh        # create + load all
#   bash install_launchagents.sh purge  # unload + remove all
set -euo pipefail

ROOT="/Users/diyasaraf/Documents/Claude/Projects/FAQ content pipeline"
PY="/usr/bin/python3"
LOG="/tmp/contentus_cron.log"
AGENTS_DIR="$HOME/Library/LaunchAgents"
PATH_ENV="/Users/diyasaraf/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"

mkdir -p "$AGENTS_DIR"

# Schedule semantics:
#   "H:M"          → daily at hour H minute M
#   "interval:H:M" → every H hours at minute M (StartCalendarInterval array)
#   "interval:3h"  → every 3 hours on the hour (StartCalendarInterval array)
#
# Format per row: <label-suffix>|<schedule>|<args...>
JOBS=(
  "scrape|0:0|--job scrape --limit 50"
  "queries|7:0|--job queries --limit 20"
  "auto-approve|16:0|--job auto_approve"
  "top-up|16:0|--job top_up_approvals"
  "answers|15:0|--job answers --limit 50"
  "blogs|2:0|--job blogs --limit 3"
  "recover|3:0|--job recover_eval_failed"
  "retry-publishes|interval:3h|--job retry_failed_publishes"
  "purge-cache|4:0|--job purge_source_cache"
  "refresh-links|interval:2h:30|--job refresh_cross_links"
)

build_calendar_interval() {
  # Echoes the inner XML for StartCalendarInterval given a schedule spec.
  local spec=$1
  if [[ $spec == interval:*h:* ]]; then
    # interval:H:M  → array of {Hour:H, Minute:M} for each H slot starting 0
    local h_part=${spec#interval:}
    local h=${h_part%%h:*}
    local m=${h_part##*:}
    local entries=""
    local hh=0
    while (( hh < 24 )); do
      entries+="    <dict><key>Hour</key><integer>$hh</integer><key>Minute</key><integer>$m</integer></dict>\n"
      hh=$(( hh + h ))
    done
    echo "  <key>StartCalendarInterval</key>\n  <array>\n$entries  </array>"
  elif [[ $spec == interval:*h ]]; then
    # interval:Hh   → array of {Hour:H} every H hours, minute 0
    local h=${spec#interval:}; h=${h%h}
    local entries=""
    local hh=0
    while (( hh < 24 )); do
      entries+="    <dict><key>Hour</key><integer>$hh</integer><key>Minute</key><integer>0</integer></dict>\n"
      hh=$(( hh + h ))
    done
    echo "  <key>StartCalendarInterval</key>\n  <array>\n$entries  </array>"
  else
    # H:M → daily at H:M
    local h=${spec%%:*}
    local m=${spec##*:}
    echo "  <key>StartCalendarInterval</key>\n  <dict>\n    <key>Hour</key><integer>$h</integer>\n    <key>Minute</key><integer>$m</integer>\n  </dict>"
  fi
}

build_args_xml() {
  # Echoes <array>…</array> for ProgramArguments. Splits the args string by space.
  local args=$1
  printf '  <key>ProgramArguments</key>\n  <array>\n'
  printf '    <string>%s</string>\n' "$PY"
  printf '    <string>-m</string>\n'
  printf '    <string>pipeline.cron</string>\n'
  for tok in ${(s: :)args}; do
    printf '    <string>%s</string>\n' "$tok"
  done
  printf '  </array>\n'
}

action=${1:-install}

if [[ $action == purge ]]; then
  for job in "${JOBS[@]}"; do
    suffix=${job%%|*}
    label="com.contentus.$suffix"
    plist="$AGENTS_DIR/$label.plist"
    if [[ -f $plist ]]; then
      launchctl unload "$plist" 2>/dev/null || true
      rm "$plist"
      echo "  removed $label"
    fi
  done
  echo "Done."
  exit 0
fi

for job in "${JOBS[@]}"; do
  suffix=${job%%|*}
  rest=${job#*|}
  schedule=${rest%%|*}
  args=${rest#*|}
  label="com.contentus.$suffix"
  plist="$AGENTS_DIR/$label.plist"

  cal_xml=$(build_calendar_interval "$schedule")
  args_xml=$(build_args_xml "$args")

  cat > "$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$label</string>
$args_xml
  <key>WorkingDirectory</key>
  <string>$ROOT</string>
  <key>StandardOutPath</key>
  <string>$LOG</string>
  <key>StandardErrorPath</key>
  <string>$LOG</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>$PATH_ENV</string>
  </dict>
$cal_xml
</dict>
</plist>
EOF
  # Reload (unload-if-loaded, load fresh)
  launchctl unload "$plist" 2>/dev/null || true
  launchctl load -w "$plist"
  echo "  loaded $label"
done

echo
echo "Loaded LaunchAgents:"
launchctl list | grep "com.contentus" | head -20
echo
echo "To verify a job runs at next scheduled time, check $LOG"
