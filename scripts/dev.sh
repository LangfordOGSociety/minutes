#!/usr/bin/env bash
# Local dev server: `npm run dev` builds and starts it in the background, `npm run dev:stop` stops it.
#
#   npm run dev          # build, start on http://127.0.0.1:8080 against ./data, wait until it answers
#   npm run dev:stop     # SIGTERM (running captures stitch first), wait for it to exit
#   npm run dev:status   # running or not
#   npm run dev:logs     # follow data/server.log
#
# Plain http on localhost, so COOKIE_SECURE=0; smaller copies off. Overrides: CAPTURE_OUT (data folder),
# CAPTURE_PORT, CAPTURE_HOST, RENDITIONS, and any other env the server reads. Make an account with
# `CAPTURE_OUT=./data node dist/index.js user add --admin you@example.com`; fill it with
# `node scripts/seed-dev.mjs`.
set -euo pipefail
cd "$(dirname "$0")/.."

OUT="${CAPTURE_OUT:-data}"
HOST="${CAPTURE_HOST:-127.0.0.1}"
PORT="${CAPTURE_PORT:-8080}"
PIDFILE="$OUT/dev.pid"
LOG="$OUT/server.log"
URL="http://$HOST:$PORT/"

running() { [[ -f "$PIDFILE" ]] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; }

start() {
  if running; then echo "already running (pid $(cat "$PIDFILE")) on $URL"; return 0; fi
  rm -f "$PIDFILE"
  if curl -s -o /dev/null --max-time 2 "$URL"; then echo "something else is answering on $URL; stop it or set CAPTURE_PORT" >&2; exit 1; fi
  npm run --silent build
  mkdir -p "$OUT"
  COOKIE_SECURE="${COOKIE_SECURE:-0}" RENDITIONS="${RENDITIONS:-off}" \
    nohup node dist/index.js serve --host "$HOST" --port "$PORT" --out "$OUT" >>"$LOG" 2>&1 </dev/null &
  echo $! >"$PIDFILE"
  for _ in $(seq 1 60); do
    if curl -s -o /dev/null --max-time 2 "$URL"; then echo "running (pid $(cat "$PIDFILE")) on $URL, admin at ${URL}admin, log $LOG"; return 0; fi
    if ! running; then echo "the server exited; last lines of $LOG:" >&2; tail -20 "$LOG" >&2; rm -f "$PIDFILE"; exit 1; fi
    sleep 0.5
  done
  echo "started (pid $(cat "$PIDFILE")) but $URL isn't answering yet; see $LOG" >&2
}

stop() {
  if ! running; then echo "not running"; rm -f "$PIDFILE"; return 0; fi
  local pid; pid="$(cat "$PIDFILE")"
  kill -TERM "$pid"
  # Captures in progress close their part and stitch before the server exits.
  for _ in $(seq 1 240); do
    if ! kill -0 "$pid" 2>/dev/null; then rm -f "$PIDFILE"; echo "stopped"; return 0; fi
    sleep 0.5
  done
  echo "pid $pid still running after 2 min (stitching?); left alone, see $LOG" >&2
  exit 1
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  status) if running; then echo "running (pid $(cat "$PIDFILE")) on $URL"; else echo "not running"; fi ;;
  logs) exec tail -f "$LOG" ;;
  *) echo "usage: scripts/dev.sh start|stop|status|logs" >&2; exit 2 ;;
esac
