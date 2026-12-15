#!/bin/sh
# Use Docker and the Supabase CLI on the machine that runs the smoke test.
set -eu
umask 077
repo=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
lab=$(mktemp -d "${TMPDIR:-/tmp}/kaizen-doc.XXXXXX")
mkdir -p "$lab/supabase/migrations"
cp "$repo"/supabase/migrations/*.sql "$lab/supabase/migrations/"
cat >"$lab/supabase/config.toml" <<CONFIG
project_id = "$(basename "$lab" | tr '[:upper:]' '[:lower:]' | tr . -)"
[api]
port = 55435
[db]
port = 55436
shadow_port = 55437
[studio]
enabled = false
[inbucket]
enabled = false
[analytics]
enabled = false
[edge_runtime]
enabled = false
[auth]
site_url = "http://127.0.0.1:4177"
[auth.email]
enable_confirmations = false
CONFIG
(cd "$lab" && supabase start --exclude studio,postgres-meta,mailpit,edge-runtime,logflare,vector,imgproxy,supavisor >/dev/null)
printf '%s\n' "$lab"
