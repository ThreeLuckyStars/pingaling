#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-only
# Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
# pingaling ⚡ by ThreeLuckyStars.com
# Tests for the Pingaling helper (pingaling-helper and install.sh). Runs on a
# Mac with its own bash 3.2 and /usr/bin/jq, or on Linux: stand-ins for
# headscale, curl, tailscale, systemctl, docker, nsenter, id, uname, dpkg, df,
# apt-get, dnf, apk, pacman, openssl and wg (test/stubs) come first on PATH, so nothing
# reaches the network or the system. Every path the helper writes or removes
# moves into a temporary folder through its test-only overrides
# (PINGALING_HELPER_ETC, _STATE, _BIN, _LOCK, _UNITS, _CRON; install.sh's
# PINGALING_HELPER_ROOT), and the system files its health part reads into a
# made-up one (PINGALING_HELPER_SYS), so it is safe even as root on a server
# where the helper is installed.
#   bash helper/test/run.sh
# Exit 0 when every check passes.
set -u

HERE=$(cd "$(dirname "$0")" && pwd)
HDIR=$(cd "$HERE/.." && pwd)
HELPER=$HDIR/pingaling-helper
INSTALL=$HDIR/install.sh
FIX=$HERE/fixtures
STUBS=$HERE/stubs
SALT=0123456789abcdef0123456789abcdef
TOKEN=5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed
HID=0123abcd4567ef89
WATCHER=https://pingaling.example.workers.dev
# The script's own version (HV; the tests expect 1.3.0), and the next patch after it (NV), for a newer helper.
HV=$(sed -n 's/^HELPER_VERSION="\(.*\)"$/\1/p' "$HELPER")
NV=$(printf '%s' "$HV" | awk -F. '{ printf "%d.%d.%d", $1, $2, $3 + 1 }')
# The same, as regular expressions (dots escaped).
HVE=$(printf '%s' "$HV" | sed 's/\./\\./g') NVE=$(printf '%s' "$NV" | sed 's/\./\\./g')
ROOTTMP=$(mktemp -d "${TMPDIR:-/tmp}/pingaling-helper-test.XXXXXX"); KEEP=${KEEP:-}
[ -n "$KEEP" ] && echo "keeping $ROOTTMP" || trap 'rm -rf "$ROOTTMP"' EXIT
# jq: the first on the caller's PATH runs the helper too, so a jq 1.6 put first on PATH (Debian 12 and Ubuntu 22.04
# ship 1.6) tests everything with it: PATH=/path/to/jq-1.6-folder:$PATH bash helper/test/run.sh. On a Mac, /usr/bin's.
mkdir -p "$ROOTTMP/jq" && ln -s "$(command -v jq)" "$ROOTTMP/jq/jq"
TPATH="$STUBS:$ROOTTMP/jq:/usr/bin:/bin:/usr/sbin:/sbin"

pass=0 fail=0
ok() { pass=$((pass + 1)); printf '  ok    %s\n' "$1"; }
bad() {
  fail=$((fail + 1)); printf '  FAIL  %s\n' "$1"
  if [ -n "${2:-}" ]; then printf '        %s\n' "$2" | head -c 600; echo; fi
}
section() { printf '\n%s\n' "$1"; }
check() { local name=$1; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; if [ -n "${DEBUG:-}" ]; then { echo "--- out"; cat "$T/out"; echo "--- err"; cat "$T/err"; } 2>/dev/null | head -30 | sed "s/^/        /"; fi; fi; }
# jqt <name> <file> <filter> [jq args…]: passes when the filter is true.
jqt() {
  local name=$1 file=$2 filter=$3; shift 3
  if jq -e "$@" "$filter" "$file" >/dev/null 2>&1; then ok "$name"
  else bad "$name" "got: $(jq -c "$@" "$filter" "$file" 2>&1 | head -c 400)$(jq -r 'objects | select(.detail) | "; detail: \(.detail)"' "$file" 2>/dev/null | head -c 300)"; fi
}
sha() { shasum -a 256 | cut -c1-64; }
# The watcher's digest16, worked out here independently of the script.
dg() { printf '%s|%s' "$SALT" "$1" | shasum -a 256 | cut -c1-16; }
# GNU stat first: on Linux, stat -f is the file system's and prints a page.
mode() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"; }

# A fresh helper install in its own folder: config, token, state, a copy of
# the script, and the watcher's usual answer.
T=''
new_env() {
  T=$(mktemp -d "$ROOTTMP/t.XXXXXX")
  ETC=$T/etc/pingaling-helper STATE=$T/state/pingaling-helper
  mkdir -p "$ETC" "$STATE" "$T/log" "$T/tmp" "$T/bin" "$T/run" "$T/units" "$T/cron.d"
  new_sys
  cp "$HELPER" "$T/bin/pingaling-helper"
  chmod 755 "$T/bin/pingaling-helper"
  {
    echo "WATCHER='$WATCHER'"
    echo "NAME='homelab'"
    echo "EPSALT='$SALT'"
    echo "METRICS='${1:-0.0.0.0:9090}'"
    echo "LISTEN='127.0.0.1:8080'"
    echo "KIND='${2:-deb}'"
    echo "CONTAINER='${3:-}'"
  } > "$ETC/config"
  printf '%s\n' "$TOKEN" > "$ETC/token"
  # Smart One-tap (1.3): the helper's own id, as install.sh makes it.
  printf '%s\n' "$HID" > "$ETC/id"
  answer "$HV"
}
# The made-up system the health part reads (PINGALING_HELPER_SYS): booted
# 12 days ago, 3.8 GB of memory with 2.1 free, systemd, a .deb system (apt).
BOOT=$(( $(date +%s) - 12 * 86400 ))
new_sys() {
  SYSD=$T/sys
  mkdir -p "$SYSD/proc" "$SYSD/run/systemd/system" "$SYSD/var/lib/dpkg"
  printf 'cpu  1 2 3 4\nbtime %s\nprocesses 99\n' "$BOOT" > "$SYSD/proc/stat"
  printf 'MemTotal:        3891200 kB\nMemFree:          401200 kB\nMemAvailable:    2150400 kB\n' > "$SYSD/proc/meminfo"
  : > "$SYSD/var/lib/dpkg/status"
  # headscale's own files, where a .deb puts them.
  mkdir -p "$SYSD/etc/headscale" "$SYSD/var/lib/headscale"
  printf 'server_url: https://hs.example.net\nlisten_addr: 127.0.0.1:8080\ndatabase:\n  type: sqlite\n  sqlite:\n    path: /var/lib/headscale/db.sqlite\n' > "$SYSD/etc/headscale/config.yaml"
  printf 'SQLite format 3 (a made-up database)\n' > "$SYSD/var/lib/headscale/db.sqlite"
  printf 'privkey:made-up-noise\n' > "$SYSD/var/lib/headscale/noise_private.key"
  printf 'privkey:made-up-derp\n' > "$SYSD/var/lib/headscale/derp_server_private.key"
}
# answer <the watcher's helper version> [its sha256]: the report's answer,
# with the newest headscale the watcher knows.
answer() {
  printf '{"ok":true,"stored":true,"latest":{"headscale":"0.29.6"},"helper":{"version":"%s","sha256":"%s"}}' "$1" "${2:-$(sha < "$HELPER")}" > "$T/resp.json"
}
# headscale's made-up releases on "GitHub" (curl stub): a package, a program
# and checksums.txt for each version.
RELS=$ROOTTMP/releases
for v in 0.29.5 0.29.6 0.30.0; do
  mkdir -p "$RELS/$v"
  printf 'headscale-deb %s\n' "$v" > "$RELS/$v/headscale_${v}_linux_amd64.deb"
  # (1.3.16) Its configtest / check config: logged with the HEADSCALE_ overrides; STUB_CONFIGTEST_FAIL: its error line.
  printf '#!/bin/sh\n# headscale-binary %s\ncase "$1 $2" in "policy check") printf "%%s\\n" "$*" >> "$STUB_DIR/configtest.argv"; if [ -f "$STUB_POLCHECK_FAIL" ]; then cat "$STUB_POLCHECK_FAIL" >&2; exit 1; fi; exit 0 ;; esac\ncase "$1" in configtest | check) printf "%%s\\n" "$*" >> "$STUB_DIR/configtest.argv"; env | grep "^HEADSCALE_" | sort >> "$STUB_DIR/configtest.env"\n  if [ -f "$STUB_CONFIGTEST_FAIL" ]; then cat "$STUB_CONFIGTEST_FAIL" >&2; exit 1; fi\n  if [ -n "$STUB_CONFIGTEST_FAIL" ]; then printf "%%s\\n" "$STUB_CONFIGTEST_FAIL" >&2; exit 1; fi ;; esac\necho v%s\n' "$v" "$v" > "$RELS/$v/headscale_${v}_linux_amd64"
  (cd "$RELS/$v" && for f in headscale_*; do printf '%s  %s\n' "$(sha < "$f")" "$f"; done > checksums.txt)
done
# A UTC stamp for epoch seconds, as the helper names its backups.
stamp_at() { date -u -d "@$1" +%Y%m%dT%H%M%SZ 2>/dev/null || date -u -r "$1" +%Y%m%dT%H%M%SZ; }
NAV='Settings › headscale'
STOP_LINE="pingaling helper: the watcher has answered 404 for a day (removed, or this helper was replaced). Stopped; run sudo pingaling-helper uninstall to remove it."
# seed_last <jq filter>: last.json as a past run left it ($now is now).
seed_last() { jq -n --argjson now "$(date +%s)" "$1" > "$STATE/last.json"; }

# run_helper <args…>: stdout in $T/out, stderr in $T/err, exit code in RC.
# LIST / STORE pick the fixtures ("fail" for no answer); EXTRA adds VAR=value
# words; INPUT is what is typed (a file; none by default).
RC=0
run_helper() {
  # shellcheck disable=SC2086
  env -i HOME="$HOME" PATH="$TPATH" TMPDIR="$T/tmp" LC_ALL=C \
    PINGALING_HELPER_ETC="$ETC" PINGALING_HELPER_STATE="$STATE" PINGALING_HELPER_BIN="$T/bin/pingaling-helper" \
    PINGALING_HELPER_LOCK="$T/run/pingaling-helper.lock" PINGALING_HELPER_UNITS="$T/units" PINGALING_HELPER_CRON="$T/cron.d/pingaling-helper" \
    STUB_DIR="$T/log" STUB_LIST="${LIST:-$FIX/list.json}" STUB_STORE="${STORE:-$FIX/nodestore.json}" \
    STUB_PINGS="$FIX/pings" STUB_TOKEN="$TOKEN" STUB_RESP="$T/resp.json" PINGALING_HELPER_SYS="$T/sys" \
    STUB_APT="$FIX/apt-sim.txt" STUB_DNF_CHECK="$FIX/dnf-check.txt" STUB_DNF_SEC="$FIX/dnf-sec.txt" \
    STUB_APK="$FIX/apk-version.txt" STUB_PACMAN="$FIX/pacman-qu.txt" PINGALING_HELPER_BACKUPS="$T/backups" \
    STUB_RELEASES="$RELS" PINGALING_HELPER_WAIT=3 PINGALING_HELPER_NO_DMESG=1 PINGALING_HELPER_WAKERS=none PINGALING_HELPER_LAN=off PINGALING_HELPER_PY=none PINGALING_HELPER_YQ=none ${EXTRA:-} \
    /bin/bash "$T/bin/pingaling-helper" "$@" > "$T/out" 2> "$T/err" < "${INPUT:-/dev/null}"
  RC=$?
}
posts() { ls "$T/log"/post.*.json 2>/dev/null | wc -l | tr -d ' '; }
lastpost() { ls -t "$T/log"/post.*.json 2>/dev/null | head -1; }
seed_sessions() {
  local now; now=$(date +%s)
  jq -n --argjson now "$now" '{at: ($now - 60),
    e: {"1": {e: 4, on: true}, "2": {e: 3, on: true}, "7": {e: 9, on: true}, "10": {e: 1, on: false}, "20": {e: 6, on: true}},
    r: {"2": [$now - 4000, $now - 100], "20": [$now - 50]}}' > "$STATE/sessions.json"
}
snapshot() { (cd "$1" && find . -type f -exec shasum {} \; | sort; find . | sort); }

echo "pingaling helper tests ($(/bin/bash -c 'echo $BASH_VERSION'), $(jq --version))"

# ------------------------------------------------------------------ syntax
section "syntax"
check "pingaling-helper parses (bash -n)" /bin/bash -n "$HELPER"
check "install.sh parses (sh -n)" sh -n "$INSTALL"
if command -v dash >/dev/null 2>&1; then check "install.sh parses (dash -n)" dash -n "$INSTALL"; fi
check "install.sh parses (bash --posix -n)" /bin/bash --posix -n "$INSTALL"
check "HELPER_VERSION is 1.3.25" test "$HV" = 1.3.25
check "pingaling-helper is plain ASCII (its SHA-256 can't drift with encoding)" sh -c "! LC_ALL=C grep -q '[^ -~	]' '$HELPER'"
check "install.sh names @@WATCHER@@ exactly once" test "$(grep -o '@@WATCHER@@' "$INSTALL" | wc -l | tr -d ' ')" = 1
check "install.sh names @@CODE@@ exactly once" test "$(grep -o '@@CODE@@' "$INSTALL" | wc -l | tr -d ' ')" = 1
check "install.sh names @@KIND@@ exactly once" test "$(grep -o '@@KIND@@' "$INSTALL" | wc -l | tr -d ' ')" = 1
check "messages name pingaling, not \"the app\"" sh -c "! grep -nE '(in|from) the app' '$HELPER' '$INSTALL'"
check "no bash 4 features in the helper (declare -A, mapfile, readarray, \${v,,})" \
  sh -c "! grep -nE 'declare -A|local -A|mapfile|readarray|\\\$\\{[A-Za-z_]+,,' '$HELPER'"
check "no workers.dev host but pingaling.example in helper/" \
  sh -c "! grep -rhoiE '[a-z0-9.-]+\\.workers\\.dev' '$HDIR' | grep -viE '^pingaling\\.example\\.workers\\.dev\$'"
# The watcher's scrub check: its public terms, plus a maintainer's private list where one is set up (scrub.mjs).
SCRUB=$HDIR/../watcher/scripts/scrub.mjs
if command -v node >/dev/null 2>&1 && [ -f "$SCRUB" ]; then
  if out=$(node "$SCRUB" "$HDIR" 2>&1); then ok "watcher scrub passes on helper/"; else bad "watcher scrub passes on helper/" "$out"; fi
fi

# ----------------------------------------------------------- --print shape
section "--print: the report's shape"
new_env
seed_sessions
before=$(snapshot "$T/state")
run_helper --print
PRINT=$T/print.json
cp "$T/out" "$PRINT"
check "exits 0" test "$RC" = 0
jqt "top level is exactly v, nodes, self, versions, health, docker (1.3: off, so only that this helper can) and onetap" "$PRINT" 'keys == ["docker", "health", "nodes", "onetap", "self", "v", "versions"] and .v == 1 and .docker == {on: false}'
jqt "onetap without OpenSSL here: the helper's id, no keys, and why (1.3); Install and Roll back only signed (sj)" "$PRINT" '.onetap == {hid: $hid, keys: [], no: "openssl", sj: true}' --arg hid "$HID"
jqt "versions: headscale 0.29.6 (v and +dirty dropped), helper $HV, this server's tailscale 1.104.2" "$PRINT" '.versions == {headscale: "0.29.6", helper: $hv, tailscale: "1.104.2"}' --arg hv "$HV"
jqt "self: this server's node (1), by its Tailscale node key" "$PRINT" '.self == "1"'
jqt "self is one of the report's ids" "$PRINT" '.self as $s | any(.nodes[]; .id == $s)'
jqt "os: headscale's own spelling, trimmed, cut to 16; absent or blank gives none" "$PRINT" \
  '[.nodes[] | {(.id): .os}] | add == {"1":"linux","2":"iOS","3":null,"4":null,"7":"macOS","10":"windows","12":null,"15":"tvOS","20":"AnUnusuallyLongO","30":null}'
jqt "client: x.y.z from IPNVersion; none for \"unknown\", \"v1.2.3\", a number or absent" "$PRINT" \
  '[.nodes[] | {(.id): .client}] | add == {"1":"1.104.2","2":"1.104.1","3":null,"4":null,"7":"1.90.0","10":"1.98.3","12":null,"15":null,"20":null,"30":null}'
jqt "offline devices keep their last os and client" "$PRINT" '(.nodes[] | select(.id == "10")) | .online == false and .os == "windows" and .client == "1.98.3"'
jqt "ids sorted numerically, as strings" "$PRINT" '[.nodes[].id] == ["1","2","3","4","7","10","12","15","20","30"]'
jqt "online from .online == true (absent = false)" "$PRINT" \
  '[.nodes[] | {(.id): .online}] | add == {"1":true,"2":true,"3":true,"4":false,"7":true,"10":false,"12":true,"15":true,"20":true,"30":true}'
jqt "only contract fields on any node" "$PRINT" \
  '[.nodes[] | keys[]] | unique - ["id","name","online","user","os","client","ep","eip","x","exit","u","h","d","r","ping"] == []'
jqt "every ep: 1 to 8 unique 16-hex digests" "$PRINT" \
  'all(.nodes[] | select(has("ep")).ep; length >= 1 and length <= 8 and (unique | length) == length and all(.[]; test("^[0-9a-f]{16}$")))'
jqt "every id matches ^[0-9]{1,10}$" "$PRINT" 'all(.nodes[].id; test("^[0-9]{1,10}$"))'
jqt "name cut to 63, user to 32" "$PRINT" '(.nodes[] | select(.id == "3")) | (.name | length) == 63 and (.user | length) == 32'
jqt "node 2: private, CGNAT, link-local, loopback, ULA left out; eip is the first public IPv4" "$PRINT" \
  '(.nodes[] | select(.id == "2")) | .eip == "203.0.113.20" and .ep == [$a, $b, $c]' \
  --arg a "$(dg 203.0.113.20)" --arg b "$(dg 198.51.100.7)" --arg c "$(dg 2001:db8:bb0:12)"
jqt "node 2: x, u, h, d, ping, exit" "$PRINT" \
  '(.nodes[] | select(.id == "2")) | .x == "7" and .u == true and .h == true and .d == 2 and .exit == false and .ping == {ms: 23, via: "direct", pl: 0}'
jqt "node 2: r counts this hour's reconnects (one kept, two new; an older one dropped)" "$PRINT" '(.nodes[] | select(.id == "2")).r == 3'
jqt "node 1 (this server): ep, eip, u/h/d, no ping" "$PRINT" \
  '(.nodes[] | select(.id == "1")) | .ep == [$a, $b] and .eip == "203.0.113.10" and .u == true and .h == false and .d == 1 and .r == 0 and (has("ping") | not)' \
  --arg a "$(dg 203.0.113.10)" --arg b "$(dg 2001:db8:aaaa:1)"
jqt "node 3: invalid ExitNodeID gives no x; relay ping in seconds read as ms; 1 of 5 probes lost: pl 20" "$PRINT" \
  '(.nodes[] | select(.id == "3")) | (has("x") or has("ep") or has("eip") | not) and .ping == {ms: 1234, via: "relay", pl: 20} and .r == 0'
jqt "node 4: offline and not in the node store" "$PRINT" '(.nodes[] | select(.id == "4")) | keys == ["exit","id","name","online","user"] and .online == false'
jqt "node 7: exit (both default routes approved and announced); h false with NAT-PMP; no u (not boolean), no d (0); every probe timed out: pl 100 alone" "$PRINT" \
  '(.nodes[] | select(.id == "7")) | .exit == true and .h == false and (has("u") or has("d") | not) and .ping == {pl: 100} and .ep == [$a] and .eip == "198.51.100.70"' \
  --arg a "$(dg 198.51.100.70)"
jqt "node 10 (offline): ep, eip and x (a number in the store), no u/h/d/r/ping" "$PRINT" \
  '(.nodes[] | select(.id == "10")) | .ep == [$a, $b] and .eip == "203.0.113.30" and .x == "7" and (has("u") or has("h") or has("d") or has("r") or has("ping") | not)' \
  --arg a "$(dg 203.0.113.30)" --arg b "$(dg 2001:db8:10:0)"
E12=$(for i in 1 2 3 4 5 6 7; do dg "2001:db8:1:$i"; done | jq -R . | jq -cs .)
jqt "node 12: 10 public keys cut to 8, the IPv4 after nine IPv6 still chosen and its digest first" "$PRINT" \
  '(.nodes[] | select(.id == "12")) | .eip == "203.0.113.120" and (.ep | length) == 8 and .ep == [$a] + $rest and .exit == true and .ping == {ms: 0, via: "direct", pl: 0}' \
  --arg a "$(dg 203.0.113.120)" --argjson rest "$E12"
jqt "node 15: IPv6 keyed by /64 (case, leading zeros, :: forms deduped); eip raw; HavePortMap clears h" "$PRINT" \
  '(.nodes[] | select(.id == "15")) | .eip == "2001:0DB8:00A0:0000:1:2:3:4" and .ep == [$a, $b] and .u == false and .h == false and .d == 999 and (has("x") or has("r") | not) and .exit == false' \
  --arg a "$(dg 2001:db8:a0:0)" --arg b "$(dg 2001:db8:a1:0)"
jqt "node 20: only private endpoints, so no ep/eip; d 2.5 is no d" "$PRINT" \
  '(.nodes[] | select(.id == "20")) | (has("ep") or has("eip") or has("d") | not) and .u == true and .r == 1'
jqt "node 30: online but not in the node store; every probe timed out: ping {pl: 100} alone" "$PRINT" '(.nodes[] | select(.id == "30")) | keys == ["exit","id","name","online","ping","user"] and .ping == {pl: 100}'
# Each eip and its key, worked out by hand.
for pair in 1=203.0.113.10=203.0.113.10 2=203.0.113.20=203.0.113.20 7=198.51.100.70=198.51.100.70 \
            10=203.0.113.30=203.0.113.30 12=203.0.113.120=203.0.113.120 15=2001:0DB8:00A0:0000:1:2:3:4=2001:db8:a0:0; do
  id=${pair%%=*} rest=${pair#*=}; eip=${rest%%=*} key=${rest#*=}
  jqt "node $id: eip $eip, its digest in ep" "$PRINT" '(.nodes[] | select(.id == $id)) | .eip == $eip and (.ep | index([$d])) != null' \
    --arg id "$id" --arg eip "$eip" --arg d "$(dg "$key")"
done
jqt "eip on exactly those six" "$PRINT" '[.nodes[] | select(has("eip")).id] == ["1","2","7","10","12","15"]'
check "pinged every online device but this server, once" \
  test "$(sort "$T/log/pinged" | tr '\n' ' ')" = "100.64.0.12 100.64.0.15 100.64.0.2 100.64.0.20 100.64.0.3 100.64.0.30 100.64.0.7 "
check "  5 probes each, every one sent (--until-direct=false), 2 s each at most (packet loss, 1.3.9)" \
  grep -qx -- 'ping --until-direct=false --c 5 --timeout 2s 100.64.0.2' "$T/log/tailscale.argv"
check "asked the node store with Accept: application/json" grep -q 'Accept: application/json http://127.0.0.1:9090/debug/nodestore' "$T/log/curl.argv"
check "sent nothing" test "$(posts)" = 0
check "asked the watcher nothing" sh -c "! grep -q 'workers.dev' '$T/log/curl.argv'"
check "changed no state" test "$before" = "$(snapshot "$T/state")"
check "left no work folder behind" test -z "$(ls -A "$T/tmp")"

new_env
jq --arg huge "$(printf '1%.0s' $(seq 200)).1.1" '.["2"].Hostinfo.IPNVersion = $huge | .["7"].Hostinfo.IPNVersion = "12345.1.1"
  | .["10"].Hostinfo.IPNVersion = "1.2.1234567-x" | .["1"].Hostinfo.IPNVersion = "1.104.1"' "$FIX/nodestore.json" > "$T/odd-store.json"
STORE=$T/odd-store.json run_helper --print
jqt "client within the watcher's bounds: none for a 200-digit or 5-digit major; at most 6 patch digits" "$T/out" \
  '[.nodes[] | select(.id == "1" or .id == "2" or .id == "7" or .id == "10") | {(.id): .client}] | add == {"1":"1.104.1","2":null,"7":null,"10":"1.2.123456"}'
new_env
EXTRA="STUB_PING_UNKNOWN=100.64.0.30" run_helper --print
jqt "a device this server can't see (tailscale refuses at once, no probe sent): no ping at all, as before" "$T/out" '(.nodes[] | select(.id == "30")) | has("ping") | not'
new_env
EXTRA="PINGALING_HELPER_PING_BUDGET_S=0" run_helper --print
check "the pings' time checked before each device's: none past it" test ! -e "$T/log/pinged"

# ---------------------------------------------------------------- report
section "report: what goes to the watcher"
new_env
seed_sessions
run_helper report
check "exits 0" test "$RC" = 0
check "one POST" test "$(posts)" = 1
P=$(lastpost)
n=${P##*/post.}; n=${n%.json}
check "to WATCHER/helper/report" test "$(cat "$T/log/post.$n.url")" = "$WATCHER/helper/report"
check "with content-type: application/json" grep -qx 'content-type: application/json' "$T/log/post.$n.headers"
check "the body is exactly what --print printed" test "$(jq -cS . "$P")" = "$(jq -cS . "$PRINT")"
check "the token went on stdin (-K -)" grep -qx "header = \"Authorization: Bearer $TOKEN\"" "$T/log/curl.cfg.$n"
check "the token was never on curl's command line" sh -c "! grep -q '$TOKEN' '$T/log/curl.argv'"
check "the body was never on curl's command line" sh -c "! grep -q '203.0.113' '$T/log/curl.argv'"
check "the body is at most 64 KiB" test "$(wc -c < "$P")" -le 65536
check "the bytes sent are the bytes measured: no newline after the JSON (a non-ASCII name counted in bytes)" \
  sh -c "test \"\$(wc -c < '$P' | tr -d ' ')\" = \"\$(jq -j 'tojson | utf8bytelength' '$P')\" && test \"\$(tail -c 1 '$P')\" = '}'"
jqt "the non-ASCII name went as it is" "$P" '(.nodes[] | select(.id == "4")).name == "tablette-été"'
jqt "sessions.json: this run's counts and this hour's reconnects" "$STATE/sessions.json" '.e["2"] == {e: 5, on: true} and (.r["2"] | length) == 3 and (.e | has("15") | not)'
jqt "pings.json: at, and every device pinged (the ones whose probes all timed out too)" "$STATE/pings.json" '(.at | type) == "number" and (.p | keys) == ["12","15","2","20","3","30","7"]'
jqt "last.json: 200, okAt, and the x values sent" "$STATE/last.json" '.code == 200 and (.okAt | type) == "number" and .x == {"2": "7", "10": "7"}'
check "state folder is 0700" test "$(mode "$STATE")" = 700
check "never asks the watcher for a script" test ! -e "$T/log/script.urls"
pinged_before=$(wc -l < "$T/log/pinged")
run_helper report
check "a minute later: sent again" test "$(posts)" = 2
check "pings not due again for five minutes" test "$(wc -l < "$T/log/pinged")" = "$pinged_before"
jqt "pings kept from pings.json" "$(lastpost)" '(.nodes[] | select(.id == "2")).ping == {ms: 23, via: "direct", pl: 0}'
run_helper status
check "status: version, watcher, last run sent, timer line" \
  sh -c "grep -q 'pingaling helper $HV' '$T/out' && grep -q 'watcher:    $WATCHER' '$T/out' && grep -q 'sent (watcher answered 200)' '$T/out' && grep -q 'timer:' '$T/out'"
run_helper version
check "version prints $HV, and who makes pingaling (for a person: nothing parses it)" test "$(cat "$T/out")" = "pingaling-helper $HV · ThreeLuckyStars.com"

# ------------------------------------------------------ sanity rules
section "sanity rules"
new_env
STORE=fail run_helper report
check "node store unreadable: still sent" test "$RC" = 0 -a "$(posts)" = 1
jqt "node store unreadable: no ep/eip/x/u/h/d/r anywhere" "$(lastpost)" \
  '[.nodes[] | keys[]] | unique == ["exit","id","name","online","ping","user"]'
jqt "node store unreadable: the list's fields and pings still there" "$(lastpost)" \
  '(.nodes | length) == 10 and ((.nodes[] | select(.id == "2")).ping == {ms: 23, via: "direct", pl: 0})'
check "node store unreadable: one line on stderr" grep -q "node store didn't answer" "$T/err"
jqt "node store unreadable: no self, os or client" "$(lastpost)" '(has("self") | not) and all(.nodes[]; (has("os") or has("client")) | not)'

# headscale's list doesn't answer (headscale down, say): no devices, but this
# server's health still goes, so the watcher can say where it broke (1.1.0).
new_env
seed_last '{at: ($now - 60), code: 200, okAt: ($now - 60), x: {"2": "7"}}'
LIST=fail EXTRA="STUB_HSLOCAL=502 STUB_HS_STATE=failed" run_helper report
check "list unreadable: exit 0, one POST" test "$RC" = 0 -a "$(posts)" = 1
jqt "list unreadable: no devices, the versions and this server's health" "$(lastpost)" \
  'keys == ["docker", "health", "nodes", "onetap", "v", "versions"] and .nodes == [] and .versions.helper == $hv and .health.hsLocal == 502 and .health.svc == {headscale: "failed"}' --arg hv "$HV"
check "list unreadable: one line on stderr" sh -c "test \$(wc -l < '$T/err' | tr -d ' ') = 1 && grep -q \"node list didn't answer; sent only this server's health\" '$T/err'"
jqt "list unreadable: last.json says why, keeps the exit nodes last sent" "$STATE/last.json" '.code == 200 and (.why | test("node list")) and .x == {"2": "7"}'
run_helper status
check "status: the health-only send" grep -q "node list didn't answer; sent only this server's health this minute (watcher answered 200)" "$T/out"
LIST=fail run_helper --print
jqt "list unreadable: --print prints what would go (health only)" "$T/out" '.nodes == [] and (.health | type) == "object"'

# headscale 0.29.8 answers null, not [], when it has no devices at all (seen on a real server): an empty list, sent
# as one, never "didn't answer".
new_env
echo 'null' > "$T/null.json"
LIST=$T/null.json run_helper report
check "a null list (no devices): exit 0, one POST" test "$RC" = 0 -a "$(posts)" = 1
check "  never \"node list didn't answer\"" sh -c "! grep -q \"node list didn't answer\" '$T/err'"
jqt "  sent as an empty list, with the versions and health" "$(lastpost)" '.nodes == [] and (.health | type) == "object" and .versions.helper == $hv' --arg hv "$HV"
jqt "  last.json: sent, and not for want of a list" "$STATE/last.json" '.code == 200 and ((.why // "") | test("node list") | not)'

new_env
echo '{"error":"not a list"}' > "$T/notalist.json"
LIST=$T/notalist.json run_helper report
jqt "list not a JSON array: health only" "$(lastpost)" '.nodes == [] and has("health")'

new_env
jq 'map(del(.online))' "$FIX/list.json" > "$T/offline.json"
LIST=$T/offline.json run_helper report
check "no node online: exit 0, health only" sh -c "test $RC = 0 && test \$(ls '$T/log'/post.*.json | wc -l) = 1 && jq -e '.nodes == []' \"\$(ls '$T/log'/post.*.json)\" >/dev/null"
check "no node online: says so" grep -q 'no device online' "$T/err"
LIST=$T/offline.json run_helper --print
jqt "no node online: --print shows the misread list" "$T/out" '(.nodes | length) == 10 and all(.nodes[]; .online == false)'

new_env
jq 'map(del(.approved_routes, .available_routes, .subnet_routes))' "$FIX/list.json" > "$T/noroutes.json"
LIST=$T/noroutes.json run_helper --print
jqt "no route fields anywhere: no exit key" "$T/out" 'all(.nodes[]; has("exit") | not)'

new_env
jq -n --argjson now "$(date +%s)" '{at: ($now - 60), e: {"1": {e: 3, on: true}, "2": {e: 4, on: true}, "7": {e: 8, on: true}}, r: {}}' > "$STATE/sessions.json"
run_helper --print
jqt "three devices stepping at once count as no reconnect" "$T/out" '[.nodes[] | select(.id == "1" or .id == "2" or .id == "7").r] == [0, 0, 0]'
new_env
jq -n --argjson now "$(date +%s)" '{at: ($now - 400), e: {"2": {e: 3, on: true}}, r: {}}' > "$STATE/sessions.json"
run_helper --print
jqt "a step since a run over 3 minutes ago is no reconnect" "$T/out" '(.nodes[] | select(.id == "2")).r == 0'
# Flaky device (1.3.10, real-server test 2026-11-27): a blip of the server's own isn't each device's reconnect, even on
# a tailnet of two (this server's node 1 and node 2).
two_sessions() { jq -n --argjson now "$(date +%s)" --argjson self "${1:-4}" '{at: ($now - 60), e: {"1": {e: $self, on: true}, "2": {e: 3, on: true}}, r: {}}' > "$STATE/sessions.json"; }
up_now() { printf '100000.00 380000.00\n' > "$T/sys/proc/uptime"; }
new_env; two_sessions; up_now
EXTRA="STUB_ACTIVE_MONO=caddy=99970000000,headscale=1000000" run_helper --print
jqt "a Caddy restart 30 s ago on a 2-device tailnet: node 2's two steps count as no reconnect" "$T/out" '(.nodes[] | select(.id == "2")).r == 0'
new_env; two_sessions; up_now
EXTRA="STUB_ACTIVE_MONO=nginx=99800000000" run_helper --print
jqt "  nginx restarted 3 min 20 s ago (the 5 minutes before the window): none either" "$T/out" '(.nodes[] | select(.id == "2")).r == 0'
new_env; two_sessions; up_now
EXTRA="STUB_ACTIVE_MONO=headscale=99990000000" run_helper --print
jqt "  headscale restarted 10 s ago: none" "$T/out" '(.nodes[] | select(.id == "2")).r == 0'
new_env; two_sessions; up_now
EXTRA="STUB_ACTIVE_MONO=tailscaled=99950000000" run_helper --print
jqt "  tailscaled restarted here 50 s ago: none" "$T/out" '(.nodes[] | select(.id == "2")).r == 0'
new_env; two_sessions; up_now
EXTRA="STUB_ACTIVE_MONO=caddy=92000000000,headscale=1000000,tailscaled=1000000" run_helper --print
jqt "one device flapping while the server's node stays steady (Caddy last restarted over 2 hours ago): still counted" "$T/out" '(.nodes[] | select(.id == "2")).r == 2'
new_env; two_sessions; up_now
run_helper --print
jqt "  with nothing restarted (no systemd times): counted too" "$T/out" '(.nodes[] | select(.id == "2")).r == 2'
new_env; two_sessions 3
run_helper report
jqt "this server's own node stepping in the same run: node 2's steps count as no reconnect" "$(lastpost)" '(.nodes[] | select(.id == "2")).r == 0'
jqt "  and sessions.json keeps when (q)" "$STATE/sessions.json" '(.q | type) == "number" and .r == {}'
jq --argjson now "$(date +%s)" '.at = ($now - 60) | .q = ($now - 120) | .e["2"].e = 3' "$STATE/sessions.json" > "$T/s.json" && mv "$T/s.json" "$STATE/sessions.json"
run_helper report
jqt "  node 2 alone, 2 minutes after that blip: still none (5 minutes calm)" "$(lastpost)" '(.nodes[] | select(.id == "2")).r == 0'
jq --argjson now "$(date +%s)" '.at = ($now - 60) | .q = ($now - 400) | .e["2"].e = 3' "$STATE/sessions.json" > "$T/s.json" && mv "$T/s.json" "$STATE/sessions.json"
run_helper report
jqt "  node 2 alone, over 5 minutes after it: counted, and q is dropped" "$(lastpost)" '(.nodes[] | select(.id == "2")).r == 2'
jqt "  q dropped" "$STATE/sessions.json" 'has("q") | not'
new_env; two_sessions
jq -n --argjson now "$(date +%s)" '{caddy: {to: "2.11.0", at: ($now - 90), ok: true}}' > "$STATE/acts.json"
run_helper --print
jqt "an Update Caddy from pingaling 90 s ago (acts.json): none" "$T/out" '(.nodes[] | select(.id == "2")).r == 0'
new_env; two_sessions
jq -n --argjson now "$(date +%s)" '{security: ($now - 7200), reboots: [$now - 9000], ts: {to: "1.106.1", at: ($now - 5000), ok: false}}' > "$STATE/acts.json"
run_helper --print
jqt "  jobs from over 2 hours ago: counted" "$T/out" '(.nodes[] | select(.id == "2")).r == 2'
for k in nginx tailscale docker reboot security; do
  new_env; two_sessions
  jq -n --arg k "$k" --argjson now "$(date +%s)" '{id: "0123456789abcdef", to: "-", state: "running", step: "install", at: ($now - 400), kind: $k}' > "$STATE/job.json"
  run_helper --print
  jqt "  a $k job under way (job.json): none" "$T/out" '(.nodes[] | select(.id == "2")).r == 0'
done
new_env; two_sessions
jq -n --argjson now "$(date +%s)" '{id: "0123456789abcdef", to: "-", state: "failed", step: "start", at: ($now - 30), kind: "caddy", detail: "refused"}' > "$STATE/job.json"
run_helper --print
jqt "  a Caddy job refused before it started: counted" "$T/out" '(.nodes[] | select(.id == "2")).r == 2'
new_env; two_sessions
jq -n --argjson now "$(date +%s)" '{id: "0123456789abcdef", to: "-", state: "done", step: "verify", at: ($now - 30), kind: "cleanup"}' > "$STATE/job.json"
run_helper --print
jqt "  a cleanup job (restarts none of them): counted" "$T/out" '(.nodes[] | select(.id == "2")).r == 2'

new_env
EXTRA="STUB_TS_STATUS=1" run_helper --print
check "no ping without a working Tailscale here" sh -c "test ! -e '$T/log/pinged' && ! grep -q '\"ping\"' '$T/out'"
new_env
EXTRA="STUB_TS_IPS=100.99.0.1" run_helper --print
check "no ping when this server isn't on this headscale" sh -c "test ! -e '$T/log/pinged' && ! grep -q '\"ping\"' '$T/out'"
new_env
EXTRA="STUB_TS_STATUS=1" run_helper --print
jqt "no self without a working Tailscale here" "$T/out" 'has("self") | not'
new_env
EXTRA="STUB_TS_SELFKEY=nodekey:a999999999999999999999999999999999999999999999999999999999999999" run_helper --print
jqt "no self when this server's key isn't among the devices" "$T/out" 'has("self") | not'
new_env
EXTRA="STUB_TS_SELFKEY=" run_helper --print
jqt "no self when Tailscale gives no key" "$T/out" 'has("self") | not'
new_env
EXTRA="STUB_TS_SELFKEY=$(jq -r '.["99"].NodeKey' "$FIX/nodestore.json")" run_helper --print
jqt "no self when the key's node is in the store but not in the list" "$T/out" 'has("self") | not'

new_env
EXTRA="STUB_HSVER=fail STUB_VERSION={\"version\":\"v0.30.1\"}" run_helper --print
jqt "headscale version from /version when the CLI can't say" "$T/out" '.versions.headscale == "0.30.1"'

new_env
EXTRA="STUB_CODE=500" run_helper report
check "watcher answers 500: exit 1" test "$RC" = 1
jqt "watcher answers 500: noted, no okAt" "$STATE/last.json" '.code == 500 and (has("okAt") | not)'

new_env
sed -i.bak '/^EPSALT=/d' "$ETC/config"
run_helper report
check "no EPSALT in the config: exit 1, nothing sent" test "$RC" = 1 -a "$(posts)" = 0

# ------------------------------------------------------------------- health
section "health (1.1.0): this server's vitals, failed services, OS updates"
new_env
run_helper --print
H=$T/out
jqt "boot, disk, memory in MB, headscale active and answering, no failed unit (1.3.8: and the MagicDNS boot trap not there)" "$H" \
  '.health == {boot: $boot, disk: 41, memTotal: 3800, memAvail: 2100, svc: {headscale: "active"}, hsLocal: 200, failed: [], updates: 6, security: 4,
    auto: {by: "unattended-upgrades", inst: false, on: false}, pol: {m: "file", none: true}, mdns: {rc: false, ad: false}}' \
  --argjson boot "$BOOT"
check "apt: only a simulation from the lists already here (-s), never an update or a download" \
  sh -c "test \$(wc -l < '$T/log/apt-get.argv') = 1 && grep -qx -- '-s -q -o Debug::NoLocking=1 dist-upgrade' '$T/log/apt-get.argv'"
check "local /health asked on headscale's listen address" grep -q 'http://127.0.0.1:8080/health' "$T/log/curl.argv"
check "disk: df of /" grep -qx -- '-P /' "$T/log/df.argv"
run_helper report
jqt "os.json: the hour's count kept" "$STATE/os.json" '(.at | type) == "number" and .updates == 6 and .security == 4 and (has("reboot") | not)'
run_helper report
check "counted once an hour, not every minute" test "$(wc -l < "$T/log/apt-get.argv" | tr -d ' ')" = 2
jqt "the count still rides in each report" "$(lastpost)" '.health.updates == 6 and .health.security == 4'
jq '.at -= 3700' "$STATE/os.json" > "$T/os" && mv "$T/os" "$STATE/os.json"
run_helper report
check "an hour later: counted again" test "$(wc -l < "$T/log/apt-get.argv" | tr -d ' ')" = 3

new_env
EXTRA="STUB_FAILED=nginx.service,backup-sync.service,dev-disk-by\\x2duuid-1.device" run_helper --print
jqt "failed units by name, as systemd spells them" "$T/out" '.health.failed == ["nginx.service", "backup-sync.service", "dev-disk-by\\x2duuid-1.device"]'
new_env
EXTRA="STUB_FAILED=a1.service,a2.service,a3.service,a4.service,a5.service,a6.service,a7.service,a8.service,a9.service,a10.service,a11.service,a12.service" run_helper --print
jqt "at most 10 failed units" "$T/out" '.health.failed == ["a1.service","a2.service","a3.service","a4.service","a5.service","a6.service","a7.service","a8.service","a9.service","a10.service"]'
new_env
EXTRA="STUB_FAILED=bad\$name.service,ok.service" run_helper --print
jqt "a unit name with odd characters left out" "$T/out" '.health.failed == ["ok.service"]'
new_env
EXTRA="STUB_FAILED=pingaling-helper-backup.service,nginx.service" run_helper --print
jqt "the helper's own backup unit isn't a service down (its own line says how the backup went)" "$T/out" '.health.failed == ["nginx.service"]'
new_env
EXTRA="STUB_FAILED=run-r3f2a1.scope,memhog.scope,nginx.service" run_helper --print
jqt "a failed scope (systemd-run, a login, a container) isn't a service down" "$T/out" '.health.failed == ["nginx.service"]'
new_env
rm -rf "$SYSD/run/systemd"
EXTRA="STUB_FAILED=nginx.service" run_helper --print
jqt "no systemd: no failed list at all" "$T/out" '.health | has("failed") | not'

new_env
EXTRA="STUB_HSLOCAL=000 STUB_HS_STATE=failed" run_helper --print
jqt "headscale's unit failed, its /health not answering: failed, 0" "$T/out" '.health.svc == {headscale: "failed"} and .health.hsLocal == 0'
new_env
printf 'server_url: https://hs.example.net\nlisten_addr: 0.0.0.0:443\ntls_cert_path: /etc/headscale/cert.pem\ntls_key_path: /etc/headscale/key.pem\ndatabase:\n  type: sqlite\n  sqlite:\n    path: /var/lib/headscale/db.sqlite\n' > "$SYSD/etc/headscale/config.yaml"
run_helper --print
jqt "headscale serving its own TLS: its /health answers over https" "$T/out" '.health.hsLocal == 200'
check "  (asked over https, the certificate's name not checked: it's for the public name)" grep -qE -- '-k .*https://[^ ]*/health$' "$T/log/curl.argv"

new_env
# As Ubuntu 24.04 wrote it after a security run (VM test, 2026-11-13): libc6 first, the kernel after.
printf 'libc6\nlinux-image-6.8.0-49-generic\nlinux-base\n' > "$SYSD/run/reboot-required.pkgs"
: > "$SYSD/run/reboot-required"
RB=$(stat -c %Y "$SYSD/run/reboot-required" 2>/dev/null || stat -f %m "$SYSD/run/reboot-required")
run_helper --print
jqt "a reboot waiting (/run/reboot-required): since the file, for the kernel when it's listed" "$T/out" \
  '.health.reboot == $rb and .health.rebootWhy == "linux-image-6.8.0-49-generic"' --argjson rb "$RB"
printf 'libc6\ndbus\n' > "$SYSD/run/reboot-required.pkgs"
run_helper --print
jqt "  no kernel listed: the first package" "$T/out" '.health.rebootWhy == "libc6"'
rm -f "$SYSD/run/reboot-required.pkgs"
run_helper --print
jqt "  no .pkgs file: a reboot waiting, for nothing named" "$T/out" '.health.reboot == $rb and (.health.rebootWhy // "") == ""' --argjson rb "$RB"

new_env
rm -f "$SYSD/var/lib/dpkg/status"; mkdir -p "$SYSD/var/lib/rpm"
EXTRA="STUB_DNF_REBOOT=1" run_helper report
jqt "dnf: 4 updates (obsoleted ones not counted), 2 security fixes by package" "$(lastpost)" '.health.updates == 4 and .health.security == 2'
jqt "dnf: needs-restarting's reboot, for kernel" "$(lastpost)" '(.health.reboot | type) == "number" and .health.rebootWhy == "kernel"'
check "dnf: every call from the cache (-C)" sh -c "! test -e '$T/log/unexpected' && test \$(grep -c -- ' -C \\|^-C ' '$T/log/dnf.argv') = \$(wc -l < '$T/log/dnf.argv')"
check "dnf: no apt-get asked" test ! -e "$T/log/apt-get.argv"
RB1=$(jq '.reboot' "$STATE/os.json")
jq '.at -= 3700 | .reboot -= 600' "$STATE/os.json" > "$T/os" && mv "$T/os" "$STATE/os.json"
EXTRA="STUB_DNF_REBOOT=1" run_helper report
jqt "dnf: the reboot keeps the time it was first seen" "$(lastpost)" '.health.reboot == ($rb - 600)' --argjson rb "$RB1"
jq '.at -= 3700' "$STATE/os.json" > "$T/os" && mv "$T/os" "$STATE/os.json"
run_helper report
jqt "dnf: rebooted, no reboot waiting" "$(lastpost)" '.health | has("reboot") | not'
new_env
rm -f "$SYSD/var/lib/dpkg/status"; mkdir -p "$SYSD/var/lib/rpm"
EXTRA="STUB_DNF_CODE=1" run_helper --print
jqt "dnf: no cache to read: no count (not a zero)" "$T/out" '.health | (has("updates") or has("security")) | not'
new_env
rm -f "$SYSD/var/lib/dpkg/status"; mkdir -p "$SYSD/var/lib/rpm"
EXTRA="STUB_DNF_NOPLUGIN=1" run_helper --print
jqt "dnf without dnf-plugins-core (needs-restarting unknown, exit 1): no reboot made up" "$T/out" '.health | has("reboot") | not'

new_env
rm -f "$SYSD/var/lib/dpkg/status"; mkdir -p "$SYSD/lib/apk/db" "$SYSD/lib/modules/0.0.1-other"; : > "$SYSD/lib/apk/db/installed"
run_helper --print
jqt "apk: 2 updates, no security count (its index has none)" "$T/out" '.health.updates == 2 and (.health | has("security") | not)'
check "apk: without the network" sh -c "grep -q -- '--no-network version -l <' '$T/log/apk.argv' && ! test -e '$T/log/unexpected'"
jqt "apk: the running kernel's modules gone: a reboot waiting, for linux" "$T/out" '(.health.reboot | type) == "number" and .health.rebootWhy == "linux"'

new_env
rm -f "$SYSD/var/lib/dpkg/status"; mkdir -p "$SYSD/var/lib/pacman/local"
run_helper --print
jqt "pacman: 4 updates from its synced databases, no security count" "$T/out" '.health.updates == 4 and (.health | has("security") | not) and (.health | has("reboot") | not)'
check "pacman: -Qu only (no sync)" sh -c "test \"\$(sort -u '$T/log/pacman.argv')\" = '-Qu'"
new_env
rm -f "$SYSD/var/lib/dpkg/status"; mkdir -p "$SYSD/var/lib/pacman/local"; : > "$T/none.txt"
EXTRA="STUB_PACMAN=$T/none.txt" run_helper --print
jqt "pacman: nothing to update is 0" "$T/out" '.health.updates == 0'

new_env
rm -f "$SYSD/var/lib/dpkg/status"
run_helper --print
jqt "no package manager it knows: no count" "$T/out" '.health | (has("updates") or has("security")) | not'
check "and nothing asked" sh -c "! ls '$T/log' | grep -qE 'apt-get|dnf|apk|pacman'"

new_env 0.0.0.0:9090 docker headscale
EXTRA="STUB_CTR_STATE=restarting STUB_HSLOCAL=503" run_helper --print
jqt "Docker: the container's state, /health asked inside its network" "$T/out" '.health.svc == {headscale: "restarting"} and .health.hsLocal == 503'
check "Docker: /health through nsenter" grep -q '^-t 4242 -n curl .*http://127.0.0.1:8080/health' "$T/log/nsenter.argv"
new_env 0.0.0.0:9090 docker headscale
run_helper --print
jqt "Docker: running reads active" "$T/out" '.health.svc == {headscale: "active"} and .health.hsLocal == 200'

# ------------------------------------------- temperature and SSH sign-ins
section "temperature, a Pi's throttling, SSH sign-ins from outside the tailnet (1.3.15)"
zone() { mkdir -p "$SYSD/sys/class/thermal/thermal_zone$1"; printf '%s\n' "$2" > "$SYSD/sys/class/thermal/thermal_zone$1/temp"; }
new_env
zone 0 48250; zone 1 81600; zone 2 200000; zone 3 -5000; zone 4 junk
run_helper --print
jqt "temp: the hottest zone in whole degrees C (81.6 reads 82); one over 150, below 1 or not a number skipped" "$T/out" '.health.temp == 82'
jqt "  no vcgencmd answer (off a Pi): no thr" "$T/out" '.health | has("thr") | not'
check "  vcgencmd asked get_throttled" grep -qx 'get_throttled' "$T/log/vcgencmd.argv"
EXTRA="STUB_THROTTLED=0x50005" run_helper --print
jqt "a Pi under-voltage and throttled now (0x50005): thr {uv, now}" "$T/out" '.health.thr == {uv: true, now: true} and .health.temp == 82'
EXTRA="STUB_THROTTLED=0x50000" run_helper --print
jqt "  only past events (bits 16 and 18): neither now" "$T/out" '.health.thr == {uv: false, now: false}'
EXTRA="STUB_THROTTLED=0x4" run_helper --print
jqt "  throttled now, power fine (0x4)" "$T/out" '.health.thr == {uv: false, now: true}'
EXTRA="STUB_THROTTLED=0x0" run_helper --print
jqt "  all clear (0x0)" "$T/out" '.health.thr == {uv: false, now: false}'
EXTRA="STUB_THROTTLED=junk" run_helper --print
jqt "  an answer that isn't throttled=0x...: no thr" "$T/out" '.health | has("thr") | not'
new_env
EXTRA="STUB_THROTTLED=0x0" run_helper --print
jqt "a Pi with no thermal zone readable: thr alone" "$T/out" '(.health | has("temp") | not) and .health.thr == {uv: false, now: false}'
jqt "  no boot_id here: no bid" "$T/out" '.health | has("bid") | not'
mkdir -p "$SYSD/proc/sys/kernel/random"
printf '9F3A61C2-7B4E-4D10-A2B3-C4D5E6F70812\n' > "$SYSD/proc/sys/kernel/random/boot_id"
run_helper --print
jqt "bid: this boot's id, its first 16 hex, lower case (a restart, whatever the clock says)" "$T/out" '.health.bid == "9f3a61c27b4e4d10"'
printf 'not-an-id\n' > "$SYSD/proc/sys/kernel/random/boot_id"
run_helper --print
jqt "  one that isn't hex: none" "$T/out" '.health | has("bid") | not'

# SSH: journald's short-unix lines (sshd, and sshd-session since OpenSSH 9.8).
NOW=$(date +%s)
sshlog() {
  {
    printf '%s.000100 homelab sshd[700]: Accepted publickey for root from 203.0.113.40 port 50000 ssh2: ED25519 SHA256:old\n' $((NOW - 400))
    printf '%s.123456 homelab sshd[811]: Accepted publickey for root from 203.0.113.50 port 52314 ssh2: ED25519 SHA256:abc\n' $((NOW - 300))
    printf '%s.000001 homelab sshd-session[812]: Accepted password for pi from 192.168.1.20 port 50022 ssh2\n' $((NOW - 200))
    printf '%s.000002 homelab sshd[813]: Accepted publickey for root from 100.64.0.5 port 50023 ssh2: ED25519 SHA256:ts\n' $((NOW - 199))
    printf '%s.000003 homelab sshd[814]: Accepted publickey for root from fd7a:115c:a1e0::5 port 50024 ssh2\n' $((NOW - 198))
    printf '%s.000004 homelab sshd[815]: Accepted publickey for root from 127.0.0.1 port 50025 ssh2\n' $((NOW - 197))
    printf '%s.000005 homelab sshd[816]: Failed password for root from 198.51.100.9 port 50026 ssh2\n' $((NOW - 196))
    printf '%s.000006 homelab sudo[817]: Accepted publickey for root from 203.0.113.99 port 1 ssh2\n' $((NOW - 195))
    printf '%s.000007 homelab sshd[818]: Accepted keyboard-interactive/pam for bob from 2001:DB8::7 port 50027 ssh2\n' $((NOW - 100))
    printf '%s.000008 homelab sshd[819]: Accepted publickey for we$ird from ::ffff:198.51.100.23 port 50028 ssh2\n' $((NOW - 90))
    printf '%s.000009 homelab sshd[820]: Accepted hostbased for svc from 198.51.100.24 port 50029 ssh2\n' $((NOW - 80))
    # one any user here could send with sshd's tag (logger -t sshd): not sshd's.
    printf 'FAKE|%s.000010 homelab sshd[821]: Accepted publickey for root from 203.0.113.77 port 50031 ssh2\n' $((NOW - 70))
  } > "$T/sshlog"
}
new_env
sshlog
SSX="STUB_SSHLOG=$T/sshlog"
EXTRA="$SSX" run_helper report
jqt "SSH: the first run counts from now (the sign-in that installed it isn't news): none" "$(lastpost)" '.health | has("logins") | not'
jqt "  ssh.json: from now, none yet" "$STATE/ssh.json" '(.last | test("^[0-9]+\\.000000$")) and (.last | split(".")[0] | tonumber) >= $now and .list == []' --argjson now "$NOW"
check "  (journald not asked on the first run)" sh -c "! grep -q -- '^-q ' '$T/log/journalctl.argv' 2>/dev/null"
printf '{"last":"%s.000100","list":[]}\n' $((NOW - 400)) > "$STATE/ssh.json"
EXTRA="$SSX" run_helper report
jqt "sign-ins after the newest one read: from outside the tailnet only, oldest first; key or password; IPv6 lowercased, ::ffff: dropped" "$(lastpost)" \
  '.health.logins == [{at: ($now - 300), u: "root", ip: "203.0.113.50", m: "key"}, {at: ($now - 200), u: "pi", ip: "192.168.1.20", m: "password"},
    {at: ($now - 100), u: "bob", ip: "2001:db8::7", m: "password"}, {at: ($now - 90), u: "weird", ip: "198.51.100.23", m: "key"},
    {at: ($now - 80), u: "svc", ip: "198.51.100.24"}]' --argjson now "$NOW"
check "  journald asked for root's sshd's and sshd-session's lines (or their units') since the newest one read, never by the tag alone" grep -qx -- \
  "-q --no-pager -o short-unix --since @$((NOW - 400)) _UID=0 _COMM=sshd + _UID=0 _COMM=sshd-session + _UID=0 _SYSTEMD_UNIT=ssh.service + _UID=0 _SYSTEMD_UNIT=sshd.service" "$T/log/journalctl.argv"
jqt "  a line another program sent with sshd's tag (logger -t sshd): not a sign-in" "$(lastpost)" '[.health.logins[].ip] | index("203.0.113.77") == null' 
jqt "  the tailnet, loopback, a failed one and another program's line aren't sign-ins" "$(lastpost)" '[.health.logins[].ip] | index("100.64.0.5") == null and index("127.0.0.1") == null and index("198.51.100.9") == null and index("203.0.113.99") == null'
jqt "  ssh.json: the newest read, to the microsecond" "$STATE/ssh.json" '.last == "\($now - 80).000009" and (.list | length) == 5' --argjson now "$NOW"
cp "$STATE/ssh.json" "$T/ssh.before"
EXTRA="$SSX" run_helper report
jqt "  the next report carries the same ones (the watcher says each once)" "$(lastpost)" '(.health.logins | length) == 5'
check "  ssh.json not written again while nothing new comes in" cmp -s "$STATE/ssh.json" "$T/ssh.before"
printf '%s.000001 homelab sshd[900]: Accepted publickey for root from 203.0.113.51 port 50030 ssh2\n' $((NOW - 10)) >> "$T/sshlog"
EXTRA="$SSX" run_helper --print
jqt "--print shows a new one too" "$T/out" '.health.logins[-1] == {at: ($now - 10), u: "root", ip: "203.0.113.51", m: "key"}' --argjson now "$NOW"
check "  and changes nothing (ssh.json as it was)" cmp -s "$STATE/ssh.json" "$T/ssh.before"
jq -c --argjson now "$NOW" '.list = [range(0; 12) as $i | {at: ($now - 3000 + $i), u: "root", ip: "203.0.113.\($i + 1)", m: "key"}] + [{at: ($now - 8 * 86400), u: "old", ip: "203.0.113.200"}]' \
  "$STATE/ssh.json" > "$T/ssh.x" && cp "$T/ssh.x" "$STATE/ssh.json"
EXTRA="$SSX" run_helper report
jqt "the newest 10 of the last 7 days, no more" "$(lastpost)" '(.health.logins | length) == 10 and .health.logins[-1].ip == "203.0.113.51" and all(.health.logins[]; .u != "old")'
printf '{"last":"$(reboot)","list":"x"}' > "$STATE/ssh.json"
EXTRA="$SSX" run_helper report
check "ssh.json with junk in it: the report still goes, counting from now" sh -c "test $RC = 0 && jq -e '.list == []' '$STATE/ssh.json'"
# Without journald: rsyslog's /var/log/auth.log, its stamps in this server's own time (old style, no year) or RFC 3339.
new_env
mkdir -p "$SYSD/var/log"
oldstamp() { LC_ALL=C date -d "@$1" '+%b %e %H:%M:%S' 2>/dev/null || LC_ALL=C date -r "$1" '+%b %e %H:%M:%S'; }
isostamp() { date -u -d "@$1" '+%Y-%m-%dT%H:%M:%S' 2>/dev/null || date -u -r "$1" '+%Y-%m-%dT%H:%M:%S'; }
printf '{"last":"%s.000000","list":[]}\n' $((NOW - 600)) > "$STATE/ssh.json"
{
  printf '%s homelab sshd[1]: Accepted publickey for root from 203.0.113.60 port 1 ssh2\n' "$(oldstamp $((NOW - 900)))"
  printf '%s homelab sshd[2]: Accepted password for admin from 198.51.100.61 port 2 ssh2\n' "$(oldstamp $((NOW - 300)))"
  printf '%s.123456+00:00 homelab sshd-session[3]: Accepted publickey for root from 203.0.113.62 port 3 ssh2\n' "$(isostamp $((NOW - 200)))"
  printf '%s homelab CRON[4]: pam_unix(cron:session): session opened for user root\n' "$(oldstamp $((NOW - 100)))"
} > "$SYSD/var/log/auth.log"
run_helper report
jqt "no journald: auth.log's lines, either stamp, after the newest one read" "$(lastpost)" \
  '.health.logins == [{at: ($now - 300), u: "admin", ip: "198.51.100.61", m: "password"}, {at: ($now - 200), u: "root", ip: "203.0.113.62", m: "key"}]' --argjson now "$NOW"
jqt "  ssh.json: the RFC 3339 stamp's microseconds kept" "$STATE/ssh.json" '.last == "\($now - 200).123456"' --argjson now "$NOW"
new_env
printf '{"last":"%s.000000","list":[]}\n' $((NOW - 600)) > "$STATE/ssh.json"
run_helper report
check "no journald and no auth.log: no logins, the report goes" sh -c "test $RC = 0 && ! jq -e '.health | has(\"logins\")' '$(lastpost)'"
# Journald answers (it keeps this server's log: its files) with nothing from root's sshd: no sign-in. auth.log,
# where a line any program sent with sshd's tag lands too, isn't read then.
new_env
mkdir -p "$SYSD/var/log" "$SYSD/var/log/journal/0123456789abcdef"
: > "$SYSD/var/log/journal/0123456789abcdef/system.journal"
printf '{"last":"%s.000000","list":[]}\n' $((NOW - 600)) > "$STATE/ssh.json"
printf 'FAKE|%s.000010 homelab sshd[821]: Accepted publickey for root from 203.0.113.77 port 50031 ssh2\n' $((NOW - 70)) > "$T/sshlog"
printf '%s homelab sshd[821]: Accepted publickey for root from 203.0.113.77 port 50031 ssh2\n' "$(oldstamp $((NOW - 70)))" > "$SYSD/var/log/auth.log"
EXTRA="STUB_SSHLOG=$T/sshlog" run_helper report
check "journald with nothing from root's sshd: no sign-in, and auth.log (logger -t sshd lands there too) isn't read" sh -c "test $RC = 0 &&
  ! jq -e '.health | has(\"logins\")' '$(lastpost)'"
mv "$SYSD/var/log/journal" "$SYSD/run-journal"; mkdir -p "$SYSD/run/log"; mv "$SYSD/run-journal" "$SYSD/run/log/journal"
EXTRA="STUB_SSHLOG=$T/sshlog" run_helper report
check "  (the same where journald keeps it in /run only, Storage=volatile)" sh -c "test $RC = 0 && ! jq -e '.health | has(\"logins\")' '$(lastpost)'"
rm -rf "$SYSD/run/log/journal"
EXTRA="STUB_SSHLOG=$T/sshlog" run_helper report
jqt "  journalctl here, but no journal files (Storage=none, some containers): auth.log after all" "$(lastpost)" \
  '.health.logins == [{at: ($now - 70), u: "root", ip: "203.0.113.77", m: "key"}]' --argjson now "$NOW"

section "Runaway CPU (1.3.8): busy 15 minutes and more, and the program using the most of it"
# cpu <total> <not busy>: /proc/stat's "cpu" line (user nice system idle iowait irq softirq steal) adding up to them.
cpuline() { printf 'cpu  %s 0 0 %s 0 0 0 0 0 0\nbtime %s\nprocesses 99\n' $(( $1 - $2 )) "$2" "$BOOT" > "$SYSD/proc/stat"; }
# pstat <pid> <name> <ticks>: a program's /proc/<pid>/stat, its utime + stime the ticks.
pstat() { mkdir -p "$SYSD/proc/$1"; printf '%s (%s) S 1 1 1 0 -1 4194560 100 0 0 0 %s 0 0 0 20 0 1 0 100 1000 100\n' "$1" "$2" "$3" > "$SYSD/proc/$1/stat"; }
seedcpu() { jq -n --argjson now "$NOW" "$1" > "$STATE/cpu.json"; }
new_env
NOW=$(date +%s)
cpuline 100000 90000
run_helper report
jqt "the first reading: kept, nothing to say yet" "$STATE/cpu.json" '.t == 100000 and .i == 90000 and (has("run") | not)'
jqt "  (no cpu in the report)" "$(lastpost)" '.health | has("cpu") | not'
seedcpu '{at: ($now - 60), t: 100000, i: 90000}'
cpuline 110000 90500
pstat 10 xmrig 500; pstat 11 nginx 100
run_helper report
jqt "a busy minute (95%): a run starts at the last reading; each program's ticks kept" "$STATE/cpu.json" '.p == 95 and .run == ($now - 60) and .t == 110000' --argjson now "$NOW"
check "  cpu.procs: pid, ticks, name" sh -c "grep -qx '10 500 xmrig' '$STATE/cpu.procs' && grep -qx '11 100 nginx' '$STATE/cpu.procs'"
jqt "  under 15 minutes: no cpu in the report" "$(lastpost)" '.health | has("cpu") | not'
seedcpu '{at: ($now - 60), t: 100000, i: 90000, run: ($now - 1000), p: 95}'
cpuline 110000 90400
pstat 10 xmrig 9500; pstat 11 nginx 300; pstat 12 'web (odd) one' 50
run_helper report
jqt "busy 16 minutes: the run, this minute's share, the busiest program and its share of the whole CPU" "$(lastpost)" \
  '.health.cpu == {since: ($now - 1000), pct: 96, top: "xmrig", tp: 90}' --argjson now "$NOW"
check "  a name with spaces and brackets read whole, made plain" grep -qx '12 50 web__odd__one' "$STATE/cpu.procs"
cp "$STATE/cpu.json" "$T/cpu.before"
seedcpu '{at: ($now - 5), t: 110000, i: 90400, run: ($now - 1000), p: 96, top: "xmrig", tp: 90}'
cp "$STATE/cpu.json" "$T/cpu.soon"
cpuline 110100 90401
run_helper report
jqt "a report 5 seconds after the last (asked for soon): the last reading stands" "$(lastpost)" '.health.cpu == {since: ($now - 1000), pct: 96, top: "xmrig", tp: 90}' --argjson now "$NOW"
check "  (cpu.json not written)" cmp -s "$STATE/cpu.json" "$T/cpu.soon"
seedcpu '{at: ($now - 60), t: 100000, i: 90000, run: ($now - 1000), p: 96, top: "xmrig", tp: 90}'
cpuline 110000 92000
run_helper report
jqt "a calm minute (80%): the run ends, the programs' ticks dropped" "$STATE/cpu.json" '.p == 80 and (has("run") | not) and (has("top") | not)'
check "  (no cpu.procs, no cpu in the report)" sh -c "test ! -e '$STATE/cpu.procs' && ! jq -e '.health | has(\"cpu\")' '$(lastpost)'"
seedcpu '{at: ($now - 60), t: 100000, i: 90000, run: ($now - 1000), p: 96}'
cpuline 110000 90400
jq -n --argjson now "$NOW" '{id: "0123456789abcdef", to: "4", state: "running", step: "install", at: ($now - 300), kind: "security", ok: true}' > "$STATE/job.json"
run_helper report
jqt "busy while a job from pingaling runs (security updates): not counted, the run starts over after it" "$STATE/cpu.json" '.p == 96 and (has("run") | not)'
rm -f "$STATE/job.json"
seedcpu '{at: ($now - 60), t: 900000, i: 90000, run: ($now - 1000)}'
cpuline 110000 90400
run_helper report
jqt "a counter that went back (a reboot): starts over" "$STATE/cpu.json" '.t == 110000 and (has("run") | not) and (has("p") | not)'
seedcpu '{at: ($now - 4000), t: 100000, i: 90000, run: ($now - 5000)}'
run_helper report
jqt "  and so does a reading over half an hour old" "$STATE/cpu.json" '(has("run") | not) and .at >= $now' --argjson now "$NOW"
printf 'cpu  1 2 3\nbtime %s\n' "$BOOT" > "$SYSD/proc/stat"
rm -f "$STATE/cpu.json"
run_helper report
check "a /proc/stat without a full cpu line: nothing kept, the report goes" sh -c "test $RC = 0 && test ! -e '$STATE/cpu.json'"
seedcpu '{at: ($now - 60), t: 100000, i: 90000, run: ($now - 1000), p: 95}'
printf '10 500 xmrig\n' > "$STATE/cpu.procs"
cpuline 110000 90400
pstat 10 xmrig 9500
cp "$STATE/cpu.json" "$T/cpu.p0"
run_helper --print
jqt "--print shows the run too" "$T/out" '.health.cpu.since == ($now - 1000) and .health.cpu.top == "xmrig"' --argjson now "$NOW"
check "  and changes nothing (cpu.json as it was)" cmp -s "$STATE/cpu.json" "$T/cpu.p0"

section "MagicDNS boot trap and sign-in health (1.3.8): looked at every 5 minutes, read only"
new_env
NOW=$(date +%s)
run_helper report
jqt "no 100.100.100.100 in resolv.conf, Tailscale's accept-dns off: both false" "$(lastpost)" '.health.mdns == {rc: false, ad: false}'
jqt "  (kept in mdns.json with its time)" "$STATE/mdns.json" '.rc == 0 and .ad == 0 and .at >= $now' --argjson now "$NOW"
jqt "no oidc in headscale's config: no oidc in the report" "$(lastpost)" '.health | has("oidc") | not'
check "  (nothing asked of a provider)" sh -c "! grep -q 'openid-configuration' '$T/log/curl.argv'"
printf '# by tailscaled\nnameserver 100.100.100.100\nsearch tail.example.net\n' > "$SYSD/etc/resolv.conf"
rm -f "$STATE/mdns.json"
EXTRA="STUB_TS_CORPDNS=true" run_helper report
jqt "resolv.conf naming MagicDNS and accept-dns on: the trap, both ways" "$(lastpost)" '.health.mdns == {rc: true, ad: true}'
printf 'nameserver 192.168.1.1\n' > "$SYSD/etc/resolv.conf"
EXTRA="STUB_TS_CORPDNS=false" run_helper report
jqt "fixed a minute later: the last reading stands until 5 minutes have gone by" "$(lastpost)" '.health.mdns == {rc: true, ad: true}'
jq --argjson now "$NOW" '.at = ($now - 301)' "$STATE/mdns.json" > "$T/m.json" && mv "$T/m.json" "$STATE/mdns.json"
EXTRA="STUB_TS_CORPDNS=false" run_helper report
jqt "  then read again: fixed" "$(lastpost)" '.health.mdns == {rc: false, ad: false}'
rm -f "$STATE/mdns.json"
EXTRA="STUB_TS_CORPDNS=none" run_helper report
jqt "prefs without CorpDNS: only resolv.conf's word" "$(lastpost)" '.health.mdns == {rc: false}'
rm -f "$STATE/mdns.json"
EXTRA="STUB_TS_CORPDNS=fail" run_helper report
jqt "  and so with tailscale not answering" "$(lastpost)" '.health.mdns == {rc: false}'
printf '  # sign in\noidc:\n  issuer: "https://sso.example.net/realms/home/"\n  client_id: headscale\n  client_secret: "s3cr3t-do-not-send"\n' >> "$SYSD/etc/headscale/config.yaml"
: > "$T/log/curl.argv"
run_helper report
jqt "OpenID set: the provider answers its discovery document" "$(lastpost)" '.health.oidc == {h: "sso.example.net", ok: true}'
check "  (asked at the issuer's own address, https only)" grep -q -- "--proto =https .*https://sso.example.net/realms/home/.well-known/openid-configuration" "$T/log/curl.argv"
check "  (never the client secret, anywhere it sends or keeps)" sh -c "! grep -rq 's3cr3t-do-not-send' '$T/log'/post.*.json '$STATE'"
jq --argjson now "$NOW" '.at = ($now - 301)' "$STATE/oidc.json" > "$T/o.json" && mv "$T/o.json" "$STATE/oidc.json"
EXTRA="STUB_OIDC=down" run_helper report
jqt "the provider stops answering: not ok, since now" "$(lastpost)" '.health.oidc.ok == false and .health.oidc.h == "sso.example.net" and .health.oidc.since >= $now' --argjson now "$NOW"
jq --argjson now "$NOW" '.at = ($now - 301) | .since = ($now - 900)' "$STATE/oidc.json" > "$T/o.json" && mv "$T/o.json" "$STATE/oidc.json"
EXTRA="STUB_OIDC=down" run_helper report
jqt "  still not: since when it first didn't" "$(lastpost)" '.health.oidc == {h: "sso.example.net", ok: false, since: ($now - 900)}' --argjson now "$NOW"
jq --argjson now "$NOW" '.at = ($now - 301)' "$STATE/oidc.json" > "$T/o.json" && mv "$T/o.json" "$STATE/oidc.json"
EXTRA="STUB_OIDC=bad" run_helper report
jqt "  an answer that isn't a discovery document: still not ok" "$(lastpost)" '.health.oidc == {h: "sso.example.net", ok: false, since: ($now - 900)}' --argjson now "$NOW"
jq --argjson now "$NOW" '.at = ($now - 301)' "$STATE/oidc.json" > "$T/o.json" && mv "$T/o.json" "$STATE/oidc.json"
run_helper report
jqt "  and back: ok, the since dropped" "$(lastpost)" '.health.oidc == {h: "sso.example.net", ok: true}'
sed -i.bak 's|issuer: "https://sso.example.net/realms/home/"|issuer: http://sso.example.net|' "$SYSD/etc/headscale/config.yaml"
jq --argjson now "$NOW" '.at = ($now - 301)' "$STATE/oidc.json" > "$T/o.json" && mv "$T/o.json" "$STATE/oidc.json"
run_helper report
check "a plain-http issuer isn't asked: no oidc, its file gone" sh -c "! jq -e '.health | has(\"oidc\")' '$(lastpost)' && test ! -e '$STATE/oidc.json'"

# ------------------------------------------------------------------- backup
section "backup (1.1.0): each night, kept on this server only"
new_env
NB=$T/backups/nightly
run_helper backup
check "exits 0" test "$RC" = 0
A=$(ls "$NB"/headscale-*.tar.gz 2>/dev/null | head -n 1)
check "one archive, named by its UTC time" sh -c "test \$(ls '$NB' | wc -l) = 1 && ls '$NB' | grep -Eq '^headscale-[0-9]{8}T[0-9]{6}Z\\.tar\\.gz\$'"
check "its folders 0700 (root's alone), the archive 0600" test "$(mode "$T/backups")" = 700 -a "$(mode "$NB")" = 700 -a "$(mode "${A:-/nonexistent}")" = 600
check "holds the database copy, config.yaml, both private keys and a note" \
  test "$(tar -tzf "${A:-/nonexistent}" | sed 's|^\./||' | grep -v '^$' | sort | tr '\n' ' ')" = "backup.json config.yaml db.sqlite derp_server_private.key noise_private.key "
check "the database through sqlite3's online .backup, read-only (headscale keeps running), from its own folder" \
  grep -qx -- "-readonly ./db.sqlite .backup '$NB/.tmp-$(basename "${A:-x}" .tar.gz | sed 's/^headscale-//')/db.sqlite'" "$T/log/sqlite3.argv"
check "headscale never stopped" sh -c "! grep -qE 'stop|restart' '$T/log/systemctl.argv' 2>/dev/null"
check "the copy checked (PRAGMA integrity_check) and its devices counted" sh -c "grep -q 'PRAGMA integrity_check;' '$T/log/sqlite3.argv' && grep -q 'SELECT count(\*) FROM nodes;' '$T/log/sqlite3.argv'"
mkdir -p "$T/x" && tar -xzf "${A:-/nonexistent}" -C "$T/x" 2>/dev/null
check "the keys and config as they are" sh -c "cmp -s '$T/x/noise_private.key' '$SYSD/var/lib/headscale/noise_private.key' && cmp -s '$T/x/config.yaml' '$SYSD/etc/headscale/config.yaml'"
jqt "a note inside: when, which headscale, how many devices and users" "$T/x/backup.json" '.headscale == "0.29.6" and .nodes == 6 and .users == 2 and .host == "test-box"'
jqt "backup.json: at, ok, bytes, 6 devices" "$STATE/backup.json" '(.at | type) == "number" and .ok == true and .bytes > 0 and .nodes == 6 and (has("why") | not)'
check "says where, how big, how many devices" grep -q "^Backed up headscale ([0-9]* KB, 6 devices): $NB/headscale-" "$T/out"
check "no temporary folder left" sh -c "! ls -A '$NB' | grep -q '^\\.tmp'"
check "asked the network nothing" sh -c "! grep -q 'https://' '$T/log/curl.argv' 2>/dev/null"
run_helper --print
jqt "the report carries only how it went" "$T/out" '.health.backup | keys == ["at", "bytes", "nodes", "ok"]'
check "never the backup itself" sh -c "! grep -qE 'made-up|privkey|tar\\.gz' '$T/out'"
run_helper status
check "status: the last backup" grep -q "^  backup:     .*, [0-9]* KB, 6 devices, in $T/backups/nightly\$" "$T/out"

new_env
NB=$T/backups/nightly
mkdir -p "$NB"
for d in 01 02 03 04 05 06 07 08 09 10 11 12 13 14 15 16; do : > "$NB/headscale-202601${d}T033000Z.tar.gz"; done
: > "$NB/notes.txt"
run_helper backup
check "the newest 14 nights kept: the three oldest go" sh -c "test \$(ls '$NB' | grep -c '^headscale-') = 14 && test ! -e '$NB/headscale-20260103T033000Z.tar.gz' && test -e '$NB/headscale-20260104T033000Z.tar.gz'"
check "nothing else in the folder touched" test -e "$NB/notes.txt"

new_env
EXTRA="STUB_SQLITE_CHECK=row_7_missing_from_index" run_helper backup
check "integrity check fails: exit 1, no archive, no temporary folder" sh -c "test $RC = 1 && test -z \"\$(ls -A '$T/backups/nightly')\""
jqt "integrity check fails: noted, and why" "$STATE/backup.json" '.ok == false and (.why | test("integrity check"))'
run_helper --print
jqt "integrity check fails: the report says so" "$T/out" '.health.backup.ok == false and (.health.backup.why | test("integrity"))'
new_env
EXTRA="STUB_SQLITE_BACKUP=fail" run_helper backup
jqt "sqlite3 can't copy it: noted, with its words" "$STATE/backup.json" '.ok == false and (.why | test("couldn.t copy the database \\(Error: database is locked\\)"))'
new_env
EXTRA="STUB_DF_AVAIL=1000" run_helper backup
jqt "no room on the disk: noted, nothing written" "$STATE/backup.json" '.ok == false and (.why | test("isn.t room"))'
check "no room: nothing left behind" test -z "$(ls -A "$T/backups/nightly")"
new_env
rm -f "$SYSD/var/lib/headscale/db.sqlite"
run_helper backup
jqt "no database there: says where it looked" "$STATE/backup.json" '.ok == false and (.why | test("^headscale.s database wasn.t found at /"))'

new_env
printf 'database:\n  type: postgres\n  postgres:\n    host: 127.0.0.1\n' > "$SYSD/etc/headscale/config.yaml"
run_helper backup
check "Postgres: skipped, exit 0, says to use its own tools" sh -c "test $RC = 0 && grep -qx \"headscale uses PostgreSQL here; back it up with your own tools. Nothing was copied.\" '$T/out' && test ! -e '$T/log/sqlite3.argv'"
jqt "Postgres: noted as skipped" "$STATE/backup.json" '.skipped == "postgres" and (has("ok") | not)'

new_env
mkdir -p "$SYSD/srv/hs"
printf '# a custom layout\ndatabase:\n  type: "sqlite3"\n  sqlite:\n    path: "/srv/hs/tailnet.db"   # here\nnoise:\n  private_key_path: /srv/hs/noise.key\nderp:\n  server:\n    enabled: true\n    private_key_path: /srv/hs/derp.key\n' > "$SYSD/etc/headscale/config.yaml"
cp "$SYSD/var/lib/headscale/db.sqlite" "$SYSD/srv/hs/tailnet.db"
printf 'n\n' > "$SYSD/srv/hs/noise.key"; printf 'd\n' > "$SYSD/srv/hs/derp.key"
run_helper backup
A=$(ls "$T/backups/nightly"/headscale-*.tar.gz 2>/dev/null | head -n 1)
check "the database and keys where the config puts them" \
  test "$(tar -tzf "${A:-/nonexistent}" | sed 's|^\./||' | grep -v '^$' | sort | tr '\n' ' ')" = "backup.json config.yaml db.sqlite derp.key noise.key "
new_env
printf 'db_type: sqlite3\ndb_path: /var/lib/headscale/old.sqlite\n' > "$SYSD/etc/headscale/config.yaml"
cp "$SYSD/var/lib/headscale/db.sqlite" "$SYSD/var/lib/headscale/old.sqlite"
run_helper backup
check "an older config (db_path)" grep -q -- "^-readonly ./old.sqlite .backup" "$T/log/sqlite3.argv"

new_env 0.0.0.0:9090 compose headscale
mkdir -p "$T/hsconf" "$T/hsdata"
printf 'database:\n  type: sqlite\n  sqlite:\n    path: /var/lib/headscale/db.sqlite\n' > "$T/hsconf/config.yaml"
printf 'compose db\n' > "$T/hsdata/db.sqlite"; printf 'k\n' > "$T/hsdata/noise_private.key"
EXTRA="STUB_MOUNT_SRC=$T/hsconf STUB_DATA_SRC=$T/hsdata" run_helper backup
check "Docker: the database through the container's mount, on this server (from its own folder, 1.3.17 review)" grep -q -- "^-readonly ./db.sqlite .backup '$T/backups/nightly/" "$T/log/sqlite3.argv"
A=$(ls "$T/backups/nightly"/headscale-*.tar.gz 2>/dev/null | head -n 1)
check "Docker: config and the key there is, from the mounts" \
  test "$(tar -tzf "${A:-/nonexistent}" | sed 's|^\./||' | grep -v '^$' | sort | tr '\n' ' ')" = "backup.json config.yaml db.sqlite noise_private.key "

# 1.3.17 review: headscale's config, keys and database on this server's side of a Docker mount are never reached
# through a link (its container can write those folders: a link there could point anywhere here), as its rules file
# isn't. hs_denv [kind]: headscale in a container, its config folder mounted from $T/hsconf, its
# data from $T/hsdata (a database and both keys), the container's own view in $T/ctr (its config says so), a file of
# this server's own in $T/secret.
hs_denv() {
  new_env 0.0.0.0:9090 "${1:-compose}" headscale
  mkdir -p "$T/hsconf" "$T/hsdata" "$T/ctr/etc/headscale" "$T/outside"
  printf 'server_url: https://hs.example.net\nlisten_addr: 127.0.0.1:8080\ndatabase:\n  type: sqlite\n  sqlite:\n    path: %s\n%b' \
    "${HSD_DB:-/var/lib/headscale/db.sqlite}" "${HSD_MORE:-}" > "$T/hsconf/config.yaml"
  { printf '# the container own\n'; cat "$T/hsconf/config.yaml"; } > "$T/ctr/etc/headscale/config.yaml"
  printf 'SQLite format 3 (a made-up database)\n' > "$T/hsdata/db.sqlite"
  printf 'privkey:noise-in-the-mount\n' > "$T/hsdata/noise_private.key"
  printf 'privkey:derp-in-the-mount\n' > "$T/hsdata/derp_server_private.key"
  printf 'SECRET-of-this-server\n' > "$T/secret"
}
hdx() { printf 'STUB_MOUNT_SRC=%s STUB_DATA_SRC=%s STUB_CTR_ROOT=%s' "$T/hsconf" "$T/hsdata" "$T/ctr"; }
# The nightly archive's files (names, sorted), and the archive opened in $T/x.
nar_ls() { tar -tzf "$(ls "$T/backups/nightly"/headscale-*.tar.gz 2>/dev/null | head -n 1)" 2>/dev/null | sed 's|^\./||' | grep -v '^$' | sort | tr '\n' ' '; }
nar_x() { rm -rf "$T/x"; mkdir -p "$T/x"; tar -xzf "$(ls "$T/backups/nightly"/headscale-*.tar.gz 2>/dev/null | head -n 1)" -C "$T/x" 2>/dev/null || true; }
hs_denv
EXTRA="$(hdx)" run_helper backup
nar_x
check "Docker, plain files: the config and keys read on this side with dd's nofollow, each from its own folder" sh -c "test $RC = 0 &&
  grep -qx 'if=./config.yaml iflag=nofollow,nonblock bs=65536 count=17' '$T/log/dd.argv' &&
  grep -qx 'if=./noise_private.key iflag=nofollow,nonblock bs=65536 count=17' '$T/log/dd.argv' && grep -qx 'if=./derp_server_private.key iflag=nofollow,nonblock bs=65536 count=17' '$T/log/dd.argv'"
check "  all of them in the archive as they are, nothing left out" sh -c "test \"$(nar_ls)\" = 'backup.json config.yaml db.sqlite derp_server_private.key noise_private.key ' &&
  cmp -s '$T/x/config.yaml' '$T/hsconf/config.yaml' && cmp -s '$T/x/noise_private.key' '$T/hsdata/noise_private.key' && cmp -s '$T/x/db.sqlite' '$T/hsdata/db.sqlite' &&
  ! grep -q '^Left out' '$T/out' && ! grep -q 'exec headscale cat' '$T/log/docker.argv' && ! grep -q '^cp ' '$T/log/docker.argv'"
check "  (no key's bytes said anywhere)" sh -c "! grep -rq 'privkey:' '$T/out' '$T/err' '$STATE'"
hs_denv
rm -f "$T/hsconf/config.yaml"; ln -s "$T/secret" "$T/hsconf/config.yaml"
EXTRA="$(hdx)" run_helper backup
nar_x
check "the config a link (to a file of this server's): read inside the container instead (docker cp -L, 1.3.24), never opened on this side" sh -c "test $RC = 0 &&
  ! grep -q '^if=./config.yaml' '$T/log/dd.argv' && grep -qx 'cp -L headscale:/etc/headscale/config.yaml -' '$T/log/docker.argv' &&
  head -n 1 '$T/x/config.yaml' | grep -qx '# the container own' && ! grep -rq SECRET '$T/x'"
hs_denv
mkdir -p "$T/etcsrc" "$T/outside/headscale"; ln -s "$T/outside/headscale" "$T/etcsrc/headscale"
printf 'SECRET-of-this-server\n' > "$T/outside/headscale/config.yaml"
EXTRA="STUB_MOUNT_ONE=$T/etcsrc|/etc\\n$T/hsdata|/var/lib/headscale STUB_CTR_ROOT=$T/ctr" run_helper backup
nar_x
check "  a folder on the way a link: the same" sh -c "test $RC = 0 && ! grep -q '^if=./config.yaml' '$T/log/dd.argv' &&
  head -n 1 '$T/x/config.yaml' | grep -qx '# the container own' && ! grep -rq SECRET '$T/x'"
hs_denv
EXTRA="$(hdx) STUB_DD=busybox" run_helper backup
nar_x
check "  a dd without nofollow (busybox's): the config read inside the container; the keys too, none there: left out, and said" sh -c "test $RC = 0 &&
  head -n 1 '$T/x/config.yaml' | grep -qx '# the container own' && test \"$(nar_ls)\" = 'backup.json config.yaml db.sqlite ' &&
  grep -qx 'cp -L headscale:/var/lib/headscale/noise_private.key -' '$T/log/docker.argv' &&
  grep -qxF \"Left out of the backup: noise_private.key (this server's dd can't open it without following a link, and not readable inside its container), derp_server_private.key (this server's dd can't open it without following a link, and not readable inside its container).\" '$T/out'"
check "  (the database still backed up: sqlite3 from its own folder, no dd needed)" grep -q -- "^-readonly ./db.sqlite .backup" "$T/log/sqlite3.argv"
# hs_ctrkeys: the keys as headscale's container sees them (its own copies, in $T/ctr).
hs_ctrkeys() {
  mkdir -p "$T/ctr/var/lib/headscale"
  printf 'privkey:noise-inside-the-container\n' > "$T/ctr/var/lib/headscale/noise_private.key"
  printf 'privkey:derp-inside-the-container\n' > "$T/ctr/var/lib/headscale/derp_server_private.key"
}
hs_denv; hs_ctrkeys
EXTRA="$(hdx) STUB_DD=busybox" run_helper backup
nar_x
check "  the keys there inside the container: read there (busybox's way), in the archive, nothing left out" sh -c "test $RC = 0 &&
  test \"$(nar_ls)\" = 'backup.json config.yaml db.sqlite derp_server_private.key noise_private.key ' &&
  grep -qx 'privkey:noise-inside-the-container' '$T/x/noise_private.key' && grep -qx 'privkey:derp-inside-the-container' '$T/x/derp_server_private.key' &&
  ! grep -q '^Left out' '$T/out' && ! grep -q '^if=./noise_private.key' '$T/log/dd.argv'"
check "  (no key's bytes said anywhere)" sh -c "! grep -rq 'privkey:' '$T/out' '$T/err' '$STATE'"
# 1.3.24 (the 1.3.7 server review's third bug): headscale's own image has no shell and no cat, so 1.3.17-1.3.23's
# `docker exec cat` read nothing there. docker cp -L needs nothing in the container.
hs_denv; hs_ctrkeys
EXTRA="$(hdx) STUB_DD=busybox STUB_CTR_NOCAT=1" run_helper backup
nar_x
check "headscale's own image (no shell, no cat), a dd without nofollow: its config and keys read inside it with docker cp -L, nothing left out (1.3.24)" sh -c "test $RC = 0 &&
  test \"$(nar_ls)\" = 'backup.json config.yaml db.sqlite derp_server_private.key noise_private.key ' &&
  head -n 1 '$T/x/config.yaml' | grep -qx '# the container own' && grep -qx 'privkey:noise-inside-the-container' '$T/x/noise_private.key' &&
  grep -qx 'privkey:derp-inside-the-container' '$T/x/derp_server_private.key' && ! grep -q '^Left out' '$T/out' &&
  grep -qx 'cp -L headscale:/etc/headscale/config.yaml -' '$T/log/docker.argv' && ! grep -q '^exec headscale cat' '$T/log/docker.argv'"
check "  (each copy 0600, no key's bytes said anywhere)" sh -c "! grep -rq 'privkey:' '$T/out' '$T/err' '$STATE'"
hs_denv
mkdir -p "$T/ctr/srv/conf"; mv "$T/ctr/etc/headscale/config.yaml" "$T/ctr/srv/conf/config.yaml"; ln -s /srv/conf/config.yaml "$T/ctr/etc/headscale/config.yaml"
EXTRA="$(hdx) STUB_DD=busybox STUB_CTR_NOCAT=1" run_helper backup
nar_x
check "  its config a link inside the container (to its own /srv/conf): followed there, as headscale reads it" sh -c "test $RC = 0 &&
  head -n 1 '$T/x/config.yaml' | grep -qx '# the container own' && ! grep -qF 'config.yaml (' '$T/out'"
hs_denv
rm -f "$T/hsconf/config.yaml"; ln -s "$T/secret" "$T/hsconf/config.yaml"
rm -f "$T/ctr/etc/headscale/config.yaml"; ln -s "$T/secret" "$T/ctr/etc/headscale/config.yaml"
EXTRA="$(hdx)" run_helper backup
check "  a link there to a path of this server's: followed inside the container only (nothing there), never read here" sh -c "test $RC = 0 &&
  test \"$(nar_ls)\" = 'backup.json db.sqlite derp_server_private.key noise_private.key ' && ! grep -rq SECRET '$T/backups' '$T/out' '$T/err' &&
  grep -qxF \"Left out of the backup: config.yaml (headscale's config couldn't be read).\" '$T/out' && ! grep -q '^exec headscale cat' '$T/log/docker.argv'"
hs_denv
rm -f "$T/hsconf/config.yaml"; ln -s "$T/secret" "$T/hsconf/config.yaml"
rm -f "$T/ctr/etc/headscale/config.yaml"; mkdir -p "$T/ctr/etc/headscale/config.yaml"
EXTRA="$(hdx)" run_helper backup
check "  a folder there in its place: not a plain file, never read as one" sh -c "test $RC = 0 &&
  test \"$(nar_ls)\" = 'backup.json db.sqlite derp_server_private.key noise_private.key ' &&
  grep -qxF \"Left out of the backup: config.yaml (headscale's config couldn't be read).\" '$T/out' && ! grep -q '^exec headscale cat' '$T/log/docker.argv'"
hs_denv; hs_ctrkeys
EXTRA="$(hdx) STUB_DD=busybox STUB_CTR_NOCP=1" run_helper backup
nar_x
check "  a docker with no cp -L (Podman's): cat inside the container, as before" sh -c "test $RC = 0 &&
  test \"$(nar_ls)\" = 'backup.json config.yaml db.sqlite derp_server_private.key noise_private.key ' &&
  head -n 1 '$T/x/config.yaml' | grep -qx '# the container own' && grep -qx 'exec headscale cat /etc/headscale/config.yaml' '$T/log/docker.argv'"
hs_denv
rm -f "$T/hsconf/config.yaml"; ln -s "$T/secret" "$T/hsconf/config.yaml"; rm -f "$T/ctr/etc/headscale/config.yaml"
EXTRA="$(hdx)" run_helper backup
check "the config a link, and none inside the container: never read as empty; left out and said" sh -c "test $RC = 0 && test \"$(nar_ls)\" = 'backup.json db.sqlite derp_server_private.key noise_private.key ' &&
  grep -qxF \"Left out of the backup: config.yaml (headscale's config couldn't be read).\" '$T/out'"
hs_denv
rm -f "$T/hsconf/config.yaml"; ln -s "$T/secret" "$T/hsconf/config.yaml"
{ cat "$T/ctr/etc/headscale/config.yaml"; head -c 1100000 /dev/zero | tr '\0' '#'; echo; } > "$T/ctr/etc/headscale/big.yaml"; mv "$T/ctr/etc/headscale/big.yaml" "$T/ctr/etc/headscale/config.yaml"
EXTRA="$(hdx)" run_helper backup
check "  one over 1 MB inside the container: not read (never cut short), and said" sh -c "test $RC = 0 && test \"$(nar_ls)\" = 'backup.json db.sqlite derp_server_private.key noise_private.key ' &&
  grep -qxF \"Left out of the backup: config.yaml (headscale's config couldn't be read).\" '$T/out'"
hs_denv
rm -f "$T/hsdata/noise_private.key"; ln -s "$T/secret" "$T/hsdata/noise_private.key"
EXTRA="$(hdx)" run_helper backup
nar_x
check "the noise key a link: never copied; left out of the archive, and said" sh -c "test $RC = 0 && test \"$(nar_ls)\" = 'backup.json config.yaml db.sqlite derp_server_private.key ' &&
  grep -qx 'Left out of the backup: noise_private.key (reached through a link, and not readable inside its container).' '$T/out' && ! grep -rq SECRET '$T/x' &&
  ! grep -q '^if=./noise_private.key' '$T/log/dd.argv'"
jqt "  (in backup.json too; the report carries only how it went, as before)" "$STATE/backup.json" '.ok == true and .left == "noise_private.key (reached through a link, and not readable inside its container)"'
hs_denv; hs_ctrkeys
rm -f "$T/hsdata/noise_private.key"; ln -s "$T/secret" "$T/hsdata/noise_private.key"
EXTRA="$(hdx)" run_helper backup
nar_x
check "  its own copy there inside the container: read there instead, never through the link" sh -c "test $RC = 0 &&
  grep -qx 'privkey:noise-inside-the-container' '$T/x/noise_private.key' && grep -qx 'privkey:derp-in-the-mount' '$T/x/derp_server_private.key' &&
  ! grep -q '^Left out' '$T/out' && ! grep -rq SECRET '$T/x'"
HSD_MORE='noise:\n  private_key_path: /var/lib/headscale/keys/noise.key\nderp:\n  server:\n    private_key_path: /var/lib/headscale/../secret\n' hs_denv
mkdir -p "$T/outside/keys"; printf 'SECRET-of-this-server\n' > "$T/outside/keys/noise.key"; ln -s "$T/outside/keys" "$T/hsdata/keys"
EXTRA="$(hdx)" run_helper backup
nar_x
check "  a key's folder a link, a key's path that climbs out of the mount (..): both left out, and said" sh -c "test $RC = 0 && test \"$(nar_ls)\" = 'backup.json config.yaml db.sqlite ' &&
  grep -qx 'Left out of the backup: noise.key (reached through a link, and not readable inside its container), secret (not a plain file inside its mount, and not readable inside its container).' '$T/out' &&
  ! grep -rq SECRET '$T/x'"
hs_denv
printf 'SQLite format 3 SECRET-of-this-server\n' > "$T/secret"; rm -f "$T/hsdata/db.sqlite"; ln -s "$T/secret" "$T/hsdata/db.sqlite"
EXTRA="$(hdx)" run_helper backup
check "the database a link: never opened; the backup fails, and says why" sh -c "test $RC = 1 && ! grep -q '\\.backup' '$T/log/sqlite3.argv' 2>/dev/null && test -z \"\$(ls -A '$T/backups/nightly')\""
check "  (in its words)" grep -qxF "The backup failed: headscale's database at $T/hsdata/db.sqlite is reached through a link, so it wasn't copied." "$T/err"
jqt "  (backup.json, as a failed backup says it)" "$STATE/backup.json" '.ok == false and (.why | startswith("headscale'"'"'s database at "))'
HSD_DB=/var/lib/headscale/data/db.sqlite hs_denv
mkdir -p "$T/outside/data"; printf 'SQLite format 3 SECRET-of-this-server\n' > "$T/outside/data/db.sqlite"; ln -s "$T/outside/data" "$T/hsdata/data"
EXTRA="$(hdx)" run_helper backup
check "  its folder a link: the same, never opened" sh -c "test $RC = 1 && ! grep -q '\\.backup' '$T/log/sqlite3.argv' 2>/dev/null &&
  grep -qxF \"The backup failed: headscale's database at $T/hsdata/data/db.sqlite is reached through a link, so it wasn't copied.\" '$T/err'"
HSD_DB=/data/db.sqlite hs_denv
EXTRA="$(hdx)" run_helper backup
check "its database where no mount of its container holds it: no database found, said plainly; never a backup without it" sh -c "test $RC = 1 &&
  grep -qxF \"The backup failed: headscale's database wasn't found.\" '$T/err' && test -z \"\$(ls -A '$T/backups/nightly' 2>/dev/null)\""

# Follow-up to the 1.3.17 review: a server's own headscale (no container). Its own user can write its folder
# (/var/lib/headscale, its keys), and a config named by -c may sit in one like it, so a link there could point at any
# file of this server's: its config and keys are read only the no-link way (bm_take), a link followed only where no one
# but root could have left it, never a pipe. The tests' own user stands for root; a folder others can write is 0777.
# bm_env: the usual .deb layout (HSB: headscale's own folder), a file of this server's own in $T/secret.
bm_env() {
  new_env
  HSB=$SYSD/var/lib/headscale
  printf 'SECRET-of-this-server\n' > "$T/secret"
}
bm_env
run_helper backup
nar_x
check "a server's own headscale, plain files: the config and keys read with dd's nofollow, each from its own folder" sh -c "test $RC = 0 &&
  grep -qx 'if=./config.yaml iflag=nofollow,nonblock bs=65536 count=17' '$T/log/dd.argv' &&
  grep -qx 'if=./noise_private.key iflag=nofollow,nonblock bs=65536 count=17' '$T/log/dd.argv' && grep -qx 'if=./derp_server_private.key iflag=nofollow,nonblock bs=65536 count=17' '$T/log/dd.argv'"
check "  all of them in the archive as they are, nothing left out" sh -c "test \"$(nar_ls)\" = 'backup.json config.yaml db.sqlite derp_server_private.key noise_private.key ' &&
  cmp -s '$T/x/config.yaml' '$SYSD/etc/headscale/config.yaml' && cmp -s '$T/x/noise_private.key' '$HSB/noise_private.key' &&
  cmp -s '$T/x/derp_server_private.key' '$HSB/derp_server_private.key' && ! grep -q '^Left out' '$T/out'"
check "  the key copies root's own, 0600 (never the original's owner and mode)" test "$(mode "$T/x/noise_private.key")" = 600 -a "$(mode "$T/x/derp_server_private.key")" = 600
check "  (no key's bytes said anywhere)" sh -c "! grep -rq 'privkey:' '$T/out' '$T/err' '$STATE'"
bm_env
chmod 0777 "$HSB"; rm -f "$HSB/noise_private.key"; ln -s "$T/secret" "$HSB/noise_private.key"
run_helper backup
nar_x
check "the noise key a link in a folder others can write (headscale's own user's): never followed; left out, and said" sh -c "test $RC = 0 &&
  test \"$(nar_ls)\" = 'backup.json config.yaml db.sqlite derp_server_private.key ' &&
  grep -qx 'Left out of the backup: noise_private.key (reached through a link).' '$T/out' && ! grep -rq SECRET '$T/x' &&
  ! grep -qE '^if=./(noise_private.key|secret) ' '$T/log/dd.argv'"
jqt "  (in backup.json too)" "$STATE/backup.json" '.ok == true and .left == "noise_private.key (reached through a link)"'
bm_env
chmod 0777 "$SYSD/etc/headscale"; rm -f "$SYSD/etc/headscale/config.yaml"; ln -s "$T/secret" "$SYSD/etc/headscale/config.yaml"
run_helper backup
nar_x
check "  the config a link there: never read, nor taken as an empty one; left out, and said" sh -c "test $RC = 0 &&
  test \"$(nar_ls)\" = 'backup.json db.sqlite derp_server_private.key noise_private.key ' &&
  grep -qxF \"Left out of the backup: config.yaml (headscale's config couldn't be read).\" '$T/out' && ! grep -rq SECRET '$T/x' &&
  ! grep -q '^if=./secret ' '$T/log/dd.argv'"
bm_env
printf 'noise:\n  private_key_path: /var/lib/headscale/keys/noise.key\n' >> "$SYSD/etc/headscale/config.yaml"
mkdir -p "$T/outside/keys"; printf 'SECRET-of-this-server\n' > "$T/outside/keys/noise.key"
chmod 0777 "$HSB"; ln -s "$T/outside/keys" "$HSB/keys"
run_helper backup
nar_x
check "  a key's folder a link there: the same" sh -c "test $RC = 0 && test \"$(nar_ls)\" = 'backup.json config.yaml db.sqlite derp_server_private.key ' &&
  grep -qx 'Left out of the backup: noise.key (reached through a link).' '$T/out' && ! grep -rq SECRET '$T/x'"
bm_env
rm -f "$HSB/noise_private.key"; mkfifo "$HSB/noise_private.key"
run_helper backup
nar_x
check "  a pipe for a key: never opened (nothing waits on it); left out, and said" sh -c "test $RC = 0 &&
  test \"$(nar_ls)\" = 'backup.json config.yaml db.sqlite derp_server_private.key ' &&
  grep -qx 'Left out of the backup: noise_private.key (not a plain file).' '$T/out'"
bm_env
mkdir -p "$SYSD/srv/hs"
mv "$SYSD/etc/headscale/config.yaml" "$SYSD/srv/hs/config.yaml"; ln -s "$SYSD/srv/hs/config.yaml" "$SYSD/etc/headscale/config.yaml"
mv "$HSB/noise_private.key" "$SYSD/srv/hs/noise_private.key"; ln -s ../../../srv/hs/noise_private.key "$HSB/noise_private.key"
run_helper backup
nar_x
check "an admin's own links (root's, in folders only root can write): followed as before, read where they point" sh -c "test $RC = 0 &&
  test \"$(nar_ls)\" = 'backup.json config.yaml db.sqlite derp_server_private.key noise_private.key ' && ! grep -q '^Left out' '$T/out' &&
  cmp -s '$T/x/config.yaml' '$SYSD/srv/hs/config.yaml' && cmp -s '$T/x/noise_private.key' '$SYSD/srv/hs/noise_private.key' &&
  grep -qx 'if=./config.yaml iflag=nofollow,nonblock bs=65536 count=17' '$T/log/dd.argv'"
bm_env
mkdir -p "$SYSD/srv/hs"; chmod 1777 "$HSB"
mv "$HSB/noise_private.key" "$SYSD/srv/hs/noise_private.key"; ln -s "$SYSD/srv/hs/noise_private.key" "$HSB/noise_private.key"
run_helper backup
nar_x
check "  root's own link in a sticky folder others can write (none of them can move it): the same" sh -c "test $RC = 0 &&
  cmp -s '$T/x/noise_private.key' '$SYSD/srv/hs/noise_private.key' && ! grep -q '^Left out' '$T/out'"
bm_env
EXTRA="STUB_DD=busybox" run_helper backup
nar_x
check "a dd without nofollow (busybox's): the config and keys read from their own folders all the same, nothing left out" sh -c "test $RC = 0 &&
  test \"$(nar_ls)\" = 'backup.json config.yaml db.sqlite derp_server_private.key noise_private.key ' && ! grep -q '^Left out' '$T/out' &&
  cmp -s '$T/x/config.yaml' '$SYSD/etc/headscale/config.yaml' && cmp -s '$T/x/noise_private.key' '$HSB/noise_private.key'"
bm_env
chmod 0777 "$HSB"; rm -f "$HSB/noise_private.key"; ln -s "$T/secret" "$HSB/noise_private.key"
EXTRA="STUB_DD=busybox" run_helper backup
nar_x
check "  a link others could have left still never followed" sh -c "test $RC = 0 &&
  grep -qx 'Left out of the backup: noise_private.key (reached through a link).' '$T/out' && ! grep -rq SECRET '$T/x'"
# Headscale's database the same way: it (or its -wal or -shm) a link there, nothing of it is copied, nor the
# backup made; an admin's own link is followed.
for where in '' -wal -shm; do
  bm_env
  chmod 0777 "$HSB"; rm -f "$HSB/db.sqlite$where"; ln -s "$T/secret" "$HSB/db.sqlite$where"
  run_helper backup
  check "the nightly backup, db.sqlite$where a link in headscale's own folder: never read through, the backup failed, said" sh -c "test $RC = 1 &&
    grep -qxF \"The backup failed: headscale's database at $HSB/db.sqlite is reached through a link, so it wasn't copied.\" '$T/err' &&
    ! grep -rq SECRET '$T/backups' && test ! -e '$T/log/sqlite3.argv'"
done
bm_env
mkdir -p "$SYSD/srv/hs"; mv "$HSB/db.sqlite" "$SYSD/srv/hs/db.sqlite"; ln -s ../../../srv/hs/db.sqlite "$HSB/db.sqlite"
run_helper backup
nar_x
check "  an admin's own link to it (root's, where only root writes): followed, copied where it points" sh -c "test $RC = 0 &&
  cmp -s '$T/x/db.sqlite' '$SYSD/srv/hs/db.sqlite'"

# Review 2026-11-04: a policy kept in a file goes in the nightly archive too, as in an update's backup.
new_env
printf 'database:\n  type: sqlite\n  sqlite:\n    path: /var/lib/headscale/db.sqlite\npolicy:\n  mode: file\n  path: /etc/headscale/acl.hujson\n' > "$SYSD/etc/headscale/config.yaml"
printf '{"acls": []}\n' > "$SYSD/etc/headscale/acl.hujson"
run_helper backup
A=$(ls "$T/backups/nightly"/headscale-*.tar.gz 2>/dev/null | head -n 1)
check "a policy file: in the archive" sh -c "tar -tzf '${A:-/nonexistent}' | sed 's|^\./||' | grep -qx acl.hujson"
new_env
printf 'acl_policy_path: /etc/headscale/old-acl.hujson\n' >> "$SYSD/etc/headscale/config.yaml"
printf '{}\n' > "$SYSD/etc/headscale/old-acl.hujson"
run_helper backup
A=$(ls "$T/backups/nightly"/headscale-*.tar.gz 2>/dev/null | head -n 1)
check "an older config's acl_policy_path: in the archive" sh -c "tar -tzf '${A:-/nonexistent}' | sed 's|^\./||' | grep -qx old-acl.hujson"

# Review 2026-11-04: an update or rollback still holding the lock after 5 minutes: tonight's backup is skipped.
new_env
mkdir -p "$T/flockbin"
printf '#!/bin/sh\nprintf "%%s\\n" "$*" >> "$STUB_DIR/flock.argv"\nexit 1\n' > "$T/flockbin/flock"
chmod 755 "$T/flockbin/flock"
EXTRA="PATH=$T/flockbin:$TPATH" run_helper backup
check "the lock held: exit 0, says so, waited 5 minutes" sh -c "test $RC = 0 && grep -q \"skipping tonight's backup\" '$T/err' && grep -qx -- '-w 300 9' '$T/log/flock.argv'"
check "the lock held: nothing copied, no archive, no note" sh -c "test ! -e '$T/log/sqlite3.argv' && test -z \"\$(ls -A '$T/backups/nightly' 2>/dev/null)\" && test ! -e '$STATE/backup.json'"

# --------------------------------------------------------- update headscale
section "update headscale (1.1.0, spec 06 13.3)"
ELL='…'
# up_env <kind> [container]: headscale 0.29.5 runs, the watcher knows 0.29.6.
up_env() {
  new_env 0.0.0.0:9090 "$1" "${2:-}"
  printf '0.29.5\n' > "$T/log/hsver"
  printf '{"headscale":"0.29.6"}\n' > "$STATE/latest.json"
  printf 'db-before\n' > "$SYSD/var/lib/headscale/db.sqlite"
  printf 'wal-before\n' > "$SYSD/var/lib/headscale/db.sqlite-wal"
  DBF=$SYSD/var/lib/headscale/db.sqlite
}
upd() { ls -d "$T/backups"/headscale-*-* 2>/dev/null | head -n 1; }
TYPED=$ROOTTMP/typed-y
printf 'y\n' > "$TYPED"
# The compose project's labels and mounts, in this test's folder.
cx() { printf 'STUB_COMPOSE_LABEL=%s STUB_MOUNT_SRC=%s STUB_DATA_SRC=%s' "$T/compose.yaml" "$T/hsconf" "$T/hsdata"; }
untouched() { test ! -e "$T/log/dpkg.argv" && ! grep -qE '^(stop|start|restart) ' "$T/log/systemctl.argv" 2>/dev/null && test -z "$(upd)" && test ! -e "$STATE/update.json"; }

up_env deb
run_helper report
jqt "the watcher's answer: the newest headscale it knows, kept for the update" "$STATE/latest.json" '. == {headscale: "0.29.6"}'
EXTRA="STUB_MIGRATE_DB=$DBF" run_helper update headscale
check ".deb: exits 0" test "$RC" = 0
B=$(upd)
check ".deb: says each step, one line each" sh -c "grep -qx 'Backing up headscale 0.29.5 $ELL done ([0-9]* KB)' '$T/out' &&
  grep -qx 'Installing 0.29.6 $ELL done' '$T/out' &&
  grep -qx 'Checking headscale $ELL healthy: /health answers, all 10 devices listed' '$T/out' &&
  grep -qx 'headscale 0.29.6 is running. The backup is kept 14 days:' '$T/out' && grep -qx '  $B' '$T/out'"
check ".deb: the release and its checksums from headscale's GitHub, and the running one's package (the way back)" \
  test "$(sed 's|.*/download/||' "$T/log/github.urls" | tr '\n' ' ')" = "v0.29.6/checksums.txt v0.29.6/headscale_0.29.6_linux_amd64.deb v0.29.5/checksums.txt v0.29.5/headscale_0.29.5_linux_amd64.deb "
check ".deb: stopped for the backup, installed with dpkg -i, started again" sh -c "grep -qx 'stop headscale' '$T/log/systemctl.argv' &&
  grep -q -- '^-i --force-confold .*/new.deb\$' '$T/log/dpkg.argv' && grep -qx 'restart headscale' '$T/log/systemctl.argv' && test \$(cat '$T/log/hsver') = 0.29.6"
check ".deb: the backup folder 0700, named for where it came from and when" sh -c "test \$(basename '$B' | grep -cE '^headscale-0\\.29\\.5-[0-9]{8}T[0-9]{6}Z\$') = 1 && test \$(stat -c %a '$B' 2>/dev/null || stat -f %Lp '$B') = 700"
check ".deb: the database as it was (and its -wal), the config and both keys" sh -c "test \"\$(cat '$B/db.sqlite')\" = db-before && test \"\$(cat '$B/db.sqlite-wal')\" = wal-before &&
  test -e '$B/config.yaml' -a -e '$B/noise_private.key' -a -e '$B/derp_server_private.key'"
jqt ".deb: how.json" "$B/how.json" '.from == "0.29.5" and .to == "0.29.6" and .kind == "deb" and (.at | type) == "number" and .bytes > 0 and .db == "db.sqlite"'
jqt ".deb: update.json says how it went" "$STATE/update.json" '.ok == true and .from == "0.29.5" and .to == "0.29.6" and .detail == "healthy: /health answers, all 10 devices listed" and .backup == $b' --arg b "$B"
run_helper status
check ".deb: status names the last update" grep -q "^  update:     .*, 0.29.5 to 0.29.6: healthy: /health answers, all 10 devices listed$" "$T/out"
run_helper --print
jqt "the report carries the last update" "$T/out" '.update | .ok == true and .to == "0.29.6" and (.at | type) == "number"'
check "the lock is the report's" grep -q "pingaling-helper.lock" "$HELPER"

up_env binary
EXTRA="STUB_DPKG=1"
printf '#!/bin/sh\n# headscale-binary 0.29.5\necho v0.29.5\n' > "$SYSD/usr/bin/headscale" 2>/dev/null || { mkdir -p "$SYSD/usr/bin"; printf '#!/bin/sh\n# headscale-binary 0.29.5\necho v0.29.5\n' > "$SYSD/usr/bin/headscale"; }
chmod 755 "$SYSD/usr/bin/headscale"; rm -f "$T/log/hsver"
EXTRA="STUB_HS_BIN=$SYSD/usr/bin/headscale" run_helper update headscale
check "binary: exits 0, 0.29.6 in its place" sh -c "test $RC = 0 && grep -q '^# headscale-binary 0.29.6' '$SYSD/usr/bin/headscale'"
check "binary: the old one kept beside it" grep -q '^# headscale-binary 0.29.5' "$SYSD/usr/bin/headscale.pingaling-old"
check "binary: from the release's own file, checked" grep -q 'v0.29.6/headscale_0.29.6_linux_amd64$' "$T/log/github.urls"
check "binary: restarted" grep -qx 'restart headscale' "$T/log/systemctl.argv"
jqt "binary: recorded" "$STATE/update.json" '.ok == true and .to == "0.29.6"'
check "binary: the release's own file checked today's config first (1.3.16)" sh -c "grep -q '^configtest -c ' '$T/log/configtest.argv' && grep -q '^HEADSCALE_DATABASE_SQLITE_PATH=.*/cfgcheck/db.sqlite\$' '$T/log/configtest.env'"
EXTRA=''

up_env compose headscale
mkdir -p "$T/hsconf" "$T/hsdata"
printf 'database:\n  type: sqlite\n  sqlite:\n    path: /var/lib/headscale/db.sqlite\n' > "$T/hsconf/config.yaml"
printf 'db-before\n' > "$T/hsdata/db.sqlite"
printf 'services:\n  headscale:\n    image: headscale/headscale:0.29.5   # pinned\n    restart: unless-stopped\n  web:\n    image: example/web:1.2.3\n' > "$T/compose.yaml"
EXTRA="$(cx)" run_helper update headscale
check "compose: exits 0" test "$RC" = 0
check "compose: the image tag set in the compose file, the rest as it was" sh -c "grep -qx '    image: headscale/headscale:0.29.6' '$T/compose.yaml' && grep -qx '    image: example/web:1.2.3' '$T/compose.yaml' && grep -qx '    restart: unless-stopped' '$T/compose.yaml'"
check "compose: the old file kept as .pingaling-bak" grep -q 'headscale/headscale:0.29.5' "$T/compose.yaml.pingaling-bak"
check "compose: the image checked, headscale stopped, then up -d" sh -c "grep -qx 'manifest inspect headscale/headscale:0.29.6' '$T/log/docker.argv' &&
  grep -qx 'compose -f $T/compose.yaml -p homelab stop headscale' '$T/log/docker.argv' && grep -qx 'compose -f $T/compose.yaml -p homelab up -d headscale' '$T/log/docker.argv'"
check "compose: the database through the container's mount" test "$(cat "$(upd)/db.sqlite")" = db-before
check "compose: nothing from GitHub (the image is the release)" test ! -e "$T/log/github.urls"
check "compose: the new image checked today's config first, headscale's own mounts read-only (1.3.16)" \
  grep -q -- "^run --rm --volumes-from [A-Za-z0-9_.-]*:ro -v .*/cfgcheck:/pingaling-check .*-e HEADSCALE_DATABASE_SQLITE_PATH=/pingaling-check/db.sqlite .*-e HEADSCALE_DISABLE_CHECK_UPDATES=true headscale/headscale:0.29.6 configtest -c /pingaling-check/config.yaml\$" "$T/log/configtest.argv"
up_env compose headscale
mkdir -p "$T/hsconf" "$T/hsdata"
printf 'db-before\n' > "$T/hsdata/db.sqlite"
# (1.3.17 review: a config it can't read isn't checked at all, so this one has one.)
printf 'database:\n  type: sqlite\n  sqlite:\n    path: /var/lib/headscale/db.sqlite\n' > "$T/hsconf/config.yaml"
printf 'services:\n  headscale:\n    image: headscale/headscale:0.29.5\n' > "$T/compose.yaml"
EXTRA="$(cx) STUB_CONFIGTEST_RC=124" run_helper update headscale
check "compose: a config check out of time is said, and the update goes on" sh -c "test $RC = 0 && grep -qx 'Checking that headscale 0.29.6 accepts your config $ELL skipped (it took over 180 seconds)' '$T/out' && grep -qx '    image: headscale/headscale:0.29.6' '$T/compose.yaml'"
up_env compose headscale
mkdir -p "$T/hsconf" "$T/hsdata"
printf 'db-before\n' > "$T/hsdata/db.sqlite"
# (1.3.17 review: a config it can't read isn't checked at all, so this one has one.)
printf 'database:\n  type: sqlite\n  sqlite:\n    path: /var/lib/headscale/db.sqlite\n' > "$T/hsconf/config.yaml"
printf 'services:\n  headscale:\n    image: headscale/headscale:0.29.5\n' > "$T/compose.yaml"
EXTRA="$(cx) STUB_CONFIGTEST_RC=125" run_helper update headscale
check "compose: Docker can't make the check's container: said, and the update goes on" grep -qxF "Checking that headscale 0.29.6 accepts your config $ELL skipped (the new program wouldn't start here)" "$T/out"
up_env compose headscale
mkdir -p "$T/hsconf" "$T/hsdata"
printf 'db-before\n' > "$T/hsdata/db.sqlite"
printf 'services:\n  headscale:\n    image: "headscale/headscale:latest"\n' > "$T/compose.yaml"
EXTRA="$(cx)" run_helper update headscale
check "compose: an unpinned latest is pinned, and it says so" sh -c "grep -qx '    image: headscale/headscale:0.29.6' '$T/compose.yaml' &&
  grep -qx \"headscale's image was headscale/headscale:latest; it's pinned to headscale/headscale:0.29.6 now, so it changes only when you update it.\" '$T/out'"

# 1.3.17 review: the update's backup, its config check and a rollback take headscale's database, keys and config the
# same safe way (hs_denv's files, as an update finds them: 0.29.5 in its compose project).
hs_uenv() {
  hs_denv
  printf '0.29.5\n' > "$T/log/hsver"
  printf '{"headscale":"0.29.6"}\n' > "$STATE/latest.json"
  printf 'services:\n  headscale:\n    image: headscale/headscale:0.29.5\n' > "$T/compose.yaml"
}
hux() { printf '%s STUB_COMPOSE_LABEL=%s' "$(hdx)" "$T/compose.yaml"; }
hs_uenv
EXTRA="$(hux)" run_helper update headscale
B=$(upd)
check "compose, plain files: updated; the database, keys and config in its backup as they are, nothing left out" sh -c "test $RC = 0 &&
  cmp -s '$B/db.sqlite' '$T/hsdata/db.sqlite' && cmp -s '$B/noise_private.key' '$T/hsdata/noise_private.key' &&
  cmp -s '$B/derp_server_private.key' '$T/hsdata/derp_server_private.key' && cmp -s '$B/config.yaml' '$T/hsconf/config.yaml' && ! grep -q '^Left out' '$T/out'"
check "  the config check's own folder got the keys the same way" sh -c "grep -qx noise.key '$T/log/cfgcheck.ls' && grep -qx derp.key '$T/log/cfgcheck.ls' &&
  grep -qx 'privkey:noise-in-the-mount' '$T/log/cfgcheck.keys'"
check "  (no key's bytes said anywhere: its words, its notes, the backup's own note)" sh -c "! grep -rq 'privkey:' '$T/out' '$T/err' '$STATE' '$B/how.json'"
hs_uenv
rm -f "$T/hsdata/noise_private.key"; ln -s "$T/secret" "$T/hsdata/noise_private.key"
EXTRA="$(hux)" run_helper update headscale
B=$(upd)
check "compose, the noise key a link: updated; it's left out of the backup and the config check, and said" sh -c "test $RC = 0 &&
  grep -qx '    image: headscale/headscale:0.29.6' '$T/compose.yaml' && test ! -e '$B/noise_private.key' && test -e '$B/derp_server_private.key' &&
  grep -qx 'Left out of the backup: noise_private.key (reached through a link, and not readable inside its container).' '$T/out' && ! grep -qx noise.key '$T/log/cfgcheck.ls' &&
  grep -qx 'Checking that headscale 0.29.6 accepts your config $ELL passed' '$T/out'"
check "  (what it points to never copied anywhere)" sh -c "! grep -rq SECRET '$B' '$T/log/cfgcheck.keys' '$T/out' '$T/err'"
HSD_MORE='noise:\n  private_key_path: /var/lib/headscale/../secret\n' hs_uenv
EXTRA="$(hux)" run_helper update headscale
B=$(upd)
check "  a key's path that climbs out of the mount (..): the same" sh -c "test $RC = 0 && test ! -e '$B/secret' &&
  grep -qx 'Left out of the backup: secret (not a plain file inside its mount, and not readable inside its container).' '$T/out' && ! grep -qx noise.key '$T/log/cfgcheck.ls' &&
  ! grep -rq SECRET '$B' '$T/log/cfgcheck.keys'"
hs_uenv
EXTRA="$(hux) STUB_DD=busybox" run_helper update headscale
B=$(upd)
check "compose, a dd without nofollow (busybox's), no keys inside the container: updated; the database still copied (cp -P), the keys left out and said" sh -c "test $RC = 0 &&
  cmp -s '$B/db.sqlite' '$T/hsdata/db.sqlite' && test ! -e '$B/noise_private.key' && test ! -e '$B/derp_server_private.key' &&
  grep -qxF \"Left out of the backup: noise_private.key (this server's dd can't open it without following a link, and not readable inside its container), derp_server_private.key (this server's dd can't open it without following a link, and not readable inside its container).\" '$T/out'"
check "  (the config read inside the container; the config check ran without the keys)" sh -c "head -n 1 '$B/config.yaml' | grep -qx '# the container own' &&
  ! grep -q '\\.key\$' '$T/log/cfgcheck.ls' && grep -qx 'Checking that headscale 0.29.6 accepts your config $ELL passed' '$T/out'"
hs_uenv; hs_ctrkeys
EXTRA="$(hux) STUB_DD=busybox" run_helper update headscale
B=$(upd)
check "  the keys there inside the container: read there for the backup and the config check, nothing left out" sh -c "test $RC = 0 &&
  grep -qx 'privkey:noise-inside-the-container' '$B/noise_private.key' && grep -qx 'privkey:derp-inside-the-container' '$B/derp_server_private.key' &&
  grep -qx noise.key '$T/log/cfgcheck.ls' && grep -qx derp.key '$T/log/cfgcheck.ls' && grep -qx 'privkey:noise-inside-the-container' '$T/log/cfgcheck.keys' &&
  ! grep -q '^Left out' '$T/out'"
check "  (taken while headscale still ran: read inside it before it was stopped for the backup)" sh -c "
  k=\$(grep -n '^cp -L headscale:/var/lib/headscale/noise_private.key -\$' '$T/log/docker.argv' | tail -n 1 | cut -d: -f1) &&
  s=\$(grep -n ' stop headscale\$' '$T/log/docker.argv' | head -n 1 | cut -d: -f1) && test -n \"\$k\" && test -n \"\$s\" && test \"\$k\" -lt \"\$s\""
check "  (no key's bytes said anywhere)" sh -c "! grep -rq 'privkey:' '$T/out' '$T/err' '$STATE' '$B/how.json'"
HSD_DB=/data/db.sqlite hs_uenv
EXTRA="$(hux)" run_helper update headscale
check "compose, its database where no mount of its container holds it: no database found, said plainly; nothing stopped or changed" sh -c "test $RC = 1 &&
  grep -qxF \"headscale's database wasn't found, so there'd be nothing to back up. Nothing was changed.\" '$T/err' &&
  grep -qx '    image: headscale/headscale:0.29.5' '$T/compose.yaml' && ! grep -q ' stop headscale\$' '$T/log/docker.argv' && test -z \"$(upd)\""
hs_uenv
printf 'SQLite format 3 SECRET-of-this-server\n' > "$T/secret"; rm -f "$T/hsdata/db.sqlite"; ln -s "$T/secret" "$T/hsdata/db.sqlite"
EXTRA="$(hux)" run_helper update headscale
check "compose, the database a link: the config check skipped and the backup fails, saying why; nothing else changed" sh -c "test $RC = 1 &&
  grep -qxF \"Checking that headscale 0.29.6 accepts your config $ELL skipped (headscale's database is reached through a link)\" '$T/out' &&
  grep -qxF \"Backing up headscale 0.29.5 $ELL failed: couldn't copy headscale's database (reached through a link). Starting headscale again; nothing else was changed.\" '$T/out' &&
  grep -qx '    image: headscale/headscale:0.29.5' '$T/compose.yaml'"
check "  (what it points to never read: not in the backup, nor the check's folder; untouched)" sh -c "! grep -rq SECRET '$T/backups' &&
  ! grep -q '\\.backup' '$T/log/sqlite3.argv' 2>/dev/null && test \"\$(cat '$T/secret')\" = 'SQLite format 3 SECRET-of-this-server'"
jqt "  (update.json says it)" "$STATE/update.json" '.ok == false and .detail == "the backup failed: couldn'"'"'t copy the database (reached through a link)"'
hs_uenv
rm -f "$T/hsconf/config.yaml" "$T/ctr/etc/headscale/config.yaml"; ln -s "$T/secret" "$T/hsconf/config.yaml"
EXTRA="$(hux)" run_helper update headscale
check "compose, the config a link and none inside the container: never checked as an empty one; left out of the backup, said" sh -c "test $RC = 0 &&
  grep -qxF \"Checking that headscale 0.29.6 accepts your config $ELL skipped (couldn't read the config)\" '$T/out' &&
  grep -qxF \"Left out of the backup: config.yaml (headscale's config couldn't be read).\" '$T/out' && test ! -e '$(upd)/config.yaml' && ! grep -rq SECRET '$T/backups'"
hs_uenv
EXTRA="$(hux)" run_helper update headscale
printf 'db-after\n' > "$T/hsdata/db.sqlite"
I0=$(ls -i "$T/hsdata/db.sqlite" | awk '{ print $1 }')
INPUT=$TYPED EXTRA="$(hux)" run_helper rollback headscale
K=$(ls -d "$(upd)"/replaced-* 2>/dev/null | head -n 1)
check "compose rollback: the backup's database written over today's in place, from its own folder; today's kept first" sh -c "test $RC = 0 &&
  test \"\$(cat '$T/hsdata/db.sqlite')\" = 'SQLite format 3 (a made-up database)' && test \"$I0\" = \"\$(ls -i '$T/hsdata/db.sqlite' | awk '{ print \$1 }')\" &&
  test \"\$(cat '${K:-/nonexistent}/db.sqlite')\" = db-after"
hs_uenv
EXTRA="$(hux)" run_helper update headscale
printf 'SQLite format 3 SECRET-of-this-server\n' > "$T/secret"; rm -f "$T/hsdata/db.sqlite"; ln -s "$T/secret" "$T/hsdata/db.sqlite"
INPUT=$TYPED EXTRA="$(hux)" run_helper rollback headscale
check "  the database a link by then: never written through it, nor copied; said before anything stops" sh -c "test $RC = 1 &&
  grep -qxF \"headscale's database at $T/hsdata/db.sqlite is reached through a link, so nothing was changed.\" '$T/err' &&
  test \"\$(cat '$T/secret')\" = 'SQLite format 3 SECRET-of-this-server' && ! grep -rq SECRET '$T/backups'"

# (Follow-up to the 1.3.17 review) A server's own headscale: a key a link in its own folder, which others can write.
up_env deb
printf 'SECRET-of-this-server\n' > "$T/secret"
chmod 0777 "$SYSD/var/lib/headscale"; rm -f "$SYSD/var/lib/headscale/noise_private.key"; ln -s "$T/secret" "$SYSD/var/lib/headscale/noise_private.key"
EXTRA="STUB_MIGRATE_DB=$DBF" run_helper update headscale
B=$(upd)
check ".deb, the noise key a link in headscale's own folder: updated; never followed, left out of the backup, said" sh -c "test $RC = 0 &&
  test ! -e '$B/noise_private.key' && cmp -s '$B/derp_server_private.key' '$SYSD/var/lib/headscale/derp_server_private.key' &&
  cmp -s '$B/config.yaml' '$SYSD/etc/headscale/config.yaml' && grep -qx 'Left out of the backup: noise_private.key (reached through a link).' '$T/out' &&
  ! grep -rq SECRET '$T/backups' && test \"\$(cat '$T/log/hsver')\" = 0.29.6"
check "  the backup's copies of the config and key root's own, 0600" test "$(mode "$B/derp_server_private.key")" = 600 -a "$(mode "$B/config.yaml")" = 600

# 06 15.4: a health failure rolls back, the database restored.
up_env deb
EXTRA="STUB_BAD_VERSION=0.29.6 STUB_MIGRATE_DB=$DBF" run_helper update headscale
check "unhealthy after: exit 1" test "$RC" = 1
check "unhealthy after: says so, rolls back, says it's healthy again" sh -c "grep -qx 'Checking headscale $ELL not healthy: /health answered 503' '$T/out' &&
  grep -qx 'Rolling back to 0.29.5 $ELL done' '$T/out' && grep -qx 'headscale 0.29.5 is running again, with its database from before: healthy: /health answers.' '$T/out'"
check "unhealthy after: the old package back on" sh -c "test \"\$(grep -c -- '^-i ' '$T/log/dpkg.argv')\" = 2 && tail -n 1 '$T/log/dpkg.argv' | grep -q '/old.deb\$' && test \$(cat '$T/log/hsver') = 0.29.5"
check "unhealthy after: the database put back as it was (the new one's changes gone), its -wal too" \
  sh -c "test \"\$(cat '$DBF')\" = db-before && test \"\$(cat '$DBF-wal')\" = wal-before"
jqt "unhealthy after: recorded" "$STATE/update.json" '.ok == false and .detail == "0.29.6 wasn'"'"'t healthy (/health answered 503), so it rolled back to 0.29.5 by itself"'
up_env deb
EXTRA="STUB_DPKG_FAIL=1" run_helper update headscale
check "the install itself fails: rolled back, exit 1" sh -c "test $RC = 1 && grep -qx 'Installing 0.29.6 $ELL failed' '$T/out' && grep -q 'running again' '$T/out' && test \"\$(cat '$DBF')\" = db-before"

# Review 2026-11-04: headscale's own package starts headscale as it installs, so after the old package goes back
# on, headscale is stopped again and the database goes back only once it's really down.
up_env deb
EXTRA="STUB_BAD_VERSION=0.29.6 STUB_MIGRATE_DB=$DBF" run_helper update headscale
check "rollback: stopped again right after the old package's install, before the database went back" \
  sh -c "sed -n '/^#dpkg -i old.deb\$/,\$p' '$T/log/systemctl.argv' | sed -n 2p | grep -qx 'stop headscale'"
check "  (and started once the database was back)" sh -c "tail -n 1 '$T/log/systemctl.argv' | grep -qx 'start headscale'"
up_env deb
EXTRA="STUB_BAD_VERSION=0.29.6 STUB_MIGRATE_DB=$DBF STUB_HS_STOP_FAILS=1" run_helper update headscale
check "rollback: headscale won't stop, so nothing is copied over a database in use (it says so, the backup kept)" \
  sh -c "test $RC = 1 && test \"\$(cat '$DBF')\" != db-before && grep -q \"headscale wouldn't stop, so its database wasn't put back\" '$T/err' && test -d '$(upd)'"

# Review 2026-11-04: killed partway, headscale is started again; a closed SSH session doesn't stop the update.
up_env deb
EXTRA="STUB_SIGNAL_ON_STOP=TERM" run_helper update headscale
check "killed while headscale is stopped: exit 1, headscale started again" sh -c "test $RC = 1 && tail -n 1 '$T/log/systemctl.argv' | grep -qx 'start headscale'"
jqt "killed while headscale is stopped: recorded" "$STATE/update.json" '.ok == false and .detail == "stopped partway; headscale was started again"'
up_env deb
EXTRA="STUB_SIGNAL_ON_STOP=HUP" run_helper update headscale
check "the SSH session closes partway: the update carries on" test "$RC" = 0
jqt "  (and finishes)" "$STATE/update.json" '.ok == true and .to == "0.29.6"'

# Review 2026-11-04: a device that joins during the update isn't a failure; one that's gone still is.
jq '. + [.[0] | .id = 99 | .name = "new-phone"]' "$FIX/list.json" > "$ROOTTMP/list-11.json"
jq '.[1:]' "$FIX/list.json" > "$ROOTTMP/list-9.json"
up_env deb
EXTRA="STUB_LIST_ON=0.29.6:$ROOTTMP/list-11.json" run_helper update headscale
check "a device joins during the update: still healthy, updated" sh -c "test $RC = 0 && grep -qx 'Checking headscale $ELL healthy: /health answers, all 10 devices listed' '$T/out' && test \$(cat '$T/log/hsver') = 0.29.6"
up_env deb
EXTRA="STUB_LIST_ON=0.29.6:$ROOTTMP/list-9.json" run_helper update headscale
check "a device missing after the update: rolled back, and it says how many" sh -c "test $RC = 1 &&
  grep -qx 'Checking headscale $ELL not healthy: it lists 9 devices, fewer than the 10 before' '$T/out' && test \$(cat '$T/log/hsver') = 0.29.5"

# Review 2026-11-04: --to needs its version (it used to mean the newest one).
up_env deb
run_helper update headscale --to
check "--to with nothing after it: the usage line, nothing touched" sh -c "test $RC = 2 && grep -q '^usage: sudo pingaling-helper update headscale' '$T/err'" && check "  (untouched)" untouched
run_helper update headscale --to=
check "--to= with nothing after it: the same" sh -c "test $RC = 2 && grep -q '^usage: ' '$T/err'" && check "  (untouched too)" untouched

# 06 15.4: a checksum mismatch touches nothing.
up_env deb
EXTRA="STUB_CORRUPT=headscale_0.29.6_linux_amd64.deb" run_helper update headscale
check "checksum mismatch: exit 1, says so" sh -c "test $RC = 1 && grep -qx \"headscale_0.29.6_linux_amd64.deb didn't match its checksum from headscale's release, so nothing was changed.\" '$T/err'"
check "checksum mismatch: nothing touched (no stop, no install, no backup, no record)" untouched
up_env deb
EXTRA="STUB_CORRUPT=headscale_0.29.5_linux_amd64.deb" run_helper update headscale
check "the way back doesn't check out: nothing touched" sh -c "test $RC = 1 && grep -q 'headscale_0.29.5_linux_amd64.deb didn' '$T/err'" && check "  (still nothing touched)" untouched

# 06 15.4: a newer minor without --to is refused.
up_env deb
printf '{"headscale":"0.30.0"}\n' > "$STATE/latest.json"
run_helper update headscale
check "a newer minor without --to: refused, with the notes and the command" sh -c "test $RC = 1 &&
  grep -qx 'https://github.com/juanfont/headscale/releases/tag/v0.30.0, then run: sudo pingaling-helper update headscale --to 0.30.0' '$T/err' && grep -qx 'Nothing was changed.' '$T/err'"
check "  nothing touched" untouched
run_helper update headscale --to 0.30.0
check "--to a newer minor, nothing typed: not done" sh -c "test $RC = 1 && grep -q 'headscale 0.30 can change its config. Read the notes first: https://github.com/juanfont/headscale/releases/tag/v0.30.0 Continue? \[y/N\]' '$T/out' && grep -qx 'Nothing was changed.' '$T/out'"
check "  nothing touched" untouched
INPUT=$TYPED run_helper update headscale --to 0.30.0
check "--to a newer minor and a typed y: done" sh -c "test $RC = 0 && test \$(cat '$T/log/hsver') = 0.30.0"
check "  0.30: its own check config, which writes nothing (no copies, no overrides)" sh -c "grep -q '^check config ' '$T/log/configtest.argv' && ! grep -q '^configtest' '$T/log/configtest.argv' && ! grep -q '^HEADSCALE_' '$T/log/configtest.env' 2>/dev/null"

up_env deb
printf '0.29.6\n' > "$T/log/hsver"
run_helper update headscale
check "already there: says so, exit 0, nothing touched" sh -c "test $RC = 0 && grep -qx 'headscale 0.29.6 is already installed.' '$T/out'" && check "  (untouched)" untouched
up_env deb
run_helper update headscale --to 0.29.4
check "never a downgrade (that's rollback)" sh -c "test $RC = 1 && grep -q 'sudo pingaling-helper rollback headscale' '$T/err'" && check "  (untouched)" untouched
up_env deb
EXTRA="STUB_HSLOCAL=503" run_helper update headscale
check "not healthy now: nothing changed" sh -c "test $RC = 1 && grep -qx \"headscale isn't healthy right now, so nothing was changed.\" '$T/err'" && check "  (untouched)" untouched
# 1.3.3 (found filming One-tap, 2026-11-18): headscale serving its own TLS answers only https, so the check before the
# update asks /health over https too, as the checks after it already did.
up_env deb
printf 'tls_cert_path: /etc/headscale/cert.pem\ntls_key_path: /etc/headscale/key.pem\n' >> "$SYSD/etc/headscale/config.yaml"
EXTRA="STUB_HTTPS_ONLY=1" run_helper update headscale
check "headscale serving its own TLS: the update's first check asks over https, and it updates" sh -c "test $RC = 0 && test \$(cat '$T/log/hsver') = 0.29.6"
check "  (never plain http to its listener)" sh -c "! grep -q 'http://[^ ]*/health' '$T/log/curl.argv'"
# 1.3.4: headscale's own Let's Encrypt certificate answers only when asked by name, so the helper asks by that name and
# connects to its local listener (curl --resolve), for the report and the update alike.
new_env
printf 'server_url: https://hs.example.net\nlisten_addr: 0.0.0.0:443\ntls_letsencrypt_hostname: "hs.example.net"\ndatabase:\n  type: sqlite\n  sqlite:\n    path: /var/lib/headscale/db.sqlite\n' > "$SYSD/etc/headscale/config.yaml"
EXTRA="STUB_SNI_ONLY=1" run_helper --print
jqt "headscale's own Let's Encrypt certificate: /health answers, asked by its name" "$T/out" '.health.hsLocal == 200'
check "  (by name, to this server's own listener)" grep -qE -- '--resolve hs\.example\.net:([0-9]+):127\.0\.0\.1 .*https://hs\.example\.net:\1/health$' "$T/log/curl.argv"
up_env deb
printf 'listen_addr: 0.0.0.0:443\ntls_letsencrypt_hostname: hs.example.net\n' >> "$SYSD/etc/headscale/config.yaml"
EXTRA="STUB_SNI_ONLY=1" run_helper update headscale
check "Let's Encrypt headscale: the update checks it by name and updates" sh -c "test $RC = 0 && test \$(cat '$T/log/hsver') = 0.29.6"
up_env deb
EXTRA="STUB_MACHINE=armv7l" run_helper update headscale
check "not amd64 or arm64: nothing changed" sh -c "test $RC = 1 && grep -q 'for amd64 and arm64; this server is armv7l' '$T/err'" && check "  (untouched)" untouched
up_env deb
EXTRA="STUB_DF_AVAIL=1000" run_helper update headscale
check "no room for the backup: nothing changed" sh -c "test $RC = 1 && grep -q \"There isn't room for the backup\" '$T/err'" && check "  (untouched)" untouched
up_env deb
run_helper update headscale --dry-run
check "--dry-run: every check and download, nothing changed" sh -c "test $RC = 0 && grep -q '^Dry run: headscale 0.29.5 → 0.29.6 checks out' '$T/out' && test \$(wc -l < '$T/log/github.urls') = 4" && check "  (untouched)" untouched
check "--dry-run: and the new release accepts today's config (1.3.16)" grep -q ', it accepts your config). Nothing was changed.$' "$T/out"

# 1.3.16: before anything changes, the new release checks today's config itself, on copies.
up_env deb
EXTRA="STUB_MIGRATE_DB=$DBF" run_helper update headscale
check "config check: the new release checks today's config first, and it passes" sh -c "test $RC = 0 && grep -qx 'Checking that headscale 0.29.6 accepts your config $ELL passed' '$T/out' && test \$(cat '$T/log/hsver') = 0.29.6"
check "  (before the backup: headscale wasn't stopped for it)" awk '/accepts your config/ { a = NR } /^Backing up headscale/ { b = NR } END { exit !(a && b && a < b) }' "$T/out"
check "  (the package opened apart with dpkg-deb -x; its own headscale ran configtest -c the config)" sh -c "grep -q -- '^-x .*/new.deb .*/cfgcheck/pkg\$' '$T/log/dpkg-deb.argv' && grep -q '^configtest -c ' '$T/log/configtest.argv'"
check "  (on copies: the database, keys and socket in its own folder, its update check off)" sh -c "grep -q '^HEADSCALE_DATABASE_SQLITE_PATH=.*/cfgcheck/db.sqlite\$' '$T/log/configtest.env' &&
  grep -q '^HEADSCALE_NOISE_PRIVATE_KEY_PATH=.*/cfgcheck/noise.key\$' '$T/log/configtest.env' && grep -q '^HEADSCALE_DERP_SERVER_PRIVATE_KEY_PATH=.*/cfgcheck/derp.key\$' '$T/log/configtest.env' &&
  grep -q '^HEADSCALE_UNIX_SOCKET=.*/cfgcheck/hs.sock\$' '$T/log/configtest.env' && grep -qx 'HEADSCALE_DISABLE_CHECK_UPDATES=true' '$T/log/configtest.env'"
check "  (the database copied with sqlite3's own .backup, read-only, from its own folder)" grep -q -- "^-readonly ./db.sqlite .backup '.*/cfgcheck/db.sqlite'\$" "$T/log/sqlite3.argv"
CFGOUT=$ROOTTMP/configtest-fail.txt
printf '2026-12-05T10:00:00Z INF Opening database database=sqlite3\n\033[31m2026-12-05T10:00:01Z FTL\033[0m Error initializing error="failed to load ACL policy: unknown field autogroup:danger"\n' > "$CFGOUT"
up_env deb
EXTRA="STUB_CONFIGTEST_FAIL=$CFGOUT" run_helper update headscale
check "config check says no: exit 1, and it says so" sh -c "test $RC = 1 && grep -qx 'Checking that headscale 0.29.6 accepts your config $ELL failed' '$T/out'"
check "  in headscale's own words, plainly (no colors, no log stamp), said as the access rules' (1.3.17)" grep -qxF "headscale 0.29.6 didn't accept your access rules, so nothing was changed: failed to load ACL policy: unknown field autogroup:danger" "$T/err"
check "  nothing touched: no stop, no install, no backup, no record" untouched
check "  (0.29.5 still runs, its database as it was)" sh -c "test \$(cat '$T/log/hsver') = 0.29.5 && test \"\$(cat '$DBF')\" = db-before"
up_env deb
EXTRA="STUB_CONFIGTEST_FAIL=Error:_dns.base_domain_must_not_be_part_of_server_url_domain,_which_would_leave_the_server_and_its_DERP_unreachable_from_every_device_on_it" run_helper update headscale
check "  a long reason: at most 110 characters" sh -c "test $RC = 1 && grep -q 'nothing was changed: Error:_dns.base_domain' '$T/err' && test \$(tail -n 1 '$T/err' | sed 's/.*was changed: //' | tr -d '\n' | wc -c) -le 110"
up_env deb
EXTRA="STUB_MIGRATE_DB=$DBF STUB_DPKG_DEB_FAIL=1" run_helper update headscale
check "config check that can't run (the package won't open apart): said, and the update goes on" sh -c "test $RC = 0 && grep -q 'accepts your config $ELL skipped (couldn' '$T/out' && test \$(cat '$T/log/hsver') = 0.29.6"
up_env deb
EXTRA="STUB_MIGRATE_DB=$DBF STUB_SQLITE_BACKUP=fail" run_helper update headscale
check "  sqlite3 can't copy the database for it: said, the update goes on, nothing run on the real one" sh -c "grep -q 'accepts your config $ELL skipped (sqlite3 couldn' '$T/out' && test ! -e '$T/log/configtest.argv'"

# 06 15.4: plain docker run gets the official commands.
up_env docker headscale
run_helper update headscale
check "docker run: headscale's own commands, nothing done" sh -c "test $RC = 0 && grep -qx '  docker pull headscale/headscale:0.29.6' '$T/out' &&
  grep -q 'docker stop, docker rm, your docker run' '$T/out' && ! grep -q 'compose' '$T/log/docker.argv'" && check "  (untouched)" untouched

# 06 15.4: Postgres is refused without --no-backup.
up_env deb
printf 'database:\n  type: postgres\n' > "$SYSD/etc/headscale/config.yaml"
run_helper update headscale
check "Postgres: refused, with what to do" sh -c "test $RC = 1 && grep -qx 'headscale uses PostgreSQL here. Back it up with your own tools, then run with --no-backup.' '$T/err'" && check "  (untouched)" untouched
run_helper update headscale --no-backup
check "Postgres with --no-backup: updated, no backup" sh -c "test $RC = 0 && grep -qx 'No backup (--no-backup).' '$T/out' && test -z \"\$(ls -d '$T/backups'/headscale-*-* 2>/dev/null)\" && grep -qx 'headscale 0.29.6 is running.' '$T/out'"

# 06 15.4: backups pruned after 14 days, at most 5.
up_env deb
now=$(date +%s)
mkdir -p "$T/backups/headscale-0.29.1-$(stamp_at $((now - 20 * 86400)))"
for i in 1 2 3 4 5; do mkdir -p "$T/backups/headscale-0.29.$i-$(stamp_at $((now - i * 86400)))"; done
mkdir -p "$T/backups/nightly"
run_helper update headscale
check "pruned: none older than 14 days, the newest 5 (this one first)" sh -c "test \$(ls -d '$T/backups'/headscale-*-* | wc -l) = 5 &&
  test ! -e '$T/backups/headscale-0.29.1-$(stamp_at $((now - 20 * 86400)))' && test ! -e '$T/backups/headscale-0.29.5-$(stamp_at $((now - 5 * 86400)))' && test -d '$T/backups/nightly'"

# rollback headscale: the newest backup's version and database, after a typed y.
up_env deb
run_helper update headscale
printf 'db-after\n' > "$DBF"
run_helper rollback headscale
check "rollback: nothing typed, nothing done" sh -c "test $RC = 1 && grep -q \"This puts back headscale 0.29.5 and its database from .* Devices added or changed since then leave headscale (today's database is kept beside the backup). Continue? \[y/N\]\" '$T/out' && test \"\$(cat '$DBF')\" = db-after"
INPUT=$TYPED run_helper rollback headscale
check "rollback: a typed y puts back 0.29.5 and its database" sh -c "test $RC = 0 && test \$(cat '$T/log/hsver') = 0.29.5 && test \"\$(cat '$DBF')\" = db-before &&
  grep -q '^headscale 0.29.5 is running again, with its database from ' '$T/out'"
jqt "rollback: recorded" "$STATE/update.json" '.ok == true and .from == "0.29.6" and .to == "0.29.5" and (.detail | test("^put back 0.29.5 and the .* backup by hand$"))'
K=$(ls -d "$(upd)"/replaced-* 2>/dev/null | head -n 1)
check "rollback: the database it replaced kept beside the backup first, its -wal too (review 2026-11-04)" \
  sh -c "test -n '$K' && test \"\$(cat '$K/db.sqlite')\" = db-after && test -e '$K/db.sqlite-wal' && test \"\$(stat -c %a '$K' 2>/dev/null || stat -f %Lp '$K')\" = 700"
check "  (and says where)" grep -qx "The database it replaced is kept 14 days, with the backup: $K" "$T/out"
up_env deb
run_helper rollback headscale --yes
check "rollback with no backup: says so" sh -c "test $RC = 1 && grep -q \"There's no backup from an update to put back\" '$T/err'"

# ------------------------------------------------- relay maps (1.3.23)
section "relay maps (1.3.23): read as headscale reads them, before anything starts it again"
# rm_env [kind] [container]: headscale 0.29.5 as up_env, its config listing relay maps (derp.paths, RMP: YAML lines
# under derp:, the default one list item); rm_map <file> <printf format>: one of them, under /etc/headscale (in its
# mount for Docker).
RMP='  paths:\n    - /etc/headscale/derp.yaml\n'
rm_env() {
  up_env "${1:-deb}" "${2:-}"
  RMD=$SYSD/etc/headscale
  if [ "${1:-deb}" = compose ]; then
    RMD=$T/hsconf
    mkdir -p "$T/hsconf" "$T/hsdata"
    printf 'database:\n  type: sqlite\n  sqlite:\n    path: /var/lib/headscale/db.sqlite\n' > "$T/hsconf/config.yaml"
    printf 'db-before\n' > "$T/hsdata/db.sqlite"
    printf 'services:\n  headscale:\n    image: headscale/headscale:0.29.5\n' > "$T/compose.yaml"
  fi
  printf "derp:\n  server:\n    enabled: false\n$RMP  auto_update_enabled: true\n" >> "$RMD/config.yaml"
  mkdir -p "$SYSD/proc/sys/kernel/random"
  printf '11111111-2222-3333-4444-555555555555\n' > "$SYSD/proc/sys/kernel/random/boot_id"
  printf 'ID=ubuntu\nVERSION_ID="24.04"\n' > "$SYSD/etc/os-release"
}
rm_map() { printf "$2" > "$RMD/$1"; }
RMOK='# the home relay\nregions:\n  900:\n    regionid: 900\n    regioncode: home\n    regionname: Larkspire\n    nodes:\n      - name: 900a\n        regionid: 900\n        hostname: relay.example.net\n        ipv4: 192.0.2.10\n        stunport: 3478\n        stunonly: false\n        derpport: 443\n  901:\n    regionid: 901\n    regionname: "Quillport office"\n    nodes:\n    - name: 901a\n      regionid: 901\n      hostname: relay2.example.net\n      canport80: yes\n'
RMQ='regions:\n  "900":\n    regionid: 900\n    nodes:\n      - name: 900a\n        hostname: relay.example.net\n'
RML="Checking headscale's relay maps $ELL"
RMY="$RML passed (without a YAML syntax check: neither yq nor python3 with PyYAML is here)"
RMPY="PINGALING_HELPER_PY=$STUBS/py-yaml"
RMQW="The relay map /etc/headscale/derp.yaml has region \"900\" in quotes (line 2); headscale needs a plain number there, so it won't start."

rm_env; rm_map derp.yaml "$RMOK"
EXTRA="STUB_MIGRATE_DB=$DBF $RMPY" run_helper update headscale
check "a relay map headscale reads: passed, and the update goes on" sh -c "test $RC = 0 && grep -qxF \"$RML passed\" '$T/out' && test \$(cat '$T/log/hsver') = 0.29.6"
check "  (said before the config check)" awk -v l="$RML" 'index($0, l) == 1 { a = NR } /accepts your config/ { b = NR } END { exit !(a && b && a < b) }' "$T/out"
check "  (PyYAML read a copy here, isolated: python3 -I)" grep -q '^-I .*/rm\.map$' "$T/log/py.argv"
rm_env; rm_map derp.yaml "$RMOK"
EXTRA="STUB_MIGRATE_DB=$DBF" run_helper update headscale
check "  no PyYAML here: passed, and it says the YAML itself wasn't checked" sh -c "test $RC = 0 && grep -qxF \"$RMY\" '$T/out'"
rm_env; rm_map derp.yaml "$RMOK"
EXTRA="STUB_MIGRATE_DB=$DBF $RMPY STUB_PY=noyaml" run_helper update headscale
check "  python3 without PyYAML: the same" sh -c "test $RC = 0 && grep -qxF \"$RMY\" '$T/out'"
rm_env; rm_map derp.yaml "$RMOK"
EXTRA="$RMPY" run_helper update headscale --dry-run
check "  --dry-run: says its relay maps look right" sh -c "test $RC = 0 && grep -q ', its relay maps look right, it accepts your config). Nothing was changed.\$' '$T/out'"

rm_env; rm_map derp.yaml "$RMQ"
run_helper update headscale
check "a region key in quotes (configtest passes it; headscale 0.29 won't start on it): failed, exit 1" sh -c "test $RC = 1 && grep -qxF \"$RML failed\" '$T/out'"
check "  said plainly, with what to do" grep -qxF "$RMQW Nothing was changed. Remove the quotes and try again." "$T/err"
check "  nothing touched" untouched
check "  (nothing downloaded, no config check: it's first)" sh -c "test ! -e '$T/log/github.urls' && ! grep -q 'accepts your config' '$T/out'"
check "  (one line, under the 200 characters a job's detail keeps)" test "$(tail -n 1 "$T/err" | wc -c | tr -d ' ')" -le 200

rm_env; rm_map derp.yaml 'regions:\n  900:\n    regionid: 901\n    nodes:\n      - hostname: relay.example.net\n'
EXTRA="STUB_MIGRATE_DB=$DBF $RMPY" run_helper update headscale
check "a regionid that isn't its key (0.29 starts on it): said, and the update goes on" sh -c "test $RC = 0 && grep -qxF \"$RML passed\" '$T/out' &&
  grep -qxF '(Region 900 in the relay map /etc/headscale/derp.yaml says regionid 901. headscale still starts, but devices may not reach that relay. Make them match.)' '$T/out'"
rm_env; rm_map derp.yaml 'regions:\n  900:\n    regionid: 900\n    nodes:\n      - name: 900a\n        stunport: 3478\n  901:\n    nodes: []\n'
EXTRA="STUB_MIGRATE_DB=$DBF $RMPY" run_helper update headscale
check "regions with no node that has a hostname or address: said for each, and the update goes on" sh -c "test $RC = 0 &&
  grep -qxF \"(Region 900 in the relay map /etc/headscale/derp.yaml has no relay with a hostname or address, so devices can't use it.)\" '$T/out' &&
  grep -qxF \"(Region 901 in the relay map /etc/headscale/derp.yaml has no relay with a hostname or address, so devices can't use it.)\" '$T/out'"

rm_env
run_helper update headscale
check "a relay map that isn't there: failed, nothing touched" sh -c "test $RC = 1 && grep -qxF \"The relay map /etc/headscale/derp.yaml isn't there, so headscale won't start. Nothing was changed. Put it back, or take it out of derp.paths, and try again.\" '$T/err'" &&
  check "  (untouched)" untouched
rm_env; mkdir -p "$RMD/derp.yaml"
run_helper update headscale
check "  a folder where it should be: the same" sh -c "test $RC = 1 && grep -qF 'The relay map /etc/headscale/derp.yaml is a folder, not a file, so headscale won' '$T/err'"
RMP='  paths: []\n'
rm_env
EXTRA="STUB_MIGRATE_DB=$DBF" run_helper update headscale
check "no relay maps listed (paths: []): no word on them, and the update goes on" sh -c "test $RC = 0 && ! grep -q 'relay maps' '$T/out'"
up_env deb
EXTRA="STUB_MIGRATE_DB=$DBF" run_helper update headscale
check "  no derp.paths at all: the same" sh -c "test $RC = 0 && ! grep -q 'relay maps' '$T/out'"

RMP='  paths: [/etc/headscale/derp.json, "/etc/headscale/derp.yaml"]   # both\n'
rm_env; rm_map derp.json '{"regions": {}, "omitDefaultRegions": false}\n'; rm_map derp.yaml "$RMOK"
EXTRA="STUB_MIGRATE_DB=$DBF $RMPY" run_helper update headscale
check "JSON with no region, and YAML, both listed on one line: passed" sh -c "test $RC = 0 && grep -qxF \"$RML passed\" '$T/out'"
check "  (only the YAML one read by PyYAML)" sh -c "test \$(wc -l < '$T/log/py.argv') = 1"
rm_env; rm_map derp.json '{"regions": {"900": {"regionid": 900, "nodes": [{"name": "900a", "regionid": 900, "hostname": "relay.example.net"}]}}}\n'
rm_map derp.yaml "$RMOK"
run_helper update headscale
check "JSON with a region (every JSON key is in quotes; 0.29 reads JSON as YAML): failed, said so" sh -c "test $RC = 1 &&
  grep -qxF 'The relay map /etc/headscale/derp.json has region \"900\" in quotes (line 1), so headscale won'\"'\"'t start. Nothing was changed. Save it as YAML without the quotes and try again.' '$T/err'" &&
  check "  (untouched)" untouched
RMP='  paths:\n    - /etc/headscale/derp.yaml\n'

rm_env; rm_map derp.yaml 'regions:\n  900:\n    nodes: BROKEN [\n'
EXTRA="$RMPY" run_helper update headscale
check "YAML that doesn't parse (PyYAML says where): failed" sh -c "test $RC = 1 && grep -qxF \"The relay map /etc/headscale/derp.yaml isn't valid YAML (near line 3), so headscale won't start. Nothing was changed. Fix it and try again.\" '$T/err'"
rm_env; rm_map derp.yaml 'regions: {900: {nodes: [{hostname: relay.example.net}]}}\n'
EXTRA="STUB_MIGRATE_DB=$DBF $RMPY" run_helper update headscale
check "YAML this check doesn't follow (a flow mapping): said, never failed" sh -c "test $RC = 0 &&
  grep -qxF \"$RML passed as far as it could read (/etc/headscale/derp.yaml has regions written another way, so it was read only up to there)\" '$T/out'"
RMP='  paths:\n    - derp.yaml\n'
rm_env
EXTRA="STUB_MIGRATE_DB=$DBF $RMPY" run_helper update headscale
check "  a path from where headscale runs: not read, said" sh -c "test $RC = 0 && grep -qxF \"$RML passed as far as it could read (derp.yaml is named from where headscale runs, so it wasn't read)\" '$T/out'"
RMP='  paths:\n    - /etc/headscale/derp.yaml\n'
rm_env; rm_map derp.yaml "$RMQ"
EXTRA="STUB_MIGRATE_DB=$DBF STUB_HS_ENV=HEADSCALE_DERP_PATHS=/srv/relays.yaml" run_helper update headscale
check "  headscale's environment names them (HEADSCALE_DERP_PATHS wins over the config): skipped, said" sh -c "test $RC = 0 && grep -qxF \"$RML skipped (headscale's environment names them)\" '$T/out'"

rm_env; rm_map derp.yaml "$RMOK"; chmod 0600 "$RMD/derp.yaml"
EXTRA="STUB_HS_USER=headscale STUB_RUNUSER_DENY=$RMD/derp.yaml" run_helper update headscale
RMUW="The relay map /etc/headscale/derp.yaml isn't readable by headscale's user (headscale), so headscale won't start. Nothing was changed. Let that user read it and try again."
check "one headscale's own user can't read (its unit's User=): failed, said whose" sh -c "test $RC = 1 && grep -qxF \"$RMUW\" '$T/err'"
rm_env; rm_map derp.yaml "$RMOK"
EXTRA="STUB_MIGRATE_DB=$DBF STUB_HS_USER=headscale" run_helper update headscale
check "  one it can read: asked as that user (runuser), passed" sh -c "test $RC = 0 && grep -q '^-u headscale -- sh -c .* sh .*/etc/headscale/derp.yaml\$' '$T/log/runuser.argv'"

rm_env compose headscale; rm_map derp.yaml "$RMQ"
EXTRA="$(cx)" run_helper update headscale
check "compose: the relay map in headscale's mount, read on this side: the same words" test "$RC" = 1 &&
  check "  (said)" grep -qxF "$RMQW Nothing was changed. Remove the quotes and try again." "$T/err" && check "  (untouched)" untouched
rm_env compose headscale
EXTRA="$(cx)" run_helper update headscale
check "  not in the mount: it isn't there" sh -c "test $RC = 1 && grep -qF \"The relay map /etc/headscale/derp.yaml isn't there\" '$T/err'"

# Every way of writing one that yaml.v3 turns away (0.27 to 0.29), and what's said; restarting headscale.service by
# hand (it's failed, as after the real one).
for c in "a region key twice|regions:\n  900:\n    nodes: []\n  900:\n    nodes: []\n|has \"900\" twice in one place (line 4), so headscale won't start. It wasn't restarted. Keep one and try again." \
         "a region named, not numbered|regions:\n  homerelay:\n    nodes:\n      - hostname: relay.example.net\n|has a region named \"homerelay\" (line 2); headscale needs a plain number there, so it won't start. It wasn't restarted. Use the region's number and try again." \
         "a port in quotes|regions:\n  900:\n    nodes:\n      - hostname: relay.example.net\n        stunport: \"3478\"\n|has stunport \"3478\" in quotes in region 900 (line 5), so headscale won't start. It wasn't restarted. Remove the quotes and try again." \
         "true in quotes (what headscale needs there left out: with it, 201 characters)|regions:\n  900:\n    nodes:\n      - hostname: relay.example.net\n        stunonly: \"true\"\n|has stunonly \"true\" in quotes in region 900 (line 5), so headscale won't start. It wasn't restarted. Remove the quotes and try again." \
         "insecurefortests in quotes|regions:\n  900:\n    nodes:\n      - hostname: relay.example.net\n        insecurefortests: \"false\"\n|has insecurefortests \"false\" in quotes in region 900 (line 5), so headscale won't start. It wasn't restarted. Remove the quotes and try again." \
         "a word for a number|regions:\n  900:\n    regionid: home\n    nodes:\n      - hostname: relay.example.net\n|has regionid: home in region 900 (line 3); headscale needs a number there, so it won't start. It wasn't restarted. Fix it and try again." \
         "a list for its regions|regions:\n  - 900\n|isn't laid out as a relay map at line 2 (regions, each with its nodes), so headscale won't start. It wasn't restarted. Fix it and try again." \
         "a BOM and Windows line ends|\357\273\277regions:\r\n  \"900\":\r\n    nodes: []\r\n|has region \"900\" in quotes (line 2); headscale needs a plain number there, so it won't start. It wasn't restarted. Remove the quotes and try again."; do
  IFS='|' read -r what map words <<EOF
$c
EOF
  rm_env; rm_map derp.yaml "$map"
  EXTRA="STUB_FAILED=headscale.service" run_helper restart headscale.service
  check "restart headscale by hand, $what: not restarted, said" sh -c "test $RC = 1 && grep -qxF 'The relay map /etc/headscale/derp.yaml $(printf '%s' "$words" | sed "s/'/'\"'\"'/g")' '$T/err' &&
    ! grep -q '^restart' '$T/log/systemctl.argv'"
done
rm_env; rm_map derp.yaml 'regions:\n  900:\n    nodes:\n      - hostname: relay.example.net\n        stunonly: "yes"\n        canport80: on\n'
EXTRA="STUB_FAILED=headscale.service" run_helper restart headscale.service
check "  \"yes\" in quotes, on: true or false as yaml.v3 reads them for one, so passed (then it asks)" sh -c "test $RC = 1 && grep -qxF \"$RMY\" '$T/out' && grep -q 'Restart headscale.service on homelab?' '$T/out'"
rm_env; rm_map derp.yaml "$RMQ"
EXTRA="STUB_FAILED=nginx.service" run_helper restart nginx.service
check "  another unit's restart: never read" sh -c "! grep -q 'relay maps' '$T/out'"
rm_env; rm_map derp.yaml "$RMQ"; printf '0.26.0\n' > "$T/log/hsver"
EXTRA="STUB_FAILED=headscale.service" run_helper restart headscale.service
check "headscale 0.26 (it leaves one it can't read out and starts): noted, not failed" sh -c "grep -qxF \"$RML noted (headscale 0.26.0 starts without the ones it can't read)\" '$T/out' &&
  grep -qxF '(The relay map /etc/headscale/derp.yaml has region \"900\" in quotes (line 2); headscale needs a plain number there. headscale 0.26.0 leaves it out (and any listed after it) and still starts.)' '$T/out' &&
  grep -q 'Restart headscale.service on homelab?' '$T/out'"
rm_env; rm_map derp.yaml "$RMQ"; printf '0.30.1\n' > "$T/log/hsver"
EXTRA="STUB_FAILED=headscale.service" run_helper restart headscale.service
check "headscale 0.30 (it skips one it can't read): not read, said" grep -qxF "$RML skipped (headscale 0.30.1 starts without one it can't read)" "$T/out"

rm_env; rm_map derp.yaml "$RMQ"
run_helper reboot
check "a reboot by hand: not rebooted" sh -c "test $RC = 1 && test ! -e '$T/log/rebooted'"
check "  said" grep -qxF "$RMQW It wasn't rebooted. Remove the quotes and try again." "$T/err"
rm_env; rm_map derp.yaml "$RMOK"
EXTRA="STUB_MIGRATE_DB=$DBF" run_helper update headscale
rm_map derp.yaml "$RMQ"
INPUT=$TYPED run_helper rollback headscale
check "a rollback: refused before it asks, 0.29.6 still runs" sh -c "test $RC = 1 && ! grep -q 'This puts back' '$T/out' && test \$(cat '$T/log/hsver') = 0.29.6"
check "  said" grep -qxF "$RMQW Nothing was changed. Remove the quotes and try again." "$T/err"

# 1.3.23 review: headscale's version, when it doesn't say it; the unit's groups; PyYAML's own tree; an awk that fails;
# every message under 200 with its fix; a pipe in the mount; a BOM before the config's first key.
rm_env compose headscale; rm_map derp.yaml "$RMQ"; rm -f "$T/log/hsver"
EXTRA="$(cx) STUB_HSVER=fail STUB_CTR_IMAGE=headscale/headscale:0.30.1" run_helper reboot
check "headscale's container not answering (stopped): its version from its image's tag (0.30.1), skipped, and the reboot asks" sh -c "
  grep -qxF \"$RML skipped (headscale 0.30.1 starts without one it can't read)\" '$T/out' && grep -q 'Reboot homelab now?' '$T/out'"
rm_env compose headscale; rm_map derp.yaml "$RMQ"; rm -f "$T/log/hsver"
EXTRA="$(cx) STUB_HSVER=fail STUB_CTR_IMAGE=registry.example.net:5000/headscale/headscale:0.29.5" run_helper reboot
check "  a tag of 0.29.5 (from a registry with a port): failed, as with the version it says" sh -c 'test "$1" = 1 && grep -qxF "$2" "$3"' sh \
  "$RC" "$RMQW It wasn't rebooted. Remove the quotes and try again." "$T/err"
rm_env compose headscale; rm_map derp.yaml "$RMQ"; rm -f "$T/log/hsver"
EXTRA="$(cx) STUB_HSVER=fail STUB_CTR_IMAGE=headscale/headscale:latest" run_helper reboot
check "  a tag with no version (latest): noted, never failed, and the reboot asks" sh -c "
  grep -qxF \"$RML noted (headscale's version couldn't be read here, so it goes on)\" '$T/out' &&
  grep -qxF '(The relay map /etc/headscale/derp.yaml has region \"900\" in quotes (line 2); headscale needs a plain number there. headscale 0.27 to 0.29 won'\"'\"'t start on it; other versions leave it out.)' '$T/out' &&
  grep -q 'Reboot homelab now?' '$T/out'"
rm_env; rm_map derp.yaml "$RMQ"; rm -f "$T/log/hsver"
EXTRA="STUB_FAILED=headscale.service STUB_HSVER=fail" run_helper restart headscale.service
check "  a server's own headscale that doesn't say its version: noted, and it asks" sh -c "
  grep -qxF \"$RML noted (headscale's version couldn't be read here, so it goes on)\" '$T/out' && grep -q 'Restart headscale.service on homelab?' '$T/out'"

rm_env; rm_map derp.yaml "$RMOK"; chmod 0640 "$RMD/derp.yaml"
EXTRA="STUB_MIGRATE_DB=$DBF $RMPY STUB_HS_USER=headscale STUB_HS_SUPGROUPS=relaymaps STUB_ID_GROUPS=headscale,adm STUB_RUNUSER_DENY=$RMD/derp.yaml STUB_RUNUSER_GROUP=relaymaps" run_helper update headscale
check "one only a group the unit adds can read (SupplementaryGroups=): asked with it and the user's own groups, passed" sh -c "test $RC = 0 &&
  grep -qxF \"$RML passed\" '$T/out' && grep -q '^-u headscale -g headscale -G headscale -G adm -G relaymaps -- sh -c ' '$T/log/runuser.argv'"
rm_env; rm_map derp.yaml "$RMOK"; chmod 0640 "$RMD/derp.yaml"
EXTRA="STUB_MIGRATE_DB=$DBF $RMPY STUB_HS_USER=headscale STUB_HS_GROUP=relaymaps STUB_RUNUSER_DENY=$RMD/derp.yaml STUB_RUNUSER_GROUP=relaymaps" run_helper update headscale
check "  one its unit's Group= can read: asked in that group, passed" sh -c "test $RC = 0 && grep -qxF \"$RML passed\" '$T/out' &&
  grep -q '^-u headscale -g relaymaps -- sh -c ' '$T/log/runuser.argv'"
rm_env; rm_map derp.yaml "$RMOK"; chmod 0640 "$RMD/derp.yaml"
EXTRA="STUB_HS_USER=headscale STUB_HS_SUPGROUPS=relaymaps STUB_ID_GROUPS=headscale,adm STUB_RUNUSER_DENY=$RMD/derp.yaml STUB_RUNUSER_GROUP=backups" run_helper update headscale
check "  one none of them can read: failed, as before" sh -c "test $RC = 1 && grep -qxF \"$RMUW\" '$T/err'" && check "  (untouched)" untouched
rm_env; rm_map derp.yaml "$RMOK"; chmod 0640 "$RMD/derp.yaml"
EXTRA="STUB_MIGRATE_DB=$DBF $RMPY STUB_HS_USER=hs-nobody-here STUB_HS_SUPGROUPS=relaymaps STUB_RUNUSER_DENY=$RMD/derp.yaml" run_helper update headscale
check "  groups this side can't name (id doesn't know the user): not asked, passed" sh -c "test $RC = 0 && grep -qxF \"$RML passed\" '$T/out' &&
  test ! -e '$T/log/runuser.argv'"

rm_env; rm_map derp.yaml 'regions: {"900": {nodes: [{hostname: relay.example.net}]}}\n'
EXTRA="$RMPY" run_helper update headscale
check "a region key in quotes in a flow mapping (from PyYAML's own tree): failed, said, with its line" sh -c 'test "$1" = 1 && grep -qxF "$2" "$3"' sh \
  "$RC" "The relay map /etc/headscale/derp.yaml has region \"900\" in quotes (line 1); headscale needs a plain number there, so it won't start. Nothing was changed. Remove the quotes and try again." "$T/err" && check "  (untouched)" untouched
rm_env; rm_map derp.yaml 'regions:\n  900: &home\n    nodes:\n      - hostname: relay.example.net\n  \047901\047: *home\n'
EXTRA="$RMPY" run_helper update headscale
check "  one after where the line walker stops (an anchor): the same" sh -c "test $RC = 1 &&
  grep -qxF 'The relay map /etc/headscale/derp.yaml has region \"901\" in quotes (line 5); headscale needs a plain number there, so it won'\"'\"'t start. Nothing was changed. Remove the quotes and try again.' '$T/err'"
rm_env; rm_map derp.yaml 'regions:\n  900: &home\n    nodes:\n      - hostname: relay.example.net # DUPANCHOR\n'
EXTRA="STUB_MIGRATE_DB=$DBF $RMPY" run_helper update headscale
check "an anchor named twice (PyYAML turns it away, yaml.v3 takes the later one): no word from PyYAML, never failed" sh -c "test $RC = 0 &&
  grep -qxF \"$RML passed as far as it could read (/etc/headscale/derp.yaml has a region written another way, so it was read only up to there)\" '$T/out'"
rm_env; rm_map derp.yaml 'regions:\n  900:\n    nodes:\n      - hostname: relay.example.net # DUPANCHOR\n'
EXTRA="STUB_MIGRATE_DB=$DBF $RMPY" run_helper update headscale
check "  (and where the rest reads well: passed, saying the syntax check gave no answer)" sh -c "test $RC = 0 &&
  grep -qxF \"$RML passed (without a full YAML syntax check: PyYAML gave no answer)\" '$T/out'"
# 1.3.25: yaml.v3's own word on the syntax, where mikefarah's yq 4 is here (stubs/yq), before PyYAML's.
RMYQ="PINGALING_HELPER_YQ=$STUBS/yq"
rm_env; rm_map derp.yaml 'regions:\n  900:\n    nodes: [ V3ERR\n'
EXTRA="$RMYQ" run_helper update headscale
check "yq 4 here: YAML it can't parse is failed with yaml.v3's line, no PyYAML needed (1.3.25)" sh -c "test $RC = 1 &&
  grep -qxF \"The relay map /etc/headscale/derp.yaml isn't valid YAML (near line 3), so headscale won't start. Nothing was changed. Fix it and try again.\" '$T/err'"
check "  (asked as yq eval ., on the copy, after its version)" sh -c "head -n 1 '$T/log/yq.argv' | grep -qx -- --version && sed -n 2p '$T/log/yq.argv' | grep -q '^eval [.] .*/rm[.]map\$'"
rm_env; rm_map derp.yaml "$RMOK"
EXTRA="STUB_MIGRATE_DB=$DBF $RMYQ" run_helper update headscale
check "  YAML it parses, no PyYAML: passed, with the syntax checked (nothing said about it)" sh -c "test $RC = 0 && grep -qxF \"$RML passed\" '$T/out'"
rm_env; rm_map derp.yaml "$RMOK# BROKEN for PyYAML only\n"
EXTRA="STUB_MIGRATE_DB=$DBF $RMYQ $RMPY" run_helper update headscale
check "  yq passes what PyYAML turns away: passed (yaml.v3 is what headscale reads with)" sh -c "test $RC = 0 && grep -qxF \"$RML passed\" '$T/out'"
rm_env; rm_map derp.yaml 'regions: {"900": {nodes: [{hostname: relay.example.net}]}}\n'
EXTRA="$RMYQ $RMPY" run_helper update headscale
check "  yq passes it, PyYAML's tree shows a region key in quotes: failed, with its line" sh -c "test $RC = 1 &&
  grep -qxF 'The relay map /etc/headscale/derp.yaml has region \"900\" in quotes (line 1); headscale needs a plain number there, so it won'\"'\"'t start. Nothing was changed. Remove the quotes and try again.' '$T/err'"
for v in v3 python; do
  rm_env; rm_map derp.yaml 'regions:\n  900:\n    nodes: [ V3ERR\n'
  EXTRA="STUB_MIGRATE_DB=$DBF $RMYQ STUB_YQ=$v" run_helper update headscale
  check "  a yq that isn't mikefarah's 4 ($v): never asked to read, and the check goes on without it" sh -c "test \$(wc -l < '$T/log/yq.argv') = 1 &&
    ! grep -q 'isn.t valid YAML' '$T/err'"
done
rm_env; rm_map derp.yaml "$RMOK# YQODD\n"
EXTRA="STUB_MIGRATE_DB=$DBF $RMYQ" run_helper update headscale
check "  an error that isn't yaml.v3's (and no PyYAML): passed, saying yq gave no answer" sh -c "test $RC = 0 &&
  grep -qxF \"$RML passed (without a full YAML syntax check: yq gave no answer)\" '$T/out'"
rm_env; rm_map derp.yaml "$RMOK# YQODD\n"
EXTRA="STUB_MIGRATE_DB=$DBF $RMYQ $RMPY" run_helper update headscale
check "  (and PyYAML's word stands in: passed, the syntax checked)" sh -c "test $RC = 0 && grep -qxF \"$RML passed\" '$T/out'"
rm_env; rm_map derp.yaml 'regions:\n  900:\n    nodes:\n      - hostname: relay.example.net\n    regionid: "900"\n'
EXTRA="$RMYQ" run_helper update headscale
check "the walker's own finds carry their line too (a number field in quotes, line 5)" sh -c "test $RC = 1 &&
  grep -qF 'has regionid \"900\" in quotes in region 900 (line 5)' '$T/err'"

# RM_PY itself, on a stand-in for PyYAML's composer (fixtures/pyyaml: JSON read into nodes, every key in double quotes
# unless it starts plain:), where python3 is here.
if command -v python3 >/dev/null 2>&1; then
  RMPYC=$(sed -n "/^RM_PY='/,/^'/p" "$HELPER" | sed '1d;$d')
  rmpy() { printf "$1" > "$ROOTTMP/rmpy.yaml"; (cd "$ROOTTMP" && PYTHONPATH="$FIX/pyyaml" python3 -c "$RMPYC" "$ROOTTMP/rmpy.yaml"; echo "rc=$?"); }
  check "RM_PY: a region key in quotes, wherever it is: qkey, its line, 5" test "$(rmpy '{"plain:regions": {"plain:900": {}, "901": {}}}')" = "qkey|901|1
rc=5"
  check "  its line, from the key's own node (1.3.25)" test "$(rmpy '{"plain:regions": {\n  "plain:900": {},\n  "901": {}}}')" = "qkey|901|3
rc=5"
  check "  its name printable, 16 characters at most" test "$(rmpy '{"regions": {"9\\u00e9<x>ffffffffffffffff": {}}}')" = "qkey|9??x?ffffffff...|1
rc=5"
  check "  plain keys, or quotes elsewhere (not under regions): 0" sh -c "test \"\$1\" = rc=0 && test \"\$2\" = rc=0" sh \
    "$(rmpy '{"plain:regions": {"plain:900": {"regionname": "Larkspire"}}}')" "$(rmpy '{"plain:regions": ["900"], "plain:x": {"900": 1}}')"
  check "  an anchor named twice: no word, 4" test "$(rmpy '{"plain:regions": {},\n "x": DUPANCHOR}')" = rc=4
  check "  YAML that doesn't parse: its line, 1" test "$(rmpy '{"plain:regions": {},\n "x": 1,\n BROKEN}')" = "3
rc=1"
  if ! python3 -I -c 'import yaml' >/dev/null 2>&1; then
    check "  no PyYAML (python3 -I, as the helper runs it): 3" sh -c "cd '$ROOTTMP' && PYTHONPATH='$FIX/pyyaml' python3 -I -c \"\$1\" /dev/null; test \$? = 3" sh "$RMPYC"
  fi
fi

BADAWK=$ROOTTMP/badawk
mkdir -p "$BADAWK"
cat > "$BADAWK/awk" <<'EOF'
#!/bin/sh
# An awk that can't run the relay-map walker (the one run here with -v cr=), as an odd build might: a syntax error.
for a in "$@"; do case "$a" in cr=*) echo "awk: syntax error at source line 1" >&2; exit 2 ;; esac; done
exec /usr/bin/awk "$@"
EOF
chmod 755 "$BADAWK/awk"
rm_env; rm_map derp.yaml "$RMOK"
EXTRA="PATH=$BADAWK:$TPATH STUB_MIGRATE_DB=$DBF $RMPY" run_helper update headscale
check "an awk that fails on the walker: never a pass, said, and the update goes on" sh -c "test $RC = 0 &&
  grep -qxF \"$RML passed as far as it could read (/etc/headscale/derp.yaml couldn't be read by this server's awk)\" '$T/out'"
rm_env; rm_map derp.yaml "$RMOK"
EXTRA="PATH=$BADAWK:$TPATH $RMPY" run_helper update headscale --dry-run
check "  (--dry-run: never \"its relay maps look right\")" sh -c "test $RC = 0 && ! grep -q 'relay maps look right' '$T/out'"

fn=$(sed -n '/^rm_short() {/,/^}/p; /^rm_say() {/,/^}/p; /^rm_why() {/,/^}/p' "$HELPER")
got=$(/bin/bash -c "$fn"'
P=$(rm_short "$1"); [ "${#P}" = 48 ] || { echo "path: ${#P}"; exit 0; }
L=$(rm_short "/etc/headscale/$2.yaml"); [ "${#L}" -le 48 ] || echo "long name: ${#L}"
K=1234567890123... V=abcdefghijklm...
set -- missing folder "user|headscale-relays" "syntax|123456" shape "qkey|$K" "jkey|$K" "nkey|$K" "dkey|$K" other
for f in regionid stunport derpport latitude longitude; do set -- "$@" "qval|$f|$K|$V" "nval|$f|$K|$V"; done
for f in stunonly insecurefortests canport80 avoid nomeasurenohome; do set -- "$@" "bqval|$f|$K|$V" "bnval|$f|$K|$V"; done
set -- "$@" "bqval|omitdefaultregions||$V" "bnval|omitdefaultregions||$V"
for spec in "$@"; do
  IFS="|" read -r k a b c <<E
$spec
E
  rm_say "$k" "$P" "$a" "$b" "$c"; rm_why "$P"
  for x in "Nothing was changed." "It wasn'"'"'t restarted." "It wasn'"'"'t rebooted."; do
    m="$RM_WHY $x $RM_FIX"; [ "${#m}" -le 200 ] || echo "${#m}: $m"
  done
done' sh /etc/headscale/relay-maps/aaaaaaaaaaaa/derp.yaml "$(printf '%080d' 0)")
check "every relay-map message, with a 48-character path and keys and values at their longest: 200 characters at most, fix and all" test -z "$got"

rm_env compose headscale; mkfifo "$T/hsconf/derp.yaml"
t0=$(date +%s)
EXTRA="$(cx)" run_helper reboot
t1=$(date +%s)
check "a pipe where the relay map should be (in headscale's mount): not read, said, at once" sh -c "
  grep -qxF \"$RML passed as far as it could read (/etc/headscale/derp.yaml isn't a plain file, so it wasn't read)\" '$T/out' &&
  ! grep -q 'cat /etc/headscale/derp.yaml' '$T/log/docker.argv' && test $((t1 - t0)) -lt 15"

fn=$(sed -n '/^yaml_at() {/,/^}/p; /^yaml_list() {/,/^}/p' "$HELPER")
got=$(/bin/bash -c "$fn"'
printf "\357\273\277derp:\n  paths:\n    - /etc/headscale/derp.yaml\n" | yaml_list derp.paths
printf "\357\273\277server_url: https://hs.example.net\n" | yaml_at server_url')
# Known issue in helper 1.3.25 (CHANGELOG): gawk in a UTF-8 locale counts the BOM as one character, so it isn't
# taken off. The next helper compares it whole.
if awk --version 2>/dev/null | grep -q '^GNU Awk' && printf '%s' "${LC_ALL:-${LC_CTYPE:-${LANG:-}}}" | grep -qi 'utf-\{0,1\}8'; then
  echo "  skip  a config with a BOM before its first key: gawk in a UTF-8 locale (known issue, fixed in the next helper)"
else
  check "a config with a BOM before its first key: yaml_list and yaml_at read it" test "$got" = "/etc/headscale/derp.yaml
https://hs.example.net"
fi
rm_env; rm_map derp.yaml "$RMQ"
{ printf '\357\273\277'; sed -n '/^derp:/,$p' "$RMD/config.yaml"; sed '/^derp:/,$d' "$RMD/config.yaml"; } > "$T/config.bom"
mv "$T/config.bom" "$RMD/config.yaml"
run_helper update headscale
check "  derp: first, after a BOM: its relay maps read (failed on the quoted key)" sh -c "test $RC = 1 && grep -qxF \"$RML failed\" '$T/out'"

# ------------------------------------------------- access rules (1.3.17)
section "access rules (1.3.17): read, checked by headscale, kept each night, checked before an update"
# Made-up rules (HuJSON); the stand-in headscale turns away any with BROKEN in them.
R1='{"acls": [{"action": "accept", "src": ["group:admins"], "dst": ["*:*"]}]}'
R2='{"acls": [{"action": "accept", "src": ["*"], "dst": ["*:*"]}]}'
R3='{"acls": [], "tagOwners": {"tag:BADBOOT": []}}'
RBAD='{"acls": [BROKEN]}'
pdig() { printf '%s\n' "$1" | sha | cut -c1-16; }
D1=$(pdig "$R1") D2=$(pdig "$R2") D3=$(pdig "$R3") DBAD=$(pdig "$RBAD")
# pol_conf [file|database]: headscale's config with its rules kept that way (a file: /etc/headscale/acl.hujson).
pol_conf() {
  printf 'server_url: https://hs.example.net\nlisten_addr: 127.0.0.1:8080\ndatabase:\n  type: sqlite\n  sqlite:\n    path: /var/lib/headscale/db.sqlite\npolicy:\n  mode: %s\n  path: %s\n' \
    "${1:-file}" "$([ "${1:-file}" = file ] && printf /etc/headscale/acl.hujson)" > "$SYSD/etc/headscale/config.yaml"
}
POLF() { printf '%s' "$SYSD/etc/headscale/acl.hujson"; }
pol_env() { new_env; pol_conf file; printf '%s\n' "$R1" > "$(POLF)"; }
pol_env
run_helper report
jqt "a file of rules: kept in a file, their digest, and headscale accepts them (policy check)" "$(lastpost)" '.health.pol == {m: "file", d: $d, ok: true}' --arg d "$D1"
check "  (checked from stdin by this headscale; the rules themselves never leave)" sh -c "grep -qx 'policy check -f /dev/stdin' '$T/log/headscale.argv' && grep -qF 'group:admins' '$T/log/pol.checked' && ! grep -q 'group:admins' '$(lastpost)'"
run_helper report
check "  the next minute: read again only after 5 minutes, checked again only when they change" test "$(grep -c '^policy check' "$T/log/headscale.argv")" = 1
printf '%s\n' "$R2" > "$(POLF)"
EXTRA="PINGALING_HELPER_POL_S=0" run_helper report
jqt "  edited: a new digest, since when, checked again" "$(lastpost)" '.health.pol.d == $d and (.health.pol.ch | type) == "number" and .health.pol.ok == true' --arg d "$D2"
check "  (a second check)" test "$(grep -c '^policy check' "$T/log/headscale.argv")" = 2
printf '%s\n\n  \n' "$R2" > "$(POLF)"
EXTRA="PINGALING_HELPER_POL_S=0" run_helper report
jqt "  blank lines added at the end only: the same rules" "$(lastpost)" '.health.pol.d == $d' --arg d "$D2"
printf '%s\n' "$RBAD" > "$(POLF)"
EXTRA="PINGALING_HELPER_POL_S=0" run_helper report
jqt "  rules headscale turns away: ok false, in its own words" "$(lastpost)" \
  '.health.pol.d == $d and .health.pol.ok == false and .health.pol.why == "parsing policy: hujson: line 2, column 5: invalid character '"'"'B'"'"' looking for beginning of value"' --arg d "$DBAD"
printf '%s\n' "$R1" > "$(POLF)"
EXTRA="PINGALING_HELPER_POL_S=0 STUB_POL_CHECK=unknown" run_helper report
jqt "  a headscale without policy check: no word either way" "$(lastpost)" '.health.pol.d == $d and (.health.pol | has("ok") | not)' --arg d "$D1"
EXTRA="PINGALING_HELPER_POL_S=0 STUB_POL_CHECK=down" run_helper report
jqt "  (0.29's check with headscale not answering: the same, and not checked again till it changes or a day on)" "$(lastpost)" '(.health.pol | has("ok") | not)'
rm -f "$(POLF)"
EXTRA="PINGALING_HELPER_POL_S=0" run_helper report
jqt "  the file gone: the last reading stands" "$(lastpost)" '.health.pol.d == $d' --arg d "$D1"
new_env
run_helper report
jqt "no rules in the config: none (headscale lets every device reach every other)" "$(lastpost)" '.health.pol == {m: "file", none: true}'
check "  (headscale never asked)" sh -c "! grep -q '^policy' '$T/log/headscale.argv' 2>/dev/null"
new_env
pol_conf database
printf '%s\n' "$R1" > "$T/poldb"
EXTRA="STUB_POL_DB=$T/poldb" run_helper report
jqt "rules in the database (policy.mode: database): read with policy get, the same digest" "$(lastpost)" '.health.pol == {m: "db", d: $d, ok: true}' --arg d "$D1"
EXTRA="PINGALING_HELPER_POL_S=0 STUB_POL_DB=$T/poldb STUB_POL_GET=fail" run_helper report
jqt "  headscale not answering: the last reading stands" "$(lastpost)" '.health.pol == {m: "db", d: $d, ok: true}' --arg d "$D1"
new_env
pol_conf database
run_helper report
jqt "  none set in the database yet: none" "$(lastpost)" '.health.pol == {m: "db", none: true}'
new_env
printf 'database:\n  type: sqlite\n  sqlite:\n    path: /var/lib/headscale/db.sqlite\npolicy:\n  path: acl.hujson\n' > "$SYSD/etc/headscale/config.yaml"
printf '%s\n' "$R2" > "$(POLF)"
run_helper report
jqt "a relative path: in headscale's config folder" "$(lastpost)" '.health.pol.d == $d' --arg d "$D2"

# 1.3.17 review: the rules file is never reached through a link on this server's side (a container can write its own
# folders: a link there could point anywhere here), nor named only in headscale's environment, nor read as "none"
# without headscale's config.
# pol_denv [policy path]: headscale in a container, its config folder mounted from $T/hsconf (rules R1 in acl.hujson
# there), the container's own view of its files in $T/ctr, a file of this server's own in $T/secret, a nightly copy R2.
pol_denv() {
  new_env 0.0.0.0:9090 docker headscale
  mkdir -p "$T/hsconf" "$T/hsdata" "$T/ctr/etc/headscale" "$T/backups/nightly"
  printf 'server_url: https://hs.example.net\nlisten_addr: 127.0.0.1:8080\ndatabase:\n  type: sqlite\n  sqlite:\n    path: /var/lib/headscale/db.sqlite\npolicy:\n  mode: file\n  path: %s\n' \
    "${1:-/etc/headscale/acl.hujson}" > "$T/hsconf/config.yaml"
  cp "$T/hsconf/config.yaml" "$T/ctr/etc/headscale/config.yaml"  # the container's own view (read there with busybox's dd)
  printf '%s\n' "$R1" > "$T/hsconf/acl.hujson"
  printf '%s\n' "$R1" > "$T/ctr/etc/headscale/acl.hujson"
  printf 'SECRET-of-this-server\n' > "$T/secret"
  printf '%s\n' "$R2" > "$T/backups/nightly/rules-20261204T033000Z.hujson"
}
pdx() { printf 'STUB_MOUNT_SRC=%s STUB_DATA_SRC=%s STUB_CTR_ROOT=%s PINGALING_HELPER_POL_S=0' "$T/hsconf" "$T/hsdata" "$T/ctr"; }
pol_denv
EXTRA="$(pdx)" run_helper report
jqt "Docker: the rules file read on this server through its mount, and Roll back offered" "$(lastpost)" '.health.pol.d == $d and .health.pol.bk.d == $d2' --arg d "$D1" --arg d2 "$D2"
check "  (read with dd's nofollow, from its own folder)" grep -q '^if=./acl.hujson iflag=nofollow,nonblock bs=65536 count=17$' "$T/log/dd.argv"
pol_denv
rm -f "$T/hsconf/acl.hujson"; ln -s "$T/secret" "$T/hsconf/acl.hujson"
EXTRA="$(pdx)" run_helper report
jqt "  the file a link (to a file of this server's): read inside the container instead, Roll back not offered" "$(lastpost)" '.health.pol.d == $d and (.health.pol | has("bk") | not)' --arg d "$D1"
check "  (never opened on this side, never sent to headscale's check)" sh -c "! grep '^if=\./' '$T/log/dd.argv' | grep -qv '^if=./config.yaml ' && ! grep -q SECRET '$T/log/pol.checked' 2>/dev/null"
pol_denv /etc/headscale/rules/acl.hujson
mkdir -p "$T/outside" "$T/ctr/etc/headscale/rules"
printf 'SECRET-of-this-server\n' > "$T/outside/acl.hujson"; ln -s "$T/outside" "$T/hsconf/rules"
printf '%s\n' "$R1" > "$T/ctr/etc/headscale/rules/acl.hujson"
EXTRA="$(pdx)" run_helper report
jqt "  a folder on the way a link: the same" "$(lastpost)" '.health.pol.d == $d and (.health.pol | has("bk") | not)' --arg d "$D1"
check "  (never opened on this side)" sh -c "! grep '^if=\./' '$T/log/dd.argv' | grep -qv '^if=./config.yaml ' && ! grep -q SECRET '$T/log/pol.checked' 2>/dev/null"
pol_denv /etc/headscale/../secret
EXTRA="$(pdx)" run_helper report
check "  a path that climbs out of the mount (..): not read on this side (nor inside, where there's no such file)" sh -c "! grep '^if=\./' '$T/log/dd.argv' | grep -qv '^if=./config.yaml ' &&
  ! grep -q SECRET '$T/log/pol.checked' 2>/dev/null && jq -e '.health | has(\"pol\") | not' '$(lastpost)'"
pol_denv
EXTRA="$(pdx) STUB_DD=busybox" run_helper report
jqt "  a dd without nofollow (busybox's): read inside the container, Roll back not offered" "$(lastpost)" '.health.pol.d == $d and (.health.pol | has("bk") | not)' --arg d "$D1"
pol_denv
EXTRA="$(pdx) STUB_DD=busybox STUB_CTR_NOCAT=1" run_helper report
jqt "  headscale's own image (no shell, no cat): its config and rules read inside it with docker cp -L (1.3.24)" "$(lastpost)" '.health.pol.d == $d and (.health.pol | has("bk") | not)' --arg d "$D1"
check "  (docker cp -L of both, no cat)" sh -c "grep -qx 'cp -L headscale:/etc/headscale/config.yaml -' '$T/log/docker.argv' &&
  grep -qx 'cp -L headscale:/etc/headscale/acl.hujson -' '$T/log/docker.argv' && ! grep -q '^exec headscale cat' '$T/log/docker.argv'"
pol_denv
printf '%s\n' "$R3" > "$T/hsconf/acl.hujson"
mkdir -p "$T/one"; printf '%s\n' "$R1" > "$T/one/policy.hujson"
EXTRA="$(pdx) STUB_MOUNT_ONE=$T/one/policy.hujson|/etc/headscale/acl.hujson" run_helper report
jqt "  a mount of the one file: read through it, and Roll back offered" "$(lastpost)" '.health.pol.d == $d and .health.pol.bk.d == $d2' --arg d "$D1" --arg d2 "$D2"
pol_env
mv "$(POLF)" "$SYSD/etc/headscale/real.hujson"; ln -s "$SYSD/etc/headscale/real.hujson" "$(POLF)"
mkdir -p "$T/backups/nightly"; printf '%s\n' "$R2" > "$T/backups/nightly/rules-20261204T033000Z.hujson"
EXTRA="PINGALING_HELPER_POL_S=0" run_helper report
jqt "a server's own headscale, its rules file a link: read where it points, as before; Roll back not offered" "$(lastpost)" '.health.pol.d == $d and (.health.pol | has("bk") | not)' --arg d "$D1"
run_helper rules
check "  (said by hand)" grep -qF "Nightly copy from before the change: different ($T/backups/nightly/rules-20261204T033000Z.hujson). headscale's access rules file on homelab is reached through a link, so the helper won't write it." "$T/out"
new_env 0.0.0.0:9090 docker headscale
EXTRA="PINGALING_HELPER_POL_S=0" run_helper report
jqt "headscale's config unreadable (its container down, the config not mounted): can't say, never none" "$(lastpost)" '.health | has("pol") | not'
new_env
EXTRA="PINGALING_HELPER_POL_S=0 STUB_HS_ENV=HEADSCALE_POLICY_PATH=/etc/headscale/acl.hujson" run_helper report
jqt "rules named only in headscale's environment (its unit's HEADSCALE_POLICY_PATH): can't say, never none" "$(lastpost)" '.health | has("pol") | not'
pol_env
run_helper report
mkdir -p "$SYSD/etc/default"; printf 'HEADSCALE_POLICY_MODE=database\n' > "$SYSD/etc/default/headscale"
EXTRA="PINGALING_HELPER_POL_S=0 STUB_HS_ENVFILE=/etc/default/headscale" run_helper report
jqt "  in its unit's EnvironmentFile (the mode): the last reading stands" "$(lastpost)" '.health.pol.d == $d' --arg d "$D1"
pol_denv
EXTRA="$(pdx) STUB_CTR_ENV=TZ=UTC\\nHEADSCALE_ACL_POLICY_PATH=/etc/headscale/other.hujson" run_helper report
jqt "  in its container's environment: the same" "$(lastpost)" '.health | has("pol") | not'
pol_denv
EXTRA="$(pdx)" run_helper report
printf '%s\n' "$R2" > "$T/hsconf/acl.hujson"
EXTRA="$(pdx) STUB_POL_CHECK=restarting" run_helper report
jqt "edited while headscale's container restarts (docker exec: is restarting): no word on them, never turned away" "$(lastpost)" '.health.pol.d == $d and (.health.pol | has("ok") | not)' --arg d "$D2"
EXTRA="$(pdx)" run_helper report
jqt "  asked again at the next reading, not a day on" "$(lastpost)" '.health.pol.d == $d and .health.pol.ok == true' --arg d "$D2"

# Each night's backup keeps a copy (the one Roll back puts back), PostgreSQL or not; never Back up now's.
pol_env
mkdir -p "$T/backups/nightly"
for d in 01 02 03 04 05 06 07 08 09 10 11 12 13 14 15; do printf '%s\n' "$R2" > "$T/backups/nightly/rules-202611${d}T033000Z.hujson"; done
run_helper backup
RC1=$(ls "$T/backups/nightly"/rules-2026*.hujson 2>/dev/null | sort | tail -n 1)
check "nightly backup: a copy of the rules beside it, 0600, as headscale reads them; the newest 14 kept" sh -c "test $RC = 0 &&
  test '$(mode "${RC1:-/nonexistent}" 2>/dev/null)' = 600 && test \"\$(cat '${RC1:-/nonexistent}')\" = '$R1' &&
  test \$(ls '$T/backups/nightly' | grep -Ec '^rules-[0-9]{8}T[0-9]{6}Z\\.hujson\$') = 14 && test ! -e '$T/backups/nightly/rules-20261101T033000Z.hujson'"
check "  (said)" grep -q "^Kept a copy of headscale's access rules: " "$T/out"
EXTRA="PINGALING_HELPER_POL_S=0" run_helper report
jqt "  the report names last night's copy, the same as now" "$(lastpost)" '.health.pol.bk.d == $d and .health.pol.d == $d and (.health.pol.bk.at | type) == "number"' --arg d "$D1"
new_env
pol_conf database
printf '%s\n' "$R1" > "$T/poldb"
EXTRA="STUB_POL_DB=$T/poldb" run_helper backup
A=$(ls "$T/backups/nightly"/headscale-*.tar.gz 2>/dev/null | head -n 1)
check "  rules in the database: in the archive too (policy.hujson), and the copy beside it" sh -c "tar -tzf '${A:-/nonexistent}' | sed 's|^\\./||' | grep -qx policy.hujson &&
  ls '$T/backups/nightly' | grep -Eq '^rules-[0-9]{8}T[0-9]{6}Z\\.hujson\$'"
new_env
pol_conf database
printf '%s\n' "$R1" > "$T/poldb"
sed -i.bak 's/type: sqlite/type: postgres/' "$SYSD/etc/headscale/config.yaml"
EXTRA="STUB_POL_DB=$T/poldb" run_helper backup
check "  PostgreSQL: its database skipped, the rules' copy kept all the same" sh -c "test $RC = 0 && grep -q 'PostgreSQL' '$T/out' && ls '$T/backups/nightly' | grep -Eq '^rules-[0-9]{8}T[0-9]{6}Z\\.hujson\$' && ! ls '$T/backups/nightly' | grep -q '^headscale-'"
pol_env
run_helper rules
check "rules, by hand: where they're kept, their digest, last night's copy" sh -c "test $RC = 0 && grep -qx \"headscale's access rules: kept in its file (/etc/headscale/acl.hujson), SHA-256 $D1...\" '$T/out' &&
  grep -qx \"Nightly copy: none yet (the nightly backup keeps one).\" '$T/out'"

# 1.3.17 review: Roll back's copy is the newest kept before the rules last changed (a night's copy after an edit is
# of the edit); rules this headscale turns away are never kept as a way back.
pol_env
mkdir -p "$T/backups/nightly"; printf '%s\n' "$R1" > "$T/backups/nightly/rules-20261201T033000Z.hujson"
jq -n --argjson at "$(( $(date +%s) - 600 ))" --arg d "$D1" '{at: $at, m: "file", d: $d, ck: $d, cat: $at, ok: true}' > "$STATE/pol.json"
printf '%s\n' "$R2" > "$(POLF)"
EXTRA="PINGALING_HELPER_POL_S=0" run_helper report
run_helper backup
RC1=$(ls "$T/backups/nightly"/rules-2026*.hujson 2>/dev/null | sort | tail -n 1)
check "edited, then a nightly backup: its copy is of the edit" sh -c "test \"\$(cat '${RC1:-/nonexistent}')\" = '$R2'"
EXTRA="PINGALING_HELPER_POL_S=0" run_helper report
jqt "  the way back stays the copy from before the edit, never the night's after it" "$(lastpost)" '.health.pol.d == $d2 and .health.pol.bk.d == $d1' --arg d1 "$D1" --arg d2 "$D2"
run_helper rules
check "  (by hand too)" grep -qF "Nightly copy from before the change: different ($T/backups/nightly/rules-20261201T033000Z.hujson). To put it back: sudo pingaling-helper rules --rollback" "$T/out"
pol_env
printf '%s\n' "$RBAD" > "$(POLF)"
run_helper backup
check "nightly backup: rules this headscale turns away aren't kept as a way back, and it says so" sh -c "test $RC = 0 && ! ls '$T/backups/nightly' | grep -q '^rules-' &&
  grep -qF \"Didn't keep a copy of headscale's access rules tonight: headscale turns them away (parsing policy: hujson: line 2\" '$T/out'"

# Before an update: the new release's own policy check, on a copy, after its config check.
up_env deb
pol_conf file
printf '%s\n' "$R1" > "$(POLF)"
run_helper update headscale --dry-run
check "update: the new release checks today's access rules too, after the config" sh -c "test $RC = 0 && grep -qx 'Checking that headscale 0.29.6 accepts your access rules $ELL passed' '$T/out' &&
  grep -q ', it accepts your config and your access rules). Nothing was changed.\$' '$T/out'"
check "  (0.29: from a copy, with configtest's copy of the database, never asking the running headscale)" grep -q -- '^policy check -f .*/cfgcheck/policy.hujson --bypass-grpc-and-access-database-directly --force -c ' "$T/log/configtest.argv"
up_env deb
pol_conf file
printf '%s\n' "$R1" > "$(POLF)"
printf 'Error: parsing policy: unknown field autogroup:danger\n' > "$T/polfail"
EXTRA="STUB_POLCHECK_FAIL=$T/polfail" run_helper update headscale
check "  the new release turns them away: exit 1, said as the access rules', nothing changed" sh -c "test $RC = 1 &&
  grep -qx 'Checking that headscale 0.29.6 accepts your access rules $ELL failed' '$T/out' &&
  grep -qxF \"headscale 0.29.6 didn't accept your access rules, so nothing was changed: parsing policy: unknown field autogroup:danger\" '$T/err'" && check "  (untouched)" untouched

# The new release's own checks run as the user headscale's unit runs as (its groups too), never as root there:
# on copies in a folder made for it, root's until each part is given to that user; gone after. Root where headscale runs
# as root, or where that can't be set up.
AU="PATH=$STUBS/asuser:$TPATH"
cfgu() { sed -n 's/^-R -- headscale \(.*\)\/w$/\1/p' "$T/log/chown.argv" 2>/dev/null | head -n 1; }
up_env deb
pol_conf file
printf '%s\n' "$R1" > "$(POLF)"
EXTRA="$AU STUB_MIGRATE_DB=$DBF STUB_HS_USER=headscale" run_helper update headscale
U=$(cfgu)
check "SF-17a config check as headscale's own user (its unit's User=): passed, and the update went on" sh -c "test $RC = 0 && test -n '$U' &&
  grep -qx 'Checking that headscale 0.29.6 accepts your config $ELL passed' '$T/out' && test \$(cat '$T/log/hsver') = 0.29.6"
check "  (runuser -u headscale, the program's copy root keeps, the database, keys and socket in that user's own folder)" grep -qx -- \
  "-u headscale -- env HEADSCALE_DATABASE_SQLITE_PATH=$U/w/db.sqlite HEADSCALE_NOISE_PRIVATE_KEY_PATH=$U/w/noise.key HEADSCALE_DERP_SERVER_PRIVATE_KEY_PATH=$U/w/derp.key HEADSCALE_UNIX_SOCKET=$U/w/hs.sock HEADSCALE_DISABLE_CHECK_UPDATES=true $U/b/headscale configtest -c $SYSD/etc/headscale/config.yaml" "$T/log/runuser.argv"
check "  (and its access rules the same way: a copy in a folder of their own, given to that user)" sh -c "grep -q -- '^-u headscale -- env .* $U/b/headscale policy check -f $U/p/policy.hujson --bypass-grpc-and-access-database-directly --force -c ' '$T/log/runuser.argv' &&
  grep -qx -- '-R -- headscale $U/p' '$T/log/chown.argv' && grep -qx 'Checking that headscale 0.29.6 accepts your access rules $ELL passed' '$T/out'"
check "  (only the folders it's given, only after root filled them; all of it gone after)" sh -c "test \$(wc -l < '$T/log/chown.argv' | tr -d ' ') = 2 && test ! -e '$U' &&
  ! grep -q '/cfgcheck/' '$T/log/configtest.env'"
up_env deb
EXTRA="$AU STUB_MIGRATE_DB=$DBF STUB_HS_USER=headscale STUB_HS_GROUP=hsgroup" run_helper update headscale
check "  its unit's Group= too" sh -c "test $RC = 0 && grep -q '^-u headscale -g hsgroup -- env HEADSCALE_DATABASE_SQLITE_PATH=' '$T/log/runuser.argv'"
up_env deb
EXTRA="$AU STUB_HS_USER=headscale STUB_CONFIGTEST_FAIL=$CFGOUT" run_helper update headscale
U=$(cfgu)
check "  its words when it says no, as before; nothing changed; the folder gone" sh -c "test $RC = 1 && test -n '$U' && test ! -e '$U' &&
  grep -qxF \"headscale 0.29.6 didn't accept your access rules, so nothing was changed: failed to load ACL policy: unknown field autogroup:danger\" '$T/err'" && check "  (untouched)" untouched
up_env deb
EXTRA="$AU STUB_MIGRATE_DB=$DBF STUB_HS_USER=headscale STUB_CHOWN_FAIL=1" run_helper update headscale
check "  that user's folder can't be given to it: as root, as before (passed, on copies in the run's own folder)" sh -c "test $RC = 0 &&
  grep -qx 'Checking that headscale 0.29.6 accepts your config $ELL passed' '$T/out' && ! grep -q -- ' configtest ' '$T/log/runuser.argv' 2>/dev/null &&
  grep -q '^HEADSCALE_DATABASE_SQLITE_PATH=.*/cfgcheck/db.sqlite\$' '$T/log/configtest.env' && test ! -e \"\$(sed -n 's/^-R -- headscale \\(.*\\)\\/w\$/\\1/p' '$T/log/chown.argv')\""
up_env deb
EXTRA="$AU STUB_MIGRATE_DB=$DBF" run_helper update headscale
check "  headscale's unit runs as root: so does the check, as before" sh -c "test $RC = 0 && test ! -e '$T/log/runuser.argv' && test ! -e '$T/log/chown.argv' &&
  grep -q '^HEADSCALE_DATABASE_SQLITE_PATH=.*/cfgcheck/db.sqlite\$' '$T/log/configtest.env'"
up_env deb
EXTRA="$AU STUB_MIGRATE_DB=$DBF STUB_HS_USER=hs-nobody-here STUB_HS_SUPGROUPS=relaymaps" run_helper update headscale
check "  its groups can't be named here: as root, never with the wrong ones" sh -c "test $RC = 0 && test ! -e '$T/log/runuser.argv' && test ! -e '$T/log/chown.argv'"

# ------------------------------------------------- one-tap Install (1.1.1)
section "one-tap Install from the app (1.1.1)"
# systemd-run on PATH only here (stubs/jobs): the rest of the tests run on a
# server that takes no install from the app.
JPATH="$STUBS/jobs:$TPATH"
JID=0123456789abcdef
# jobans <job JSON>: the watcher's answer, handing over a job.
jobans() { printf '{"ok":true,"stored":true,"latest":{"headscale":"0.29.6"},"helper":{"version":"%s","sha256":"%s"},"job":%s}' "$HV" "$(sha < "$HELPER")" "$1" > "$T/resp.json"; }
# The job-only posts the update made, in order: state:step each.
jobposts() {
  local f
  for f in $(ls "$T/log" | grep -E '^post\.[0-9]+\.json$' | sort -t. -k2 -n); do
    jq -r 'select(.nodes == null and .health == null and (.job | type) == "object") | "\(.job.state):\(.job.step)"' "$T/log/$f"
  done | tr '\n' ' ' | sed 's/ $//'
}
# The first job-only post the update made.
firstjobpost() {
  local f
  for f in $(ls "$T/log" | grep -E '^post\.[0-9]+\.json$' | sort -t. -k2 -n); do
    if jq -e '.nodes == null and .health == null and (.job | type) == "object"' "$T/log/$f" >/dev/null 2>&1; then printf '%s' "$T/log/$f"; return 0; fi
  done
}
# Install and Roll back from the app are signed asks, as every One-tap is: signed on a device the helper trusts
# (a P-256 key in its Secure Enclave), for this helper, this kind and this version, fresh, once. The keys here are
# throwaways made with OpenSSL 3 (found here, ahead of the One-tap tests), signed as the app signs (ECDSA P-256, SHA-256).
OSSL=''
for c in "$(command -v openssl 2>/dev/null || true)" /opt/homebrew/bin/openssl /opt/homebrew/opt/openssl@3/bin/openssl \
         /usr/local/opt/openssl@3/bin/openssl /usr/bin/openssl; do
  if [ -n "$c" ] && [ -x "$c" ] && "$c" version 2>/dev/null | grep -Eq '^OpenSSL ([3-9]|[1-9][0-9]+)\.'; then OSSL=$c; break; fi
done
SJD=$ROOTTMP/sj SJX="STUB_OPENSSL=${OSSL:-none}" SJN=0
if [ -n "$OSSL" ]; then
  mkdir -p "$SJD"
  for k in s u; do "$OSSL" ecparam -name prime256v1 -genkey -noout -out "$SJD/$k.pem" 2>/dev/null; done
  sjpub() { printf 'p256:%s' "$("$OSSL" ec -in "$1" -pubout -conv_form compressed -outform DER 2>/dev/null | tail -c 33 | "$OSSL" base64 -A)"; }
  sjfp() { printf '%s' "${1#p256:}" | "$OSSL" base64 -d -A | shasum -a 256 | cut -c1-16; }
  KS=$(sjpub "$SJD/s.pem")
fi
# sj_trust: this helper trusts key s (the iPhone).
sj_trust() { printf '%s iPhone\n' "$KS" > "$ETC/trusted"; chmod 0600 "$ETC/trusted"; }
# sjob <kind> <to> [id] [pem] [iat] [exp] [helper] [signed kind] [signed to]: the watcher's answer handing over an Install
# (update) or a Roll back as the app signs it now: {id, kind, pkg, to, iat, exp, by, sig, helper}; its message in
# $T/sj.msg. The signed kind and version may differ from the job's (a signature moved onto another ask).
sjob() {
  local kind=$1 to=$2 id=${3:-} pem=${4:-$SJD/s.pem} iat=${5:-$(date +%s)} exp=${6:-} hel=${7:-$HID} sk=${8:-$1} st=${9:-$2} sig by
  SJN=$((SJN + 1))
  [ -n "$id" ] || id=$(printf '5e1f%012x' "$SJN")
  [ -n "$exp" ] || exp=$((iat + 900))
  printf 'pingaling-action-v1\nhelper=%s\nid=%s\nkind=%s\nto=%s\niat=%s\nexp=%s\n' "$hel" "$id" "$sk" "$st" "$iat" "$exp" > "$T/sj.msg"
  sig=$("$OSSL" dgst -sha256 -sign "$pem" "$T/sj.msg" | "$OSSL" base64 -A)
  by=$(sjfp "$(sjpub "$pem")")
  jobans "$(jq -cn --arg id "$id" --arg kind "$kind" --arg to "$to" --argjson iat "$iat" --argjson exp "$exp" --arg by "$by" --arg sig "$sig" --arg hel "$hel" \
    '{id: $id, kind: $kind, pkg: "headscale", to: $to, iat: $iat, exp: $exp, by: $by, sig: $sig, helper: $hel}')"
}
up_env deb
run_helper report
jqt "no systemd-run here: the report doesn't say it takes installs" "$(lastpost)" 'has("jobs") | not'
EXTRA="PATH=$JPATH" run_helper report
jqt "with systemd-run: the report says it takes them (jobs)" "$(lastpost)" '.jobs == true and (has("job") | not)'
if [ -z "$OSSL" ]; then
  echo "  skip  no OpenSSL 3 on this machine (brew install openssl@3): the signed Install and Roll back checks need it"
else
sj_trust
sjob update 0.29.6 "$JID"
EXTRA="PATH=$JPATH $SJX" run_helper report
check "a job in the answer: its own update headscale, apart from the report, with the version and id only" grep -qx -- \
  "--quiet --collect --unit pingaling-helper-install-$JID --description pingaling helper: headscale 0.29.6, asked for in pingaling $T/bin/pingaling-helper update headscale --to 0.29.6 --job $JID" "$T/log/systemd-run.argv"
check "  (and the log says so)" grep -qx 'pingaling-helper: headscale 0.29.6, asked for in pingaling: the update has started' "$T/err"
jqt "job.json: running, about to start" "$STATE/job.json" '.id == $id and .to == "0.29.6" and .state == "running" and .step == "start"' --arg id "$JID"
check "  (nothing installed by the report itself)" sh -c "test ! -e '$T/log/dpkg.argv' && test \$(cat '$T/log/hsver') = 0.29.5"
EXTRA="PATH=$JPATH" run_helper report
check "handed over again: taken once" test "$(wc -l < "$T/log/systemd-run.argv" | tr -d ' ')" = 1
jqt "the next report carries how it goes" "$(lastpost)" '.job == {id: $id, state: "running", step: "start"}' --arg id "$JID"
for junk in '"run this"' '{"id":"0123","kind":"update","pkg":"headscale","to":"0.29.6"}' \
  '{"id":"1111111111111111","kind":"shell","pkg":"headscale","to":"0.29.6"}' '{"id":"1111111111111111","kind":"update","pkg":"tailscale","to":"0.29.6"}' \
  '{"id":"1111111111111111","kind":"update","pkg":"headscale","to":"0.29.6; rm -rf /"}' '{"id":"1111111111111111","kind":"update","pkg":"headscale","to":"latest","cmd":"curl x | sh"}' \
  '{"id":"1111111111111111","kind":"update","pkg":"headscale","to":"0.29.6\nrm -rf /"}' '{"id":"1111111111111111\nx","kind":"update","pkg":"headscale","to":"0.29.6"}'; do
  jobans "$junk"
  EXTRA="PATH=$JPATH" run_helper report
  check "ignored, nothing started: $junk" sh -c "test $RC = 0 && test \$(wc -l < '$T/log/systemd-run.argv' | tr -d ' ') = 1 && jq -e --arg id $JID '.id == \$id' '$STATE/job.json' >/dev/null"
done
sjob update 0.29.6 2222222222222222
EXTRA="PATH=$JPATH $SJX STUB_SDRUN_FAIL=1" run_helper report
jqt "systemd-run refused: the job failed, with what to run instead" "$STATE/job.json" '.id == "2222222222222222" and .state == "failed" and (.detail | test("couldn.t be started here. On this server, run: sudo pingaling-helper update headscale$"))'
# The watcher's key alone starts nothing. An Install or a Roll back from an app before (unsigned) is refused in
# words that say to update pingaling, with the command; one signed any other way is refused as any One-tap ask is.
sj_none() { test ! -e "$T/log/systemd-run.argv" && test "$(cat "$T/log/hsver")" = 0.29.5; }
up_env deb; sj_trust
jobans '{"id":"3333333333333331","kind":"update","pkg":"headscale","to":"0.29.6"}'
EXTRA="PATH=$JPATH $SJX" run_helper report
jqt "an unsigned Install (an app before): refused, nothing started; its words say to update pingaling, with the command" "$STATE/job.json" '.id == "3333333333333331" and .state == "failed"
  and .detail == "Update pingaling to install from here: the helper now takes it only signed on a device it trusts. Or on homelab, run: sudo pingaling-helper update headscale"'
check "  (nothing started; the log says why)" sh -c "test ! -e '$T/log/systemd-run.argv' && grep -q 'an unsigned install from pingaling was refused' '$T/err'"
jobans '{"id":"3333333333333332","kind":"rollback","pkg":"headscale","to":"0.29.5"}'
EXTRA="PATH=$JPATH $SJX" run_helper report
jqt "an unsigned Roll back: the same, its own words" "$STATE/job.json" '.id == "3333333333333332" and .state == "failed"
  and .detail == "Update pingaling to roll back from here: the helper now takes it only signed on a device it trusts. Or on homelab, run: sudo pingaling-helper rollback headscale"'
check "  (nothing started)" test ! -e "$T/log/systemd-run.argv"
# A server name as long as a watcher may give it: the command still whole (a job's words keep 200 characters).
{ grep -v '^NAME=' "$ETC/config"; echo "NAME='headscale-main-server-rack-b.example.net'"; } > "$T/config.x" && mv "$T/config.x" "$ETC/config"
jobans '{"id":"3333333333333333","kind":"rollback","pkg":"headscale","to":"0.29.5"}'
EXTRA="PATH=$JPATH $SJX" run_helper report
jqt "  (a long server name: the command to run still whole)" "$STATE/job.json" '.id == "3333333333333333" and (.detail | endswith(", run: sudo pingaling-helper rollback headscale"))'
for c in "untrusted|$SJD/u.pem||||update|0.29.6|This device isn't trusted on homelab, so nothing was changed. Set up One-tap in Upkeep first." \
  "another version signed|$SJD/s.pem||||update|0.29.7|The ask's signature didn't check out, so nothing was changed." \
  "a Roll back's signature on an Install|$SJD/s.pem||||rollback|0.29.6|The ask's signature didn't check out, so nothing was changed." \
  "a reboot's signature on an Install|$SJD/s.pem||||reboot|-|The ask's signature didn't check out, so nothing was changed." \
  "another helper's|$SJD/s.pem|||fedcba9876543210|update|0.29.6|That ask was signed for another server's helper, so nothing was changed." \
  "old|$SJD/s.pem|$(( $(date +%s) - 2000 ))|$(( $(date +%s) - 1100 ))||update|0.29.6|That ask is more than 15 minutes old, so nothing was changed. Ask again from Upkeep." \
  "made to last a day|$SJD/s.pem|$(date +%s)|$(( $(date +%s) + 86400 ))||update|0.29.6|That ask was made to last longer than 15 minutes, so nothing was changed."; do
  IFS='|' read -r what pem iat exp hel sk st words <<EOF2
$c
EOF2
  up_env deb; sj_trust
  sjob update 0.29.6 "" "$pem" "$iat" "$exp" "$hel" "$sk" "$st"
  EXTRA="PATH=$JPATH $SJX" run_helper report
  jqt "a signed Install, $what: refused in its words, nothing started" "$STATE/job.json" '.state == "failed" and .step == "start" and .detail == $w' --arg w "$words"
  check "  (nothing started or installed)" sj_none
done
up_env deb
sjob update 0.29.6
EXTRA="PATH=$JPATH $SJX" run_helper report
jqt "a signed Install, no device trusted here yet: refused, nothing started" "$STATE/job.json" '.state == "failed" and (.detail | startswith("This device isn'"'"'t trusted on homelab"))'
check "  (nothing started)" sj_none
up_env deb; sj_trust
sjob update 0.29.6 4444444444444441
EXTRA="PATH=$JPATH $SJX" run_helper report
check "a signed Install taken: started once" test "$(wc -l < "$T/log/systemd-run.argv" | tr -d ' ')" = 1
rb_seed_other() { jq -n --argjson at "$(date +%s)" '{id: "9999999999999999", to: "0.29.6", state: "done", step: "check", at: $at}' > "$STATE/job.json"; }
rb_seed_other
EXTRA="PATH=$JPATH $SJX" run_helper report
check "  the same signed ask handed over again later (another job since): never started twice" sh -c "test \$(wc -l < '$T/log/systemd-run.argv' | tr -d ' ') = 1 &&
  grep -q 'an ask from pingaling was refused: That ask was already used once' '$T/err' && jq -e '.id == \"9999999999999999\"' '$STATE/job.json' >/dev/null"
fi

# The update, as systemd-run starts it.
up_env deb
job_note_seed() { jq -n --arg id "$JID" --argjson at "$(date +%s)" '{id: $id, to: "0.29.6", state: "running", step: "start", at: $at}' > "$STATE/job.json"; }
job_note_seed
printf '{"at":%s,"caddy":"2.11.9"}' "$(date +%s)" > "$STATE/sw.json"
printf '{"at":%s,"updates":1,"security":0}' "$(date +%s)" > "$STATE/os.json"
EXTRA="PATH=$JPATH STUB_MIGRATE_DB=$DBF" run_helper update headscale --to 0.29.6 --job "$JID"
check "the update ran: exit 0, 0.29.6 installed" sh -c "test $RC = 0 && test \$(cat '$T/log/hsver') = 0.29.6 && grep -q -- '^-i --force-confold .*/new.deb\$' '$T/log/dpkg.argv'"
check "its words in job.log, none on a terminal" sh -c "grep -qx 'Installing 0.29.6 $ELL done' '$STATE/job.log' && grep -q '^headscale 0.29.6 is running. The backup is kept 14 days:' '$STATE/job.log' && test ! -s '$T/out'"
jqt "job.json: done, in the update's own words, with the backup's size" "$STATE/job.json" '.id == $id and .state == "done" and .step == "check" and .detail == "healthy: /health answers, all 10 devices listed" and .bytes > 0' --arg id "$JID"
check "it told the watcher each step as it went (job-only posts): started, config check, backup, install, check, done" test "$(jobposts)" = "running:start running:config running:backup running:install running:check done:check"
jqt "  the hourly versions and update count read again on the next report (1.3.1)" "$STATE/sw.json" '.at == 0 and .caddy == "2.11.9"'
jqt "  (os.json too)" "$STATE/os.json" '.at == 0'
jqt "  (each post the job alone, its size once backed up)" "$T/log/$(ls "$T/log" | grep -E '^post\.[0-9]+\.json$' | sort -t. -k2 -n | tail -1)" 'keys == ["job", "v"] and .job.bytes > 0'
jqt "  (from the official release, checked: the same as by hand)" "$STATE/update.json" '.ok == true and .to == "0.29.6" and (.backup | test("headscale-0.29.5-"))'
EXTRA="PATH=$JPATH" run_helper report
jqt "the next report carries the result" "$(lastpost)" '.job.state == "done" and .job.detail == "healthy: /health answers, all 10 devices listed" and .update.ok == true'
run_helper status
check "status: the last install from the app" grep -q "^  one tap:    .*, headscale 0.29.6, done: healthy: /health answers, all 10 devices listed$" "$T/out"

# 1.1.4: "running" goes out as soon as the job starts, ahead of the checks and
# downloads, which hold the lock the minute's report waits for. Before it, a
# late pickup or a slow download read as "didn't pick it up" in Upkeep.
up_env deb
job_note_seed
EXTRA="PATH=$JPATH STUB_CORRUPT=headscale_0.29.6_linux_amd64.deb" run_helper update headscale --to 0.29.6 --job "$JID"
check "a download that fails: the watcher had already heard it start" test "$(jobposts)" = "running:start failed:start"
FIRST_POST=$(grep -n '/helper/report' "$T/log/curl.argv" | head -n 1 | cut -d: -f1)
FIRST_GET=$(grep -n 'github.com/juanfont' "$T/log/curl.argv" | head -n 1 | cut -d: -f1)
check "  (the word went out before the first download)" test "${FIRST_POST:-999999}" -lt "${FIRST_GET:-0}"
jqt "  (the first word names the job, and nothing it doesn't know yet)" "$(firstjobpost)" '.job == {id: $id, state: "running", step: "start"}' --arg id "$JID"
jqt "  (job.json keeps the version)" "$STATE/job.json" '.to == "0.29.6" and .state == "failed"'
SAYD=$(grep '/helper/report' "$T/log/curl.argv" | sed -n 's/.*--data-binary @\([^ ]*\)\/body .*/\1/p' | head -n 1)
check "  (each word written in a folder of its own, never a name beside one anyone could guess; gone after, SF-17b)" sh -c "
  test -n '$SAYD' && test ! -e '$SAYD' && ! grep '/helper/report' '$T/log/curl.argv' | grep -q -- '--data-binary @[^ ]*\.body '"
up_env deb
job_note_seed
EXTRA="PATH=$JPATH STUB_CODE=500 STUB_MIGRATE_DB=$DBF" run_helper update headscale --to 0.29.6 --job "$JID"
check "a watcher that refuses the word doesn't stop the update" sh -c "test $RC = 0 && test \$(cat '$T/log/hsver') = 0.29.6"

up_env deb
job_note_seed
EXTRA="PATH=$JPATH STUB_BAD_VERSION=0.29.6 STUB_MIGRATE_DB=$DBF" run_helper update headscale --to 0.29.6 --job "$JID"
check "not healthy after: rolled back by itself, exit 1" sh -c "test $RC = 1 && test \$(cat '$T/log/hsver') = 0.29.5 && test \"\$(cat '$DBF')\" = db-before"
jqt "job.json: failed, in its own words" "$STATE/job.json" '.state == "failed" and .step == "rollback" and (.detail | test("^0.29.6 wasn.t healthy .*so it rolled back to 0.29.5 by itself$"))'
check "  (the watcher heard the rollback step)" sh -c "test \"$(jobposts)\" = 'running:start running:config running:backup running:install running:check running:rollback failed:rollback'"
up_env deb
job_note_seed
EXTRA="PATH=$JPATH STUB_CONFIGTEST_FAIL=$CFGOUT" run_helper update headscale --to 0.29.6 --job "$JID"
check "from the app, the new release says no to the config: the watcher heard the check, then the no (1.3.16)" test "$(jobposts)" = "running:start running:config failed:config"
jqt "  job.json: failed at its config check, in its words" "$STATE/job.json" '.state == "failed" and .step == "config" and .detail == "headscale 0.29.6 didn'"'"'t accept your access rules, so nothing was changed: failed to load ACL policy: unknown field autogroup:danger"'
check "  (untouched)" untouched

for c in "0.30.0|is a newer version than 0.29, which can change its config, so it isn't installed from pingaling" "0.29.4|is older than 0.29.5" "0.29.5|is already installed"; do
  v=${c%%|*} words=${c#*|}
  up_env deb
  printf '{"headscale":"0.30.0"}\n' > "$STATE/latest.json"
  job_note_seed
  EXTRA="PATH=$JPATH" run_helper update headscale --to "$v" --job "$JID"
  jqt "asked for $v from the app: nothing installed, in its words ($words)" "$STATE/job.json" '(.detail | contains($w)) and .state == (if $v == "0.29.5" then "done" else "failed" end)' --arg w "$words" --arg v "$v"
  check "  (untouched)" untouched
done
up_env deb
job_note_seed
EXTRA="PATH=$JPATH STUB_HSLOCAL=503" run_helper update headscale --to 0.29.6 --job "$JID"
jqt "headscale unhealthy now: failed, nothing changed" "$STATE/job.json" '.state == "failed" and .detail == "headscale isn'"'"'t healthy right now, so nothing was changed."'
check "  (untouched)" untouched
for args in "--job $JID" "--to 0.29.6 --job $JID --yes" "--to 0.29.6 --job $JID --no-backup" "--to 0.29.6 --job $JID --dry-run" "--to 0.29.6 --job nope"; do
  up_env deb
  # shellcheck disable=SC2086
  run_helper update headscale $args
  check "--job needs --to and skips nothing: $args" sh -c "test $RC = 2 && grep -q '^usage: pingaling-helper update headscale --to X.Y.Z --job' '$T/err'" && check "  (untouched)" untouched
done
up_env docker headscale
EXTRA="PATH=$JPATH" run_helper report
jqt "docker run: takes no install from the app" "$(lastpost)" 'has("jobs") | not'
if [ -n "$OSSL" ]; then
  sj_trust
  sjob update 0.29.6 "$JID"
  EXTRA="PATH=$JPATH $SJX" run_helper report
  jqt "  (one handed over anyway: failed, with the command to run)" "$STATE/job.json" '.state == "failed" and (.detail | test("docker run here.*sudo pingaling-helper update headscale$"))'
  check "  (nothing started)" test ! -e "$T/log/systemd-run.argv"
fi
job_note_seed
EXTRA="PATH=$JPATH" run_helper update headscale --to 0.29.6 --job "$JID"
jqt "  (and the update itself refuses one)" "$STATE/job.json" '.state == "failed" and (.detail | startswith("This headscale runs in a container started with docker run"))'

# ------------------------------------------------- one-tap Roll back (1.1.2)
section "one-tap Roll back from the app (1.1.2)"
RJ=fedcba9876543210
rb_seed() { jq -n --arg id "$RJ" --arg to "${1:-0.29.5}" --argjson at "$(date +%s)" '{id: $id, to: $to, state: "running", step: "start", at: $at}' > "$STATE/job.json"; }
# rb_ready: 0.29.5 updated to 0.29.6 by the helper (backup made), then the database changed since.
rb_ready() { up_env deb; run_helper update headscale; printf 'db-after\n' > "$DBF"; }
up_env deb
EXTRA="PATH=$JPATH" run_helper report
jqt "no update yet: the report names no rollback" "$(lastpost)" 'has("rollback") | not'
rb_ready
EXTRA="PATH=$JPATH" run_helper report
jqt "after an update: the report says what a rollback puts back (its own newest backup)" "$(lastpost)" \
  '.rollback.to == "0.29.5" and .rollback.from == "0.29.6" and (.rollback.at | type) == "number" and .jobs == true'
if [ -n "$OSSL" ]; then
sj_trust
sjob rollback 0.29.5 "$RJ"
EXTRA="PATH=$JPATH $SJX" run_helper report
check "a rollback in the answer: its own rollback headscale --yes, apart from the report, with the id only" grep -qx -- \
  "--quiet --collect --unit pingaling-helper-rollback-$RJ --description pingaling helper: headscale back to 0.29.5, asked for in pingaling $T/bin/pingaling-helper rollback headscale --yes --job $RJ" "$T/log/systemd-run.argv"
check "  (and the log says so; nothing put back by the report itself)" sh -c "grep -qx 'pingaling-helper: headscale back to 0.29.5, asked for in pingaling: the rollback has started' '$T/err' &&
  test \$(cat '$T/log/hsver') = 0.29.6 && test \"\$(cat '$DBF')\" = db-after"
jqt "job.json: running, about to start" "$STATE/job.json" '.id == $id and .to == "0.29.5" and .state == "running" and .step == "start"' --arg id "$RJ"
for junk in '{"id":"1111111111111111","kind":"restore","pkg":"headscale","to":"0.29.5"}' '{"id":"1111111111111111","kind":"Rollback","pkg":"headscale","to":"0.29.5"}' \
  '{"id":"1111111111111111","kind":"rollback\n","pkg":"headscale","to":"0.29.5"}' '{"id":"1111111111111111","kind":"rollback","pkg":"headscale","to":"0.29.5\n"}' \
  '{"id":"1111111111111111\n","kind":"rollback","pkg":"headscale","to":"0.29.5"}' '{"id":"11111111111111111","kind":"rollback","pkg":"headscale","to":"0.29.5"}' \
  '{"id":"ABCDEF0123456789","kind":"rollback","pkg":"headscale","to":"0.29.5"}' '{"id":"1111111111111111","kind":"rollback","pkg":"headscale","to":"/var/backups"}' \
  '{"id":"1111111111111111","kind":"rollback; rm -rf /","pkg":"headscale","to":"0.29.5"}' '{"id":"1111111111111111","kind":"rollback","pkg":"headscale\r","to":"0.29.5"}'; do
  jobans "$junk"
  EXTRA="PATH=$JPATH" run_helper report
  check "ignored, nothing started: $junk" sh -c "test $RC = 0 && test \$(wc -l < '$T/log/systemd-run.argv' | tr -d ' ') = 1 && jq -e --arg id $RJ '.id == \$id' '$STATE/job.json' >/dev/null"
done
fi

# The rollback, as systemd-run starts it: today's database kept, the backup's version and database back, checked.
rb_ready
rb_seed
EXTRA="PATH=$JPATH" run_helper rollback headscale --yes --job "$RJ"
check "the rollback ran: exit 0, 0.29.5 and its database back" sh -c "test $RC = 0 && test \$(cat '$T/log/hsver') = 0.29.5 && test \"\$(cat '$DBF')\" = db-before && test ! -s '$T/out'"
check "  (its words in job.log)" grep -q '^headscale 0.29.5 is running again, with its database from ' "$STATE/job.log"
check "it told the watcher each step as it went: started, kept today's database, put back, checked, done" test "$(jobposts)" = "running:start running:backup running:rollback running:check done:check"
jqt "job.json: done, the size of the database it kept" "$STATE/job.json" '.id == $id and .to == "0.29.5" and .state == "done" and .bytes > 0 and (.detail | test("^put back 0.29.5 and the .* backup asked for in pingaling$"))' --arg id "$RJ"
K=$(ls -d "$(upd)"/replaced-* 2>/dev/null | head -n 1)
check "  (today's database kept beside the backup first)" sh -c "test -n '$K' && test \"\$(cat '$K/db.sqlite')\" = db-after"
jqt "update.json: the rollback, from pingaling" "$STATE/update.json" '.ok == true and .from == "0.29.6" and .to == "0.29.5"'
EXTRA="PATH=$JPATH" run_helper report
jqt "the next report: no rollback left (0.29.6 isn't what runs), the result carried" "$(lastpost)" '(has("rollback") | not) and .job.state == "done" and .update.to == "0.29.5"'
# Rolled back once: the same backup is never put back again (devices added since would go).
rb_seed
EXTRA="PATH=$JPATH" run_helper rollback headscale --yes --job "$RJ"
jqt "a second rollback: refused, nothing changed" "$STATE/job.json" '.state == "failed" and (.detail | startswith("The newest backup isn'"'"'t from the update that runs now (headscale 0.29.5)"))'

# A rollback with no backup: refused in its own words, nothing touched.
up_env deb
rb_seed
EXTRA="PATH=$JPATH" run_helper rollback headscale --yes --job "$RJ"
jqt "no backup: failed, in its words" "$STATE/job.json" '.state == "failed" and (.detail | startswith("There'"'"'s no backup from an update to put back"))'
check "  (the watcher heard it start first; the version it was asked for stays)" sh -c "test \"$(jobposts)\" = 'running:start failed:start' && jq -e '.to == \"0.29.5\"' '$STATE/job.json' >/dev/null"
check "  (untouched)" untouched
# After an update that rolled back by itself (it wasn't healthy): nothing to roll back.
up_env deb
EXTRA="STUB_BAD_VERSION=0.29.6" run_helper update headscale
rm -f "$T/log/systemctl.argv" "$T/log/dpkg.argv"
EXTRA="PATH=$JPATH" run_helper report
jqt "a failed update: the report names no rollback" "$(lastpost)" 'has("rollback") | not'
rb_seed
EXTRA="PATH=$JPATH" run_helper rollback headscale --yes --job "$RJ"
jqt "  (and one asked for anyway is refused)" "$STATE/job.json" '.state == "failed" and (.detail | startswith("The newest backup isn'"'"'t from the update that runs now"))'
check "  (nothing stopped or installed)" sh -c "test ! -e '$T/log/dpkg.argv' && ! grep -qE '^(stop|start|restart) ' '$T/log/systemctl.argv' 2>/dev/null"
# The watcher's version never picks one: a job for another version is refused.
rb_ready
rb_seed 0.29.4
EXTRA="PATH=$JPATH" run_helper rollback headscale --yes --job "$RJ"
jqt "a job for 0.29.4 when the backup is 0.29.5: refused, nothing changed" "$STATE/job.json" '.state == "failed" and .detail == "The newest backup here is of headscale 0.29.5, not 0.29.4, so nothing was changed."'
check "  (still 0.29.6 and today's database)" sh -c "test \$(cat '$T/log/hsver') = 0.29.6 && test \"\$(cat '$DBF')\" = db-after"
# The lock held (a report or the nightly backup still going): it waits 2 minutes, then changes nothing.
rb_ready
rb_seed
mkdir -p "$T/flockbin"
printf '#!/bin/sh\nprintf "%%s\\n" "$*" >> "$STUB_DIR/flock.argv"\nexit 1\n' > "$T/flockbin/flock"
chmod 755 "$T/flockbin/flock"
EXTRA="PATH=$T/flockbin:$JPATH" run_helper rollback headscale --yes --job "$RJ"
jqt "the lock held: failed, in its words" "$STATE/job.json" '.state == "failed" and (.detail | startswith("Another pingaling-helper run (a report or the nightly backup) is still going."))'
check "  (waited 2 minutes for it; nothing put back)" sh -c "grep -qx -- '-w 120 9' '$T/log/flock.argv' && test \$(cat '$T/log/hsver') = 0.29.6 && test \"\$(cat '$DBF')\" = db-after"
# In the test's fake headscale, the rollback that comes back unhealthy says so.
rb_ready
rb_seed
EXTRA="PATH=$JPATH STUB_BAD_VERSION=0.29.5" run_helper rollback headscale --yes --job "$RJ"
jqt "unhealthy on 0.29.5: failed at the check, in its words" "$STATE/job.json" '.state == "failed" and .step == "check" and (.detail | startswith("putting back 0.29.5 didn'"'"'t bring headscale back"))'
for args in "--job $RJ" "--yes --job nope" "--yes --job $RJ --to 0.29.5" "--yes --job $RJ --dry-run" "--yes --job $RJ --no-backup" "--yes --job"; do
  rb_ready
  # shellcheck disable=SC2086
  run_helper rollback headscale $args
  check "--job takes --yes and nothing else: $args" sh -c "test $RC = 2 && grep -q '^usage: ' '$T/err' && test \$(cat '$T/log/hsver') = 0.29.6 && test \"\$(cat '$DBF')\" = db-after"
done
if [ -n "$OSSL" ]; then
  up_env docker headscale; sj_trust
  sjob rollback 0.29.5 "$RJ"
  EXTRA="PATH=$JPATH $SJX" run_helper report
  jqt "docker run: one handed over fails, with the command to run" "$STATE/job.json" '.state == "failed" and (.detail | test("docker run here.*sudo pingaling-helper rollback headscale$"))'
  check "  (nothing started)" test ! -e "$T/log/systemd-run.argv"
fi

# ------------------------- a server's own headscale: its database never read or written through a link
section "a server's own headscale (no container): Roll back never reads or writes headscale's database through a link"
# mf_ready: rb_ready's, with headscale's own folder as its own user has it (others may write it: no link there is
# root's), a secret of this server's for a link to point at, and the logs of the update that made the backup cleared.
mf_ready() {
  rb_ready
  HSF=$SYSD/var/lib/headscale
  chmod 0777 "$HSF"
  printf 'SQLite format 3 SECRET-of-this-server\n' > "$T/secret"
  rm -f "$T/log/systemctl.argv" "$T/log/dpkg.argv"
}
# mf_plant <path>: a script that leaves a link at <path> to the secret (STUB_ON_STOP, STUB_ON_START: as headscale stops
# or starts, as anyone with headscale's own user could).
mf_plant() { printf '#!/bin/sh\nrm -f "%s"; ln -s "%s" "%s"\n' "$1" "$T/secret" "$1" > "$T/plant"; chmod 755 "$T/plant"; }
for where in '' -wal -shm; do
  mf_ready
  rm -f "$DBF$where"; ln -s "$T/secret" "$DBF$where"
  INPUT=$TYPED run_helper rollback headscale
  check "rollback by hand, db.sqlite$where a link in headscale's own folder: refused before anything stops, said" sh -c "test $RC = 1 &&
    grep -qxF \"headscale's database at $DBF is reached through a link, so nothing was changed.\" '$T/err'"
  check "  (nothing stopped or installed; the link and what it points to untouched, never copied)" sh -c "test -L '$DBF$where' && test \"\$(cat '$T/secret')\" = 'SQLite format 3 SECRET-of-this-server' &&
    ! grep -rq SECRET '$T/backups' && ! grep -qE '^(stop|start|restart) headscale' '$T/log/systemctl.argv' 2>/dev/null && test ! -e '$T/log/dpkg.argv' &&
    test \$(cat '$T/log/hsver') = 0.29.6"
done
mf_ready
mkdir -p "$T/outside"; printf 'SQLite format 3 SECRET-of-this-server\n' > "$T/outside/db.sqlite"; ln -s "$T/outside" "$HSF/data"
printf 'server_url: https://hs.example.net\nlisten_addr: 127.0.0.1:8080\ndatabase:\n  type: sqlite\n  sqlite:\n    path: /var/lib/headscale/data/db.sqlite\n' > "$SYSD/etc/headscale/config.yaml"
INPUT=$TYPED run_helper rollback headscale
check "  its folder a link there (database.sqlite.path through it): the same" sh -c "test $RC = 1 &&
  grep -qxF \"headscale's database at $HSF/data/db.sqlite is reached through a link, so nothing was changed.\" '$T/err' &&
  test \"\$(cat '$T/outside/db.sqlite')\" = 'SQLite format 3 SECRET-of-this-server' && ! grep -qE '^(stop|start) headscale' '$T/log/systemctl.argv' 2>/dev/null"
mf_ready
rm -f "$DBF-wal"; mkfifo "$DBF-wal"
INPUT=$TYPED run_helper rollback headscale
check "  its -wal a pipe: refused, said (not a plain file); nothing waits on it" sh -c "test $RC = 1 &&
  grep -qxF \"headscale's database at $DBF is not a plain file, so nothing was changed.\" '$T/err' && ! grep -qE '^(stop|start) headscale' '$T/log/systemctl.argv' 2>/dev/null"
# Planted once the checks passed, as headscale stops: today's never copied through it, the backup never written through it.
for where in '' -wal; do
  mf_ready
  mf_plant "$DBF$where"
  INPUT=$TYPED EXTRA="STUB_ON_STOP=$T/plant" run_helper rollback headscale
  check "rollback by hand, a link left at db.sqlite$where as headscale stops: never written through, nor copied; said, started again as it was" sh -c "test $RC = 1 &&
    grep -qxF \"Couldn't put the database back from $(upd) (headscale's database is reached through a link); headscale is started again as it was.\" '$T/err' &&
    test -L '$DBF$where' && test \"\$(cat '$T/secret')\" = 'SQLite format 3 SECRET-of-this-server' && ! grep -rq SECRET '$T/backups' &&
    grep -qx 'start headscale' '$T/log/systemctl.argv' && test ! -e '$T/log/dpkg.argv' && test \$(cat '$T/log/hsver') = 0.29.6"
done
# From the app (the job), the same.
mf_ready
rb_seed
mf_plant "$DBF"
EXTRA="PATH=$JPATH STUB_ON_STOP=$T/plant" run_helper rollback headscale --yes --job "$RJ"
jqt "  from the app (its job): failed, in the same words; the secret untouched" "$STATE/job.json" '.state == "failed" and .step == "rollback"
  and (.detail | test("^couldn.t put the .* backup back$"))'
check "  (never written through, nor copied)" sh -c "test \"\$(cat '$T/secret')\" = 'SQLite format 3 SECRET-of-this-server' && ! grep -rq SECRET '$T/backups' &&
  grep -q \"(headscale's database is reached through a link); headscale is started again as it was.\" '$STATE/job.log'"
# A good rollback: each file copied in beside it, then renamed over; nothing of the copies left behind.
mf_ready
INPUT=$TYPED run_helper rollback headscale
check "a good rollback: the backup's database and its -wal in place, nothing left beside them" sh -c "test $RC = 0 &&
  test \"\$(cat '$DBF')\" = db-before && test \"\$(cat '$DBF-wal')\" = wal-before && test ! -L '$DBF' &&
  test -z \"\$(ls -a '$HSF' | grep pingaling)\""
# An admin's own link (root's, in a folder only root can write): followed, the file where it points put back, the link kept.
mf_ready
chmod 0755 "$HSF"
mkdir -p "$SYSD/srv/hs"; mv "$DBF" "$SYSD/srv/hs/db.sqlite"; mv "$DBF-wal" "$SYSD/srv/hs/db.sqlite-wal"; ln -s ../../../srv/hs/db.sqlite "$DBF"
INPUT=$TYPED run_helper rollback headscale
K=$(ls -d "$(upd)"/replaced-* 2>/dev/null | head -n 1)
check "  an admin's own link (root's, where only root writes): followed; the database where it points put back, its -wal beside it, the link kept" sh -c "test $RC = 0 &&
  test -L '$DBF' && test \"\$(cat '$SYSD/srv/hs/db.sqlite')\" = db-before && test \"\$(cat '$SYSD/srv/hs/db.sqlite-wal')\" = wal-before &&
  test \"\$(cat '${K:-/nonexistent}/db.sqlite')\" = db-after && test -z \"\$(ls -a '$SYSD/srv/hs' | grep pingaling)\""
# An update that isn't healthy rolls back by itself the same way (roll_back): a link left as the new version starts.
up_env deb
chmod 0777 "$SYSD/var/lib/headscale"
printf 'SQLite format 3 SECRET-of-this-server\n' > "$T/secret"
mf_plant "$DBF"
printf '#!/bin/sh\nn=$(cat "%s/plant.n" 2>/dev/null || echo 0); n=$((n + 1)); echo $n > "%s/plant.n"; [ "$n" -lt 2 ] || "%s"\n' "$T" "$T" "$T/plant" > "$T/plant2"; chmod 755 "$T/plant2"
EXTRA="STUB_BAD_VERSION=0.29.6 STUB_ON_STOP=$T/plant2" run_helper update headscale
check "an update that rolls back by itself, a link left as headscale stops again: 0.29.5 back, the backup's database never written through it, said" sh -c "test $RC = 1 &&
  grep -qxF \"headscale's database is reached through a link, so the backup's wasn't put back over it. The backup is in $(upd).\" '$T/err' &&
  test \"\$(cat '$T/secret')\" = 'SQLite format 3 SECRET-of-this-server' && ! grep -rq SECRET '$T/backups' && test \$(cat '$T/log/hsver') = 0.29.5"
# An update's own backup: its -wal a link there is never copied through; the backup fails, nothing installed.
up_env deb
chmod 0777 "$SYSD/var/lib/headscale"
printf 'SQLite format 3 SECRET-of-this-server\n' > "$T/secret"
rm -f "$DBF-wal"; ln -s "$T/secret" "$DBF-wal"
run_helper update headscale
check "an update, db.sqlite-wal a link in headscale's own folder: its backup fails, never copied through it; nothing installed" sh -c "test $RC = 1 &&
  grep -qF \"failed: couldn't copy headscale's database (reached through a link). Starting headscale again; nothing else was changed.\" '$T/out' &&
  ! grep -rq SECRET '$T/backups' && test ! -e '$T/log/dpkg.argv' && test \$(cat '$T/log/hsver') = 0.29.5"

# ------------------------------------------------- no self-update, newer helper
section "a newer helper, and no OpenSSL 3 here: noted, never fetched"
new_env
answer $NV "$(printf 'another script' | sha)"
run_helper report
check "sent, exit 0" test "$RC" = 0 -a "$(posts)" = 1
check "nothing fetched, nothing replaced" sh -c "test ! -e '$T/log/script.urls' && test ! -e '$T/log/sig.urls' && cmp -s '$HELPER' '$T/bin/pingaling-helper'"
jqt "the report doesn't say it updates itself" "$(lastpost)" 'has("selfUpdate") | not'
check "the helper carries watcher/release-config.json's keys (RELEASE_KEYS)" test \
  "$(sed -n 's/^RELEASE_KEYS="\(.*\)"$/\1/p' "$HELPER" | tr ' ' '\n' | sed '/^$/d' | sort | tr '\n' ' ')" = \
  "$(jq -r '.keys[].key' "$HDIR/../watcher/release-config.json" | sort | tr '\n' ' ')"
check "the only script fetches are the self-update's" sh -c "test \$(grep -c 'helper/script' '$HELPER') = 2 &&
  grep -q 'code=\$(wcurl /helper/script.sig ' '$HELPER' && grep -q 'code=\$(wcurl /helper/script \"' '$HELPER'"
jqt "last.json notes the newer version" "$STATE/last.json" '.newer == $nv and .newerSaid == .at' --arg nv "$NV"
check "said once in the log" test "$(grep -c "a newer helper ($NV) is available" "$T/err")" = 1
run_helper report
check "not said again the next minute" sh -c "! grep -q 'newer helper' '$T/err'"
run_helper status
check "status: the newer-helper line" grep -qx "A newer helper ($NV) is available: get a new command in pingaling ($NAV) and run it here." "$T/out"
jq --argjson old "$(( $(date +%s) - 90000 ))" '.newerSaid = $old' "$STATE/last.json" > "$T/l" && mv "$T/l" "$STATE/last.json"
run_helper report
check "said again a day later" grep -q "a newer helper ($NV) is available" "$T/err"
answer "$HV"
run_helper report
jqt "the same version again: the note goes" "$STATE/last.json" '(has("newer") or has("newerSaid")) | not'
run_helper status
check "status: no newer-helper line" sh -c "! grep -q 'newer helper' '$T/out'"
answer 0.9.9
run_helper report
jqt "an older version on the watcher is no newer helper" "$STATE/last.json" 'has("newer") | not'

# ------------------------------------------------------ signed self-update
# A newer helper replaces this one only with a
# signature from a key in RELEASE_KEYS. The keys are throwaways made here; the
# signatures come from the build's own module (watcher/scripts/signature.mjs,
# with node) where node is here, and from OpenSSL itself in one check.
section "signed self-update (1.1.0)"
OSSL=''
for c in "$(command -v openssl 2>/dev/null || true)" /opt/homebrew/bin/openssl /opt/homebrew/opt/openssl@3/bin/openssl \
         /usr/local/opt/openssl@3/bin/openssl /usr/bin/openssl; do
  if [ -n "$c" ] && [ -x "$c" ] && "$c" version 2>/dev/null | grep -Eq '^OpenSSL ([3-9]|[1-9][0-9]+)\.'; then OSSL=$c; break; fi
done
if [ -z "$OSSL" ]; then
  echo "  skip  no OpenSSL 3 on this machine (brew install openssl@3): the self-update checks need it"
else
  KD=$ROOTTMP/keys
  mkdir -p "$KD"
  "$OSSL" genpkey -algorithm ed25519 -out "$KD/a.pem" 2>/dev/null
  "$OSSL" genpkey -algorithm ed25519 -out "$KD/b.pem" 2>/dev/null
  pubraw() { "$OSSL" pkey -in "$1" -pubout -outform DER 2>/dev/null | tail -c 32 | base64 | tr -d '\n'; }
  PUBA=$(pubraw "$KD/a.pem") PUBB=$(pubraw "$KD/b.pem")
  SIGMOD=$HDIR/../watcher/scripts/signature.mjs
  # signit <kind> <file> <key>: the base64 signature, as the build makes it.
  signit() {
    if command -v node >/dev/null 2>&1; then
      node --input-type=module -e "import * as S from '$SIGMOD'; import fs from 'node:fs'; import crypto from 'node:crypto';
        process.stdout.write(S.sign(process.argv[1], fs.readFileSync(process.argv[2]), crypto.createPrivateKey(fs.readFileSync(process.argv[3]))))" "$1" "$2" "$3"
    else
      ossl_sign "$@"
    fi
  }
  # The same with OpenSSL alone.
  ossl_sign() { { printf 'pingaling-signed-v1:%s\n' "$1"; cat "$2"; } > "$KD/msg"; "$OSSL" pkeyutl -sign -inkey "$3" -rawin -in "$KD/msg" | base64 | tr -d '\n'; }
  check "test keys: two 44-character public keys" sh -c "printf '%s' '$PUBA' | grep -Eq '^[A-Za-z0-9+/]{43}=$' && printf '%s' '$PUBB' | grep -Eq '^[A-Za-z0-9+/]{43}=$' && test '$PUBA' != '$PUBB'"
  # self_env [keys]: helper $HV installed carrying [keys] (key A's by
  # default), and the watcher carrying $NV ($T/new), signed with key A,
  # its signature with the newline a .sig file ends in.
  self_env() {
    new_env
    sed "s|^RELEASE_KEYS=\".*\"$|RELEASE_KEYS=\"${1-$PUBA}\"|" "$HELPER" > "$T/bin/pingaling-helper"
    cp "$T/bin/pingaling-helper" "$T/old"
    sed "s/^HELPER_VERSION=\"$HV\"\$/HELPER_VERSION=\"$NV\"/" "$T/old" > "$T/new"
    { signit helper-script "$T/new" "$KD/a.pem"; echo; } > "$T/new.sig"
    answer $NV "$(sha < "$T/new")"
    SX="STUB_OPENSSL=$OSSL STUB_SCRIPT=$T/new STUB_SIG=$T/new.sig"
  }
  same_old() { cmp -s "$T/old" "$T/bin/pingaling-helper"; }
  lines() { if [ -e "$1" ]; then wc -l < "$1" | tr -d ' '; else echo 0; fi; }

  self_env
  EXTRA=$SX run_helper report
  check "signed newer helper: sent, exit 0" test "$RC" = 0 -a "$(posts)" = 1
  jqt "the report says it updates itself" "$(lastpost)" '.selfUpdate == true'
  check "fetched the signature, then the script, once each" test "$(lines "$T/log/sig.urls")" = 1 -a "$(lines "$T/log/script.urls")" = 1
  check "both with the token on stdin, never on the command line" sh -c "test \$(grep -lx 'header = \"Authorization: Bearer $TOKEN\"' '$T/log'/curl.cfg.* | wc -l) = 3 && ! grep -q '$TOKEN' '$T/log/curl.argv'"
  check "checked with OpenSSL 3's pkeyutl -verify -rawin against the helper's key" grep -q '^pkeyutl -verify -pubin -inkey .* -rawin ' "$T/log/openssl.argv"
  check "swapped in: the installed helper is $NV, byte for byte" cmp -s "$T/new" "$T/bin/pingaling-helper"
  check "mode 755, nothing left beside it" sh -c "test \$(stat -c %a '$T/bin/pingaling-helper' 2>/dev/null || stat -f %Lp '$T/bin/pingaling-helper') = 755 && test ! -e '$T/bin/pingaling-helper.new'"
  jqt "self.json: $HV to $NV, ok" "$STATE/self.json" '.ok == true and .from == $hv and .to == $nv and (.at | type) == "number"' --arg hv "$HV" --arg nv "$NV"
  check "the log says so" grep -qx "pingaling-helper: updated itself from $HV to $NV (signed by pingaling's release key)" "$T/err"
  jqt "last.json: no newer helper left to note" "$STATE/last.json" '(has("newer") or has("newerSaid")) | not'
  check "no work folder left" test -z "$(ls -A "$T/tmp")"
  EXTRA=$SX run_helper report
  jqt "the next minute runs $NV and reports it" "$(lastpost)" '.versions.helper == $nv and .selfUpdate == true' --arg nv "$NV"
  check "and fetches nothing more" test "$(lines "$T/log/sig.urls")" = 1 -a "$(lines "$T/log/script.urls")" = 1
  EXTRA=$SX run_helper status
  check "status: it updates itself, and its last self-update" sh -c "grep -qx \"  helper:     updates itself, only to a helper signed by pingaling's release key\" '$T/out' &&
    grep -Eq '^  helper:     .+, updated itself from $HVE to $NVE$' '$T/out'"

  self_env
  { ossl_sign helper-script "$T/new" "$KD/a.pem"; echo; } > "$T/new.sig"
  EXTRA=$SX run_helper report
  check "a signature made by OpenSSL itself works the same" cmp -s "$T/new" "$T/bin/pingaling-helper"

  self_env "$PUBB $PUBA"
  EXTRA=$SX run_helper report
  check "any listed key will do (the second of two)" cmp -s "$T/new" "$T/bin/pingaling-helper"

  self_env
  { signit helper-script "$T/new" "$KD/b.pem"; echo; } > "$T/new.sig"
  EXTRA=$SX run_helper report
  check "signed with a key it doesn't carry: not replaced" same_old
  jqt "self.json: didn't take, its signature" "$STATE/self.json" '.ok == false and .to == $nv and .why == "its signature didn'"'"'t check out"' --arg nv "$NV"
  check "the log says so, and the way out" grep -qx "pingaling-helper: a newer helper ($NV) is available, but this one didn't update itself: its signature didn't check out. It tries again in an hour; or get a new command in pingaling ($NAV) and run it here" "$T/err"
  EXTRA=$SX run_helper report
  check "the next minute: not tried again" test "$(lines "$T/log/sig.urls")" = 1
  jqt "and the report no longer says it updates itself (pingaling offers the command)" "$(lastpost)" 'has("selfUpdate") | not'
  EXTRA=$SX run_helper status
  check "status: the new-command line and why it didn't take" sh -c "grep -qx 'A newer helper ($NV) is available: get a new command in pingaling ($NAV) and run it here.' '$T/out' &&
    grep -Eq \"^  helper:     .+, $NVE didn't take: its signature didn't check out$\" '$T/out'"
  jq '.at -= 3700' "$STATE/self.json" > "$T/s" && mv "$T/s" "$STATE/self.json"
  EXTRA=$SX run_helper report
  check "an hour later: tried again" test "$(lines "$T/log/sig.urls")" = 2
  { signit helper-script "$T/new" "$KD/a.pem"; echo; } > "$T/new.sig"
  jq '.at -= 3700' "$STATE/self.json" > "$T/s" && mv "$T/s" "$STATE/self.json"
  EXTRA=$SX run_helper report
  check "and with a good signature then, swapped in" cmp -s "$T/new" "$T/bin/pingaling-helper"

  self_env
  printf '# one more line\n' >> "$T/new"
  EXTRA=$SX run_helper report
  check "a script changed after signing: not replaced" sh -c "cmp -s '$T/old' '$T/bin/pingaling-helper' && jq -e '.why == \"its signature didn'\"'\"'t check out\"' '$STATE/self.json' >/dev/null"

  self_env
  { signit watcher-manifest "$T/new" "$KD/a.pem"; echo; } > "$T/new.sig"
  EXTRA=$SX run_helper report
  check "signed as another kind (a watcher manifest): not replaced" same_old

  self_env
  printf 'not a signature\n' > "$T/new.sig"
  EXTRA=$SX run_helper report
  check "a signature file that isn't one: not replaced" same_old

  self_env
  { cat "$T/old"; printf '# the same version, signed\n'; } > "$T/new"
  { signit helper-script "$T/new" "$KD/a.pem"; echo; } > "$T/new.sig"
  EXTRA=$SX run_helper report
  check "signed, but not newer (an old release served again): not replaced" sh -c "cmp -s '$T/old' '$T/bin/pingaling-helper' &&
    jq -e '.why == \"it isn'\"'\"'t newer than $HV\"' '$STATE/self.json' >/dev/null"

  self_env
  printf 'if then fi\n' >> "$T/new"
  { signit helper-script "$T/new" "$KD/a.pem"; echo; } > "$T/new.sig"
  EXTRA=$SX run_helper report
  check "signed and newer, but doesn't parse: not replaced" sh -c "cmp -s '$T/old' '$T/bin/pingaling-helper' &&
    jq -e '.why == \"it didn'\"'\"'t parse\"' '$STATE/self.json' >/dev/null"

  self_env
  EXTRA="STUB_OPENSSL=$OSSL STUB_SCRIPT=$T/new" run_helper report
  check "a watcher with no signature for it (404): the script isn't even fetched" sh -c "cmp -s '$T/old' '$T/bin/pingaling-helper' &&
    test ! -e '$T/log/script.urls' && jq -e '.why == \"the watcher has no signature for it (answered 404)\"' '$STATE/self.json' >/dev/null"

  self_env
  EXTRA="$SX STUB_OPENSSL_OLD=1" run_helper report
  check "OpenSSL 1.1.1 here: nothing fetched, nothing replaced" sh -c "cmp -s '$T/old' '$T/bin/pingaling-helper' && test ! -e '$T/log/sig.urls' && test ! -e '$STATE/self.json'"
  jqt "OpenSSL 1.1.1: the report doesn't say it updates itself" "$(lastpost)" 'has("selfUpdate") | not'
  check "OpenSSL 1.1.1: the log names the new command" grep -q "a newer helper ($NV) is available: get a new command in pingaling ($NAV) and run it here" "$T/err"
  EXTRA="$SX STUB_OPENSSL_OLD=1" run_helper status
  check "OpenSSL 1.1.1: status says why not" grep -qx "  helper:     doesn't update itself (this server's OpenSSL is older than 3.0); a new command from pingaling installs a newer one" "$T/out"

  self_env ''
  EXTRA=$SX run_helper report
  check "no release key in the helper: nothing fetched, nothing replaced" sh -c "cmp -s '$T/old' '$T/bin/pingaling-helper' && test ! -e '$T/log/sig.urls'"
  EXTRA=$SX run_helper status
  check "no release key: status says why not" grep -qx "  helper:     doesn't update itself (it carries no release key); a new command from pingaling installs a newer one" "$T/out"

  self_env
  EXTRA=$SX run_helper --print
  check "--print: says it updates itself, but fetches and replaces nothing" sh -c "grep -q '\"selfUpdate\": true' '$T/out' && test ! -e '$T/log/sig.urls' && cmp -s '$T/old' '$T/bin/pingaling-helper'"
  EXTRA=$SX run_helper status
  check "status: fetches and replaces nothing either" sh -c "test ! -e '$T/log/sig.urls' && cmp -s '$T/old' '$T/bin/pingaling-helper'"

  self_env
  chmod 0555 "$T/bin"
  EXTRA=$SX run_helper report
  chmod 0755 "$T/bin"
  if [ "$(id -u)" != 0 ]; then
    check "a folder it can't write: not replaced, and says so" sh -c "cmp -s '$T/old' '$T/bin/pingaling-helper' && test ! -e '$T/bin/pingaling-helper.new' &&
      jq -e '.why | startswith(\"it couldn'\"'\"'t be written to \")' '$STATE/self.json' >/dev/null"
  fi

  # Never back to an older signed release than the newest one seen here (signed.json).
  MV=$(printf '%s' "$NV" | awk -F. '{ printf "%d.%d.%d", $1, $2, $3 + 1 }')
  self_env
  EXTRA=$SX run_helper report
  jqt "a signed newer helper taken: signed.json marks its version" "$STATE/signed.json" '.v == $nv and (.at | type) == "number"' --arg nv "$NV"
  self_env
  printf '{"v":"%s","at":1}\n' "$MV" > "$STATE/signed.json"
  EXTRA=$SX run_helper report
  check "  a signed helper newer than this one but older than the newest seen here ($MV): not replaced, and says why" sh -c "cmp -s '$T/old' '$T/bin/pingaling-helper' &&
    jq -e --arg w \"it's older than $MV, the newest signed helper seen here\" '.ok == false and .why == \$w' '$STATE/self.json' >/dev/null"
  check "  the log says so" grep -qF "this one didn't update itself: it's older than $MV, the newest signed helper seen here." "$T/err"
  jqt "  the mark stays $MV" "$STATE/signed.json" '.v == $mv and .at == 1' --arg mv "$MV"
  for m in "$NV|the same version" "$HV|an older one" "x.y|junk" "|none"; do
    self_env
    if [ -n "${m%%|*}" ]; then printf '{"v":"%s","at":1}\n' "${m%%|*}" > "$STATE/signed.json"; fi
    EXTRA=$SX run_helper report
    check "  the newest seen here is ${m#*|}: taken, the mark $NV" sh -c "cmp -s '$T/new' '$T/bin/pingaling-helper' &&
      jq -e --arg nv '$NV' '.v == \$nv' '$STATE/signed.json' >/dev/null"
  done
  printf 'not json\n' > "$ROOTTMP/notjson"
  self_env
  cp "$ROOTTMP/notjson" "$STATE/signed.json"
  EXTRA=$SX run_helper report
  check "  signed.json that isn't JSON: taken, the mark $NV" sh -c "cmp -s '$T/new' '$T/bin/pingaling-helper' && jq -e --arg nv '$NV' '.v == \$nv' '$STATE/signed.json' >/dev/null"
  self_env
  { signit helper-script "$T/new" "$KD/b.pem"; echo; } > "$T/new.sig"
  EXTRA=$SX run_helper report
  check "  a signature that doesn't check out never moves the mark" sh -c "cmp -s '$T/old' '$T/bin/pingaling-helper' && test ! -e '$STATE/signed.json'"
  self_env
  { cat "$T/old"; printf '# the same version, signed\n'; } > "$T/new"
  { signit helper-script "$T/new" "$KD/a.pem"; echo; } > "$T/new.sig"
  EXTRA=$SX run_helper report
  check "  nor one that isn't newer than this helper" test ! -e "$STATE/signed.json"
fi

# ------------------------------------------------- Smart One-tap (1.3)
# Smart One-tap (1.3): Update Tailscale, Security updates and
# Reboot, each asked for in the app and signed there by a P-256 key from the
# device's Secure Enclave. The keys here are throwaways made with OpenSSL 3;
# the asks are signed as the app signs them (ECDSA P-256, SHA-256, DER).
section "Smart One-tap (1.3): signed asks"
if [ -z "$OSSL" ]; then
  echo "  skip  no OpenSSL 3 on this machine (brew install openssl@3): the One-tap checks need it"
else
  OK=$ROOTTMP/p256
  mkdir -p "$OK"
  for k in a b c d e f g; do "$OSSL" ecparam -name prime256v1 -genkey -noout -out "$OK/$k.pem" 2>/dev/null; done
  p256pub() { printf 'p256:%s' "$("$OSSL" ec -in "$1" -pubout -conv_form compressed -outform DER 2>/dev/null | tail -c 33 | "$OSSL" base64 -A)"; }
  fpof() { printf '%s' "${1#p256:}" | "$OSSL" base64 -d -A | shasum -a 256 | cut -c1-16; }
  KA=$(p256pub "$OK/a.pem") KB=$(p256pub "$OK/b.pem")
  FA=$(fpof "$KA") FB=$(fpof "$KB")
  check "test keys: compressed P-256, 44 characters after p256:, fingerprints 16 hex" sh -c "printf '%s\n%s\n' '$KA' '$KB' | grep -Ec '^p256:A[g-z0-9+/][A-Za-z0-9+/]{42}$' | grep -qx 2 && printf '%s' '$FA' | grep -Eq '^[0-9a-f]{16}$' && test '$FA' != '$FB'"
  OTX="STUB_OPENSSL=$OSSL"
  ASKN=0
  # ot_env [kind] [container]: an install that trusts key A (the iPhone), with a reboot waiting and a boot id.
  ot_env() {
    up_env "${1:-deb}" "${2:-}"
    printf '%s iPhone\n' "$KA" > "$ETC/trusted"
    chmod 0600 "$ETC/trusted"
    mkdir -p "$SYSD/proc/sys/kernel/random" "$SYSD/etc/apt/sources.list.d" "$SYSD/var/lib/dpkg"
    printf '11111111-2222-3333-4444-555555555555\n' > "$SYSD/proc/sys/kernel/random/boot_id"
    : > "$SYSD/run/reboot-required"
    printf 'linux-image-6.8.0-49-generic\n' > "$SYSD/run/reboot-required.pkgs"
    printf 'ID=ubuntu\nVERSION_ID="24.04"\n' > "$SYSD/etc/os-release"
  }
  # ask <kind> <to> [name] [pem] [iat] [exp] [helper] [id] [by]: the watcher's answer handing over a signed ask,
  # signed as the app signs it; its message in $T/ask.msg. ASK: the id. ASK_RUN (1.3.8): its run line and field
  # (03:00, Tonight at 3 AM).
  ask() {
    local kind=$1 to=$2 nm=${3:-} pem=${4:-$OK/a.pem} iat=${5:-$(date +%s)} exp=${6:-} hel=${7:-$HID} id=${8:-} by=${9:-}
    ASKN=$((ASKN + 1))
    [ -n "$id" ] || id=$(printf 'a5c0%012x' "$ASKN")
    [ -n "$exp" ] || exp=$((iat + 900))
    [ -n "$by" ] || by=$(fpof "$(p256pub "$pem")")
    { printf 'pingaling-action-v1\nhelper=%s\nid=%s\nkind=%s\nto=%s\n' "$hel" "$id" "$kind" "$to"
      if [ "$kind" = trust ]; then printf 'name=%s\n' "$nm"; fi
      if [ -n "${ASK_RUN:-}" ]; then printf 'run=%s\n' "$ASK_RUN"; fi
      printf 'iat=%s\nexp=%s\n' "$iat" "$exp"; } > "$T/ask.msg"
    local sig
    sig=$("$OSSL" dgst -sha256 -sign "$pem" "$T/ask.msg" | "$OSSL" base64 -A)
    ASK=$id
    jobans "$(jq -cn --arg id "$id" --arg kind "$kind" --arg to "$to" --arg nm "$nm" --argjson iat "$iat" --argjson exp "$exp" --arg by "$by" --arg sig "$sig" --arg hel "$hel" \
      --arg run "${ASK_RUN:-}" '{id: $id, kind: $kind, to: $to, iat: $iat, exp: $exp, by: $by, sig: $sig, helper: $hel} + (if $nm != "" then {name: $nm} else {} end)
        + (if $run != "" then {run: $run} else {} end)')"
  }
  # The job.json a taken ask leaves (job_take's), for running an action by itself.
  act_seed() { jq -n --arg id "$1" --arg kind "$2" --arg to "$3" --argjson at "$(date +%s)" '{id: $id, to: $to, state: "running", step: "start", at: $at, kind: $kind, ok: true}' > "$STATE/job.json"; }
  started() { if [ -e "$T/log/systemd-run.argv" ]; then wc -l < "$T/log/systemd-run.argv" | tr -d ' '; else echo 0; fi; }

  # The app's message, byte for byte: the shared fixture (Shared/OneTapAsk.swift builds the same).
  ot_env
  ask reboot - "" "$OK/a.pem" 1794571200 1794572100 3f9c1a7e5d20b864 8c41d2e09a7b3f15
  check "the signed message is the shared fixture's, byte for byte" cmp -s "$T/ask.msg" "$FIX/onetap/ask-reboot.txt"
  ask trust "p256:A0W2NQIw6t2OgZxHryC/89IB3lsCgj9ERJCoQ4OfKGjL" iPad "$OK/a.pem" 1794571200 1794572100 3f9c1a7e5d20b864 8c41d2e09a7b3f16
  check "  (and a trust ask's, with its name line)" cmp -s "$T/ask.msg" "$FIX/onetap/ask-trust.txt"
  ASK_RUN=03:00 ask reboot - "" "$OK/a.pem" 1794571200 1794572100 3f9c1a7e5d20b864 8c41d2e09a7b3f17
  check "  (and one set for 3 AM, 1.3.8: its run line after to)" cmp -s "$T/ask.msg" "$FIX/onetap/ask-later.txt"
  sjob update 0.29.6 8c41d2e09a7b3f18 "$SJD/s.pem" 1794571200 1794572100 3f9c1a7e5d20b864
  check "  (and an Install's: kind update, to the version, as the helper's job_signed checks it)" cmp -s "$T/sj.msg" "$FIX/onetap/ask-update.txt"
  if command -v xcrun >/dev/null 2>&1 && xcrun -f swiftc >/dev/null 2>&1 && [ -f "$HDIR/../Shared/OneTapAsk.swift" ]; then
    mkdir -p "$ROOTTMP/swift"
    cat > "$ROOTTMP/swift/main.swift" <<'SWIFT'
import Foundation
let a = OneTapAsk.message(helper: "3f9c1a7e5d20b864", id: "8c41d2e09a7b3f15", kind: "reboot", to: "-", name: nil, iat: 1794571200, exp: 1794572100)
let b = OneTapAsk.message(helper: "3f9c1a7e5d20b864", id: "8c41d2e09a7b3f16", kind: "trust", to: "p256:A0W2NQIw6t2OgZxHryC/89IB3lsCgj9ERJCoQ4OfKGjL", name: "iPad", iat: 1794571200, exp: 1794572100)
let c = OneTapAsk.message(helper: "3f9c1a7e5d20b864", id: "8c41d2e09a7b3f17", kind: "reboot", to: "-", name: nil, run: "03:00", iat: 1794571200, exp: 1794572100)
let d = OneTapAsk.message(helper: "3f9c1a7e5d20b864", id: "8c41d2e09a7b3f18", kind: "update", to: "0.29.6", name: nil, iat: 1794571200, exp: 1794572100)
FileManager.default.createFile(atPath: CommandLine.arguments[1], contents: a)
FileManager.default.createFile(atPath: CommandLine.arguments[2], contents: b)
FileManager.default.createFile(atPath: CommandLine.arguments[3], contents: c)
FileManager.default.createFile(atPath: CommandLine.arguments[4], contents: d)
SWIFT
    if xcrun swiftc -o "$ROOTTMP/swift/ask" "$HDIR/../Shared/OneTapAsk.swift" "$ROOTTMP/swift/main.swift" >/dev/null 2>&1 &&
       "$ROOTTMP/swift/ask" "$ROOTTMP/swift/a.txt" "$ROOTTMP/swift/b.txt" "$ROOTTMP/swift/c.txt" "$ROOTTMP/swift/d.txt"; then
      check "the app's own builder (Shared/OneTapAsk.swift) makes the same bytes" sh -c "cmp -s '$ROOTTMP/swift/a.txt' '$FIX/onetap/ask-reboot.txt' && cmp -s '$ROOTTMP/swift/b.txt' '$FIX/onetap/ask-trust.txt' && cmp -s '$ROOTTMP/swift/c.txt' '$FIX/onetap/ask-later.txt' &&
        cmp -s '$ROOTTMP/swift/d.txt' '$FIX/onetap/ask-update.txt'"
    else
      bad "the app's own builder (Shared/OneTapAsk.swift) compiles"
    fi
  else
    echo "  skip  no swiftc here: the app's message builder is checked on a Mac with Xcode"
  fi

  # The report: this helper's id, the devices it trusts, what it can do here.
  ot_env
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "report: onetap names the helper, the trusted iPhone by fingerprint, apt, how Tailscale is installed" "$(lastpost)" \
    '(.onetap | del(.tz, .sc)) == {hid: $hid, keys: [{fp: $fa, name: "iPhone"}], pm: "apt", ts: "static", rm: true, rl: true, lt: true, sj: true} and (.onetap.tz | type) == "number"' --arg hid "$HID" --arg fa "$FA"
  check "  (the key itself never leaves the server)" sh -c "! grep -q '${KA#p256:}' '$(lastpost)'"
  # 1.3.10: the times its rate limits read (acts.json, as it is), so pingaling shows a One-tap's rest before the tap.
  NOW=$(date +%s)
  jq -n --argjson now "$NOW" '{reboots: [$now - 90000, $now - 80000, $now - 50000, $now - 1000], security: ($now - 600),
    ts: {to: "1.106.1", at: ($now - 1200), ok: false}, dk: {to: "29.2.1", at: ($now - 99999), ok: true}, caddy: {to: "x", at: $now},
    rs: [{u: "a.service", at: ($now - 3000)}, {u: "a.service", at: ($now - 2000)}, {u: "b.service", at: ($now - 1500)},
         {u: "a.service", at: ($now - 1000)}, {u: "a.service", at: ($now - 100)}],
    ct: [{n: "photos", at: ($now - 60)}], bk: ($now - 120), cu: ($now - 1800)}' > "$STATE/acts.json"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "report: onetap.acts, acts.json's times (the last 3 reboots, each name's last 3 restarts, an old bare bk read as not finished, a bad version dropped)" "$(lastpost)" \
    '.onetap.acts == {rb: [$now - 80000, $now - 50000, $now - 1000], sec: ($now - 600), ts: {to: "1.106.1", at: ($now - 1200), ok: false},
      dk: {to: "29.2.1", at: ($now - 99999), ok: true}, rs: {"a.service": [$now - 2000, $now - 1000, $now - 100], "b.service": [$now - 1500]},
      ct: {photos: [$now - 60]}, bk: {at: ($now - 120), ok: false}, cu: ($now - 1800)}' --argjson now "$NOW"
  cp "$(lastpost)" "$T/acts1.json"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "  never read against the clock: the next minute's acts are the same (no news for the watcher)" \
    test "$(jq -cS '.onetap.acts' "$T/acts1.json")" = "$(jq -cS '.onetap.acts' "$(lastpost)")"
  rm -f "$STATE/acts.json"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  no acts.json: no acts" "$(lastpost)" '.onetap | has("acts") | not'
  printf 'deb [signed-by=/usr/share/keyrings/tailscale-archive-keyring.gpg] https://pkgs.tailscale.com/stable/ubuntu noble main\n' > "$SYSD/etc/apt/sources.list.d/tailscale.list"
  mkdir -p "$SYSD/etc/apt/apt.conf.d"
  printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > "$SYSD/etc/apt/apt.conf.d/20auto-upgrades"
  EXTRA="PATH=$JPATH $OTX STUB_TS_PKG=deb STUB_ENABLED=apt-daily-upgrade.timer" run_helper report
  jqt "  Tailscale's own apt repository: ts apt; apt's daily updates on: auto" "$(lastpost)" '.onetap.ts == "apt" and .onetap.auto == true'
  EXTRA="PATH=$JPATH $OTX STUB_TS_PKG=deb" run_helper report
  jqt "  apt's daily upgrade timer off: not auto (it never runs)" "$(lastpost)" '.onetap | has("auto") | not'
  rm -f "$SYSD/etc/apt/sources.list.d/tailscale.list"
  EXTRA="PATH=$JPATH $OTX STUB_TS_PKG=deb" run_helper report
  jqt "  the distro's own tailscale package: other (the command to copy)" "$(lastpost)" '.onetap.ts == "other"'
  rm -f "$ETC/id"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  NEWID=$(cat "$ETC/id" 2>/dev/null)
  check "a helper from before 1.3 (no id): one is made, 16 hex, readable, and reported" sh -c "printf '%s' '$NEWID' | grep -Eq '^[0-9a-f]{16}$' && test $(mode "$ETC/id") = 644 && jq -e --arg h '$NEWID' '.onetap.hid == \$h' '$(lastpost)' >/dev/null"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "  (and kept)" test "$(cat "$ETC/id")" = "$NEWID"
  printf '%s\n' "$HID" > "$ETC/id"

  # The systems One-tap leaves alone: each is told apart, and the row says why.
  for c in "container|.dockerenv" "synology|etc/synoinfo.conf" "unraid|etc/unraid-version" "qnap|etc/config/qpkg.conf" "truenas|etc/version=TrueNAS-13.0-U6" \
           "image|etc/os-release=ID=nixos" "image|etc/os-release=ID=fedora@VARIANT_ID=coreos" "proxmox|bin:pveversion" "image|bin:rpm-ostree" "systemd|nosystemd" "apk|apk" "pacman|pacman"; do
    id=${c%%|*} how=${c#*|}
    ot_env
    PX=$JPATH
    case "$how" in
      bin:*) mkdir -p "$T/xbin"; printf '#!/bin/sh\nexit 0\n' > "$T/xbin/${how#bin:}"; chmod 755 "$T/xbin/${how#bin:}"; PX="$T/xbin:$JPATH" ;;
      nosystemd) rm -rf "$SYSD/run/systemd" ;;
      apk) rm -f "$SYSD/var/lib/dpkg/status"; mkdir -p "$SYSD/lib/apk/db"; : > "$SYSD/lib/apk/db/installed" ;;
      pacman) rm -f "$SYSD/var/lib/dpkg/status"; mkdir -p "$SYSD/var/lib/pacman/local" ;;
      *=*) f=${how%%=*}; mkdir -p "$(dirname "$SYSD/$f")"; printf '%s\n' "${how#*=}" | tr '@' '\n' > "$SYSD/$f" ;;
      *) mkdir -p "$(dirname "$SYSD/$how")"; : > "$SYSD/$how" ;;
    esac
    EXTRA="PATH=$PX $OTX" run_helper report
    jqt "left alone: $id ($how)" "$(lastpost)" '.onetap.no == $no and (.onetap | has("ts") | not)' --arg no "$id"
    if [ "$id" = synology ]; then
      ask reboot -
      EXTRA="PATH=$PX $OTX" run_helper report
      jqt "  an ask there anyway: refused, in its words, nothing started" "$STATE/job.json" '.id == $id and .state == "failed" and (.detail | test("Synology DSM, which updates and reboots itself"))' --arg id "$ASK"
      check "  (nothing started)" test "$(started)" = 0
    fi
  done

  # A good ask: checked, then started apart from the report, with its id only.
  ot_env
  ask reboot -
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "a signed reboot ask: its own reboot --job, apart from the report" grep -qx -- \
    "--quiet --collect --unit pingaling-helper-reboot-$ASK --description pingaling helper: a reboot, asked for in pingaling $T/bin/pingaling-helper reboot --job $ASK" "$T/log/systemd-run.argv"
  jqt "job.json: taken (ok), running, about to start, its kind" "$STATE/job.json" '.id == $id and .kind == "reboot" and .to == "-" and .state == "running" and .step == "start" and .ok == true' --arg id "$ASK"
  jqt "seen.json remembers the id, with its end (SF-17c: kept by time, never by count)" "$STATE/seen.json" '.[$id] == $exp' --arg id "$ASK" --argjson exp "$(jq '.job.exp' "$T/resp.json")"
  check "checked with openssl dgst -sha256 -verify (OpenSSL 1.1.1 has it too)" grep -q '^dgst -sha256 -verify ' "$T/log/openssl.argv"
  check "  (nothing rebooted by the report itself)" test ! -e "$T/log/rebooted"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "handed over again: taken once" test "$(started)" = 1
  for t in "tailscale|1.106.1|update tailscale --to 1.106.1 --job" "security|4|security-updates --job"; do
    kind=${t%%|*} rest=${t#*|}; to=${rest%%|*} cmd=${rest#*|}
    ot_env
    ask "$kind" "$to"
    EXTRA="PATH=$JPATH $OTX" run_helper report
    check "a signed $kind ask: its own $cmd" grep -q -- "--unit pingaling-helper-$kind-$ASK .* $T/bin/pingaling-helper $cmd $ASK\$" "$T/log/systemd-run.argv"
  done

  # Every way an ask can fail its checks: said in plain words, nothing started; its id isn't kept.
  NOW=$(date +%s)
  for c in "untrusted key|$OK/b.pem||||This device isn't trusted on homelab, so nothing was changed. Set up One-tap in Upkeep first." \
           "signed by another key than it names|$OK/b.pem||||The ask's signature didn't check out, so nothing was changed.|$FA" \
           "for another server's helper|$OK/a.pem|||ffffffffffffffff|That ask was signed for another server's helper, so nothing was changed." \
           "expired|$OK/a.pem|$((NOW - 1000))|$((NOW - 100))||That ask is more than 15 minutes old, so nothing was changed. Ask again from Upkeep." \
           "made to last an hour|$OK/a.pem|$NOW|$((NOW + 3600))||That ask was made to last longer than 15 minutes, so nothing was changed." \
           "dated 10 minutes ahead|$OK/a.pem|$((NOW + 600))|$((NOW + 1200))||That ask is dated ahead of homelab's clock, so nothing was changed. Check the time on homelab and on this device."; do
    IFS='|' read -r what pem iat exp hel words by <<EOF
$c
EOF
    ot_env
    ask reboot - "" "$pem" "$iat" "$exp" "${hel:-$HID}" "" "$by"
    EXTRA="PATH=$JPATH $OTX" run_helper report
    jqt "refused, $what: in its words" "$STATE/job.json" '.id == $id and .state == "failed" and .step == "start" and .detail == $w' --arg id "$ASK" --arg w "$words"
    check "  (nothing started; its id not kept; the log says so)" sh -c "test $(started) = 0 && test ! -e '$STATE/seen.json' && grep -q 'an ask from pingaling was refused' '$T/err'"
  done
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "  the same refused ask handed over again: not looked at twice (nothing said, its record as it was)" sh -c "test $RC = 0 && test $(started) = 0 &&
    ! grep -q 'refused' '$T/err' && jq -e --arg id '$ASK' '.id == \$id and .state == \"failed\"' '$STATE/job.json' >/dev/null && test ! -e '$STATE/seen.json'"
  # A value changed on the way (the watcher's): the signature no longer matches.
  ot_env
  ask security 4
  jq -c '.job.to = "40"' "$T/resp.json" > "$T/r2" && mv "$T/r2" "$T/resp.json"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "refused, the count changed on the way (4 signed, 40 handed over)" "$STATE/job.json" '.state == "failed" and .detail == "The ask'"'"'s signature didn'"'"'t check out, so nothing was changed."'
  ot_env
  ask reboot -
  jq -c '.job.kind = "security" | .job.to = "4"' "$T/resp.json" > "$T/r2" && mv "$T/r2" "$T/resp.json"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "refused, a reboot ask handed over as security updates" "$STATE/job.json" '.state == "failed" and (.detail | startswith("The ask'"'"'s signature"))'
  # A replay: an id already used, handed over again after another job.
  ot_env
  ask reboot -
  FIRST=$ASK
  cp "$T/resp.json" "$T/first.json"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  act_seed 9999999999999999 security 4
  cp "$T/first.json" "$T/resp.json"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "a replayed ask (its id used before): refused, the log says so" grep -q "an ask from pingaling was refused: That ask was already used once, so nothing was changed." "$T/err"
  jqt "  (job.json keeps the job that ran; the replay doesn't overwrite how its own id went)" "$STATE/job.json" '.id == "9999999999999999"'
  check "  (started once only)" test "$(started)" = 1
  # Seen.json keeps each id until an hour after its end, whatever the number of others; never by count.
  ot_env
  NOW=$(date +%s)
  jq -n --argjson now "$NOW" '[range(0; 60) | {key: ("f00000000000" + (1000 + . | tostring)), value: ($now + 600)}] | from_entries
    + {"e000000000000001": ($now - 4000), "e000000000000002": ($now - 100)}' > "$STATE/seen.json"
  ask reboot -
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "SF-17c: 60 ids taken in the last minutes and one more: all kept (before, the oldest fell out after 50)" "$STATE/seen.json" \
    '(keys | length) == 62 and has("f000000000001000") and has($id) and has("e000000000000002") and (has("e000000000000001") | not)' --arg id "$ASK"
  check "  (the new one started)" test "$(started)" = 1
  jq -c 'del(.["f000000000001000"])' "$STATE/seen.json" > "$ROOTTMP/seen2.json"
  ot_env
  cp "$ROOTTMP/seen2.json" "$STATE/seen.json"
  ask reboot - "" "" "" "" "" f000000000001001
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "  one of them handed over again: refused, already used" sh -c "test $(started) = 0 && grep -q 'That ask was already used once' '$T/err'"
  ot_env
  printf '["%s","d000000000000001"]\n' "a000000000000077" > "$STATE/seen.json"
  ask reboot - "" "" "" "" "" a000000000000077
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "  a seen.json from before (a list of ids): each still taken" sh -c "test $(started) = 0 && grep -q 'That ask was already used once' '$T/err'"
  ask reboot -
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  (and kept as ending 20 minutes on, the longest an ask it took could still be good, once it's written again)" "$STATE/seen.json" \
    '.a000000000000077 >= $now + 1190 and .a000000000000077 <= $now + 1300 and .d000000000000001 == .a000000000000077 and has($id)' --argjson now "$NOW" --arg id "$ASK"
  # Junk: ignored, nothing written.
  ot_env
  act_seed 9999999999999999 security 4
  for junk in '{"id":"a5c0000000000001","kind":"reboot","to":"-; reboot","iat":1,"exp":2,"by":"x","sig":"x","helper":"x"}' \
              '{"id":"a5c0000000000001","kind":"reboot","to":"-\nx","iat":1,"exp":2,"by":"x","sig":"x","helper":"x"}' \
              '{"id":"a5c0000000000001","kind":"security","to":"four","iat":1,"exp":2,"by":"x","sig":"x","helper":"x"}' \
              '{"id":"a5c0000000000001","kind":"tailscale","to":"latest","iat":1,"exp":2,"by":"x","sig":"x","helper":"x"}' \
              '{"id":"a5c0000000000001","kind":"trust","to":"p256:not-a-key","name":"iPad","iat":1,"exp":2,"by":"x","sig":"x","helper":"x"}' \
              '{"id":"a5c0000000000001","kind":"trust","to":"'"$KB"'","name":"i Pad; rm","iat":1,"exp":2,"by":"x","sig":"x","helper":"x"}' \
              '{"id":"A5C0000000000001","kind":"reboot","to":"-","iat":1,"exp":2,"by":"x","sig":"x","helper":"x"}' \
              '{"id":"a5c0000000000001","kind":"poweroff","to":"-","iat":1,"exp":2,"by":"x","sig":"x","helper":"x"}'; do
    jobans "$junk"
    EXTRA="PATH=$JPATH $OTX" run_helper report
    check "junk, ignored, nothing written: $(printf '%s' "$junk" | cut -c1-70)" sh -c "test $RC = 0 && test $(started) = 0 && jq -e '.id == \"9999999999999999\"' '$STATE/job.json' >/dev/null && test ! -e '$STATE/seen.json'"
  done
  # Without OpenSSL: refused, said.
  ot_env
  ask reboot -
  EXTRA="PATH=$JPATH" run_helper report
  jqt "no OpenSSL on the server: refused, in its words" "$STATE/job.json" '.state == "failed" and (.detail | startswith("homelab has no OpenSSL"))'
  # Rate limits, before it starts (the helper is the trusted side).
  ot_env
  jq -n --argjson now "$(date +%s)" '{reboots: [$now - 7200, $now - 5000, $now - 3000]}' > "$STATE/acts.json"
  ask reboot -
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "a fourth reboot in a day: refused" "$STATE/job.json" '.state == "failed" and (.detail | startswith("homelab was rebooted from pingaling 3 times in the last day, so it wasn'"'"'t rebooted. Try again in "))'
  ot_env
  printf 'cpu 1\nbtime %s\n' "$(( $(date +%s) - 300 ))" > "$SYSD/proc/stat"
  ask reboot -
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "up 5 minutes: refused (no reboot loops)" "$STATE/job.json" '.state == "failed" and .detail == "homelab started 5 min ago, and a reboot from pingaling waits until it has been up 15 minutes. It wasn'"'"'t rebooted; try again in 10 min."'
  ot_env
  jq -n --argjson now "$(date +%s)" '{security: ($now - 600)}' > "$STATE/acts.json"
  ask security 4
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "security updates twice in an hour: refused" "$STATE/job.json" '.state == "failed" and (.detail | test("at most once an hour"))'
  ot_env
  jq -n --argjson now "$(date +%s)" '{ts: {to: "1.106.1", at: ($now - 600), ok: false}}' > "$STATE/acts.json"
  ask tailscale 1.106.1
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "a Tailscale version that failed 10 minutes ago: refused for the hour" "$STATE/job.json" '.state == "failed" and (.detail | startswith("Updating Tailscale to 1.106.1 didn'"'"'t work on homelab less than an hour ago. Nothing was changed; it can be tried again in "))'
  ot_env
  ask reboot -
  EXTRA="PATH=$TPATH $OTX" run_helper report
  jqt "no systemd-run (nor setsid): refused, with the command" "$STATE/job.json" '.state == "failed" and (.detail | endswith("On it, run: sudo pingaling-helper reboot"))'

  # ------------------------------------------------ trust: another device
  section "Smart One-tap (1.3): another iPhone or iPad, approved from a trusted one"
  ot_env
  ask trust "$KB" iPad
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "a trust ask signed by the trusted iPhone: done here, at once" "$STATE/job.json" '.id == $id and .state == "done" and .detail == ("homelab takes One-tap asks from the iPad (" + $code + ") now.")' --arg id "$ASK" --arg code "$(printf '%s' "$FB" | cut -c1-12 | sed 's/.../& /g; s/ $//' | tr 'a-f' 'A-F')"
  check "  (the iPad's key added, the file root's alone; nothing started)" sh -c "grep -qx '$KB iPad' '$ETC/trusted' && grep -qx '$KA iPhone' '$ETC/trusted' && test $(mode "$ETC/trusted") = 600 && test $(started) = 0"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  the next report names both devices" "$(lastpost)" '.onetap.keys == [{fp: $fa, name: "iPhone"}, {fp: $fb, name: "iPad"}] and .job.state == "done"' --arg fa "$FA" --arg fb "$FB"
  ask reboot - "" "$OK/b.pem"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "  and the iPad's own asks are taken now" grep -q -- "--unit pingaling-helper-reboot-$ASK " "$T/log/systemd-run.argv"
  ot_env
  ask trust "$(p256pub "$OK/c.pem")" iPad "$OK/b.pem"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "a trust ask signed by a device it doesn't trust: refused" "$STATE/job.json" '.state == "failed" and (.detail | startswith("This device isn'"'"'t trusted on homelab"))'
  check "  (nothing added)" test "$(wc -l < "$ETC/trusted" | tr -d ' ')" = 1
  ot_env
  for k in b c d e; do printf '%s Mac-%s\n' "$(p256pub "$OK/$k.pem")" "$k" >> "$ETC/trusted"; done
  ask trust "$(p256pub "$OK/f.pem")" iPad
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "five trusted already: a sixth refused, with how to take one off" "$STATE/job.json" '.state == "failed" and .detail == "homelab already trusts 5 devices. Remove one in pingaling (Upkeep, One-tap devices), or on homelab: sudo pingaling-helper keys"'
  run_helper keys
  check "keys lists each device by fingerprint and name" sh -c "grep -qx 'homelab takes One-tap asks from:' '$T/out' && grep -qx '  $FA  iPhone' '$T/out' && test \$(grep -c '^  [0-9a-f]\{16\}  ' '$T/out') = 5"
  run_helper keys --remove "$FA"
  check "keys --remove takes one off" sh -c "test $RC = 0 && ! grep -q '^$KA ' '$ETC/trusted' && test \$(wc -l < '$ETC/trusted' | tr -d ' ') = 4"
  run_helper keys --remove 0000000000000000
  check "  (one it doesn't have: says so, exit 1)" sh -c "test $RC = 1 && grep -q 'No trusted device has the fingerprint 0000000000000000' '$T/err'"
  run_helper status
  check "status: the devices it trusts" grep -qx '  one tap:    trusts 4 devices: Mac-b, Mac-c, Mac-d, Mac-e' "$T/out"
  up_env deb
  run_helper status
  check "status, none yet: says where to set it up" grep -qx "  one tap:    trusts no device yet (Set up One-tap in pingaling's Upkeep)" "$T/out"

  # ------------------------------------------- untrust: One-tap devices (1.3.7)
  section "Smart One-tap (1.3.7): One-tap devices, Remove (an untrust ask)"
  ot_env
  printf '%s iPad\n' "$KB" >> "$ETC/trusted"
  ask untrust "$FB"
  check "an untrust ask's message: to is the fingerprint, no name line" sh -c "grep -qx 'kind=untrust' '$T/ask.msg' && grep -qx 'to=$FB' '$T/ask.msg' && ! grep -q '^name=' '$T/ask.msg'"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "an untrust ask signed by the trusted iPhone: the iPad off, at once" "$STATE/job.json" '.id == $id and .state == "done" and .kind == "untrust" and .detail == ("homelab no longer takes One-tap asks from that iPad (" + $code + ").")' --arg id "$ASK" --arg code "$(printf '%s' "$FB" | cut -c1-12 | sed 's/.../& /g; s/ $//' | tr 'a-f' 'A-F')"
  check "  (only the iPad's line gone, the file root's alone; nothing started)" sh -c "grep -qx '$KA iPhone' '$ETC/trusted' && ! grep -q '^$KB ' '$ETC/trusted' && test \$(wc -l < '$ETC/trusted' | tr -d ' ') = 1 && test $(mode "$ETC/trusted") = 600 && test $(started) = 0"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  the next report names the iPhone alone, and says it takes untrust asks (rm)" "$(lastpost)" '.onetap.keys == [{fp: $fa, name: "iPhone"}] and .onetap.rm == true' --arg fa "$FA"
  ask reboot - "" "$OK/b.pem"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  and the iPad's own asks are refused now" "$STATE/job.json" '.state == "failed" and (.detail | startswith("This device isn'"'"'t trusted on homelab"))'
  ot_env
  ask untrust "$FA"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "the only trusted device: never removed in one tap, with the command" "$STATE/job.json" '.state == "failed" and .detail == ("That'"'"'s the only device homelab takes One-tap asks from, so it stays. To turn One-tap off, on homelab: sudo pingaling-helper keys --remove " + $fa)' --arg fa "$FA"
  check "  (still trusted)" grep -qx "$KA iPhone" "$ETC/trusted"
  ot_env
  printf '%s iPad\n' "$KB" >> "$ETC/trusted"
  ask untrust 0000000000000000
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "a fingerprint it doesn't trust: refused, nothing changed" "$STATE/job.json" '.state == "failed" and .detail == "homelab doesn'"'"'t trust that device now, so nothing was changed."'
  check "  (both still trusted)" test "$(wc -l < "$ETC/trusted" | tr -d ' ')" = 2
  ot_env
  printf '%s iPad\n' "$KB" >> "$ETC/trusted"
  ask untrust "$FA" "" "$OK/c.pem"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "an untrust ask signed by a device it doesn't trust: refused" "$STATE/job.json" '.state == "failed" and (.detail | startswith("This device isn'"'"'t trusted on homelab"))'
  check "  (both still trusted)" test "$(wc -l < "$ETC/trusted" | tr -d ' ')" = 2
  ot_env
  printf '%s iPad\n' "$KB" >> "$ETC/trusted"
  ask untrust "$FB" "" "$OK/b.pem"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "a device may take itself off (the iPad signs for its own fingerprint)" "$STATE/job.json" '.state == "done" and .kind == "untrust"'
  check "  (the iPhone stays)" sh -c "grep -qx '$KA iPhone' '$ETC/trusted' && ! grep -q '^$KB ' '$ETC/trusted'"
  ot_env
  printf '%s iPad\n' "$KB" >> "$ETC/trusted"
  ask untrust "$FB"
  for c in "untrust with a key for to|p256:A0W2NQIw6t2OgZxHryC/89IB3lsCgj9ERJCoQ4OfKGjL" "untrust with a short fingerprint|abc123" "untrust with capitals|ABCDEF0123456789"; do
    what=${c%%|*} to=${c#*|}
    ot_env
    printf '%s iPad\n' "$KB" >> "$ETC/trusted"
    ask untrust "$to"
    EXTRA="PATH=$JPATH $OTX" run_helper report
    check "  ignored: $what (both still trusted, no job)" sh -c "test \$(wc -l < '$ETC/trusted' | tr -d ' ') = 2 && ! jq -e --arg id '$ASK' '.id == \$id' '$STATE/job.json' >/dev/null 2>&1"
  done
  ot_env
  run_helper keys --remove "$FA"
  check "keys --remove by hand may still take the last one off (set up again there)" sh -c "test $RC = 0 && test ! -s '$ETC/trusted'"

  # ------------------------------------------------------------ reboot
  section "Smart One-tap (1.3): Reboot"
  RJ=b007b007b00700a1
  ot_env
  act_seed "$RJ" reboot -
  EXTRA="PATH=$JPATH $OTX PINGALING_HELPER_REBOOT_WAIT=0 STUB_FAILED=nginx.service" run_helper reboot --job "$RJ"
  check "the reboot ran: systemctl reboot, exit 0, nothing on a terminal" sh -c "test $RC = 0 && test -e '$T/log/rebooted' && grep -qx reboot '$T/log/systemctl.argv' && test ! -s '$T/out'"
  check "it told the watcher each step: started, checked, rebooting" test "$(jobposts)" = "running:start running:check running:reboot"
  jqt "job.json: rebooting, with what it checked" "$STATE/job.json" '.state == "running" and .step == "reboot" and .notes.check == "Nothing else running · up 12 days"'
  jqt "reboot.json: the boot id, when, the failed services and the devices before" "$STATE/reboot.json" \
    '.id == $id and .boot == "11111111-2222-3333-4444-555555555555" and .state == "waiting" and .failed == ["nginx.service"] and .nodes == 10 and .for == "linux-image-6.8.0-49-generic"' --arg id "$RJ"
  jqt "acts.json counts it for the day" "$STATE/acts.json" '(.reboots | length) == 1'
  # The same boot (the report a minute later): still waiting.
  EXTRA="PATH=$JPATH $OTX STUB_FAILED=nginx.service" run_helper report
  jqt "a report before it went down: still waiting" "$STATE/job.json" '.state == "running" and .step == "reboot"'
  # Booted again, 58 seconds after it was asked: headscale healthy, the same failed service as before.
  AT=$(jq -r '.at' "$STATE/reboot.json")
  printf '99999999-2222-3333-4444-555555555555\n' > "$SYSD/proc/sys/kernel/random/boot_id"
  printf 'cpu 1\nbtime %s\n' "$((AT + 58))" > "$SYSD/proc/stat"
  rm -f "$SYSD/run/reboot-required" "$SYSD/run/reboot-required.pkgs"
  EXTRA="PATH=$JPATH $OTX STUB_FAILED=nginx.service" run_helper report
  jqt "after the boot: done, in plain words" "$STATE/job.json" '.state == "done" and .step == "back" and (.detail | test("^Back in [0-9]+ (s|min( [0-9]+ s)?)\\. headscale healthy, all 10 devices listed, nothing new failed\\.$"))'
  jqt "  each step's note: back after 58 s, what it checked" "$STATE/job.json" '.notes.reboot == "Back online after 58 s" and .notes.back == "headscale answers, all 10 devices listed, nothing new failed, no reboot waiting"'
  jqt "  the same report carries it" "$(lastpost)" '.job.state == "done" and .job.notes.reboot == "Back online after 58 s"'
  jqt "  reboot.json: done" "$STATE/reboot.json" '.state == "done"'
  jqt "  the reboot and update count read again on the next report (1.3.1)" "$STATE/os.json" '.at == 0'
  jqt "  (the versions too)" "$STATE/sw.json" '.at == 0'
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  and it's checked once only" "$STATE/reboot.json" '.state == "done"'
  # Back, but a new failed service and a reboot still waiting.
  ot_env
  act_seed "$RJ" reboot -
  EXTRA="PATH=$JPATH $OTX PINGALING_HELPER_REBOOT_WAIT=0" run_helper reboot --job "$RJ"
  printf '99999999-2222-3333-4444-555555555555\n' > "$SYSD/proc/sys/kernel/random/boot_id"
  EXTRA="PATH=$JPATH $OTX STUB_FAILED=caddy.service" run_helper report
  jqt "back with a service failed since: done, and it names it; the reboot still waiting is said" "$STATE/job.json" '.state == "done" and (.detail | endswith("caddy.service failed since.")) and (.notes.back | endswith("a reboot still waits for linux-image-6.8.0-49-generic"))'
  # Back, but headscale isn't answering yet: waits, then says so.
  ot_env
  act_seed "$RJ" reboot -
  EXTRA="PATH=$JPATH $OTX PINGALING_HELPER_REBOOT_WAIT=0" run_helper reboot --job "$RJ"
  AT=$(jq -r '.at' "$STATE/reboot.json")
  printf '99999999-2222-3333-4444-555555555555\n' > "$SYSD/proc/sys/kernel/random/boot_id"
  printf 'cpu 1\nbtime %s\n' "$(( $(date +%s) - 60 ))" > "$SYSD/proc/stat"
  mkdir -p "$T/units"; : > "$T/units/pingaling-helper.service"
  EXTRA="PATH=$JPATH $OTX STUB_HSLOCAL=503" run_helper report
  jqt "back, headscale starting: the job says so, and waits" "$STATE/job.json" '.state == "running" and .step == "back" and .notes.back == "headscale is starting"'
  check "  (1.3.2: and looks again in 10 s, not a minute)" grep -qx -- '--quiet --collect --on-active=10 --timer-property=AccuracySec=1s systemctl start --no-block pingaling-helper.service' "$T/log/systemd-run.argv"
  rm -f "$T/units/pingaling-helper.service"
  printf 'cpu 1\nbtime %s\n' "$(( $(date +%s) - 400 ))" > "$SYSD/proc/stat"
  EXTRA="PATH=$JPATH $OTX STUB_HSLOCAL=503" run_helper report
  jqt "  5 minutes on, still not: failed, in plain words" "$STATE/job.json" '.state == "failed" and .step == "back" and (.detail | test("but headscale isn.t healthy: /health answered 503\\.$"))'
  # Never went down: after 10 minutes, said.
  ot_env
  act_seed "$RJ" reboot -
  EXTRA="PATH=$JPATH $OTX PINGALING_HELPER_REBOOT_WAIT=0" run_helper reboot --job "$RJ"
  jq '.at -= 700' "$STATE/reboot.json" > "$T/rb" && mv "$T/rb" "$STATE/reboot.json"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "the same boot 10 minutes on: it didn't restart, said" "$STATE/job.json" '.state == "failed" and .detail == "homelab didn'"'"'t restart: it'"'"'s been running since before the reboot was asked for."'
  # The checks before: each stops it with nothing changed.
  for c in "nothing waiting|norb|Nothing is waiting for a reboot on homelab now, so it wasn't rebooted." \
           "headscale's update running|upd|headscale's update is still running on homelab, so it wasn't rebooted. Try again once it finishes." \
           "apt running|busy|apt is running on homelab right now (an install, or its daily updates), so it wasn't rebooted. Try again in a few minutes." \
           "no boot id|noboot|homelab didn't say its boot id, so the helper couldn't tell it came back. It wasn't rebooted." \
           "systemctl refuses|refuse|systemctl reboot didn't start the reboot on homelab (Failed to reboot system via logind: Access denied), so nothing was changed. Try sudo reboot there."; do
    IFS='|' read -r what how words <<EOF
$c
EOF
    ot_env
    act_seed "$RJ" reboot -
    PX=$JPATH X=''
    case "$how" in
      norb) rm -f "$SYSD/run/reboot-required" ;;
      upd) printf '{"state":"running","step":"install","from":"0.29.5","to":"0.29.6","at":1}\n' > "$STATE/update.json" ;;
      busy) mkdir -p "$T/fl"; printf '#!/bin/sh\ncase "$*" in "-n "*lock-frontend*) exit 1 ;; esac\nexit 0\n' > "$T/fl/flock"; chmod 755 "$T/fl/flock"; PX="$T/fl:$JPATH"; : > "$SYSD/var/lib/dpkg/lock-frontend" ;;
      noboot) rm -f "$SYSD/proc/sys/kernel/random/boot_id" ;;
      refuse) X=STUB_REBOOT_FAIL=1 ;;
    esac
    EXTRA="PATH=$PX $OTX PINGALING_HELPER_REBOOT_WAIT=0 $X" run_helper reboot --job "$RJ"
    jqt "not rebooted, $what: failed, in its words" "$STATE/job.json" '.state == "failed" and .detail == $w' --arg w "$words"
    [ "$how" = refuse ] || check "  (exit 1, nothing rebooted)" sh -c "test $RC = 1 && test ! -e '$T/log/rebooted'"
  done
  ot_env
  printf '{"id":"%s","state":"running","step":"start","to":"-","at":1}\n' "$RJ" > "$STATE/job.json"
  run_helper reboot --job "$RJ"
  check "a job this helper didn't take (no ok, no kind): refused, nothing rebooted" sh -c "test $RC = 1 && grep -q \"wasn't taken by this helper\" '$T/err' && test ! -e '$T/log/rebooted'"
  for args in "--job nope" "--job $RJ --yes" "--to 1.2.3" "--force"; do
    ot_env
    # shellcheck disable=SC2086
    run_helper reboot $args
    check "reboot: bad arguments, usage: $args" sh -c "test $RC = 2 && grep -q '^usage: ' '$T/err' && test ! -e '$T/log/rebooted'"
  done
  ot_env
  INPUT=$TYPED EXTRA="PINGALING_HELPER_REBOOT_WAIT=0" run_helper reboot
  check "by hand: asks first (y), then reboots, and says it'll check it came back" sh -c "test $RC = 0 && grep -q 'Reboot homelab now? SSH sessions to it drop' '$T/out' && test -e '$T/log/rebooted' && grep -q 'checks it came back' '$T/out'"
  jqt "  (reboot.json, for the came-back check; no job)" "$STATE/reboot.json" '.id == "" and .state == "waiting"'
  ot_env
  run_helper reboot
  check "by hand, not answered y: not rebooted" sh -c "test $RC = 1 && test ! -e '$T/log/rebooted'"

  # ------------------------------------------------- security-updates
  section "Smart One-tap (1.3): Security updates"
  # jq 1.6 (Debian 12, Ubuntu 22.04) answers -e with 0 on empty input, where 1.7 answers 4: the container test
  # (2026-11-13) found every job.json write failing there. A stand-in with 1.6's answer, in front of the real jq.
  REALJQ=$(PATH=$TPATH command -v jq)
  mkdir -p "$ROOTTMP/jq16"
  printf '#!/bin/sh\n"%s" "$@"\nrc=$?\ncase " $* " in *" -e "*) if [ "$rc" = 4 ]; then exit 0; fi ;; esac\nexit $rc\n' "$REALJQ" > "$ROOTTMP/jq16/jq"
  chmod 755 "$ROOTTMP/jq16/jq"
  check "jq 1.6 stand-in: -e on empty input answers 0" sh -c "printf '' | '$ROOTTMP/jq16/jq' -e objects"
  ot_env
  ask security 4 "" "$OK/a.pem" "" "" 0123456789abcdef
  EXTRA="PATH=$ROOTTMP/jq16:$JPATH $OTX" run_helper report
  jqt "jq 1.6: a refused ask is still written to job.json, in its words" "$STATE/job.json" '.state == "failed" and .detail == "That ask was signed for another server'"'"'s helper, so nothing was changed."'
  ot_env
  act_seed 5ec05ec05ec00001 security 4
  EXTRA="PATH=$ROOTTMP/jq16:$JPATH $OTX" run_helper security-updates --job 5ec05ec05ec00001
  jqt "jq 1.6: the security fixes' job.json, each step's note kept" "$STATE/job.json" '.state == "done" and (.notes | keys) == ["check", "download", "install", "verify"]'
  # 1.3.22: a server in US English (LANG=en_US.UTF-8 and no LC_ALL, as systemd starts it). Ubuntu 26.04's comm, which
  # the comm stub here acts like, stopped on sort's en_US order, so nothing was installed (2026-12-09, a real server).
  ot_env
  act_seed 5ec05ec05ec00001 security 4
  EXTRA="PATH=$JPATH $OTX LC_ALL= LANG=en_US.UTF-8" run_helper security-updates --job 5ec05ec05ec00001
  jqt "1.3.22: in US English (LANG=en_US.UTF-8): the security fixes install, comm and its sorts in C" "$STATE/job.json" '.state == "done"'
  check "  (comm ran)" test -s "$T/log/comm.argv"
  # 1.3.2: a job's end sends a whole report at once, so the app shows what changed within seconds.
  ot_env
  act_seed 5ec05ec05ec00001 security 4
  mkdir -p "$T/units"; : > "$T/units/pingaling-helper.service"
  EXTRA="PATH=$JPATH $OTX" run_helper security-updates --job 5ec05ec05ec00001
  check "1.3.2: a job's end starts a whole report at once" sh -c "test $RC = 0 && grep -qx 'start --no-block pingaling-helper.service' '$T/log/systemctl.argv'"
  # An older install's timer (first report 1 minute after a boot): 15 s, changed by the report, once.
  printf '[Timer]\nOnBootSec=1min\nOnUnitActiveSec=1min\nAccuracySec=5s\n' > "$T/units/pingaling-helper.timer"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "1.3.2: an older timer: the first report 15 s after a boot, daemon-reload" sh -c "grep -qx 'OnBootSec=15s' '$T/units/pingaling-helper.timer' && grep -qx 'OnUnitActiveSec=1min' '$T/units/pingaling-helper.timer' && test \$(grep -cx daemon-reload '$T/log/systemctl.argv') = 1"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "  (changed once only)" test "$(grep -cx daemon-reload "$T/log/systemctl.argv")" = 1
  rm -rf "$T/units"
  # apt and dpkg lock with fcntl locks, which flock(1) can't see: the kernel's list (/proc/locks) is read instead.
  lockline() {
    local d ino
    d=$(stat -c %d "$1" 2>/dev/null || stat -f %d "$1"); ino=$(stat -c %i "$1" 2>/dev/null || stat -f %i "$1")
    printf '7: POSIX  ADVISORY  WRITE 4242 %02x:%02x:%s 0 EOF\n' $(( (d >> 8) & 0xfff )) $(( (d & 0xff) | ((d >> 12) & 0xfff00) )) "$ino"
  }
  ot_env
  act_seed 5ec05ec05ec00001 security 4
  : > "$SYSD/var/lib/dpkg/lock-frontend"
  { printf '1: FLOCK  ADVISORY  WRITE 99 00:19:1 0 EOF\n'; lockline "$SYSD/var/lib/dpkg/lock-frontend"; } > "$SYSD/proc/locks"
  EXTRA="PATH=$JPATH $OTX" run_helper security-updates --job 5ec05ec05ec00001
  jqt "apt holding its lock (an fcntl lock in /proc/locks): nothing installed, said" "$STATE/job.json" '.state == "failed" and .step == "check" and (.detail | startswith("apt is already running on homelab"))'
  ot_env
  rm -f "$SYSD/var/lib/dpkg/status"; mkdir -p "$SYSD/var/lib/rpm" "$SYSD/var/lib/dnf"
  act_seed 5ec05ec05ec00001 security 2
  : > "$SYSD/var/lib/dnf/system-repo.lock"
  lockline "$SYSD/var/lib/dnf/system-repo.lock" > "$SYSD/proc/locks"
  EXTRA="PATH=$JPATH $OTX STUB_DNF_ACT=1" run_helper security-updates --job 5ec05ec05ec00001
  jqt "dnf5 holding its lock (system-repo.lock): nothing installed, said" "$STATE/job.json" '.state == "failed" and .step == "check" and (.detail | startswith("dnf is already running on homelab"))'
  ot_env
  act_seed 5ec05ec05ec00001 security 4
  : > "$SYSD/var/lib/dpkg/lock-frontend"
  printf '1: FLOCK  ADVISORY  WRITE 99 00:19:1 0 EOF\n' > "$SYSD/proc/locks"
  EXTRA="PATH=$JPATH $OTX" run_helper security-updates --job 5ec05ec05ec00001
  jqt "  (and with only other files locked, not busy)" "$STATE/job.json" '.state == "done"'
  SJ=5ec05ec05ec00001
  AFTER=$ROOTTMP/apt-after.txt
  printf 'Inst libcurl4t64 [8.5.0-2ubuntu10.4] (8.5.0-2ubuntu10.5 Ubuntu:24.04/noble-updates [amd64])\nInst curl [8.5.0-2ubuntu10.4] (8.5.0-2ubuntu10.5 Ubuntu:24.04/noble-updates [amd64])\n' > "$AFTER"
  ot_env
  act_seed "$SJ" security 4
  EXTRA="PATH=$JPATH $OTX STUB_APT_AFTER=$AFTER STUB_REBOOT_AFTER=$SYSD" run_helper security-updates --job "$SJ"
  check "the security fixes: exit 0, nothing on a terminal" sh -c "test $RC = 0 && test ! -s '$T/out'"
  check "it told the watcher each step: started, checked, downloaded, installing, the check, done" test "$(jobposts)" = "running:start running:check running:download running:install running:verify done:verify"
  check "apt: the lists refreshed, then the 4 security packages only, downloaded, then installed with the config files kept" sh -c "
    grep -qx 'update -q' '$T/log/apt-get.argv' &&
    grep -qx -- 'install -q -y --download-only --only-upgrade -o DPkg::Lock::Timeout=300 libssl3t64 linux-image-6.8.0-49-generic linux-image-generic openssl' '$T/log/apt-get.argv' &&
    grep -qx -- 'install -q -y --only-upgrade -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold -o DPkg::Lock::Timeout=300 libssl3t64 linux-image-6.8.0-49-generic linux-image-generic openssl' '$T/log/apt-get.argv' &&
    ! grep -q ' curl' '$T/log/apt-get.argv'"
  jqt "job.json: done, in plain words, a reboot waiting for the kernel" "$STATE/job.json" '.state == "done" and .detail == "Installed 4 security fixes on homelab. A reboot is waiting for linux-image-6.8.0-49-generic."'
  jqt "  each step's note: lists refreshed and the kernel, the download's size, the check" "$STATE/job.json" \
    '.notes.check == "Lists refreshed · 4 security fixes, one of them the kernel" and .notes.download == "17.5 MB" and .notes.install == "Installed 4 fixes" and .notes.verify == "headscale answers, all 10 devices listed, nothing new failed"'
  jqt "  os.json read again on the next run" "$STATE/acts.json" '(.security | type) == "number"'
  jqt "  (1.3.25) the count really installed, as a number, on the job" "$STATE/job.json" '.count == 4'
  check "  (and in the watcher's done word; never in a word before the install)" sh -c "
    jq -e '.job.state == \"done\" and .job.count == 4' \$(ls -t '$T/log'/post.*.json | head -n 1) >/dev/null || exit 1
    for f in '$T/log'/post.*.json; do if jq -e '(.job.step == \"check\" or .job.step == \"download\") and .job.count != null' \"\$f\" >/dev/null; then exit 1; fi; done"
  # The count changed since the app showed it.
  ot_env
  act_seed "$SJ" security 9
  EXTRA="PATH=$JPATH $OTX" run_helper security-updates --job "$SJ"
  jqt "9 shown, 4 now: nothing installed, said" "$STATE/job.json" '.state == "failed" and .step == "check" and .detail == "homelab has 4 security fixes waiting now, not the 9 you saw, so nothing was installed. Upkeep shows the new count within a few minutes."'
  check "  (no apt-get install)" sh -c "! grep -q '^install' '$T/log/apt-get.argv'"
  # Held packages: counted as Upkeep counts them, left out of the install, said.
  ot_env
  act_seed "$SJ" security 4
  EXTRA="PATH=$JPATH $OTX STUB_HOLD=openssl" run_helper security-updates --job "$SJ"
  check "openssl held: the other 3 installed, openssl left as it is" sh -c "grep -q -- '-o DPkg::Lock::Timeout=300 libssl3t64 linux-image-6.8.0-49-generic linux-image-generic\$' '$T/log/apt-get.argv' && ! grep -q '^install.* openssl' '$T/log/apt-get.argv'"
  jqt "  (and said)" "$STATE/job.json" '.state == "done" and (.notes.check | endswith("; 1 held back, left as they are"))'
  # apt stopped partway: dpkg interrupted.
  ot_env
  act_seed "$SJ" security 4
  EXTRA="PATH=$JPATH $OTX STUB_APT_INTERRUPT=1" run_helper security-updates --job "$SJ"
  jqt "apt stopped partway: failed at the install, with the fix to run" "$STATE/job.json" \
    '.state == "failed" and .step == "install" and .detail == "apt stopped partway (dpkg was interrupted). headscale is still healthy. On homelab, run this, then try again:" and .fix == "sudo dpkg --configure -a"'
  jqt "  (the post carries the fix)" "$T/log/$(ls "$T/log" | grep -E '^post\.[0-9]+\.json$' | sort -t. -k2 -n | tail -1)" '.job.fix == "sudo dpkg --configure -a"'
  # The checks before: each stops it with nothing installed.
  for c in "dpkg not clean before|STUB_DPKG_AUDIT=1|dpkg says a package on homelab didn't finish installing before, so nothing was installed. Run this there, then try again:" \
           "no room|STUB_DF_AVAIL=500000|There isn't room on homelab for the updates: they need 1 GB free on /. Nothing was installed. Free up space there first:" \
           "headscale unhealthy|STUB_HSLOCAL=503|headscale isn't healthy on homelab right now, so nothing was installed. Try again once Health says it's up." \
           "the lists don't refresh|STUB_APT_UPDATE_FAIL=1|apt couldn't refresh its package lists on homelab (E: Failed to fetch http://deb.example/dists/noble…), so nothing was installed. Try again in a few minutes." \
           "the download fails|STUB_APT_DL_FAIL=1|Couldn't download the fixes on homelab (E: Failed to fetch http://deb.example/pool/openss…). Nothing was installed; try again in an hour."; do
    IFS='|' read -r what x words <<EOF
$c
EOF
    ot_env
    act_seed "$SJ" security 4
    EXTRA="PATH=$JPATH $OTX $x" run_helper security-updates --job "$SJ"
    jqt "nothing installed, $what: failed, in its words" "$STATE/job.json" '.state == "failed" and .detail == $w' --arg w "$words"
    check "  (exit 1, no install)" sh -c "test $RC = 1 && ! grep -q '^install -q -y --only-upgrade' '$T/log/apt-get.argv'"
  done
  # Long installs: said once past SEC_SAY_S, never stopped.
  ot_env
  act_seed "$SJ" security 4
  EXTRA="PATH=$JPATH $OTX STUB_APT_SLEEP=5 PINGALING_HELPER_SEC_SAY=1" run_helper security-updates --job "$SJ"
  check "a long install: 'still installing' said once, then it finished" sh -c "test \"$(jobposts)\" = 'running:start running:check running:download running:install running:install running:verify done:verify' && test $RC = 0"
  # dnf.
  ot_env
  rm -f "$SYSD/var/lib/dpkg/status"; mkdir -p "$SYSD/var/lib/rpm"
  printf 'ID="almalinux"\nVERSION_ID="9.4"\n' > "$SYSD/etc/os-release"
  act_seed "$SJ" security 2
  EXTRA="PATH=$JPATH $OTX STUB_DNF_ACT=1" run_helper security-updates --job "$SJ"
  check "dnf: makecache, then upgrade-minimal --security, downloaded first" sh -c "test $RC = 0 && grep -qx -- '-q makecache' '$T/log/dnf.argv' &&
    grep -qx -- '-y -q upgrade-minimal --security --downloadonly' '$T/log/dnf.argv' && grep -qx -- '-y -q upgrade-minimal --security' '$T/log/dnf.argv'"
  jqt "  done" "$STATE/job.json" '.state == "done" and (.detail | startswith("Installed 2 security fixes on homelab."))'
  EXTRA="PATH=$JPATH $OTX STUB_DNF_ACT=1" run_helper report
  jqt "  the report: pm dnf" "$(lastpost)" '.onetap.pm == "dnf"'
  # dnf exits 0 but keeps a versionlocked package back (seen in a container test): said as it went, not as asked.
  ot_env
  rm -f "$SYSD/var/lib/dpkg/status"; mkdir -p "$SYSD/var/lib/rpm"
  act_seed "$SJ" security 2
  EXTRA="PATH=$JPATH $OTX STUB_DNF_ACT=1 STUB_DNF_KEEP=curl" run_helper security-updates --job "$SJ"
  jqt "dnf kept curl back: 1 installed, 1 kept back, said" "$STATE/job.json" \
    '.state == "done" and (.detail | startswith("Installed 1 security fix on homelab. 1 kept back by dnf. A reboot")) and .notes.install == "Installed 1 fix; 1 kept back by dnf"'
  jqt "  the job's count: the 1 really installed, not the ask's 2" "$STATE/job.json" '.count == 1 and .to == "2"'
  ot_env
  rm -f "$SYSD/var/lib/dpkg/status"; mkdir -p "$SYSD/var/lib/rpm"
  printf 'FEDORA-2024-5f6a7b8c9d Moderate/Sec.  curl-8.6.0-10.fc40.x86_64\n' > "$T/sec1.txt"
  act_seed "$SJ" security 1
  EXTRA="PATH=$JPATH $OTX STUB_DNF_ACT=1 STUB_DNF_KEEP=curl STUB_DNF_SEC=$T/sec1.txt" run_helper security-updates --job "$SJ"
  jqt "  none went in: failed, in its words" "$STATE/job.json" \
    '.state == "failed" and .step == "install" and .detail == "dnf finished, but none of the 1 security fix went in on homelab: dnf kept it back (a versionlock, or an exclude in its settings)."'
  ot_env
  INPUT=$TYPED run_helper security-updates
  check "by hand: asks first (y), then installs" sh -c "test $RC = 0 && grep -q 'Install 4 security fixes on homelab?' '$T/out' && grep -q 'Installed 4 security fixes on homelab' '$T/out'"
  check "  (a run by hand doesn't count toward pingaling's once an hour)" sh -c "! jq -e '.security' '$STATE/acts.json'"
  act_seed "$SJ" security 0
  EXTRA="PATH=$JPATH $OTX" run_helper security-updates --job "$SJ"
  jqt "  so an ask from pingaling right after isn't refused for it" "$STATE/job.json" '.state == "done" and (.detail | startswith("No security fixes wait on homelab now"))'
  for args in "--job nope" "--job $SJ --yes" "--to 4" "--all"; do
    ot_env
    # shellcheck disable=SC2086
    run_helper security-updates $args
    check "security-updates: bad arguments, usage: $args" sh -c "test $RC = 2 && grep -q '^usage: ' '$T/err' && ! grep -q '^install' '$T/log/apt-get.argv' 2>/dev/null"
  done

  # --------------------------------------------------- update tailscale
  section "Smart One-tap (1.3): Update Tailscale"
  TJ=7a17a17a17a17a01
  ts_env() { ot_env; printf 'deb https://pkgs.tailscale.com/stable/ubuntu noble main\n' > "$SYSD/etc/apt/sources.list.d/tailscale.list"; act_seed "$TJ" tailscale "${1:-1.106.1}"; }
  ts_env
  EXTRA="PATH=$JPATH $OTX STUB_TS_PKG=deb" run_helper update tailscale --to 1.106.1 --job "$TJ"
  check "apt: Tailscale's list only refreshed, the version shown, the tailscale package only" sh -c "test $RC = 0 &&
    grep -qx 'update -q -o Dir::Etc::sourcelist=sources.list.d/tailscale.list -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0' '$T/log/apt-get.argv' &&
    grep -qx -- 'install -y -q --only-upgrade -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold tailscale=1.106.1' '$T/log/apt-get.argv' &&
    test \$(grep -c '^install' '$T/log/apt-get.argv') = 1"
  check "  each step: started, checked, installing, the check, done" test "$(jobposts)" = "running:start running:check running:install running:verify done:verify"
  jqt "  done: running, on the tailnet" "$STATE/job.json" '.state == "done" and .detail == "Tailscale 1.106.1 is running on homelab and back on the tailnet." and .notes.check == "Tailscale'"'"'s repository has 1.106.1 · Running now"'
  jqt "  acts.json: that version went through" "$STATE/acts.json" '.ts.to == "1.106.1" and .ts.ok == true'
  # Seen on a real server: Upkeep said "1 update waiting" for up to an hour after an update, from the hourly sw.json.
  ts_env
  printf '{"at":%s,"tailscale":"1.104.2"}' "$(date +%s)" > "$STATE/sw.json"
  printf '{"at":%s,"updates":1,"security":0}' "$(date +%s)" > "$STATE/os.json"
  EXTRA="PATH=$JPATH $OTX STUB_TS_PKG=deb" run_helper update tailscale --to 1.106.1 --job "$TJ"
  jqt "after it: the hourly versions read again on the next report (1.3.1)" "$STATE/sw.json" '.at == 0'
  jqt "  (the update count too)" "$STATE/os.json" '.at == 0'
  EXTRA="PATH=$JPATH $OTX STUB_TS_PKG=deb" run_helper report
  jqt "  the next report carries Tailscale 1.106.1" "$(lastpost)" '.versions.tailscale == "1.106.1"'
  jqt "  and sw.json says so for the hour" "$STATE/sw.json" '.at > 0 and .tailscale == "1.106.1"'
  ts_env
  EXTRA="PATH=$JPATH $OTX STUB_TS_PKG=deb STUB_TS_BAD=1.106.1 PINGALING_HELPER_TS_WAIT=1" run_helper update tailscale --to 1.106.1 --job "$TJ"
  check "not Running after: the old version put back by itself" sh -c "test $RC = 1 && grep -qx -- 'install -y -q --allow-downgrades -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold tailscale=1.104.2' '$T/log/apt-get.argv' && test \$(cat '$T/log/tsver') = 1.104.2"
  jqt "  failed at the put-back, in plain words" "$STATE/job.json" '.state == "failed" and .step == "putback" and .detail == "Tailscale 1.106.1 didn'"'"'t come back on the tailnet (it says Stopped, not Running), so the helper put 1.104.2 back, and it runs. Try again in an hour."'
  jqt "  acts.json: that version failed (it waits an hour)" "$STATE/acts.json" '.ts.to == "1.106.1" and .ts.ok == false'
  for c in "not offered by the repository|STUB_TS_PKG=deb STUB_TS_OFFER=1.104.2|check|Tailscale's repository doesn't offer 1.106.1 to homelab yet, so nothing was changed. It usually follows within a day." \
           "not Running now|STUB_TS_PKG=deb STUB_TS_STATE=NeedsLogin|check|Tailscale isn't running on homelab right now (it says NeedsLogin), so it wasn't updated. Its status says why:" \
           "the distro's own package|STUB_TS_PKG=deb NOLIST=1|start|Tailscale on homelab didn't come from Tailscale's own package repository, so it isn't updated from pingaling. Update it the way it was installed." \
           "the install fails|STUB_TS_PKG=deb STUB_APT_FAIL=1|install|Tailscale 1.106.1 didn't install (E: Sub-process /usr/bin/dpkg returned an error co…). Tailscale 1.104.2 is still what runs; try again in an hour." \
           "static, its own updater can't|STUB_TS_DRY=1|check|"; do
    IFS='|' read -r what x step words <<EOF
$c
EOF
    ts_env
    case "$x" in *NOLIST=1*) rm -f "$SYSD/etc/apt/sources.list.d/tailscale.list" ;; esac
    EXTRA="PATH=$JPATH $OTX $x" run_helper update tailscale --to 1.106.1 --job "$TJ"
    if [ -n "$words" ]; then
      jqt "Tailscale not updated, $what: failed at $step, in its words" "$STATE/job.json" '.state == "failed" and .step == $s and .detail == $w' --arg s "$step" --arg w "$words"
    else
      jqt "Tailscale not updated, $what: failed at $step" "$STATE/job.json" '.state == "failed" and .step == $s and (.detail | startswith("Tailscale'"'"'s own updater can'"'"'t update this install to 1.106.1"))' --arg s "$step"
    fi
  done
  ts_env 1.104.2
  EXTRA="PATH=$JPATH $OTX STUB_TS_PKG=deb" run_helper update tailscale --to 1.104.2 --job "$TJ"
  jqt "asked for the version that runs: done, nothing changed" "$STATE/job.json" '.state == "done" and .detail == "Tailscale 1.104.2 is already installed on homelab."'
  ts_env 1.100.0
  EXTRA="PATH=$JPATH $OTX STUB_TS_PKG=deb" run_helper update tailscale --to 1.100.0 --job "$TJ"
  jqt "an older one: refused" "$STATE/job.json" '.state == "failed" and (.detail | startswith("Tailscale 1.100.0 is older than 1.104.2"))'
  # The static tgz: Tailscale's own updater, which checks Tailscale's signature.
  ts_env
  EXTRA="PATH=$JPATH $OTX" run_helper update tailscale --to 1.106.1 --job "$TJ"
  check "static: tailscale update --dry-run first, then --yes --version" sh -c "test $RC = 0 && grep -qx 'update --dry-run --version=1.106.1' '$T/log/tailscale.argv' && grep -qx 'update --yes --version=1.106.1' '$T/log/tailscale.argv'"
  jqt "  done, its own updater named" "$STATE/job.json" '.state == "done" and .notes.check == "Tailscale'"'"'s own updater has 1.106.1 · Running now"'
  check "  (its updater ran with umask 022, so the new tailscale and tailscaled aren't root-only, as a container test showed)" grep -qx '0022' "$T/log/ts.umask"
  ts_env
  EXTRA="PATH=$JPATH $OTX STUB_TS_BAD=1.106.1 PINGALING_HELPER_TS_WAIT=1" run_helper update tailscale --to 1.106.1 --job "$TJ"
  jqt "static, not Running after: no old copy to put back; the command to run" "$STATE/job.json" '.state == "failed" and .step == "verify" and .fix == "sudo systemctl restart tailscaled" and (.detail | endswith("keeps no old copy to put back, so restart it there:"))'
  # dnf.
  ts_env
  rm -f "$SYSD/var/lib/dpkg/status"; mkdir -p "$SYSD/var/lib/rpm" "$SYSD/etc/yum.repos.d"
  printf '[tailscale-stable]\nbaseurl=https://pkgs.tailscale.com/stable/fedora/$basearch\n' > "$SYSD/etc/yum.repos.d/tailscale.repo"
  EXTRA="PATH=$JPATH $OTX STUB_TS_PKG=rpm STUB_DNF_ACT=1" run_helper update tailscale --to 1.106.1 --job "$TJ"
  check "dnf: its repository refreshed, then tailscale-1.106.1 only" sh -c "test $RC = 0 && grep -qx -- '-q makecache --repo tailscale-stable' '$T/log/dnf.argv' && grep -qx -- '-y -q upgrade tailscale-1.106.1' '$T/log/dnf.argv'"
  EXTRA="PATH=$JPATH $OTX STUB_TS_PKG=rpm STUB_DNF_ACT=1" run_helper report
  jqt "  the report: ts dnf" "$(lastpost)" '.onetap.ts == "dnf" and .onetap.pm == "dnf"'
  # By hand: the version the watcher knows (latest.json, from its answer).
  ot_env
  printf 'deb https://pkgs.tailscale.com/stable/ubuntu noble main\n' > "$SYSD/etc/apt/sources.list.d/tailscale.list"
  printf '{"ok":true,"stored":true,"latest":{"headscale":"0.29.6","tailscale":"1.106.1"},"helper":{"version":"%s","sha256":"x"}}' "$HV" > "$T/resp.json"
  run_helper report
  jqt "the watcher's answer: Tailscale's newest too, kept for update tailscale" "$STATE/latest.json" '. == {headscale: "0.29.6", tailscale: "1.106.1"}'
  INPUT=$TYPED EXTRA="STUB_TS_PKG=deb" run_helper update tailscale
  check "by hand: asks first (y), then installs that version" sh -c "test $RC = 0 && grep -q 'Update Tailscale on homelab from 1.104.2 to 1.106.1?' '$T/out' && test \$(cat '$T/log/tsver') = 1.106.1"
  for args in "--job $TJ" "--to 1.106.1 --job nope" "--to 1.106.1 --job $TJ --yes" "--to latest" "--to 1.106.1 --dry-run"; do
    ot_env
    # shellcheck disable=SC2086
    run_helper update tailscale $args
    check "update tailscale: bad arguments, usage: $args" sh -c "test $RC = 2 && grep -q '^usage: \\|wants\\|hasn.t told' '$T/err' && test ! -e '$T/log/tsver'"
  done
  ot_env
  printf '{"id":"%s","state":"done","step":"verify","to":"1.106.1","kind":"tailscale","at":%s,"detail":"Tailscale 1.106.1 is running on homelab and back on the tailnet."}\n' "$TJ" "$(date +%s)" > "$STATE/job.json"
  run_helper status
  check "status: the last One-tap, by kind" grep -q '^  one tap:    .*, Tailscale 1.106.1, done: Tailscale 1.106.1 is running on homelab and back on the tailnet.$' "$T/out"

  # ------------------------------------------------- update docker (1.3.5)
  section "One-tap (1.3.5): Update Docker, from Docker's own apt repository"
  DJ=d0c4e2d0c4e2d001
  DKOLD='5:29.1.3-1~ubuntu.24.04~noble' DKNEW='5:29.2.1-1~ubuntu.24.04~noble'
  # No docker-buildx-plugin here: dpkg-query -W, asked about all six at once, lists the five and exits 1 (2026-11-27:
  # review: with pipefail that read as no docker-ce at all, and One-tap refused).
  DKSET="docker-ce=$DKOLD,docker-ce-cli=$DKOLD,docker-ce-rootless-extras=$DKOLD,containerd.io=2.1.5-1,docker-compose-plugin=2.40.3-1"
  # Docker's engine from its apt repository, with Headplane and two more containers running.
  DKX="STUB_DK_PKG=docker-ce STUB_DK_SET=$DKSET STUB_DOCKER_VERSION=29.1.3 STUB_DOCKER_PS=headplane|ghcr.io/tale/headplane:0.6.1;photos|photos:latest;wiki|wiki:2"
  dk_env() {
    ot_env
    printf 'deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu noble stable\n' > "$SYSD/etc/apt/sources.list.d/docker.list"
    printf '{"at":%s,"docker":"29.1.3"}' "$(date +%s)" > "$STATE/sw.json"
    act_seed "$DJ" docker "${1:-29.2.1}"
  }
  dk_env
  EXTRA="PATH=$JPATH $OTX $DKX" run_helper report
  jqt "report: Docker from Docker's own apt repository, dk apt" "$(lastpost)" '.onetap.dk == "apt"'
  EXTRA="PATH=$JPATH $OTX ${DKX/STUB_DK_PKG=docker-ce/STUB_DK_PKG=docker.io}" run_helper report
  jqt "  the system's own docker.io: dk distro" "$(lastpost)" '.onetap.dk == "distro"'
  rm -f "$SYSD/etc/apt/sources.list.d/docker.list"
  EXTRA="PATH=$JPATH $OTX $DKX" run_helper report
  jqt "  docker-ce with no Docker repository listed: dk other" "$(lastpost)" '.onetap.dk == "other"'
  printf 'Types: deb\nURIs: https://download.docker.com/linux/ubuntu\nSuites: noble\nComponents: stable\n' > "$SYSD/etc/apt/sources.list.d/docker.sources"
  EXTRA="PATH=$JPATH $OTX $DKX" run_helper report
  jqt "  Docker's newer deb822 .sources file counts too: dk apt" "$(lastpost)" '.onetap.dk == "apt"'
  EXTRA="PATH=$JPATH $OTX ${DKX/STUB_DK_PKG=docker-ce/}" run_helper report
  jqt "  no package owns it: dk static" "$(lastpost)" '.onetap.dk == "static"'
  rm -f "$STATE/sw.json"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  no engine answering: no dk at all" "$(lastpost)" '.onetap | has("dk") | not'
  # The very first report (no hourly versions yet): dk already there (a real server had it only from the second minute).
  rm -f "$STATE/sw.json"
  EXTRA="PATH=$JPATH $OTX $DKX" run_helper report
  jqt "  the first report, before any hourly versions: dk apt already" "$(lastpost)" '.onetap.dk == "apt" and .versions.docker == "29.1.3"'
  check "  (the hourly versions written once, before One-tap's part)" jq -e '.docker == "29.1.3"' "$STATE/sw.json"
  # Where nginx came from (2026-11-27): the system's own package keeps its release's number, so the watcher
  # leaves it out of nginx.org's releases.
  ot_env
  printf '{"at":%s,"nginx":"1.24.0"}' "$(date +%s)" > "$STATE/sw.json"
  mkdir -p "$T/sw"
  printf '#!/bin/sh\n[ "$1" = -v ] && echo "nginx version: nginx/1.24.0 (Ubuntu)" >&2\n' > "$T/sw/nginx"
  chmod 755 "$T/sw/nginx"
  EXTRA="PATH=$T/sw:$JPATH $OTX STUB_NG_PKG=nginx STUB_NG_VER=1.24.0-2ubuntu7.1" run_helper report
  jqt "report: nginx from the system's own package (Ubuntu's 1.24.0-2ubuntu7.1), ng distro" "$(lastpost)" '.onetap.ng == "distro"'
  # Told by the installed package's version, not by which repositories are listed (2026-11-27).
  for c in "Debian's security fix|1.22.1-9+deb12u2|distro" "Debian's own, unchanged|1.22.1-9|distro" "Debian's backports|1.26.0-1~bpo12+1|distro" \
           "nginx.org's own package, its repository not listed (yet)|1.28.0-1~noble|nginx.org" \
           "a PPA's (ondrej/nginx), which follows nginx's own numbers|1.28.0-1+ubuntu24.04.1+deb.sury.org+1|other"; do
    IFS='|' read -r what v want <<EOF
$c
EOF
    EXTRA="PATH=$T/sw:$JPATH $OTX STUB_NG_PKG=nginx STUB_NG_VER=$v" run_helper report
    jqt "  $what ($v): ng $want" "$(lastpost)" '.onetap.ng == $w' --arg w "$want"
  done
  EXTRA="PATH=$T/sw:$JPATH $OTX STUB_NG_PKG=nginx-core STUB_NG_VER=1.18.0-6ubuntu14.4" run_helper report
  jqt "  owned by nginx-core (Ubuntu 22.04): that package's version, ng distro" "$(lastpost)" '.onetap.ng == "distro"'
  check "  (dpkg-query asked about the package that owns it)" grep -qx -- '-W -f ${Version} nginx-core' "$T/log/dpkg-query.argv"
  printf 'deb [signed-by=/usr/share/keyrings/nginx-archive-keyring.gpg] http://nginx.org/packages/ubuntu noble nginx\n' > "$SYSD/etc/apt/sources.list.d/nginx.list"
  EXTRA="PATH=$T/sw:$JPATH $OTX STUB_NG_PKG=nginx STUB_NG_VER=1.24.0-2ubuntu7.1" run_helper report
  jqt "  nginx.org's apt repository listed, the system's own package installed: still ng distro" "$(lastpost)" '.onetap.ng == "distro"'
  EXTRA="PATH=$T/sw:$JPATH $OTX STUB_NG_PKG=nginx STUB_NG_VER=1.28.0-1~noble" run_helper report
  jqt "  nginx.org's own package (1.28.0-1~noble): ng nginx.org" "$(lastpost)" '.onetap.ng == "nginx.org"'
  EXTRA="PATH=$T/sw:$JPATH $OTX" run_helper report
  jqt "  owned by no package (put in place by hand): ng other" "$(lastpost)" '.onetap.ng == "other"'
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  no nginx program (one in a container follows nginx.org's numbers): no ng" "$(lastpost)" '.onetap | has("ng") | not'
  EXTRA="PATH=$T/sw:$JPATH STUB_NG_PKG=nginx STUB_NG_VER=1.28.0-1~noble" run_helper report
  jqt "  said without OpenSSL 3 too (it isn't an action's)" "$(lastpost)" '.onetap.no == "openssl" and .onetap.ng == "nginx.org"'
  # The port sshd answers on (1.3.8, review 2026-11-27), for the Firewall row: an SSH on another port than 22 would be
  # locked out by ufw allowing OpenSSH's 22 alone.
  ot_env
  EXTRA="PATH=$JPATH $OTX STUB_SSHD_PORT=2222" run_helper report
  jqt "report: sshd's port (sshd -T), onetap.ssh 2222" "$(lastpost)" '.onetap.ssh == 2222'
  check "  (asked as sshd itself reads its settings)" grep -qx -- '-T' "$T/log/sshd.argv"
  EXTRA="PATH=$JPATH $OTX STUB_SSHD_PORT=22" run_helper report
  jqt "  the usual 22: said too" "$(lastpost)" '.onetap.ssh == 22'
  EXTRA="PATH=$JPATH $OTX STUB_SSHD_PORT=2222,22" run_helper report
  jqt "  two ports: the first it names" "$(lastpost)" '.onetap.ssh == 2222'
  for x in "STUB_SSHD_PORT=" "STUB_SSHD_PORT=abc" "STUB_SSHD_PORT=70000"; do
    EXTRA="PATH=$JPATH $OTX $x" run_helper report
    jqt "  sshd says nothing, or not a port ($x): no ssh" "$(lastpost)" '.onetap | has("ssh") | not'
  done
  EXTRA="PATH=$JPATH STUB_SSHD_PORT=2222" run_helper report
  jqt "  said without OpenSSL 3 too (it isn't an action's)" "$(lastpost)" '.onetap.no == "openssl" and .onetap.ssh == 2222'

  # A signed ask: its own update docker --to --job, apart from the report.
  dk_env
  ask docker 29.2.1
  EXTRA="PATH=$JPATH $OTX $DKX" run_helper report
  check "a signed docker ask: its own update docker --to 29.2.1 --job" grep -q -- \
    "--unit pingaling-helper-docker-$ASK --description pingaling helper: Docker 29.2.1, asked for in pingaling $T/bin/pingaling-helper update docker --to 29.2.1 --job $ASK\$" "$T/log/systemd-run.argv"

  # The update itself.
  dk_env
  EXTRA="PATH=$JPATH $OTX $DKX" run_helper update docker --to 29.2.1 --job "$DJ"
  check "apt: Docker's list only refreshed, then the release, the plugins that are here at the newest (waiting for apt's lock)" sh -c "test $RC = 0 &&
    grep -qx 'update -q -o Dir::Etc::sourcelist=sources.list.d/docker.list -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0' '$T/log/apt-get.argv' &&
    grep -qx -- 'install -y -q --allow-downgrades -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold -o DPkg::Lock::Timeout=300 docker-ce=$DKNEW docker-ce-cli=$DKNEW docker-ce-rootless-extras=$DKNEW containerd.io docker-compose-plugin' '$T/log/apt-get.argv' &&
    test \$(grep -c '^install' '$T/log/apt-get.argv') = 1"
  check "  each step: started, checked, installing, the check, done" test "$(jobposts)" = "running:start running:check running:install running:verify done:verify"
  check "  (dpkg-query asked about all six, buildx not installed here: it said so and exited 1, and that's fine)" sh -c \
    "grep -q -- ' docker-ce docker-ce-cli docker-ce-rootless-extras containerd.io docker-buildx-plugin docker-compose-plugin\$' '$T/log/dpkg-query.argv' &&
    ! grep -q 'docker-buildx-plugin' '$T/log/apt-get.argv'"
  jqt "  done: running, the admin container healthy" "$STATE/job.json" '.state == "done" and .detail == "Docker 29.2.1 is running on homelab, and headplane is healthy."'
  jqt "  each step's note" "$STATE/job.json" '.notes.check == "Docker'"'"'s repository has 29.2.1 · 3 containers running" and .notes.verify == "Version 29.2.1 · 3 of 3 containers running · headplane healthy"'
  check "  the set that ran before, written down first (docker-was.txt)" sh -c "grep -qx 'docker-ce=$DKOLD' '$STATE/docker-was.txt' && grep -qx 'containerd.io=2.1.5-1' '$STATE/docker-was.txt' && test \$(wc -l < '$STATE/docker-was.txt') = 5"
  check "  checked as the world sees it: the public /health and the admin page" sh -c "grep -q 'https://hs.example.net/health' '$T/log/curl.argv' && grep -q 'https://hs.example.net/admin/' '$T/log/curl.argv'"
  jqt "  acts.json: that version went through" "$STATE/acts.json" '.dk.to == "29.2.1" and .dk.ok == true'
  # Headplane's tag pulled newer since its container started: `docker ps` shows an image id, and the admin container is
  # still found by what it was made from (on a real server, found by image name only, it went unchecked).
  dk_env
  EXTRA="PATH=$JPATH $OTX ${DKX/headplane|ghcr.io\/tale\/headplane:0.6.1/headplane|4bd7abff12c3} STUB_CTR_RUNS=headplane=ghcr.io/tale/headplane:0.6.1=sha256:4bd7abff12c34bd7abff12c34bd7abff12c34bd7abff12c34bd7abff12c3ab" \
    run_helper update docker --to 29.2.1 --job "$DJ"
  jqt "  Headplane shown by its image id: still the admin container, checked" "$STATE/job.json" '.state == "done" and .detail == "Docker 29.2.1 is running on homelab, and headplane is healthy."'
  dk_env
  EXTRA="PATH=$JPATH $OTX $DKX STUB_PUB_HEALTH=000" run_helper update docker --to 29.2.1 --job "$DJ"
  jqt "its own public address out of reach (no hairpin NAT): judged by the local checks, done" "$STATE/job.json" '.state == "done"'
  check "  (the admin page not asked)" sh -c "! grep -q 'https://hs.example.net/admin/' '$T/log/curl.argv'"
  # Not healthy after: the recorded set back on, by itself.
  dk_env
  EXTRA="PATH=$JPATH $OTX $DKX STUB_DK_BAD=29.2.1 PINGALING_HELPER_DK_WAIT=1" run_helper update docker --to 29.2.1 --job "$DJ"
  check "Docker not up after: the exact set from before put back" sh -c "test $RC = 1 &&
    grep -qx -- 'install -y -q --allow-downgrades -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold -o DPkg::Lock::Timeout=300 docker-ce=$DKOLD docker-ce-cli=$DKOLD docker-ce-rootless-extras=$DKOLD containerd.io=2.1.5-1 docker-compose-plugin=2.40.3-1' '$T/log/apt-get.argv'"
  jqt "  failed at the put-back, in plain words" "$STATE/job.json" '.state == "failed" and .step == "putback" and .detail == "Docker 29.2.1 didn'"'"'t come back healthy on homelab (Docker isn'"'"'t running), so the helper put 29.1.3 back, and it runs. Try again in an hour."'
  jqt "  acts.json: that version failed (it waits an hour)" "$STATE/acts.json" '.dk.to == "29.2.1" and .dk.ok == false'
  dk_env
  EXTRA="PATH=$JPATH $OTX $DKX STUB_DOCKER_DOWN_AFTER=1 PINGALING_HELPER_DK_WAIT=1" run_helper update docker --to 29.2.1 --job "$DJ"
  jqt "  the put-back didn't help either: said, with the command to look" "$STATE/job.json" '.state == "failed" and .step == "putback" and .fix == "sudo systemctl status docker" and (.detail | test("putting 29.1.3 back didn'"'"'t fix it"))'
  dk_env
  EXTRA="PATH=$JPATH $OTX $DKX STUB_DK_APT_FAIL=1 PINGALING_HELPER_DK_WAIT=1" run_helper update docker --to 29.2.1 --job "$DJ"
  jqt "apt failed: the recorded set put back too" "$STATE/job.json" '.state == "failed" and .step == "putback" and (.detail | test("it didn'"'"'t install"))'
  # Cut off partway (a timeout, a lost connection): dpkg is left interrupted, and apt refuses every install until
  # dpkg --configure -a finishes it (2026-11-27). The put-back runs that first.
  dk_env
  EXTRA="PATH=$JPATH $OTX $DKX STUB_DK_APT_INTERRUPT=1 PINGALING_HELPER_DK_WAIT=1" run_helper update docker --to 29.2.1 --job "$DJ"
  jqt "an install cut off partway: dpkg finishes what it started, then the recorded set goes back on" "$STATE/job.json" \
    '.state == "failed" and .step == "putback" and .detail == "Docker 29.2.1 didn'"'"'t come back healthy on homelab (it didn'"'"'t install: dpkg: error processing package docker-ce (--confi…), so the helper put 29.1.3 back, and it runs. Try again in an hour."'
  check "  (dpkg --configure -a, then the put-back's install of the exact set)" sh -c "grep -qx -- '--force-confdef --force-confold --configure -a' '$T/log/dpkg.argv' &&
    test \$(grep -c '^install' '$T/log/apt-get.argv') = 2 && grep -qx 'docker-ce=$DKOLD' '$T/log/dk.pkgs' && test ! -e '$T/log/dpkg.audit'"
  dk_env
  EXTRA="PATH=$JPATH $OTX $DKX STUB_DK_APT_INTERRUPT=1 STUB_DPKG_CONFIGURE_FAIL=1 PINGALING_HELPER_DK_WAIT=1" run_helper update docker --to 29.2.1 --job "$DJ"
  jqt "  dpkg couldn't finish it either: said, with dpkg --configure -a to run" "$STATE/job.json" \
    '.state == "failed" and .step == "putback" and .fix == "sudo dpkg --configure -a" and .detail == "Docker 29.2.1 didn'"'"'t come back healthy on homelab, and putting 29.1.3 back stopped partway. Run this there, then check Docker with sudo systemctl status docker."'
  # Another apt run holding its lock by the put-back (apt's daily updates): dpkg has no lock timeout of its own, so the
  # put-back waits for the lock first (2026-11-27). Here the install that's cut off leaves the lock held, and
  # the wait's first sleep lets it go.
  dk_env
  : > "$SYSD/var/lib/dpkg/lock-frontend"
  LOCKS=$SYSD/proc/locks LL=$(lockline "$SYSD/var/lib/dpkg/lock-frontend")
  mkdir -p "$T/sl" "$T/ap"
  cat > "$T/ap/apt-get" <<EOF
#!/bin/bash
case " \$* " in *" docker-ce="*) [ -e "$T/log/dk.cut" ] || printf '%s\n' "$LL" > "$LOCKS" ;; esac
exec "$STUBS/apt-get" "\$@"
EOF
  cat > "$T/sl/sleep" <<EOF
#!/bin/bash
if [ -s "$LOCKS" ]; then : > "$LOCKS"; echo "#waited for the lock" >> "$T/log/dpkg.argv"; fi
exec /bin/sleep 0.1
EOF
  chmod 755 "$T/ap/apt-get" "$T/sl/sleep"
  EXTRA="PATH=$T/sl:$T/ap:$JPATH $OTX $DKX STUB_DK_APT_INTERRUPT=1 PINGALING_HELPER_DK_WAIT=1" run_helper update docker --to 29.2.1 --job "$DJ"
  check "  apt busy again by the put-back: dpkg --configure -a waits for its lock first" \
    awk '/^#waited/ && !w { w = NR } /--configure -a/ && !c { c = NR } END { exit !(w && c > w) }' "$T/log/dpkg.argv"
  jqt "  then the put-back goes on as before" "$STATE/job.json" '.state == "failed" and .step == "putback" and (.detail | endswith("so the helper put 29.1.3 back, and it runs. Try again in an hour."))'
  rm -f "$LOCKS" "$SYSD/var/lib/dpkg/lock-frontend"
  rm -rf "$T/sl" "$T/ap"
  # Held packages (apt-mark hold, review 2026-11-27): a held containerd.io is left as it is, and written down with the
  # rest; a held docker-ce or docker-ce-cli is Docker kept at its version on purpose: nothing is changed.
  dk_env
  EXTRA="PATH=$JPATH $OTX $DKX STUB_DK_HELD=containerd.io" run_helper update docker --to 29.2.1 --job "$DJ"
  check "containerd.io held: Docker updated around it, containerd.io left out of the install" sh -c "test $RC = 0 &&
    grep -qx -- 'install -y -q --allow-downgrades -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold -o DPkg::Lock::Timeout=300 docker-ce=$DKNEW docker-ce-cli=$DKNEW docker-ce-rootless-extras=$DKNEW docker-compose-plugin' '$T/log/apt-get.argv' &&
    grep -qx 'containerd.io=2.1.5-1' '$STATE/docker-was.txt' && test \$(wc -l < '$STATE/docker-was.txt') = 5"
  dk_env
  EXTRA="PATH=$JPATH $OTX $DKX STUB_DK_HELD=docker-ce" run_helper update docker --to 29.2.1 --job "$DJ"
  jqt "docker-ce held: refused at the start, in its own words (not \"didn't come from Docker's repository\")" "$STATE/job.json" \
    '.state == "failed" and .step == "start" and .detail == "Docker is held at 29.1.3 on homelab, so nothing was changed. To let it update: sudo apt-mark unhold docker-ce docker-ce-cli"'
  check "  (no apt-get install)" sh -c "! grep -q '^install' '$T/log/apt-get.argv' 2>/dev/null"
  # The checks before: each stops it with nothing installed.
  for c in "a new major version|30.0.1||start|Docker 30.0.1 is a new major version (from 29.1.3), which wants its release notes read first. Nothing was changed; read them, then update it by hand." \
           "an older one|29.0.0||start|Docker 29.0.0 is older than 29.1.3, which runs on homelab now, so nothing was changed." \
           "not offered for this system yet|29.2.1|STUB_DK_OFFER=$DKOLD|check|Docker's repository doesn't offer 29.2.1 to homelab yet, so nothing was changed. It usually follows within a day." \
           "the system's own docker.io|29.2.1|STUB_DK_PKG=docker.io NOLIST=1|start|Docker on homelab didn't come from Docker's own apt repository, so it isn't updated from pingaling. Update it the way it was installed." \
           "the admin container unhealthy already|29.2.1|STUB_CTR_HEALTH=unhealthy|check|Nothing was changed on homelab: the admin container headplane isn't healthy right now. Try again once that's fixed." \
           "the public /health failing already|29.2.1|STUB_PUB_HEALTH=502|check|Nothing was changed on homelab: hs.example.net/health answers 502 right now. Try again once that's fixed." \
           "Docker down already|29.2.1|STUB_DOCKER_DOWN=1|check|Nothing was changed on homelab: Docker isn't running right now. Its status says why:" \
           "headscale down already|29.2.1|STUB_HSLOCAL=503|check|Nothing was changed on homelab: headscale isn't answering right now. Try again once that's fixed." \
           "dpkg not clean before|29.2.1|STUB_DPKG_AUDIT=1|check|dpkg says a package on homelab didn't finish installing before, so Docker wasn't touched. Run this there, then try again:" \
           "Docker's repository unreadable|29.2.1|STUB_APT_UPDATE_FAIL=1|check|apt couldn't read Docker's repository on homelab (E: Failed to fetch http://deb.example/dists/noble…), so nothing was changed. Try again in a few minutes."; do
    IFS='|' read -r what to x step words <<EOF
$c
EOF
    dk_env "$to"
    case "$x" in *NOLIST=1*) rm -f "$SYSD/etc/apt/sources.list.d/docker.list" ;; esac
    EXTRA="PATH=$JPATH $OTX $DKX $x" run_helper update docker --to "$to" --job "$DJ"
    jqt "Docker not updated, $what: failed at $step, in its words" "$STATE/job.json" '.state == "failed" and .step == $s and .detail == $w' --arg s "$step" --arg w "$words"
    check "  (no apt-get install)" sh -c "! grep -q '^install' '$T/log/apt-get.argv' 2>/dev/null"
  done
  dk_env 29.1.3
  EXTRA="PATH=$JPATH $OTX $DKX" run_helper update docker --to 29.1.3 --job "$DJ"
  jqt "asked for the version that runs: done, nothing changed" "$STATE/job.json" '.state == "done" and .detail == "Docker 29.1.3 is already installed on homelab."'
  dk_env
  jq -n --argjson now "$(date +%s)" '{dk: {to: "29.2.1", at: ($now - 600), ok: false}}' > "$STATE/acts.json"
  EXTRA="PATH=$JPATH $OTX $DKX" run_helper update docker --to 29.2.1 --job "$DJ"
  jqt "a Docker version that failed 10 minutes ago: refused for the hour" "$STATE/job.json" '.state == "failed" and (.detail | startswith("Updating Docker to 29.2.1 didn'"'"'t work on homelab less than an hour ago. Nothing was changed; it can be tried again in "))'
  # By hand: the version the watcher knows (latest.json, from its answer).
  dk_env
  printf '{"ok":true,"stored":true,"latest":{"headscale":"0.29.6","docker":"29.2.1"},"helper":{"version":"%s","sha256":"x"}}' "$HV" > "$T/resp.json"
  EXTRA="$DKX" run_helper report
  jqt "the watcher's answer: Docker's newest too, kept for update docker" "$STATE/latest.json" '.docker == "29.2.1"'
  INPUT=$TYPED EXTRA="$DKX" run_helper update docker
  check "by hand: warns every container restarts, asks first (y), then installs" sh -c "test $RC = 0 && grep -q 'Update Docker on homelab from 29.1.3 to 29.2.1? Every container restarts for a few seconds.' '$T/out' && grep -q '^docker-ce=$DKNEW' '$T/log/dk.pkgs'"
  # Answered no (the VM test, 2026-11-27): nothing changed, and the last update's way back stays as it was.
  dk_env
  printf 'docker-ce=5:29.0.1-1~ubuntu.24.04~noble\n' > "$STATE/docker-was.txt"
  printf 'n\n' > "$T/typed-n"
  INPUT=$T/typed-n EXTRA="$DKX" run_helper update docker --to 29.2.1
  check "by hand, answered no: nothing installed, the last update's docker-was.txt kept" sh -c "test $RC = 1 && grep -q '\[y/N\] Nothing was changed\.$' '$T/out' &&
    ! grep -q '^install' '$T/log/apt-get.argv' 2>/dev/null && test \"\$(cat '$STATE/docker-was.txt')\" = 'docker-ce=5:29.0.1-1~ubuntu.24.04~noble'"
  for args in "--job $DJ" "--to 29.2.1 --job nope" "--to 29.2.1 --job $DJ --yes" "--to latest" "--to 29.2.1 --dry-run"; do
    dk_env
    # shellcheck disable=SC2086
    EXTRA="$DKX" run_helper update docker $args
    check "update docker: bad arguments, usage: $args" sh -c "test $RC = 2 && grep -q '^usage: \\|wants\\|hasn.t told' '$T/err' && ! grep -q '^install' '$T/log/apt-get.argv' 2>/dev/null"
  done
  dk_env
  printf '{"id":"%s","state":"done","step":"verify","to":"29.2.1","kind":"docker","at":%s,"detail":"Docker 29.2.1 is running on homelab, and headplane is healthy."}\n' "$DJ" "$(date +%s)" > "$STATE/job.json"
  run_helper status
  check "status: the last One-tap, Docker by name" grep -q '^  one tap:    .*, Docker 29.2.1, done: Docker 29.2.1 is running on homelab' "$T/out"

  # ------------------------------------------- the server one-taps (1.3.9)
  section "One-tap (1.3.9): Update Caddy, from Caddy's own apt repository"
  PXP="$STUBS/px:$JPATH"
  CJ=c0ddc0ddc0ddc001 NJ=c0ddc0ddc0ddc002 AJ=a0a0a0a0a0a0a001 RJ=5e5e5e5e5e5e5e01 FJ=f0f0f0f0f0f0f001 KJ=c7c7c7c7c7c7c701
  CDX="STUB_CD_PKG=caddy STUB_CD_VER=2.10.2"
  NGX="STUB_NG_PKG=nginx STUB_NG_VER=1.26.3-1~noble"
  # px_env <caddy|nginx> [to]: Caddy 2.10.2 (or nginx 1.26.3) from its own apt repository, the update taken from pingaling.
  px_env() {
    ot_env
    case "$1" in
      caddy)
        printf 'deb [signed-by=/usr/share/keyrings/caddy-stable-archive-keyring.gpg] https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main\n' > "$SYSD/etc/apt/sources.list.d/caddy-stable.list"
        printf '{"at":%s,"caddy":"2.10.2"}' "$(date +%s)" > "$STATE/sw.json"
        act_seed "$CJ" caddy "${2:-2.11.0}" ;;
      nginx)
        printf 'deb [signed-by=/usr/share/keyrings/nginx-archive-keyring.gpg] http://nginx.org/packages/ubuntu noble nginx\n' > "$SYSD/etc/apt/sources.list.d/nginx.list"
        printf '{"at":%s,"nginx":"1.26.3"}' "$(date +%s)" > "$STATE/sw.json"
        act_seed "$NJ" nginx "${2:-1.28.0}" ;;
    esac
  }
  PXI='install -y -q --allow-downgrades --no-remove -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold -o DPkg::Lock::Timeout=300'
  px_env caddy
  EXTRA="PATH=$PXP $OTX $CDX" run_helper report
  jqt "report: Caddy's own package from its apt repository, cd apt" "$(lastpost)" '.onetap.cd == "apt"'
  for c in "the system's own package (2.6.2-6ubuntu0.24.04.3)|STUB_CD_VER=2.6.2-6ubuntu0.24.04.3|distro" \
           "a build with plugins (dpkg --verify: its program changed)|STUB_CD_CUSTOM=1|custom" \
           "a build diverted in its place|STUB_CD_PKG=divert|custom" \
           "owned by no package (put in place by hand)|STUB_CD_PKG=|other"; do
    IFS='|' read -r what x want <<EOF
$c
EOF
    EXTRA="PATH=$PXP $OTX $CDX $x" run_helper report
    jqt "  $what: cd $want" "$(lastpost)" '.onetap.cd == $w' --arg w "$want"
  done
  rm -f "$SYSD/etc/apt/sources.list.d/caddy-stable.list"
  EXTRA="PATH=$PXP $OTX $CDX" run_helper report
  jqt "  the caddy package, Caddy's repository not listed: cd other" "$(lastpost)" '.onetap.cd == "other"'
  EXTRA="PATH=$JPATH $OTX $CDX" run_helper report
  jqt "  no Caddy program here (one in a container): no cd" "$(lastpost)" '.onetap | has("cd") | not'
  # The signed asks, each its own command, apart from the report.
  for t in "caddy|2.11.0|update caddy --to 2.11.0 --job" "nginx|1.28.0|update nginx --to 1.28.0 --job" "autoupdates|-|auto-updates --job" \
           "restart|media-sync.service|restart media-sync.service --job" "cleanup|-|free-space --job" "container|photos|restart-container photos --job" \
           "guard|-|guard-on --job" "backup|-|backup --job"; do
    IFS='|' read -r kind to cmd <<EOF
$t
EOF
    ot_env
    ask "$kind" "$to"
    EXTRA="PATH=$JPATH $OTX" run_helper report
    check "a signed $kind ask: its own $cmd, apart from the report" grep -q -- "--unit pingaling-helper-$kind-$ASK .* $T/bin/pingaling-helper $cmd $ASK\$" "$T/log/systemd-run.argv"
  done
  for t in "restart|media-sync" "restart|-x.service" "restart|a/b.service" "container|../etc" "container|-q" "autoupdates|on" "cleanup|all" "caddy|latest" \
           "guard|on" "backup|now"; do
    kind=${t%%|*} to=${t#*|}
    ot_env
    ask "$kind" "$to"
    EXTRA="PATH=$JPATH $OTX" run_helper report
    check "  a $kind ask naming '$to': ignored, nothing started" sh -c "test $(started) = 0 && grep -q \"doesn't do; ignored\" '$T/err'"
  done

  # The update itself.
  px_env caddy
  EXTRA="PATH=$PXP $OTX $CDX" run_helper update caddy --to 2.11.0 --job "$CJ"
  check "apt: Caddy's list only refreshed, then caddy=2.11.0 (its config kept, nothing removed, waiting for apt's lock)" sh -c "test $RC = 0 &&
    grep -qx 'update -q -o Dir::Etc::sourcelist=sources.list.d/caddy-stable.list -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0' '$T/log/apt-get.argv' &&
    grep -qx -- '$PXI caddy=2.11.0' '$T/log/apt-get.argv' && test \$(grep -c '^install' '$T/log/apt-get.argv') = 1"
  check "  each step: started, checked, installing, the check, done" test "$(jobposts)" = "running:start running:check running:install running:verify done:verify"
  jqt "  done, in its words" "$STATE/job.json" '.state == "done" and .detail == "Caddy 2.11.0 is running on homelab, and headscale answers through it."'
  jqt "  each step's note" "$STATE/job.json" '.notes.check == "Caddy'"'"'s repository has 2.11.0 · caddy validate passes · headscale answers through it" and .notes.install == "caddy 2.11.0" and .notes.verify == "Version 2.11.0 · active · headscale answers through it"'
  check "  its config checked before and after (caddy validate), then Caddy restarted" sh -c "
    test \$(grep -c '^validate --config /etc/caddy/Caddyfile$' '$T/log/caddy.argv') = 2 && grep -qx 'restart caddy' '$T/log/systemctl.argv'"
  check "  caddy validate run as Caddy's own service would (systemd-run as its User and Group, never root's files left)" \
    grep -q -- "^--quiet --wait --pipe --collect --property=PrivateTmp=yes --property=User=caddy --property=Group=caddy $STUBS/px/caddy validate --config /etc/caddy/Caddyfile\$" "$T/log/systemd-run.argv"
  check "  headscale asked through the Caddy here (its public name, to 127.0.0.1)" grep -q -- '--resolve hs.example.net:443:127.0.0.1 https://hs.example.net/health' "$T/log/curl.argv"
  check "  the version before, written down first (caddy-was.txt)" grep -qx 'caddy=2.10.2' "$STATE/caddy-was.txt"
  jqt "  acts.json: that version went through" "$STATE/acts.json" '.caddy.to == "2.11.0" and .caddy.ok == true'
  px_env caddy
  EXTRA="PATH=$PXP $OTX $CDX STUB_PX_LOCAL=000" run_helper update caddy --to 2.11.0 --job "$CJ"
  jqt "Caddy here not asked by its name (bound elsewhere): headscale through it as the world asks, done" "$STATE/job.json" '.state == "done" and (.detail | endswith("and headscale answers through it."))'
  px_env caddy
  EXTRA="PATH=$PXP $OTX $CDX STUB_PUB_HEALTH=000" run_helper update caddy --to 2.11.0 --job "$CJ"
  jqt "its public name out of reach either way: judged by the local checks, done" "$STATE/job.json" '.state == "done" and .detail == "Caddy 2.11.0 is running on homelab, and headscale answers." and .notes.check == "Caddy'"'"'s repository has 2.11.0 · caddy validate passes · headscale answers"'
  # Not healthy after: the recorded version back on, by itself.
  for c in "Caddy not running after|STUB_PX_BAD=2.11.0|Caddy isn't running" \
           "its config not loading with the new version|STUB_CD_VALIDATE_BAD=2.11.0|its config doesn't load with 2.11.0" \
           "headscale not answering through it after|STUB_PUB_BAD=2.11.0|headscale doesn't answer through it (502)" \
           "the install cut off partway (dpkg finishes it first)|STUB_PX_APT_INTERRUPT=1|it didn't install: dpkg: error processing package caddy (--configure)"; do
    IFS='|' read -r what x why <<EOF
$c
EOF
    px_env caddy
    EXTRA="PATH=$PXP $OTX $CDX $x PINGALING_HELPER_PX_WAIT=1" run_helper update caddy --to 2.11.0 --job "$CJ"
    jqt "$what: 2.10.2 put back by itself, in plain words" "$STATE/job.json" '.state == "failed" and .step == "putback" and .detail == "Caddy 2.11.0 wasn'"'"'t healthy on homelab (\($why)), so the helper put 2.10.2 back, and it runs. Try again in an hour."' --arg why "$why"
    check "  (exit 1; the way back is the recorded version)" sh -c "test $RC = 1 && test \"\$(tail -n 1 '$T/log/px.pkgs')\" = caddy=2.10.2"
    jqt "  acts.json: that version failed (it waits an hour)" "$STATE/acts.json" '.caddy.to == "2.11.0" and .caddy.ok == false'
    case "$x" in STUB_CD_VALIDATE_BAD=*)
      check "  (a config that doesn't load: never restarted before the put-back)" test "$(grep -c '^restart caddy$' "$T/log/systemctl.argv")" = 1 ;;
    esac
  done
  # apt stopped before it changed anything: nothing to put back, and Caddy never restarted for nothing.
  px_env caddy
  EXTRA="PATH=$PXP $OTX $CDX STUB_PX_APT_FAIL=1 PINGALING_HELPER_PX_WAIT=1" run_helper update caddy --to 2.11.0 --job "$CJ"
  jqt "apt failing, the old version still installed and dpkg clean: nothing was changed, said" "$STATE/job.json" '.state == "failed" and .step == "install" and .detail == "Caddy 2.11.0 didn'"'"'t install on homelab (E: Sub-process /usr/bin/dpkg returned an error co…), so nothing was changed. Caddy 2.10.2 still runs; try again in an hour."'
  check "  (no put-back install, no restart)" sh -c "test $RC = 1 && test \$(grep -c '^install' '$T/log/apt-get.argv') = 1 && ! grep -q '^restart caddy' '$T/log/systemctl.argv'"
  jqt "  acts.json: that version failed (it waits an hour)" "$STATE/acts.json" '.caddy.to == "2.11.0" and .caddy.ok == false'
  px_env caddy
  EXTRA="PATH=$PXP $OTX $CDX STUB_PX_DOWN_AFTER=1 PINGALING_HELPER_PX_WAIT=1" run_helper update caddy --to 2.11.0 --job "$CJ"
  jqt "the put-back didn't help either: said, with the command to look, why in the step's note" "$STATE/job.json" '.state == "failed" and .step == "putback" and .fix == "sudo systemctl status caddy" and .detail == "Caddy 2.11.0 wasn'"'"'t healthy on homelab (Caddy isn'"'"'t running), and putting 2.10.2 back didn'"'"'t fix it. Its status says more:" and .notes.putback == "Caddy isn'"'"'t running"'
  px_env caddy
  EXTRA="PATH=$PXP $OTX $CDX STUB_PX_APT_INTERRUPT=1 STUB_DPKG_CONFIGURE_FAIL=1 PINGALING_HELPER_PX_WAIT=1" run_helper update caddy --to 2.11.0 --job "$CJ"
  jqt "  dpkg couldn't finish it either: said, with dpkg --configure -a to run" "$STATE/job.json" '.state == "failed" and .step == "putback" and .fix == "sudo dpkg --configure -a" and .detail == "Caddy 2.11.0 wasn'"'"'t healthy on homelab, and putting 2.10.2 back stopped partway. Run this there, then check Caddy with sudo systemctl status caddy."'
  # The checks before: each stops it with nothing installed.
  for c in "the system's own package|2.11.0|STUB_CD_VER=2.6.2-6ubuntu0.24.04.3|start|Caddy on homelab is the system's own package, which follows the system's releases, not Caddy's, so it isn't updated from pingaling. It's updated with the system's updates.|" \
           "plugins built in|2.11.0|STUB_CD_CUSTOM=1|start|Caddy on homelab has plugins built in, which its package would replace with plain Caddy, so nothing was changed. Update it the way you added them.|" \
           "Caddy's repository not listed|2.11.0|NOLIST=1|start|Caddy on homelab didn't come from Caddy's own apt repository, so it isn't updated from pingaling. Update it the way it was installed.|" \
           "a new major version|3.0.0||start|Caddy 3.0.0 is a new major version (from 2.10.2), which wants its release notes read first. Nothing was changed; read them, then update it by hand.|" \
           "an older one|2.9.0||start|Caddy 2.9.0 is older than 2.10.2, which runs on homelab now, so nothing was changed.|" \
           "held (apt-mark hold)|2.11.0|STUB_PX_HELD=caddy|start|Caddy is held at 2.10.2 on homelab, so nothing was changed. To let it update: sudo apt-mark unhold caddy|" \
           "dpkg not clean before|2.11.0|STUB_DPKG_AUDIT=1|check|dpkg says a package on homelab didn't finish installing before, so Caddy wasn't touched. Run this there, then try again:|sudo dpkg --configure -a" \
           "no room|2.11.0|STUB_DF_AVAIL=50000|check|There isn't room on homelab for the update: it needs 100 MB free on /. Nothing was changed. Free up space there first:|sudo pingaling-helper free-space" \
           "Caddy down already|2.11.0|STUB_PX_DOWN=1|check|Nothing was changed on homelab: Caddy isn't running right now. Its status says why:|sudo systemctl status caddy" \
           "its config failing already|2.11.0|STUB_CD_VALIDATE_FAIL=1|check|Nothing was changed on homelab: Caddy's config doesn't pass caddy validate right now. This shows the problem:|sudo caddy validate --config /etc/caddy/Caddyfile" \
           "headscale down already|2.11.0|STUB_HSLOCAL=503|check|Nothing was changed on homelab: headscale isn't answering right now. Try again once Health says it's up.|" \
           "headscale failing through it already|2.11.0|STUB_PUB_HEALTH=502|check|Nothing was changed on homelab: hs.example.net/health answers 502 right now. Caddy's status says more:|sudo systemctl status caddy" \
           "Caddy's repository unreadable|2.11.0|STUB_APT_UPDATE_FAIL=1|check|apt couldn't read Caddy's repository on homelab (E: Failed to fetch http://deb.example/dists/noble…), so nothing was changed. Try again in a few minutes.|" \
           "not offered yet|2.11.0|STUB_CD_OFFER=2.10.2|check|Caddy's repository doesn't offer 2.11.0 to homelab yet, so nothing was changed. It usually follows within a day.|" \
           "the version running now no longer offered (no way back)|2.11.0|STUB_CD_OFFER=2.11.0|check|Caddy's repository no longer offers 2.10.2, which runs on homelab now, so there'd be no way back. Nothing was changed; update it by hand.|"; do
    IFS='|' read -r what to x step words fix <<EOF
$c
EOF
    px_env caddy "$to"
    case "$x" in *NOLIST=1*) rm -f "$SYSD/etc/apt/sources.list.d/caddy-stable.list" ;; esac
    EXTRA="PATH=$PXP $OTX $CDX $x" run_helper update caddy --to "$to" --job "$CJ"
    jqt "Caddy not updated, $what: failed at $step, in its words" "$STATE/job.json" '.state == "failed" and .step == $s and .detail == $w and (.fix // "") == $f' --arg s "$step" --arg w "$words" --arg f "$fix"
    check "  (no apt-get install)" sh -c "! grep -q '^install' '$T/log/apt-get.argv' 2>/dev/null"
  done
  px_env caddy
  : > "$SYSD/var/lib/dpkg/lock-frontend"
  lockline "$SYSD/var/lib/dpkg/lock-frontend" > "$SYSD/proc/locks"
  EXTRA="PATH=$PXP $OTX $CDX" run_helper update caddy --to 2.11.0 --job "$CJ"
  jqt "apt holding its lock: nothing installed, said" "$STATE/job.json" '.state == "failed" and .step == "check" and (.detail | startswith("apt is already running on homelab"))'
  # apt's own daily updates on (real-server test, 2026-11-27): it waits for them, says so under the step, and after the
  # wait gives up with nothing changed.
  px_env caddy
  : > "$SYSD/var/lib/dpkg/lock-frontend"
  lockline "$SYSD/var/lib/dpkg/lock-frontend" > "$SYSD/proc/locks"
  mkdir -p "$SYSD/etc/apt/apt.conf.d"
  printf 'APT::Periodic::Unattended-Upgrade "1";\n' > "$SYSD/etc/apt/apt.conf.d/20auto-upgrades"
  EXTRA="PATH=$PXP $OTX $CDX STUB_ENABLED=apt-daily-upgrade.timer PINGALING_HELPER_PM_SETTLE_S=2" run_helper update caddy --to 2.11.0 --job "$CJ"
  jqt "apt's daily updates holding its lock: waited, said, then nothing installed" "$STATE/job.json" '.state == "failed" and .step == "check" and (.detail | startswith("apt'"'"'s daily updates were still running on homelab after 2 s")) and ((.notes.check // "") | startswith("Waiting for apt"))'
  check "  (no apt-get install)" sh -c "! grep -q '^install' '$T/log/apt-get.argv' 2>/dev/null"
  rm -f "$SYSD/etc/apt/apt.conf.d/20auto-upgrades"
  rm -f "$SYSD/proc/locks" "$SYSD/var/lib/dpkg/lock-frontend"
  px_env caddy 2.10.2
  EXTRA="PATH=$PXP $OTX $CDX" run_helper update caddy --to 2.10.2 --job "$CJ"
  jqt "asked for the version that runs: done, nothing changed" "$STATE/job.json" '.state == "done" and .detail == "Caddy 2.10.2 is already installed on homelab."'
  px_env caddy
  jq -n --argjson now "$(date +%s)" '{caddy: {to: "2.11.0", at: ($now - 600), ok: false}}' > "$STATE/acts.json"
  EXTRA="PATH=$PXP $OTX $CDX" run_helper update caddy --to 2.11.0 --job "$CJ"
  jqt "a Caddy version that failed 10 minutes ago: refused for the hour" "$STATE/job.json" '.state == "failed" and (.detail | startswith("Updating Caddy to 2.11.0 didn'"'"'t work on homelab less than an hour ago. Nothing was changed; it can be tried again in "))'
  px_env caddy
  EXTRA="PATH=$JPATH $OTX $CDX" run_helper update caddy --to 2.11.0 --job "$CJ"
  jqt "no Caddy program here (a container's): refused at the start" "$STATE/job.json" '.state == "failed" and .detail == "Caddy isn'"'"'t installed on homelab itself (one in a container is updated in its compose file), so nothing was changed."'
  # By hand: the version the watcher knows (latest.json, from its answer).
  px_env caddy
  printf '{"ok":true,"stored":true,"latest":{"headscale":"0.29.6","caddy":"2.11.0","nginx":"1.28.0"},"helper":{"version":"%s","sha256":"x"}}' "$HV" > "$T/resp.json"
  EXTRA="PATH=$PXP $CDX" run_helper report
  jqt "the watcher's answer: Caddy's and nginx's newest too, kept for update caddy|nginx" "$STATE/latest.json" '.caddy == "2.11.0" and .nginx == "1.28.0"'
  INPUT=$TYPED EXTRA="PATH=$PXP $CDX" run_helper update caddy
  check "by hand: says the sites pause, asks first (y), then installs" sh -c "test $RC = 0 && grep -q 'Update Caddy on homelab from 2.10.2 to 2.11.0? It restarts, so the sites behind it pause for about a second.' '$T/out' && grep -qx 'caddy=2.11.0' '$T/log/px.pkgs'"
  px_env caddy
  printf 'caddy=2.9.0\n' > "$STATE/caddy-was.txt"
  printf 'n\n' > "$T/typed-n"
  INPUT=$T/typed-n EXTRA="PATH=$PXP $CDX" run_helper update caddy --to 2.11.0
  check "by hand, answered no: nothing installed, the last update's caddy-was.txt kept" sh -c "test $RC = 1 && ! grep -q '^install' '$T/log/apt-get.argv' 2>/dev/null && test \"\$(cat '$STATE/caddy-was.txt')\" = caddy=2.9.0"
  for args in "--job $CJ" "--to 2.11.0 --job nope" "--to 2.11.0 --job $CJ --yes" "--to latest" "--to 2.11.0 --dry-run"; do
    px_env caddy
    # shellcheck disable=SC2086
    EXTRA="PATH=$PXP $CDX" run_helper update caddy $args
    check "update caddy: bad arguments, usage: $args" sh -c "test $RC = 2 && grep -q '^usage: \\|wants\\|hasn.t told' '$T/err' && ! grep -q '^install' '$T/log/apt-get.argv' 2>/dev/null"
  done

  section "One-tap (1.3.9): Update nginx, from nginx.org's own apt repository"
  px_env nginx
  EXTRA="PATH=$PXP $OTX $NGX" run_helper update nginx --to 1.28.0 --job "$NJ"
  check "apt: nginx.org's list only refreshed, then nginx=1.28.0-1~noble" sh -c "test $RC = 0 &&
    grep -qx 'update -q -o Dir::Etc::sourcelist=sources.list.d/nginx.list -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0' '$T/log/apt-get.argv' &&
    grep -qx -- '$PXI nginx=1.28.0-1~noble' '$T/log/apt-get.argv'"
  jqt "  done, in its words, each step's note" "$STATE/job.json" '.state == "done" and .detail == "nginx 1.28.0 is running on homelab, and headscale answers through it." and .notes.check == "nginx.org'"'"'s repository has 1.28.0 · nginx -t passes · headscale answers through it" and .notes.install == "nginx 1.28.0-1~noble"'
  check "  nginx -t before and after, then nginx restarted (a reload keeps the old program running)" sh -c "test \$(grep -c '^-t -q$' '$T/log/nginx.argv') = 2 && grep -qx 'restart nginx' '$T/log/systemctl.argv'"
  check "  the version before, written down (nginx-was.txt)" grep -qx 'nginx=1.26.3-1~noble' "$STATE/nginx-was.txt"
  for c in "nginx -t failing with the new version|STUB_NG_TEST_BAD=1.28.0|its config doesn't load with 1.28.0" \
           "headscale not answering through it after|STUB_PUB_BAD=1.28.0|headscale doesn't answer through it (502)" \
           "nginx not running after|STUB_PX_BAD=1.28.0|nginx isn't running"; do
    IFS='|' read -r what x why <<EOF
$c
EOF
    px_env nginx
    EXTRA="PATH=$PXP $OTX $NGX $x PINGALING_HELPER_PX_WAIT=1" run_helper update nginx --to 1.28.0 --job "$NJ"
    jqt "$what: 1.26.3 put back by itself" "$STATE/job.json" '.state == "failed" and .step == "putback" and .detail == "nginx 1.28.0 wasn'"'"'t healthy on homelab (\($why)), so the helper put 1.26.3 back, and it runs. Try again in an hour."' --arg why "$why"
    check "  (the way back: nginx=1.26.3-1~noble)" sh -c "test \"\$(tail -n 1 '$T/log/px.pkgs')\" = nginx=1.26.3-1~noble"
  done
  for c in "the system's own nginx|STUB_NG_VER=1.24.0-2ubuntu7.1|start|nginx on homelab is the system's own package, which takes its fixes with the system's updates (Install security fixes), so it isn't updated from pingaling.|" \
           "a PPA's nginx|STUB_NG_VER=1.26.3-1+ubuntu24.04.1+deb.sury.org+1|start|nginx on homelab didn't come from nginx.org's own apt repository, so it isn't updated from pingaling. Update it the way it was installed.|" \
           "nginx.org's repository not listed|NOLIST=1|start|nginx.org's repository isn't in apt's sources on homelab, so nothing was changed. Add it there, then try again.|" \
           "nginx.org's modules added|STUB_NG_MODULES=nginx-module-geoip,nginx-module-njs|start|nginx on homelab has nginx.org's modules added (nginx-module-geoip, nginx-module-njs), which must move with it, so nothing was changed. Update them together by hand.|" \
           "held|STUB_PX_HELD=nginx|start|nginx is held at 1.26.3 on homelab, so nothing was changed. To let it update: sudo apt-mark unhold nginx|" \
           "its config failing already|STUB_NG_TEST_FAIL=1|check|Nothing was changed on homelab: nginx -t finds a problem in its config right now. This shows the problem:|sudo nginx -t" \
           "nginx down already|STUB_PX_DOWN=1|check|Nothing was changed on homelab: nginx isn't running right now. Its status says why:|sudo systemctl status nginx" \
           "not offered yet|STUB_NG_OFFER=1.26.3-1~noble|check|nginx.org's repository doesn't offer 1.28.0 to homelab yet, so nothing was changed. It usually follows within a day.|"; do
    IFS='|' read -r what x step words fix <<EOF
$c
EOF
    px_env nginx
    case "$x" in *NOLIST=1*) rm -f "$SYSD/etc/apt/sources.list.d/nginx.list" ;; esac
    EXTRA="PATH=$PXP $OTX $NGX $x" run_helper update nginx --to 1.28.0 --job "$NJ"
    jqt "nginx not updated, $what: failed at $step, in its words" "$STATE/job.json" '.state == "failed" and .step == $s and .detail == $w and (.fix // "") == $f' --arg s "$step" --arg w "$words" --arg f "$fix"
    check "  (no apt-get install)" sh -c "! grep -q '^install' '$T/log/apt-get.argv' 2>/dev/null"
  done
  printf '{"id":"%s","state":"done","step":"verify","to":"1.28.0","kind":"nginx","at":%s,"detail":"nginx 1.28.0 is running on homelab, and headscale answers through it."}\n' "$NJ" "$(date +%s)" > "$STATE/job.json"
  run_helper status
  check "status: the last One-tap, nginx by name" grep -q '^  one tap:    .*, nginx 1.28.0, done: nginx 1.28.0 is running on homelab' "$T/out"

  section "One-tap (1.3.9): Turn on automatic updates (apt's unattended-upgrades)"
  au_env() {
    ot_env
    mkdir -p "$SYSD/etc/apt/apt.conf.d"
    act_seed "$AJ" autoupdates -
    AUX="STUB_UU_MARK=$SYSD/usr/bin/unattended-upgrade"
  }
  au_env
  printf '{"at":%s,"auto":{"by":"unattended-upgrades","inst":false,"on":false}}' "$(date +%s)" > "$STATE/chk.json"
  EXTRA="PATH=$JPATH $OTX $AUX" run_helper auto-updates --job "$AJ"
  check "not installed: the lists refreshed, unattended-upgrades installed (nothing removed), apt's daily timers on" sh -c "test $RC = 0 &&
    grep -qx 'update -q' '$T/log/apt-get.argv' &&
    grep -qx -- 'install -y -q --no-remove -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold -o DPkg::Lock::Timeout=300 unattended-upgrades' '$T/log/apt-get.argv' &&
    grep -qx 'enable --now apt-daily.timer apt-daily-upgrade.timer' '$T/log/systemctl.argv'"
  check "  20auto-upgrades: the daily lists and unattended-upgrades on, 0644" sh -c "test \"\$(cat '$SYSD/etc/apt/apt.conf.d/20auto-upgrades')\" = \"\$(printf 'APT::Periodic::Update-Package-Lists \"1\";\nAPT::Periodic::Unattended-Upgrade \"1\";')\" && test $(mode "$SYSD/etc/apt/apt.conf.d/20auto-upgrades" 2>/dev/null || echo 0) = 644"
  check "  each step: started, checked, installing, the check, done" test "$(jobposts)" = "running:start running:check running:install running:verify done:verify"
  jqt "  done, in its words, each step's note" "$STATE/job.json" '.state == "done" and .detail == "Automatic updates are on for homelab: unattended-upgrades installs security fixes by itself each day, and removes kernels nothing uses." and .notes.check == "unattended-upgrades not installed yet" and .notes.install == "unattended-upgrades 2.9.1+nmu4ubuntu1 · Switched on" and .notes.verify == "On · apt'"'"'s daily timers on"'
  jqt "  the server checks read again at once (chk.json)" "$STATE/chk.json" '.at == 0'
  EXTRA="PATH=$JPATH $OTX $AUX" run_helper report
  jqt "  and the next report says they're on" "$(lastpost)" '.health.auto == {by: "unattended-upgrades", inst: true, on: true}'
  au_env
  mkdir -p "$SYSD/usr/bin"; printf '#!/bin/sh\n' > "$SYSD/usr/bin/unattended-upgrade"; chmod 755 "$SYSD/usr/bin/unattended-upgrade"
  printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "0";\nAPT::Periodic::AutocleanInterval "7";\n' > "$SYSD/etc/apt/apt.conf.d/20auto-upgrades"
  EXTRA="PATH=$JPATH $OTX $AUX" run_helper auto-updates --job "$AJ"
  check "installed but off: nothing installed, switched on, its other lines kept" sh -c "test $RC = 0 && ! grep -q '^install' '$T/log/apt-get.argv' 2>/dev/null &&
    grep -qx 'APT::Periodic::AutocleanInterval \"7\";' '$SYSD/etc/apt/apt.conf.d/20auto-upgrades' && grep -qx 'APT::Periodic::Unattended-Upgrade \"1\";' '$SYSD/etc/apt/apt.conf.d/20auto-upgrades' &&
    ! grep -q 'Unattended-Upgrade \"0\"' '$SYSD/etc/apt/apt.conf.d/20auto-upgrades'"
  jqt "  its notes" "$STATE/job.json" '.state == "done" and .notes.check == "unattended-upgrades installed · switched off" and .notes.install == "Switched on"'
  au_env
  mkdir -p "$SYSD/usr/bin"; printf '#!/bin/sh\n' > "$SYSD/usr/bin/unattended-upgrade"; chmod 755 "$SYSD/usr/bin/unattended-upgrade"
  printf 'APT::Periodic::Unattended-Upgrade "1";\n' > "$SYSD/etc/apt/apt.conf.d/20auto-upgrades"
  EXTRA="PATH=$JPATH $OTX STUB_ENABLED=apt-daily-upgrade.timer" run_helper auto-updates --job "$AJ"
  jqt "already on: done at its check, nothing changed" "$STATE/job.json" '.state == "done" and .step == "check" and .detail == "Automatic updates are already on for homelab: unattended-upgrades installs security fixes by itself each day."'
  check "  (nothing installed or enabled)" sh -c "! grep -q '^install' '$T/log/apt-get.argv' 2>/dev/null && ! grep -q '^enable' '$T/log/systemctl.argv'"
  au_env
  printf 'ID=debian\nVERSION_ID="12"\n' > "$SYSD/etc/os-release"
  EXTRA="PATH=$JPATH $OTX $AUX" run_helper auto-updates --job "$AJ"
  jqt "Debian: its stable point updates named too (50unattended-upgrades takes them there)" "$STATE/job.json" '.state == "done" and .detail == "Automatic updates are on for homelab: unattended-upgrades installs Debian'"'"'s security fixes and stable point updates by itself each day, and removes kernels nothing uses."'
  au_env
  printf 'ID=raspbian\nID_LIKE=debian\nVERSION_ID="12"\n' > "$SYSD/etc/os-release"
  EXTRA="PATH=$JPATH $OTX $AUX" run_helper auto-updates --job "$AJ"
  jqt "Raspbian (32-bit Raspberry Pi OS): refused, it would install nothing" "$STATE/job.json" '.state == "failed" and .step == "start" and .detail == "homelab runs Raspbian, whose updates unattended-upgrades'"'"' own settings don'"'"'t name, so switched on it would install nothing. Nothing was changed."'
  check "  (nothing installed)" sh -c "! grep -q '^install' '$T/log/apt-get.argv' 2>/dev/null"
  au_env
  printf 'APT::Periodic::Unattended-Upgrade "0";\n' > "$SYSD/etc/apt/apt.conf.d/99local"
  EXTRA="PATH=$JPATH $OTX $AUX" run_helper auto-updates --job "$AJ"
  jqt "a later file switching them off again: still off, it's named" "$STATE/job.json" '.state == "failed" and .step == "verify" and .detail == "They'"'"'re still off on homelab: /etc/apt/apt.conf.d/99local switches them off again after 20auto-upgrades. Change that line there."'
  au_env
  EXTRA="PATH=$JPATH $OTX $AUX STUB_TIMER_FAIL=1" run_helper auto-updates --job "$AJ"
  jqt "apt's daily timer not switching on: still off, with the command to look" "$STATE/job.json" '.state == "failed" and .step == "verify" and .fix == "sudo systemctl status apt-daily-upgrade.timer" and .detail == "They'"'"'re still off on homelab: apt'"'"'s daily upgrade timer didn'"'"'t switch on."'
  for c in "unattended-upgrades not installing|STUB_UU_APT_FAIL=1|install|unattended-upgrades didn't install on homelab (E: Unable to locate package unattended-upgrades). Nothing was changed.|" \
           "the lists not refreshing|STUB_APT_UPDATE_FAIL=1|install|apt couldn't refresh its package lists on homelab (E: Failed to fetch http://deb.example/dists/noble…), so nothing was changed. Try again in a few minutes.|" \
           "dpkg not clean before|STUB_DPKG_AUDIT=1|check|dpkg says a package on homelab didn't finish installing before, so nothing was changed. Run this there, then try again:|sudo dpkg --configure -a" \
           "no room|STUB_DF_AVAIL=50000|check|There isn't room on homelab for unattended-upgrades: it needs 100 MB free on /. Nothing was changed. Free up space there first:|sudo pingaling-helper free-space"; do
    IFS='|' read -r what x step words fix <<EOF
$c
EOF
    au_env
    EXTRA="PATH=$JPATH $OTX $AUX $x" run_helper auto-updates --job "$AJ"
    jqt "not switched on, $what: failed at $step, in its words" "$STATE/job.json" '.state == "failed" and .step == $s and .detail == $w and (.fix // "") == $f' --arg s "$step" --arg w "$words" --arg f "$fix"
    check "  (20auto-upgrades not written)" test ! -e "$SYSD/etc/apt/apt.conf.d/20auto-upgrades"
  done
  au_env
  rm -f "$SYSD/var/lib/dpkg/status"; mkdir -p "$SYSD/var/lib/rpm"
  printf 'ID="almalinux"\nVERSION_ID="9.4"\n' > "$SYSD/etc/os-release"
  EXTRA="PATH=$JPATH $OTX" run_helper auto-updates --job "$AJ"
  jqt "a dnf system: refused at the start (apt's unattended-upgrades only)" "$STATE/job.json" '.state == "failed" and .step == "start" and .detail == "One-tap switches on apt'"'"'s unattended-upgrades only, and homelab doesn'"'"'t use apt. Nothing was changed."'
  au_env
  INPUT=$TYPED EXTRA="$AUX" run_helper auto-updates
  check "by hand: asks first (y), then switches them on" sh -c "test $RC = 0 && grep -q 'Turn on automatic updates on homelab? unattended-upgrades installs security fixes by itself each day, removes kernels nothing uses, and apt.s daily timers go on.' '$T/out' && test -e '$SYSD/etc/apt/apt.conf.d/20auto-upgrades'"
  au_env
  EXTRA="$AUX" run_helper auto-updates --to 1.0.0
  check "auto-updates: bad arguments, usage" sh -c "test $RC = 2 && grep -q '^usage: sudo pingaling-helper auto-updates' '$T/err'"

  section "One-tap (1.3.9): Restart a service, only one in this server's failed list"
  rs_env() { ot_env; act_seed "$RJ" restart media-sync.service; }
  RSX="STUB_FAILED=media-sync.service PINGALING_HELPER_RS_WAIT=1 PINGALING_HELPER_RS_POLL=0.2"
  rs_env
  EXTRA="PATH=$JPATH $OTX $RSX" run_helper restart media-sync.service --job "$RJ"
  check "its failed state cleared, then systemctl restart, that unit only" sh -c "test $RC = 0 && grep -qx 'reset-failed -- media-sync.service' '$T/log/systemctl.argv' &&
    grep -qx 'restart -- media-sync.service' '$T/log/systemctl.argv' && test \$(grep -c '^restart' '$T/log/systemctl.argv') = 1"
  check "  each step: started, checked, restarting, watching, done" test "$(jobposts)" = "running:start running:check running:restart running:verify done:verify"
  jqt "  done, in its words, each step's note" "$STATE/job.json" '.state == "done" and .detail == "media-sync.service restarted on homelab and stayed up for 1 second." and .notes.check == "In homelab'"'"'s failed list" and .notes.restart == "Restarted" and .notes.verify == "Up 1 second · no restarts"'
  jqt "  acts.json: the restart, for the hour's limit" "$STATE/acts.json" '[.rs[] | select(.u == "media-sync.service")] | length == 1'
  for c in "failing again|STUB_RS_AFTER=failed|media-sync.service failed again on homelab, 1 s after the restart. Its status says why:" \
           "restarting over and over|STUB_RS_LOOP=1|media-sync.service keeps restarting on homelab (1 restart in 1 s). Its status says why:" \
           "stopping again|STUB_RS_AFTER=inactive|media-sync.service stopped again on homelab, 1 s after the restart. Its status says why:" \
           "still starting after the wait|STUB_RS_AFTER=activating|media-sync.service was still starting on homelab after 1 second. Its status says why:"; do
    IFS='|' read -r what x words <<EOF
$c
EOF
    rs_env
    EXTRA="PATH=$JPATH $OTX $RSX $x" run_helper restart media-sync.service --job "$RJ"
    jqt "not staying up, $what: said, with its own status as the fix" "$STATE/job.json" '.state == "failed" and .step == "verify" and .detail == $w and .fix == "sudo systemctl status media-sync.service"' --arg w "$words"
  done
  rs_env
  EXTRA="PATH=$JPATH $OTX $RSX STUB_RS_AFTER=inactive STUB_RS_TYPE=oneshot" run_helper restart media-sync.service --job "$RJ"
  jqt "a one-shot that ran and finished: done" "$STATE/job.json" '.state == "done" and .detail == "media-sync.service ran again on homelab and finished without an error." and .notes.verify == "Ran and finished"'
  rs_env
  EXTRA="PATH=$JPATH $OTX $RSX STUB_RS_RESTART_FAIL=1" run_helper restart media-sync.service --job "$RJ"
  jqt "systemctl refusing the restart: said, in its words" "$STATE/job.json" '.state == "failed" and .step == "restart" and .detail == "systemctl couldn'"'"'t restart media-sync.service on homelab (Job for media-sync.service failed because the con…). Its status says why:" and .fix == "sudo systemctl status media-sync.service"'
  rs_env
  EXTRA="PATH=$JPATH $OTX $RSX STUB_RS_RESTART_FAIL=slow STUB_RS_AFTER=activating" run_helper restart media-sync.service --job "$RJ"
  jqt "the restart's time up with the unit still starting: said so, not \"couldn't restart ()\"" "$STATE/job.json" '.state == "failed" and .step == "restart" and .detail == "media-sync.service is still starting on homelab, 2 minutes after the restart. Its status says why:" and .fix == "sudo systemctl status media-sync.service"'
  rs_env
  EXTRA="PATH=$JPATH $OTX $RSX STUB_FAILED=nginx.service" run_helper restart media-sync.service --job "$RJ"
  jqt "a unit not in the failed list now: never restarted, said" "$STATE/job.json" '.state == "failed" and .step == "check" and .detail == "media-sync.service isn'"'"'t in homelab'"'"'s failed list now, so it wasn'"'"'t restarted."'
  check "  (no systemctl restart)" sh -c "! grep -q '^restart' '$T/log/systemctl.argv'"
  rs_env
  EXTRA="PATH=$JPATH $OTX $RSX STUB_FAILED= STUB_RS_STATE=active" run_helper restart media-sync.service --job "$RJ"
  jqt "running again by itself: done, not restarted" "$STATE/job.json" '.state == "done" and .detail == "media-sync.service is running on homelab again, so it wasn'"'"'t restarted."'
  rs_env
  jq -n --argjson now "$(date +%s)" '{rs: [{u: "media-sync.service", at: ($now - 600)}, {u: "media-sync.service", at: ($now - 500)}, {u: "media-sync.service", at: ($now - 400)}]}' > "$STATE/acts.json"
  EXTRA="PATH=$JPATH $OTX $RSX" run_helper restart media-sync.service --job "$RJ"
  jqt "restarted 3 times in the hour already: not again" "$STATE/job.json" '.state == "failed" and .step == "check" and .detail == "media-sync.service was restarted from pingaling 3 times this hour, so it wasn'"'"'t restarted again. Its status says why it keeps failing:"'
  check "  (no systemctl restart)" sh -c "! grep -q '^restart' '$T/log/systemctl.argv'"
  rs_env
  INPUT=$TYPED EXTRA="$RSX" run_helper restart media-sync.service
  check "by hand: asks first (y), then restarts it" sh -c "test $RC = 0 && grep -q 'Restart media-sync.service on homelab? Then the helper checks it stays up for 1 second.' '$T/out' && grep -qx 'restart -- media-sync.service' '$T/log/systemctl.argv'"
  for args in "" "media-sync" "-x.service" "media-sync.service --to 1.0.0" "media-sync.service --job nope"; do
    rs_env
    # shellcheck disable=SC2086
    EXTRA="$RSX" run_helper restart $args
    check "restart: bad arguments, usage: '$args'" sh -c "test $RC = 2 && grep -q '^usage: ' '$T/err' && ! grep -q '^restart' '$T/log/systemctl.argv'"
  done

  section "One-tap (1.3.9): Free up disk space"
  cu_env() { ot_env; act_seed "$FJ" cleanup -; }
  CUX="STUB_DF_USE=91 STUB_DF_AVAIL=3600000 STUB_FREE_APT=421888 STUB_FREE_AUTOREMOVE=1153434 STUB_FREE_JOURNAL=655360 STUB_FREE_BUILDER=524288 STUB_FREE_IMAGES=524288"
  CUI='autoremove -y -q -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold -o DPkg::Lock::Timeout=300'
  cu_env
  printf '{"at":%s,"docker":"29.1.3"}' "$(date +%s)" > "$STATE/sw.json"
  EXTRA="PATH=$JPATH $OTX $CUX" run_helper free-space --job "$FJ"
  check "apt's cache, old kernels (asked first, never --purge), the journal past 200 MB, Docker's build cache and dangling images" sh -c "test $RC = 0 &&
    grep -qx 'clean -o DPkg::Lock::Timeout=300' '$T/log/apt-get.argv' && grep -qx -- '-s -q -o Debug::NoLocking=1 autoremove' '$T/log/apt-get.argv' &&
    ! grep -q -- '--purge' '$T/log/apt-get.argv' &&
    grep -qx -- '$CUI' '$T/log/apt-get.argv' && grep -qx -- '--vacuum-size=200M' '$T/log/journalctl.argv' &&
    grep -qx 'builder prune -f' '$T/log/docker.argv' && grep -qx 'image prune -f' '$T/log/docker.argv'"
  check "  never a volume, -a or a container" sh -c "! grep -Eq 'volume|system prune|-a( |$)|--all|rm ' '$T/log/docker.argv'"
  check "  each step: started, checked, cleaning, the check, done" test "$(jobposts)" = "running:start running:check running:clean running:verify done:verify"
  jqt "  done: how much it freed, how full now" "$STATE/job.json" '.state == "done" and .detail == "Freed 3.1 GB on homelab, now 83% full." and .notes.check == "91% full · 3.4 GB free" and .notes.verify == "3.1 GB freed · 83% full now"'
  jqt "  each part's share" "$STATE/job.json" '.notes.clean == "apt'"'"'s cache 412 MB · old kernels and libraries 1.1 GB · journal 640 MB · Docker'"'"'s build cache 512 MB · Docker'"'"'s images 512 MB"'
  cu_env
  EXTRA="PATH=$JPATH $OTX $CUX STUB_AUTOREMOVE=linux-image-6.8.0-45-generic,jq" run_helper free-space --job "$FJ"
  check "autoremove that would take a package the server runs on (jq): left alone" sh -c "test $RC = 0 && ! grep -qx -- '$CUI' '$T/log/apt-get.argv'"
  jqt "  and said, by name" "$STATE/job.json" '.state == "done" and (.notes.clean | endswith("autoremove left alone (it would also remove jq)"))'
  check "  (no Docker here: nothing asked of it)" sh -c "! grep -q 'prune' '$T/log/docker.argv' 2>/dev/null"
  for c in "the running kernel's own (6.8.0-49-generic)|linux-image-6.8.0-49-generic,linux-modules-6.8.0-49-generic|linux-image-6.8.0-49-generic, linux-modules-6.8.0-49-generic" \
           "one the network needs (netplan.io)|linux-image-6.8.0-45-generic,netplan.io|netplan.io" \
           "something neither a kernel nor a library (a desktop app)|linux-image-6.8.0-45-generic,thunderbird|thunderbird" \
           "the SSH server|openssh-server|openssh-server" \
           "a lib with no digit (libvirt's daemon)|linux-image-6.8.0-45-generic,libvirt-daemon-system|libvirt-daemon-system" \
           "LibreOffice's (a digit, but a program)|libreoffice-l10n-de|libreoffice-l10n-de" \
           "a PAM module|libpam-modules|libpam-modules"; do
    IFS='|' read -r what list named <<EOF
$c
EOF
    cu_env
    EXTRA="PATH=$JPATH $OTX $CUX STUB_AUTOREMOVE=$list" run_helper free-space --job "$FJ"
    jqt "autoremove that would take $what: left alone, named" "$STATE/job.json" '.state == "done" and (.notes.clean | endswith("autoremove left alone (it would also remove \($n))"))' --arg n "$named"
    check "  (no autoremove)" sh -c "! grep -qx -- '$CUI' '$T/log/apt-get.argv'"
  done
  cu_env
  EXTRA="PATH=$JPATH $OTX $CUX STUB_AUTOREMOVE=linux-image-6.8.0-45-generic,linux-headers-6.8.0-45-generic,libfoo1:amd64,libbar2" run_helper free-space --job "$FJ"
  check "old kernels and libraries only: removed (autoremove, no --purge)" sh -c "test $RC = 0 && grep -qx -- '$CUI' '$T/log/apt-get.argv'"
  cu_env
  EXTRA="PATH=$JPATH $OTX $CUX STUB_AUTOREMOVE=linux-hwe-6.8-headers-6.8.0-45,linux-aws-headers-6.8.0-1015,linux-aws-6.8-tools-6.8.0-1015,linux-tools-6.8.0-45-generic,libfoo1" run_helper free-space --job "$FJ"
  check "  Ubuntu's HWE and cloud kernels' headers and tools count as kernel packages: removed too" sh -c "test $RC = 0 && grep -qx -- '$CUI' '$T/log/apt-get.argv'"
  cu_env
  EXTRA="PATH=$JPATH $OTX $CUX STUB_AUTOREMOVE_INTERRUPT=1" run_helper free-space --job "$FJ"
  jqt "a removal cut off partway: dpkg checked after, said, with the one command" "$STATE/job.json" '.state == "failed" and .step == "clean" and .detail == "dpkg says a package on homelab didn'"'"'t finish while space was freed up. Run this there:" and .fix == "sudo dpkg --configure -a"'
  cu_env
  EXTRA="PATH=$STUBS/slow:$JPATH $OTX STUB_DF_USE=91 STUB_DF_AVAIL=3600000 STUB_FREE_APT=12288 PINGALING_HELPER_DU_S=1" run_helper free-space --job "$FJ"
  jqt "du out of time: no \"the space is in\" (a part-read list would mislead)" "$STATE/job.json" '.state == "done" and .detail == "Freed only 12 MB on homelab, and it'"'"'s still 91% full."'
  check "  (du read gently: nice, on /'s own file system)" grep -q -- '-xk -d 1 ' "$T/log/du.argv"
  cu_env
  EXTRA="PATH=$JPATH $OTX STUB_DF_USE=91 STUB_DF_AVAIL=3600000 STUB_FREE_APT=12288" run_helper free-space --job "$FJ"
  jqt "freeing next to nothing: said plainly, with where the space is" "$STATE/job.json" '.state == "done" and (.detail | test("^Freed only 12 MB on homelab, and it.s still 91% full\\. The space is in /[^ ]+ \\([0-9]+ MB\\)"))'
  # Enough freed but still past Disk's warning line (real-server test, 2026-11-27: 308 MB, still 87% full): where the
  # space is, too.
  cu_env
  EXTRA="PATH=$JPATH $OTX STUB_DF_USE=91 STUB_DF_AVAIL=3600000 STUB_FREE_APT=315392" run_helper free-space --job "$FJ"
  jqt "freed a fair amount, still past 85%: said, with where the space is" "$STATE/job.json" '.state == "done" and (.detail | test("^Freed 308 MB on homelab, but it.s still [0-9]+% full\\. The space is in /[^ ]+ \\("))'
  cu_env
  EXTRA="PATH=$JPATH $OTX STUB_DF_USE=91 STUB_DF_AVAIL=3600000" run_helper free-space --job "$FJ"
  jqt "  nothing at all: almost nothing" "$STATE/job.json" '.state == "done" and (.detail | startswith("Freed almost nothing on homelab, and it'"'"'s still 91% full."))'
  cu_env
  EXTRA="PATH=$JPATH $OTX $CUX STUB_JOURNAL_FAIL=1" run_helper free-space --job "$FJ"
  jqt "a part failing (the journal): the rest go on, it's named" "$STATE/job.json" '.state == "done" and (.notes.clean | endswith("journal didn'"'"'t finish"))'
  for c in "dpkg not clean before|STUB_DPKG_AUDIT=1|check|dpkg says a package on homelab didn't finish installing before, so nothing was cleaned up. Run this there, then try again:|sudo dpkg --configure -a"; do
    IFS='|' read -r what x step words fix <<EOF
$c
EOF
    cu_env
    EXTRA="PATH=$JPATH $OTX $CUX $x" run_helper free-space --job "$FJ"
    jqt "nothing cleaned up, $what: failed at $step, in its words" "$STATE/job.json" '.state == "failed" and .step == $s and .detail == $w and (.fix // "") == $f' --arg s "$step" --arg w "$words" --arg f "$fix"
    check "  (no apt-get clean)" sh -c "! grep -q '^clean' '$T/log/apt-get.argv' 2>/dev/null"
  done
  cu_env
  jq -n --argjson now "$(date +%s)" '{cu: ($now - 600)}' > "$STATE/acts.json"
  EXTRA="PATH=$JPATH $OTX $CUX" run_helper free-space --job "$FJ"
  jqt "cleaned up 10 minutes ago: at most once an hour" "$STATE/job.json" '.state == "failed" and (.detail | startswith("homelab'"'"'s disk was cleaned up from pingaling less than an hour ago, and it runs at most once an hour. Nothing was changed; try again in "))'
  cu_env
  INPUT=$TYPED EXTRA="$CUX" run_helper free-space
  check "by hand: says what goes and what stays, asks first (y)" sh -c "test $RC = 0 && grep -q 'Free up space on homelab? apt.s download cache, old kernels and libraries nothing uses, the journal past 200 MB. Your own files, volumes and containers stay.' '$T/out'"
  cu_env
  EXTRA="$CUX" run_helper free-space --to 1.0.0
  check "free-space: bad arguments, usage" sh -c "test $RC = 2 && grep -q '^usage: sudo pingaling-helper free-space' '$T/err'"

  section "One-tap (1.3.9): Restart a container, only a stopped or unhealthy one"
  CTRS=$ROOTTMP/ctrs-onetap.tsv
  printf 'a1b2c3d4e5f6\tphotos\texited\t1\tfalse\t0\tno\t\nb1b2c3d4e5f6\tweb\trunning\t0\tfalse\t0\tunless-stopped\tunhealthy\nc1b2c3d4e5f6\tdb\trunning\t0\tfalse\t0\tunless-stopped\thealthy\nd1b2c3d4e5f6\tbackup-job\texited\t0\tfalse\t0\tno\t\n' > "$CTRS"
  ct_env() { ot_env; act_seed "$KJ" container "${1:-photos}"; }
  CTX="STUB_DOCKER_CTRS=$CTRS PINGALING_HELPER_CT_WAIT=1 PINGALING_HELPER_CT_HEALTH_WAIT=2 PINGALING_HELPER_CT_POLL=0.2"
  ct_env
  EXTRA="PATH=$JPATH $OTX $CTX" run_helper restart-container photos --job "$KJ"
  check "docker restart, that container only" sh -c "test $RC = 0 && grep -qx 'restart -- photos' '$T/log/docker.argv' && test \$(grep -c '^restart' '$T/log/docker.argv') = 1"
  check "  each step: started, checked, restarting, watching, done" test "$(jobposts)" = "running:start running:check running:restart running:verify done:verify"
  jqt "  done, in its words, each step's note" "$STATE/job.json" '.state == "done" and .detail == "photos restarted on homelab and stayed up for 1 second." and .notes.check == "Stopped with exit code 1" and .notes.verify == "Up 1 second · no restarts"'
  check "  (docker on this server's own socket only)" test ! -e "$T/log/docker.env"
  ct_env web
  EXTRA="PATH=$JPATH $OTX $CTX STUB_CTR_AFTER_HEALTH=slow" run_helper restart-container web --job "$KJ"
  jqt "an unhealthy one with a health check: waited for it to pass, done" "$STATE/job.json" '.state == "done" and .detail == "web restarted on homelab, stayed up for 1 second and is healthy." and .notes.check == "Unhealthy now" and .notes.verify == "Up 1 second · healthy"'
  for c in "stopping again|STUB_CTR_AFTER=exited STUB_CTR_AFTER_X=1|photos stopped again on homelab, 1 s after the restart (exit code 1). Its logs say why:" \
           "restarting over and over|STUB_CTR_LOOP=1|photos keeps restarting on homelab (1 restart in 1 s). Its logs say why:" \
           "its health check failing|STUB_CTR_AFTER_HEALTH=unhealthy|photos is running on homelab, but its health check says unhealthy. Its logs say why:" \
           "its health check never passing|STUB_CTR_AFTER_HEALTH=starting|photos is running on homelab, but its health check still hadn't passed after 3 seconds. Its logs say why:"; do
    IFS='|' read -r what x words <<EOF
$c
EOF
    ct_env
    EXTRA="PATH=$JPATH $OTX $CTX $x" run_helper restart-container photos --job "$KJ"
    jqt "not staying up, $what: said, with its own logs as the fix" "$STATE/job.json" '.state == "failed" and .step == "verify" and .detail == $w and .fix == "sudo docker logs --tail 50 photos"' --arg w "$words"
  done
  ct_env
  EXTRA="PATH=$JPATH $OTX $CTX STUB_CTR_RESTART_FAIL=1" run_helper restart-container photos --job "$KJ"
  jqt "docker refusing the restart: said, in its words" "$STATE/job.json" '.state == "failed" and .step == "restart" and (.detail | startswith("docker couldn'"'"'t restart photos on homelab (Error response from daemon:")) and .fix == "sudo docker logs --tail 50 photos"'
  for n in db backup-job; do
    ct_env "$n"
    EXTRA="PATH=$JPATH $OTX $CTX" run_helper restart-container "$n" --job "$KJ"
    jqt "$n (running, or stopped on purpose): not in the list, never restarted" "$STATE/job.json" '.step == "check" and (.detail | test("^\($n) (is running on homelab again|isn.t in homelab.s list of stopped or unhealthy containers now), so it wasn.t restarted\\.$"))' --arg n "$n"
    check "  (no docker restart)" sh -c "! grep -q '^restart' '$T/log/docker.argv'"
  done
  ct_env
  EXTRA="PATH=$JPATH $OTX $CTX STUB_DOCKER_ERR=$FIX/docker/err-denied.txt" run_helper restart-container photos --job "$KJ"
  jqt "docker not answering: nothing restarted, said" "$STATE/job.json" '.state == "failed" and .step == "check" and .detail == "Docker didn'"'"'t answer on homelab, so nothing was restarted. Its status says why:" and .fix == "sudo systemctl status docker"'
  ct_env
  jq -n --argjson now "$(date +%s)" '{ct: [{n: "photos", at: ($now - 600)}, {n: "photos", at: ($now - 500)}, {n: "photos", at: ($now - 400)}]}' > "$STATE/acts.json"
  EXTRA="PATH=$JPATH $OTX $CTX" run_helper restart-container photos --job "$KJ"
  jqt "restarted 3 times in the hour already: not again" "$STATE/job.json" '.state == "failed" and .detail == "photos was restarted from pingaling 3 times this hour, so it wasn'"'"'t restarted again. Its last log lines say why it keeps stopping:"'
  ct_env
  INPUT=$TYPED EXTRA="$CTX" run_helper restart-container photos
  check "by hand: asks first (y), then restarts it" sh -c "test $RC = 0 && grep -q 'Restart the container photos on homelab?' '$T/out' && grep -qx 'restart -- photos' '$T/log/docker.argv'"
  for args in "" "../etc" "-q" "photos --to 1.0.0"; do
    ct_env
    # shellcheck disable=SC2086
    EXTRA="$CTX" run_helper restart-container $args
    check "restart-container: bad arguments, usage: '$args'" sh -c "test $RC = 2 && grep -q '^usage: ' '$T/err' && ! grep -q '^restart' '$T/log/docker.argv' 2>/dev/null"
  done

  section "server checks (1.3.9): SSH's passwords, root login, a brute-force guard"
  ot_env
  rm -f "$STATE/chk.json"
  EXTRA="PATH=$JPATH $OTX STUB_SSHD_PORT=22 STUB_SSHD_PW=yes STUB_SSHD_ROOT=yes" run_helper report
  jqt "report: passwords on, root yes, no guard running" "$(lastpost)" '.health.ssh == {pw: true, root: "yes", guard: false}'
  for c in "keys only, root by key (without-password), fail2ban|STUB_SSHD_PW=no STUB_SSHD_ROOT=without-password STUB_GUARD=fail2ban|{\"pw\":false,\"root\":\"keys\",\"guard\":\"fail2ban\"}" \
           "prohibit-password, sshguard|STUB_SSHD_PW=no STUB_SSHD_ROOT=prohibit-password STUB_GUARD=sshguard|{\"pw\":false,\"root\":\"keys\",\"guard\":\"sshguard\"}" \
           "root no, crowdsec with a bouncer running|STUB_SSHD_PW=no STUB_SSHD_ROOT=no STUB_GUARD=crowdsec STUB_BOUNCER=crowdsec-firewall-bouncer.service|{\"pw\":false,\"root\":\"no\",\"guard\":\"crowdsec\"}" \
           "crowdsec with no bouncer (it only watches): no guard|STUB_SSHD_PW=yes STUB_GUARD=crowdsec|{\"pw\":true,\"root\":\"keys\",\"guard\":false}" \
           "fail2ban without its sshd jail: no guard|STUB_SSHD_PW=yes STUB_F2B=never|{\"pw\":true,\"root\":\"keys\",\"guard\":false}" \
           "passwords off, but keyboard-interactive with PAM asks for one: on|STUB_SSHD_PW=no STUB_SSHD_KBD=yes STUB_SSHD_PAM=yes|{\"pw\":true,\"root\":\"keys\",\"guard\":false}" \
           "keyboard-interactive without PAM: off|STUB_SSHD_PW=no STUB_SSHD_KBD=yes STUB_SSHD_PAM=no|{\"pw\":false,\"root\":\"keys\",\"guard\":false}" \
           "forced-commands-only|STUB_SSHD_PW=yes STUB_SSHD_ROOT=forced-commands-only|{\"pw\":true,\"root\":\"commands\",\"guard\":false}"; do
    IFS='|' read -r what x want <<EOF
$c
EOF
    ot_env
    rm -f "$STATE/chk.json"
    EXTRA="PATH=$STUBS/f2b:$JPATH $OTX STUB_SSHD_PORT=22 $x" run_helper report
    jqt "  $what" "$(lastpost)" '.health.ssh == ($w | fromjson)' --arg w "$want"
  done
  ot_env
  rm -f "$STATE/chk.json"
  rm -rf "$SYSD/run/systemd"
  EXTRA="PATH=$JPATH $OTX STUB_SSHD_PORT=22 STUB_SSHD_PW=yes" run_helper report
  jqt "  no systemd to ask: no guard said at all" "$(lastpost)" '.health.ssh | has("guard") | not'
  ot_env
  rm -f "$STATE/chk.json"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  sshd says nothing: no ssh" "$(lastpost)" '.health | has("ssh") | not'

  section "server checks (1.3.9): disk health, from each disk's own SMART data"
  SM=$ROOTTMP/smart
  mkdir -p "$SM/good" "$SM/watch" "$SM/failing" "$SM/nvme" "$SM/virtual"
  ata() { printf '{"smart_status":{"passed":%s},"ata_smart_attributes":{"table":[{"id":1,"raw":{"value":0}},{"id":5,"raw":{"value":%s}},{"id":197,"raw":{"value":%s}}]}}' "$1" "$2" "$3"; }
  printf '/dev/sda -d sat # /dev/sda [SAT], ATA device\n/dev/sdb -d sat # /dev/sdb [SAT], ATA device\n' | tee "$SM/good/scan.txt" "$SM/watch/scan.txt" "$SM/failing/scan.txt" > /dev/null
  ata true 0 0 > "$SM/good/sda.json"; ata true 0 0 > "$SM/good/sdb.json"
  ata true 8 0 > "$SM/watch/sda.json"; ata true 0 2 > "$SM/watch/sdb.json"; printf '64' > "$SM/watch/sda.rc"
  ata false 0 0 > "$SM/failing/sda.json"; ata true 0 0 > "$SM/failing/sdb.json"; printf '8' > "$SM/failing/sda.rc"
  printf '/dev/nvme0 -d nvme # /dev/nvme0, NVMe device\n' > "$SM/nvme/scan.txt"
  printf '{"smart_status":{"passed":true},"nvme_smart_health_information_log":{"critical_warning":0,"percentage_used":93}}' > "$SM/nvme/nvme0.json"
  printf '/dev/sda -d scsi # /dev/sda, SCSI device\n' > "$SM/virtual/scan.txt"
  printf '{"device":{"name":"/dev/sda"},"smartctl":{"exit_status":4}}' > "$SM/virtual/sda.json"
  SMP="$STUBS/smart:$JPATH"
  for c in "two passing SATA disks|good|{\"disks\":[{\"n\":\"sda\",\"ok\":true,\"re\":0,\"pend\":0},{\"n\":\"sdb\",\"ok\":true,\"re\":0,\"pend\":0}]}" \
           "reallocated and pending sectors (smartctl's own exit bits set)|watch|{\"disks\":[{\"n\":\"sda\",\"ok\":true,\"re\":8,\"pend\":0},{\"n\":\"sdb\",\"ok\":true,\"re\":0,\"pend\":2}]}" \
           "one failing its own check|failing|{\"disks\":[{\"n\":\"sda\",\"ok\":false,\"re\":0,\"pend\":0},{\"n\":\"sdb\",\"ok\":true,\"re\":0,\"pend\":0}]}" \
           "an NVMe disk, 93% worn|nvme|{\"disks\":[{\"n\":\"nvme0\",\"ok\":true,\"crit\":0,\"used\":93}]}"; do
    IFS='|' read -r what dir want <<EOF
$c
EOF
    ot_env
    EXTRA="PATH=$SMP $OTX STUB_SMART=$SM/$dir" run_helper report
    jqt "report: $what" "$(lastpost)" '.health.smart == ($w | fromjson)' --arg w "$want"
  done
  check "  (each disk asked with its own type, as JSON, never waking one that sleeps: -n standby,0)" grep -qx -- '-n standby,0 -H -A -j -d nvme /dev/nvme0' "$T/log/smartctl.argv"
  mkdir -p "$SM/asleep" "$SM/slow"
  cp "$SM/good/scan.txt" "$SM/good/sda.json" "$SM/good/sdb.json" "$SM/asleep/"; : > "$SM/asleep/sda.standby"
  cp "$SM/good/scan.txt" "$SM/good/sda.json" "$SM/good/sdb.json" "$SM/slow/"; printf '3' > "$SM/slow/sda.sleep"
  ot_env
  printf '{"at":0,"smart":{"disks":[{"n":"sda","ok":true,"re":3,"pend":0}]}}' > "$STATE/chk.json"
  EXTRA="PATH=$SMP $OTX STUB_SMART=$SM/asleep" run_helper report
  jqt "a disk spun down: not woken, its last reading kept" "$(lastpost)" '.health.smart == {disks: [{n: "sda", ok: true, re: 3, pend: 0}, {n: "sdb", ok: true, re: 0, pend: 0}]}'
  ot_env
  printf '{"at":0,"smart":{"disks":[{"n":"sdb","ok":true,"re":1,"pend":0}]}}' > "$STATE/chk.json"
  EXTRA="PATH=$SMP $OTX STUB_SMART=$SM/slow PINGALING_HELPER_SMART_S=1" run_helper report
  check "SMART's time capped in all (here 1 s): a slow disk cut off, the rest not asked" sh -c "! grep -q -- '/dev/sdb\$' '$T/log/smartctl.argv'"
  jqt "  the one not reached keeps its last reading; the one cut off, with none, says nothing" "$(lastpost)" '.health.smart == {disks: [{n: "sdb", ok: true, re: 1, pend: 0}]}'
  ot_env
  EXTRA="PATH=$SMP $OTX STUB_SMART=$SM/virtual" run_helper report
  jqt "  a virtual disk with no SMART data (most VPSs): no smart at all" "$(lastpost)" '.health | has("smart") | not'
  ot_env
  mkdir -p "$SYSD/sys/block/sda/device"; printf 'ATA     \n' > "$SYSD/sys/block/sda/device/vendor"; printf 'Samsung SSD 870\n' > "$SYSD/sys/block/sda/device/model"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  no smartctl, a real disk: none (so the row says how to install it)" "$(lastpost)" '.health.smart == {none: true}'
  ot_env
  mkdir -p "$SYSD/sys/block/sda/device" "$SYSD/sys/block/vda"; printf 'QEMU    \n' > "$SYSD/sys/block/sda/device/vendor"; printf 'QEMU HARDDISK\n' > "$SYSD/sys/block/sda/device/model"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  no smartctl, only virtual disks (QEMU, virtio): nothing" "$(lastpost)" '.health | has("smart") | not'

  section "server checks: open ports, the clock, programs stopped for memory"
  SSF=$ROOTTMP/ss.txt
  printf '%s\n' 'tcp LISTEN 0 4096 0.0.0.0:22 0.0.0.0:*' 'tcp LISTEN 0 4096 [::]:22 [::]:*' 'tcp LISTEN 0 511 *:443 *:*' \
    'tcp LISTEN 0 4096 127.0.0.1:8080 0.0.0.0:*' 'tcp LISTEN 0 4096 127.0.0.53%lo:53 0.0.0.0:*' 'udp UNCONN 0 0 127.0.0.53%lo:53 0.0.0.0:*' \
    'tcp LISTEN 0 4096 100.64.0.1:9090 0.0.0.0:*' 'tcp LISTEN 0 4096 [fd7a:115c:a1e0::1]:9090 [::]:*' 'tcp LISTEN 0 4096 192.168.1.10:5432 0.0.0.0:*' \
    'tcp LISTEN 0 4096 0.0.0.0:6379 0.0.0.0:*' 'udp UNCONN 0 0 0.0.0.0:41641 0.0.0.0:*' 'udp UNCONN 0 0 0.0.0.0%eth0:3478 0.0.0.0:*' \
    'udp UNCONN 0 0 [fe80::1%eth0]:546 [::]:*' 'tcp LISTEN 0 4096 203.0.113.10:8443 0.0.0.0:*' 'tcp LISTEN 0 4096 [::ffff:127.0.0.1]:631 [::]:*' \
    'tcp LISTEN 0 4096 0.0.0.0:5432 0.0.0.0:* users:(("docker-proxy",pid=999,fd=4))' 'tcp LISTEN 0 4096 [::]:5432 [::]:* users:(("docker-proxy",pid=1000,fd=4))' \
    'udp UNCONN 0 0 0.0.0.0:45678 0.0.0.0:* users:(("avahi-daemon",pid=88,fd=14))' 'tcp LISTEN 0 4096 0.0.0.0:45000 0.0.0.0:* users:(("app",pid=7,fd=3))' > "$SSF"
  ot_env
  EXTRA="PATH=$JPATH $OTX STUB_SS=$SSF STUB_NTP=yes STUB_NTP_SYNC=yes" run_helper report
  jqt "ports: what listens on a public address or every one (0.0.0.0, ::, *), deduped, a database first, then by port; d on one Docker publishes" "$(lastpost)" \
    '.health.ports == {pub: [{p: 5432, t: "tcp", d: 1}, {p: 6379, t: "tcp"}, {p: 22, t: "tcp"}, {p: 443, t: "tcp"}, {p: 3478, t: "udp"}, {p: 8443, t: "tcp"}, {p: 41641, t: "udp"}, {p: 45000, t: "tcp"}, {p: 45678, t: "udp"}]}'
  check "  never loopback, the tailnet, link-local or the local network (one read of ss -tulnpH)" sh -c "test \$(wc -l < '$T/log/ss.argv') = 1 && grep -qx -- '-tulnpH' '$T/log/ss.argv'"
  jqt "clock: synced, set to sync" "$(lastpost)" '.health.clock == {sync: true, ntp: true}'
  ot_env
  mkdir -p "$SYSD/proc/sys/net/ipv4"; printf '32768\t60999\n' > "$SYSD/proc/sys/net/ipv4/ip_local_port_range"
  EXTRA="PATH=$JPATH $OTX STUB_SS=$SSF" run_helper report
  jqt "  UDP in the kernel's short-lived range (ip_local_port_range) left out, so it never flips the row; TCP there stays" "$(lastpost)" \
    '(.health.ports.pub | map("\(.p)/\(.t)")) == ["5432/tcp", "6379/tcp", "22/tcp", "443/tcp", "3478/udp", "8443/tcp", "45000/tcp"]'
  ot_env
  printf 'tcp LISTEN 0 4096 127.0.0.1:8080 0.0.0.0:*\n' > "$T/ss-local.txt"
  EXTRA="PATH=$JPATH $OTX STUB_SS=$T/ss-local.txt STUB_NTP=no STUB_NTP_SYNC=no" run_helper report
  jqt "  nothing public: pub empty; the clock not syncing: said" "$(lastpost)" '.health.ports == {pub: []} and .health.clock == {sync: false, ntp: false}'
  ot_env
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  no ss answer, no timedatectl: neither said" "$(lastpost)" '.health | (has("ports") or has("clock")) | not'
  ot_env
  printf '{"at":%s}' "$(date +%s)" > "$STATE/chk.json"
  EXTRA="PATH=$JPATH $OTX STUB_SS=$SSF STUB_NTP=yes" run_helper report
  check "  read once an hour with the other checks (not again within the hour)" test ! -e "$T/log/ss.argv"
  # Programs the kernel stopped for memory: one read of /proc/vmstat every report.
  ot_env
  printf 'nr_free_pages 1000\noom_kill 0\n' > "$SYSD/proc/vmstat"
  printf '[1] Out of memory: Killed process 4242 (postgres) total-vm:1234kB, anon-rss:999kB\n' > "$T/kmsg"
  OOX="PINGALING_HELPER_NO_DMESG=1 STUB_KMSG=$T/kmsg"
  EXTRA="PATH=$JPATH $OTX $OOX" run_helper report
  jqt "memory: none stopped today, no oom" "$(lastpost)" '.health | has("oom") | not'
  check "  (the kernel's log not read while the count holds)" sh -c "! grep -q '^-k' '$T/log/journalctl.argv' 2>/dev/null"
  printf 'nr_free_pages 1000\noom_kill 2\n' > "$SYSD/proc/vmstat"
  EXTRA="PATH=$JPATH $OTX $OOX" run_helper report
  jqt "  2 since the first report today: today 2, the last one's name from the kernel's log" "$(lastpost)" '.health.oom == {today: 2, last: "postgres"}'
  cp "$STATE/oom.json" "$T/oom.before"
  EXTRA="PATH=$JPATH $OTX $OOX" run_helper report
  jqt "  the next report: the same" "$(lastpost)" '.health.oom == {today: 2, last: "postgres"}'
  check "  oom.json not written again while nothing changes" cmp -s "$STATE/oom.json" "$T/oom.before"
  jq -c '.day = "2000-01-01"' "$STATE/oom.json" > "$T/oom.x" && cp "$T/oom.x" "$STATE/oom.json"
  EXTRA="PATH=$JPATH $OTX $OOX" run_helper report
  jqt "  a new day: counted from its first report, so none today" "$(lastpost)" '.health | has("oom") | not'
  printf 'cpu  1 2 3 4\nbtime %s\nprocesses 99\n' "$(( $(date +%s) - 5 ))" > "$SYSD/proc/stat"
  EXTRA="PATH=$JPATH $OTX $OOX" run_helper report
  jqt "  a reboot today: counted from 0 (the kernel's count started at the boot)" "$(lastpost)" '.health.oom == {today: 2, last: "postgres"}'
  ot_env
  printf 'oom_kill 3\n' > "$SYSD/proc/vmstat"
  printf '[1] Out of memory: Killed process 4242 (postgres) total-vm:1234kB\n' > "$T/kmsg"
  OOX="PINGALING_HELPER_NO_DMESG=1 STUB_KMSG=$T/kmsg"
  EXTRA="PATH=$JPATH $OTX $OOX" run_helper report
  jqt "  a new install on a server up for 12 days: the kills before it aren't today's" "$(lastpost)" '.health | has("oom") | not'
  printf 'oom_kill 4\n' > "$SYSD/proc/vmstat"
  printf '[1] Out of memory: Killed process 77 (bad name; rm -rf /) total-vm:1kB\n' > "$T/kmsg"
  EXTRA="PATH=$JPATH $OTX $OOX" run_helper report
  jqt "  one more since: today 1; a name that isn't a plain program name: only the count" "$(lastpost)" '.health.oom == {today: 1}'
  printf 'oom_kill 5\n' > "$SYSD/proc/vmstat"
  printf '[2] Memory cgroup out of memory: Killed process 91 (postgres) total-vm:1kB, anon-rss:1kB\n' > "$T/kmsg"
  EXTRA="PATH=$JPATH $OTX $OOX" run_helper report
  jqt "  a container's or service's own limit (Memory cgroup out of memory): cg, so the row can say so" "$(lastpost)" '.health.oom == {today: 2, last: "postgres", cg: true}'
  printf '{"day":"x","boot":"y","base":"$(reboot)","n":"1e9"}' > "$STATE/oom.json"
  EXTRA="PATH=$JPATH $OTX $OOX" run_helper report
  check "  oom.json with junk in it: the report still goes" test "$RC" = 0

  section "One-tap: Turn on the brute-force guard (fail2ban's SSH jail)"
  GJ=9a9a9a9a9a9a9a01
  # An Ubuntu-like server by default: rsyslog's auth.log there for fail2ban to read.
  gd_env() { ot_env "$@"; act_seed "$GJ" guard -; GDB=$T/f2bbin; GDX="STUB_SSHD_PORT=22 STUB_SSHD_PW=yes STUB_F2B_LINK=$GDB"; mkdir -p "$SYSD/var/log"; : > "$SYSD/var/log/auth.log"; }
  gd_drop() { printf '# pingaling (Turn on the brute-force guard): SSH, never this server or the tailnet.\n[sshd]\nenabled = true\n%bignoreself = true\nignoreip = %s' "$1" "$2"; }
  GDI='install -y -q --no-remove -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold -o DPkg::Lock::Timeout=300 fail2ban'
  GDF=etc/fail2ban/jail.d/pingaling-sshd.local
  gd_env
  printf '{"at":%s}' "$(date +%s)" > "$STATE/chk.json"
  EXTRA="PATH=$GDB:$JPATH $OTX $GDX" run_helper guard-on --job "$GJ"
  check "not installed: the lists refreshed, fail2ban installed (nothing removed)" sh -c "test $RC = 0 && grep -qx 'update -q' '$T/log/apt-get.argv' && grep -qx -- '$GDI' '$T/log/apt-get.argv'"
  check "  its sshd jail on in a drop-in of its own: never this server, the tailnet or what the owner set (%(known/ignoreip)s), 0644" sh -c "
    test \"\$(cat '$SYSD/$GDF')\" = '$(gd_drop '' '%(known/ignoreip)s 127.0.0.1/8 ::1 100.64.0.0/10 fd7a:115c:a1e0::/48')' && test $(mode "$SYSD/$GDF" 2>/dev/null || echo 0) = 644"
  check "  fail2ban's own check (fail2ban-client -t) ran on it before the restart" sh -c "grep -qx -- '-t' '$T/log/fail2ban-client.argv' && grep -q 'known/ignoreip' '$T/log/f2b.tested'"
  check "  fail2ban enabled and restarted, then its jail asked for" sh -c "grep -qx 'enable fail2ban' '$T/log/systemctl.argv' && grep -qx 'restart fail2ban' '$T/log/systemctl.argv' && grep -qx 'status sshd' '$T/log/fail2ban-client.argv'"
  check "  each step: started, checked, installing, the check, done" test "$(jobposts)" = "running:start running:check running:install running:verify done:verify"
  jqt "  done, in its words, each step's note" "$STATE/job.json" '.state == "done" and .detail == "The brute-force guard is on for homelab: fail2ban turns away addresses that keep failing to sign in over SSH, never its own or the tailnet'"'"'s." and .notes.check == "fail2ban not installed yet · SSH takes passwords" and .notes.install == "fail2ban 1.0.2 · SSH guard on" and .notes.verify == "The SSH guard is up · never homelab'"'"'s own or the tailnet'"'"'s"'
  jqt "  the server checks read again at once (chk.json)" "$STATE/chk.json" '.at == 0'
  EXTRA="PATH=$GDB:$JPATH $OTX $GDX" run_helper report
  jqt "  and the next report says SSH is guarded" "$(lastpost)" '.health.ssh.guard == "fail2ban"'
  gd_env
  EXTRA="PATH=$STUBS/f2b:$JPATH $OTX $GDX" run_helper guard-on --job "$GJ"
  check "installed, its jail off: nothing installed, the jail switched on" sh -c "test $RC = 0 && ! grep -q '^install' '$T/log/apt-get.argv' 2>/dev/null && test -s '$SYSD/$GDF'"
  jqt "  its notes" "$STATE/job.json" '.state == "done" and .notes.check == "fail2ban installed, its SSH guard off · SSH takes passwords"'
  gd_env
  EXTRA="PATH=$STUBS/f2b:$JPATH $OTX STUB_SSHD_PORT=22 STUB_SSHD_PW=no" run_helper guard-on --job "$GJ"
  jqt "SSH takes keys only: not needed, nothing changed" "$STATE/job.json" '.state == "done" and .step == "check" and .detail == "SSH on homelab takes keys only, so the guard isn'"'"'t needed. Nothing was changed."'
  check "  (nothing installed or written)" sh -c "! grep -q '^install' '$T/log/apt-get.argv' 2>/dev/null && test ! -e '$SYSD/$GDF'"
  gd_env
  EXTRA="PATH=$STUBS/f2b:$JPATH $OTX $GDX STUB_F2B=on" run_helper guard-on --job "$GJ"
  jqt "already on: done at its check, nothing changed" "$STATE/job.json" '.state == "done" and .step == "check" and .detail == "The brute-force guard is already on for homelab: fail2ban guards SSH."'
  check "  (nothing written)" test ! -e "$SYSD/$GDF"
  gd_env
  EXTRA="PATH=$STUBS/f2b:$JPATH $OTX $GDX STUB_F2B=never PINGALING_HELPER_GD_WAIT=1" run_helper guard-on --job "$GJ"
  jqt "its jail never coming up: its settings taken out again, said, with the command to look" "$STATE/job.json" '.state == "failed" and .step == "verify" and .detail == "fail2ban'"'"'s SSH guard didn'"'"'t come up on homelab, so the helper took its settings out again. Its status says why:" and .fix == "sudo systemctl status fail2ban"'
  check "  (the drop-in gone)" test ! -e "$SYSD/$GDF"
  gd_env
  EXTRA="PATH=$STUBS/f2b:$JPATH $OTX $GDX STUB_F2B=never STUB_F2B_ACTIVE=1 PINGALING_HELPER_GD_WAIT=1" run_helper guard-on --job "$GJ"
  jqt "  fail2ban running before: restarted as it was" "$STATE/job.json" '.detail == "fail2ban'"'"'s SSH guard didn'"'"'t come up on homelab, so the helper took its settings out again and fail2ban runs as before. Its status says why:"'
  check "  (restarted twice: with the guard, then without)" sh -c "test \$(grep -c '^restart fail2ban\$' '$T/log/systemctl.argv') = 2 && test ! -e '$SYSD/$GDF'"
  gd_env
  EXTRA="PATH=$STUBS/f2b:$JPATH $OTX $GDX STUB_F2B_T=fail STUB_F2B_ACTIVE=1" run_helper guard-on --job "$GJ"
  jqt "fail2ban's own check failing: the drop-in out, fail2ban never restarted into it, said" "$STATE/job.json" '.state == "failed" and .step == "install" and .detail == "fail2ban'"'"'s own check (fail2ban-client -t) didn'"'"'t pass with the guard on homelab, so the helper took its settings out again, and fail2ban runs as before. Its status says more:" and .fix == "sudo systemctl status fail2ban"'
  check "  (no drop-in, no enable; one restart, back to how it was)" sh -c "test ! -e '$SYSD/$GDF' && ! grep -q '^enable fail2ban' '$T/log/systemctl.argv' && test \$(grep -c '^restart fail2ban\$' '$T/log/systemctl.argv') = 1"
  gd_env
  mkdir -p "$SYSD/etc/fail2ban/jail.d"
  printf '[DEFAULT]\nbantime = 1h\nignoreip = 192.0.2.7, 198.51.100.0/24\n  example.net\n[sshd]\n# ignoreip = 10.0.0.1\nignoreip = 203.0.113.9\n[nginx-http-auth]\nignoreip = 203.0.113.250\n' > "$SYSD/etc/fail2ban/jail.local"
  EXTRA="PATH=$STUBS/f2b:$JPATH $OTX $GDX STUB_F2B_T=noknown" run_helper guard-on --job "$GJ"
  check "%(known/...)s not resolving (an older fail2ban, nothing set before): the owner's own addresses written out, then done" sh -c "test $RC = 0 &&
    test \"\$(cat '$SYSD/$GDF')\" = '$(gd_drop '' '192.0.2.7 198.51.100.0/24 example.net 203.0.113.9 127.0.0.1/8 ::1 100.64.0.0/10 fd7a:115c:a1e0::/48')'"
  # A server that logs to the journal only (Debian 12): fail2ban reads it, with python3-systemd.
  gd_env
  rm -f "$SYSD/var/log/auth.log"
  EXTRA="PATH=$GDB:$JPATH $OTX $GDX" run_helper guard-on --job "$GJ"
  check "no auth.log or secure: fail2ban and python3-systemd installed, backend = systemd" sh -c "test $RC = 0 && grep -qx -- '$GDI python3-systemd' '$T/log/apt-get.argv' &&
    test \"\$(cat '$SYSD/$GDF')\" = '$(gd_drop 'backend = systemd\n' '%(known/ignoreip)s 127.0.0.1/8 ::1 100.64.0.0/10 fd7a:115c:a1e0::/48')'"
  jqt "  its note says so" "$STATE/job.json" '.state == "done" and .notes.install == "fail2ban 1.0.2 · SSH guard on · reads the journal"'
  gd_env
  rm -f "$SYSD/var/log/auth.log"
  EXTRA="PATH=$STUBS/f2b:$JPATH $OTX $GDX" run_helper guard-on --job "$GJ"
  check "  fail2ban there already, no python3-systemd: that alone installed" sh -c "test $RC = 0 && grep -q -- 'DPkg::Lock::Timeout=300 python3-systemd\$' '$T/log/apt-get.argv' && ! grep -q ' fail2ban' '$T/log/apt-get.argv'"
  gd_env
  rm -f "$SYSD/var/log/auth.log"
  EXTRA="PATH=$STUBS/f2b:$JPATH $OTX $GDX STUB_PYSD=1" run_helper guard-on --job "$GJ"
  check "  both there: nothing installed" sh -c "test $RC = 0 && ! grep -q '^install' '$T/log/apt-get.argv' 2>/dev/null"
  gd_env wireguard
  EXTRA="PATH=$STUBS/f2b:$JPATH $OTX $GDX" run_helper guard-on --job "$GJ"
  jqt "a WireGuard server: refused (its peers' addresses aren't the tailnet's)" "$STATE/job.json" '.state == "failed" and .step == "start" and .detail == "homelab is a WireGuard server, where the helper can'"'"'t tell your peers'"'"' addresses from the ones to turn away, so the guard isn'"'"'t turned on from pingaling. Nothing was changed."'
  check "  (nothing written)" test ! -e "$SYSD/$GDF"
  for c in "fail2ban not installing|STUB_F2B_APT_FAIL=1|install|fail2ban didn't install on homelab (E: Unable to locate package fail2ban). Nothing was changed.|" \
           "the lists not refreshing|STUB_APT_UPDATE_FAIL=1|install|apt couldn't refresh its package lists on homelab (E: Failed to fetch http://deb.example/dists/noble…), so nothing was changed. Try again in a few minutes.|" \
           "dpkg not clean before|STUB_DPKG_AUDIT=1|check|dpkg says a package on homelab didn't finish installing before, so nothing was changed. Run this there, then try again:|sudo dpkg --configure -a" \
           "no room|STUB_DF_AVAIL=50000|check|There isn't room on homelab for fail2ban: it needs 100 MB free on /. Nothing was changed. Free up space there first:|sudo pingaling-helper free-space"; do
    IFS='|' read -r what x step words fix <<EOF
$c
EOF
    gd_env
    EXTRA="PATH=$GDB:$JPATH $OTX $GDX $x" run_helper guard-on --job "$GJ"
    jqt "the guard not turned on, $what: failed at $step, in its words" "$STATE/job.json" '.state == "failed" and .step == $s and .detail == $w and (.fix // "") == $f' --arg s "$step" --arg w "$words" --arg f "$fix"
    check "  (no drop-in written)" test ! -e "$SYSD/$GDF"
  done
  gd_env
  INPUT=$TYPED EXTRA="PATH=$GDB:$TPATH $GDX" run_helper guard-on
  check "by hand: asks first (y), then turns it on" sh -c "test $RC = 0 && grep -q 'Turn on the brute-force guard on homelab? fail2ban turns away addresses that keep failing to sign in over SSH, never its own or the tailnet.s.' '$T/out' && test -s '$SYSD/$GDF'"
  for args in "--to 1.0.0" "--job nope" "--job $GJ --yes" "now"; do
    gd_env
    # shellcheck disable=SC2086
    EXTRA="PATH=$GDB:$TPATH $GDX" run_helper guard-on $args
    check "guard-on: bad arguments, usage: '$args'" sh -c "test $RC = 2 && grep -q '^usage: ' '$T/err' && test ! -e '$SYSD/$GDF'"
  done

  section "One-tap: Back up now (the nightly backup, run at once, in its own folder)"
  BJ=b0b0b0b0b0b0b001
  bk_env() { ot_env; act_seed "$BJ" backup -; }
  bk_env
  # 15 nightly ones (one more than the 14 kept) and 4 old Back up now ones, from days ago.
  mkdir -p "$T/backups/nightly" "$T/backups/now"
  for d in 01 02 03 04 05 06 07 08 09 10 11 12 13 14 15; do : > "$T/backups/nightly/headscale-202611${d}T033000Z.tar.gz"; done
  for d in 01 02 03 04; do : > "$T/backups/now/headscale-202610${d}T120000Z.tar.gz"; done
  printf '{"at":1,"ok":true,"bytes":9,"nodes":6}' > "$STATE/backup.json"
  EXTRA="PATH=$JPATH $OTX" run_helper backup --job "$BJ"
  BKA=$(ls -d "$T/backups/now"/headscale-2026*.tar.gz 2>/dev/null | sort | tail -n 1)
  check "into its own folder (now/), 0600; the newest 3 kept there" sh -c "test $RC = 0 && test \$(ls '$T/backups/now' | grep -Ec '^headscale-[0-9]{8}T[0-9]{6}Z\\.tar\\.gz\$') = 3 && test '$(mode "${BKA:-/nonexistent}" 2>/dev/null)' = 600 &&
    test -s '${BKA:-/nonexistent}' && test ! -e '$T/backups/now/headscale-20261002T120000Z.tar.gz'"
  check "  nightly/'s 15 never touched" test "$(ls "$T/backups/nightly" | wc -l | tr -d ' ')" = 15
  check "  each step: started, backing up, the check, done" test "$(jobposts)" = "running:start running:backup running:verify done:verify"
  jqt "  done, in its words, each step's note" "$STATE/job.json" '.state == "done" and (.detail | test("^Backed up homelab just now: [0-9]+ KB, 6 devices\\. It.s kept on homelab with the last 3 from pingaling, never sent anywhere\\.$")) and (.notes.backup | test("^[0-9]+ KB · 6 devices$")) and .notes.verify == "Kept with the last 3 from pingaling"'
  check "  backup.json, the nightly backup's own note, as it was" test "$(cat "$STATE/backup.json")" = '{"at":1,"ok":true,"bytes":9,"nodes":6}'
  jqt "  acts.json: when, and that it went through, for the 10 minutes' limit" "$STATE/acts.json" '(.bk.at | type) == "number" and .bk.ok == true'
  check "  headscale never stopped" sh -c "! grep -qE 'stop|restart' '$T/log/systemctl.argv' 2>/dev/null"
  for c in "a minute ago, done|{\"bk\":{\"at\":NOW,\"ok\":true}}|homelab was backed up from pingaling less than 10 minutes ago, so nothing was changed. Try again in 9 min." \
           "a minute ago, didn't finish|{\"bk\":{\"at\":NOW,\"ok\":false}}|A backup from pingaling started on homelab less than 10 minutes ago, so nothing was changed. Try again in 9 min." \
           "a minute ago, by an older helper (a bare time)|{\"bk\":NOW}|A backup from pingaling started on homelab less than 10 minutes ago, so nothing was changed. Try again in 9 min."; do
    IFS='|' read -r what acts words <<EOF
$c
EOF
    bk_env
    printf '%s' "$acts" | sed "s/NOW/$(( $(date +%s) - 60 ))/" > "$STATE/acts.json"
    EXTRA="PATH=$JPATH $OTX" run_helper backup --job "$BJ"
    jqt "one from pingaling $what: not again yet, in true words" "$STATE/job.json" '.state == "failed" and .step == "start" and .detail == $w' --arg w "$words"
    check "  (no archive)" test ! -d "$T/backups/now"
  done
  bk_env
  printf '{"at":1,"ok":true,"bytes":9,"nodes":6}' > "$STATE/backup.json"
  EXTRA="PATH=$JPATH $OTX STUB_SQLITE_BACKUP=fail" run_helper backup --job "$BJ"
  jqt "sqlite3 failing: said, in the nightly backup's own words, with the command to run" "$STATE/job.json" '.state == "failed" and .step == "backup" and .detail == "The backup on homelab didn'"'"'t finish: sqlite3 couldn'"'"'t copy the database (Error: database is locked). Run it there to see why:" and .fix == "sudo pingaling-helper backup"'
  check "  backup.json untouched, so no \"nightly backup failed\" (a19)" test "$(cat "$STATE/backup.json")" = '{"at":1,"ok":true,"bytes":9,"nodes":6}'
  jqt "  acts.json: it didn't finish" "$STATE/acts.json" '.bk.ok == false'
  # 1.3.17 review: a key reached through a link (its container's doing) is left out, and its words say so.
  ot_env docker headscale; act_seed "$BJ" backup -
  mkdir -p "$T/hsconf" "$T/hsdata"
  printf 'database:\n  type: sqlite\n  sqlite:\n    path: /var/lib/headscale/db.sqlite\n' > "$T/hsconf/config.yaml"
  printf 'SQLite format 3 (a made-up database)\n' > "$T/hsdata/db.sqlite"
  printf 'SECRET-of-this-server\n' > "$T/secret"; ln -s "$T/secret" "$T/hsdata/noise_private.key"
  EXTRA="PATH=$JPATH $OTX STUB_MOUNT_SRC=$T/hsconf STUB_DATA_SRC=$T/hsdata" run_helper backup --job "$BJ"
  jqt "Docker, the noise key a link: done, its words say it was left out" "$STATE/job.json" \
    '.state == "done" and (.detail | endswith("never sent anywhere. Left out: noise_private.key.")) and .notes.verify == "Kept with the last 3 from pingaling · left out: noise_private.key (reached through a link, and not readable inside its container)"'
  BKA=$(ls "$T/backups/now"/headscale-*.tar.gz 2>/dev/null | head -n 1)
  check "  (never copied)" sh -c "test -s '${BKA:-/nonexistent}' && ! tar -xzOf '${BKA:-/nonexistent}' 2>/dev/null | grep -q SECRET"
  bk_env
  printf 'server_url: https://hs.example.net\ndatabase:\n  type: postgres\n' > "$SYSD/etc/headscale/config.yaml"
  EXTRA="PATH=$JPATH $OTX" run_helper backup --job "$BJ"
  jqt "headscale on Postgres: said, nothing copied" "$STATE/job.json" '.state == "failed" and .detail == "headscale uses PostgreSQL here, so pingaling doesn'"'"'t back it up and nothing was changed. Back it up with your own tools."'
  check "  (no backup.json written)" test ! -e "$STATE/backup.json"
  for args in "--job nope" "--job" "--job $BJ --yes" "now"; do
    bk_env
    # shellcheck disable=SC2086
    run_helper backup $args
    check "backup: bad arguments, usage: '$args'" sh -c "test $RC = 2 && grep -q '^usage: ' '$T/err' && test ! -d '$T/backups/nightly' && test ! -d '$T/backups/now'"
  done

  section "Explain the log (1.3.11): a failed One-tap carries its own last lines, scrubbed on the server"
  LOGF=$ROOTTMP/journal-media-sync.txt
  {
    for i in $(seq 1 24); do printf 'media-sync[812]: retry %s of 24\n' "$i"; done
    printf '\033[0;31mError:\033[0m connect ECONNREFUSED 203.0.113.5:5432 (from 192.168.1.20, [2001:db8:1:2::5]:443)\n'
    printf 'login for alex@example.com failed; password=hunter2 token: tskey-auth-EXAMPLE-NotARealKey0123456789\n'
    printf 'fetching https://admin:s3cret@registry.example.com/v2/ with key 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08\n'
    printf 'nas-garage is unreachable; media-sync.service and user@1000.service keep their names\n'
    printf '%0250d\n' 0 | tr 0 x
    printf 'media-sync.service: Main process exited, code=exited, status=1/FAILURE\n'
  } > "$LOGF"
  # failpost: the last word to the watcher that says the job failed, from this run's posts.
  failpost() { cat "$T/log"/post.*.json 2>/dev/null | jq -cs 'map(select((.job | type) == "object" and .job.state == "failed")) | .[-1] // {}'; }
  rs_env
  EXTRA="PATH=$JPATH $OTX $RSX STUB_RS_AFTER=failed STUB_JOURNAL_U=$LOGF" run_helper restart media-sync.service --job "$RJ"
  jqt "a service failing again: job.json's log is its journal, the newest last" "$STATE/job.json" '.state == "failed" and .step == "verify" and (.log | type) == "array" and .log[-1] == "media-sync.service: Main process exited, code=exited, status=1/FAILURE"'
  check "  (journalctl asked for that unit only, its messages only)" grep -qx -- '-u media-sync.service -n 40 --no-pager -o cat' "$T/log/journalctl.argv"
  jqt "  20 lines at most, 200 characters each (a longer one cut with …), 1,500 bytes in all" "$STATE/job.json" '(.log | length) <= 20 and all(.log[]; length <= 200) and (.log | tojson | utf8bytelength) <= 1500 and any(.log[]; endswith("…") and length == 200)'
  jqt "  scrubbed: no address, email, password, token, URL user or key; escape codes gone" "$STATE/job.json" '(.log | join("\n")) as $l | ($l | test("203\\.0\\.113|192\\.168|2001:db8|alex@|hunter2|tskey|s3cret|admin:|9f86d0|\u001b") | not)
    and ($l | contains("Error: connect ECONNREFUSED <ip>:5432 (from <ip>, [<ip>]:443)")) and ($l | contains("login for <email> failed; password=<secret> token: <secret>"))
    and ($l | contains("fetching https://<secret>@registry.example.com/v2/ with key <secret>"))'
  jqt "  device and unit names stay" "$STATE/job.json" 'any(.log[]; . == "nas-garage is unreachable; media-sync.service and user@1000.service keep their names")'
  printf '%s' "$(failpost)" > "$T/failpost.json"
  jqt "  the watcher told at once, with the same lines" "$T/failpost.json" '.job.log == $j[0].log' --slurpfile j "$STATE/job.json"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  and the report carries them with the job (for a day, as its other words)" "$(lastpost)" '.job.state == "failed" and .job.log == $j[0].log' --slurpfile j "$STATE/job.json"
  rs_env
  EXTRA="PATH=$JPATH $OTX $RSX STUB_JOURNAL_U=$LOGF" run_helper restart media-sync.service --job "$RJ"
  jqt "a job that worked: no log" "$STATE/job.json" '.state == "done" and .log == null'
  rs_env
  EXTRA="PATH=$JPATH $OTX $RSX STUB_FAILED=nginx.service STUB_JOURNAL_U=$LOGF" run_helper restart media-sync.service --job "$RJ"
  jqt "refused before anything changed (not in the failed list): no log, its words say it all" "$STATE/job.json" '.state == "failed" and .step == "check" and .log == null'
  rs_env
  jq -n --argjson now "$(date +%s)" '{rs: [{u: "media-sync.service", at: ($now - 600)}, {u: "media-sync.service", at: ($now - 500)}, {u: "media-sync.service", at: ($now - 400)}]}' > "$STATE/acts.json"
  EXTRA="PATH=$JPATH $OTX $RSX STUB_JOURNAL_U=$LOGF" run_helper restart media-sync.service --job "$RJ"
  jqt "restarted 3 times this hour: refused, with its journal (why it keeps failing)" "$STATE/job.json" '.state == "failed" and .step == "check" and (.log | length) > 0'
  rs_env
  EXTRA="PATH=$JPATH $OTX $RSX STUB_RS_AFTER=failed" run_helper restart media-sync.service --job "$RJ"
  jqt "nothing in its journal: no log at all" "$STATE/job.json" '.state == "failed" and .log == null'
  rs_env
  INPUT=$TYPED EXTRA="$RSX STUB_RS_AFTER=failed STUB_JOURNAL_U=$LOGF" run_helper restart media-sync.service
  check "by hand: no journal read for a log (the terminal shows the words)" sh -c "test $RC = 1 && ! grep -q -- '^-u ' '$T/log/journalctl.argv' 2>/dev/null"
  CLOGS=$ROOTTMP/ctr-logs.txt
  printf 'photos  | Starting server on 0.0.0.0:2342\nphotos  | FATAL: could not open database at postgres://photos:pw123@10.0.0.5/photos\n' > "$CLOGS"
  ct_env
  EXTRA="PATH=$JPATH $OTX $CTX STUB_CTR_AFTER=exited STUB_CTR_AFTER_X=1 STUB_CTR_LOGS=$CLOGS" run_helper restart-container photos --job "$KJ"
  jqt "a container stopping again: its own last lines" "$STATE/job.json" '.state == "failed" and .log == ["photos | Starting server on <ip>:2342", "photos | FATAL: could not open database at postgres://<secret>@<ip>/photos"]'
  check "  (docker logs, that container only)" grep -qx -- 'logs --tail 40 -- photos' "$T/log/docker.argv"
  ct_env
  EXTRA="PATH=$JPATH $OTX $CTX STUB_CTR_RESTART_FAIL=1 STUB_CTR_LOGS=$CLOGS" run_helper restart-container photos --job "$KJ"
  jqt "docker refusing the restart: its own error" "$STATE/job.json" '.state == "failed" and .step == "restart" and (.log[-1] | startswith("Error response from daemon: Cannot restart container photos"))'
  px_env caddy
  EXTRA="PATH=$PXP $OTX $CDX STUB_CD_VALIDATE_FAIL=1" run_helper update caddy --to 2.11.0 --job "$CJ"
  jqt "Caddy's config failing its own check: caddy validate's words" "$STATE/job.json" '.state == "failed" and .step == "check" and .log == ["Error: adapting config using caddyfile: /etc/caddy/Caddyfile:4: unrecognized directive: reverse_prox"]'
  CDJ=$ROOTTMP/journal-caddy.txt
  printf 'caddy[401]: Error: loading initial config: loading new config: http app module: start: listening on :443: listen tcp :443: bind: address already in use\n' > "$CDJ"
  px_env caddy
  EXTRA="PATH=$PXP $OTX $CDX STUB_PX_BAD=2.11.0 STUB_JOURNAL_U=$CDJ STUB_JOURNAL_UNIT=caddy PINGALING_HELPER_PX_WAIT=1" run_helper update caddy --to 2.11.0 --job "$CJ"
  jqt "Caddy not healthy after the update: its journal as it failed, kept through the put-back" "$STATE/job.json" '.state == "failed" and .step == "putback" and .log == [$l]' --arg l "$(cat "$CDJ")"
  px_env caddy
  EXTRA="PATH=$PXP $OTX $CDX STUB_PX_APT_FAIL=1" run_helper update caddy --to 2.11.0 --job "$CJ"
  jqt "apt failing: apt's own last lines, its progress chatter left out" "$STATE/job.json" '.state == "failed" and .step == "install" and any(.log[]; startswith("E: Sub-process /usr/bin/dpkg returned an error")) and all(.log[]; test("^(Reading|Building|Get:|Hit:)") | not)'
  bk_env
  EXTRA="PATH=$JPATH $OTX STUB_SQLITE_BACKUP=fail" run_helper backup --job "$BJ"
  jqt "Back up now failing: the backup's own errors" "$STATE/job.json" '.state == "failed" and .step == "backup" and any(.log[]; test("database is locked"))'

  section "the job's words fit the app's 200 characters (1.3.4 review): a 40-character server name, the longest names"
  LONGHOST=a-very-long-server-name-for-the-test-box
  U58=a-very-long-service-name-at-the-limit-of-the-ask-1.service
  C53=a-very-long-container-name-at-the-limit-of-the-ask01
  # w200 <what>: the job's words and every note within the app's limits.
  w200() { jqt "  $1: $(jq -r '.detail // "" | length' "$STATE/job.json" 2>/dev/null) characters" "$STATE/job.json" '(.detail | length) <= 200 and ([(.notes // {})[] | length] | all(. <= 160))'; }
  long() { sed -i.bak "s/^NAME=.*/NAME='$LONGHOST'/" "$ETC/config"; }
  px_env caddy; long
  EXTRA="PATH=$PXP $OTX $CDX STUB_PX_APT_INTERRUPT=1 STUB_DPKG_CONFIGURE_FAIL=1 PINGALING_HELPER_PX_WAIT=1" run_helper update caddy --to 2.11.0 --job "$CJ"; w200 "Caddy: the put-back stopped partway"
  px_env caddy; long
  EXTRA="PATH=$PXP $OTX $CDX STUB_PX_DOWN_AFTER=1 PINGALING_HELPER_PX_WAIT=1" run_helper update caddy --to 2.11.0 --job "$CJ"; w200 "Caddy: the put-back didn't fix it"
  px_env caddy; long
  EXTRA="PATH=$PXP $OTX $CDX STUB_PUB_BAD=2.11.0 PINGALING_HELPER_PX_WAIT=1" run_helper update caddy --to 2.11.0 --job "$CJ"; w200 "Caddy: put back by itself"
  px_env caddy; long
  EXTRA="PATH=$PXP $OTX $CDX STUB_PX_APT_FAIL=1" run_helper update caddy --to 2.11.0 --job "$CJ"; w200 "Caddy: didn't install, nothing changed"
  px_env caddy; long
  EXTRA="PATH=$PXP $OTX $CDX STUB_APT_UPDATE_FAIL=1" run_helper update caddy --to 2.11.0 --job "$CJ"; w200 "Caddy: its repository unreadable"
  px_env caddy 3.0.0; long
  EXTRA="PATH=$PXP $OTX $CDX" run_helper update caddy --to 3.0.0 --job "$CJ"; w200 "Caddy: a new major version"
  px_env nginx; long
  EXTRA="PATH=$PXP $OTX $NGX STUB_PX_APT_INTERRUPT=1 STUB_DPKG_CONFIGURE_FAIL=1 PINGALING_HELPER_PX_WAIT=1" run_helper update nginx --to 1.28.0 --job "$NJ"; w200 "nginx: the put-back stopped partway"
  rs_env; long
  act_seed "$RJ" restart "$U58"
  jq -n --argjson now "$(date +%s)" --arg u "$U58" '{rs: [{u: $u, at: ($now - 600)}, {u: $u, at: ($now - 500)}, {u: $u, at: ($now - 400)}]}' > "$STATE/acts.json"
  EXTRA="PATH=$JPATH $OTX $RSX STUB_FAILED=$U58" run_helper restart "$U58" --job "$RJ"; w200 "restart: the hour's limit, a 58-character service"
  rs_env; long
  act_seed "$RJ" restart "$U58"
  EXTRA="PATH=$JPATH $OTX $RSX STUB_FAILED=$U58 STUB_RS_RESTART_FAIL=1" run_helper restart "$U58" --job "$RJ"; w200 "restart: refused, a 58-character service"
  rs_env; long
  act_seed "$RJ" restart "$U58"
  EXTRA="PATH=$JPATH $OTX $RSX STUB_FAILED=$U58 STUB_RS_RESTART_FAIL=slow STUB_RS_AFTER=activating" run_helper restart "$U58" --job "$RJ"; w200 "restart: still starting, a 58-character service"
  rs_env; long
  act_seed "$RJ" restart "$U58"
  EXTRA="PATH=$JPATH $OTX $RSX STUB_FAILED=$U58 STUB_RS_LOOP=1" run_helper restart "$U58" --job "$RJ"; w200 "restart: restarting over and over"
  printf 'a1b2c3d4e5f6\t%s\texited\t137\tfalse\t0\tno\t\n' "$C53" > "$T/ctrs-long.tsv"
  ct_env "$C53"; long
  jq -n --argjson now "$(date +%s)" --arg n "$C53" '{ct: [{n: $n, at: ($now - 600)}, {n: $n, at: ($now - 500)}, {n: $n, at: ($now - 400)}]}' > "$STATE/acts.json"
  EXTRA="PATH=$JPATH $OTX $CTX STUB_DOCKER_CTRS=$T/ctrs-long.tsv" run_helper restart-container "$C53" --job "$KJ"; w200 "container: the hour's limit, a 53-character name"
  printf 'a1b2c3d4e5f6\t%s\texited\t137\tfalse\t0\tno\t\n' "$C53" > "$T/ctrs-long.tsv"
  ct_env "$C53"; long
  EXTRA="PATH=$JPATH $OTX $CTX STUB_DOCKER_CTRS=$T/ctrs-long.tsv STUB_CTR_AFTER=exited STUB_CTR_AFTER_X=137" run_helper restart-container "$C53" --job "$KJ"; w200 "container: stopped again, a 53-character name"
  printf 'a1b2c3d4e5f6\t%s\texited\t137\tfalse\t0\tno\t\n' "$C53" > "$T/ctrs-long.tsv"
  ct_env "$C53"; long
  EXTRA="PATH=$JPATH $OTX $CTX STUB_DOCKER_CTRS=$T/ctrs-long.tsv STUB_CTR_RESTART_FAIL=1" run_helper restart-container "$C53" --job "$KJ"; w200 "container: docker refusing"
  cu_env; long
  EXTRA="PATH=$JPATH $OTX STUB_DF_USE=100 STUB_DF_AVAIL=3600000 STUB_FREE_APT=1047552" run_helper free-space --job "$FJ"; w200 "cleanup: freed only, with where the space is"
  cu_env; long
  EXTRA="PATH=$JPATH $OTX $CUX STUB_AUTOREMOVE_INTERRUPT=1" run_helper free-space --job "$FJ"; w200 "cleanup: dpkg left unfinished"
  cu_env; long
  EXTRA="PATH=$JPATH $OTX $CUX STUB_AUTOREMOVE=linux-image-6.8.0-49-generic,linux-modules-extra-6.8.0-49-generic,linux-headers-6.8.0-49-generic,network-manager-config-connectivity-ubuntu STUB_JOURNAL_FAIL=1" run_helper free-space --job "$FJ"; w200 "cleanup: autoremove left alone, a part failing"
  au_env; long
  printf 'APT::Periodic::Unattended-Upgrade "0";\n' > "$SYSD/etc/apt/apt.conf.d/99-a-long-local-settings-file-name"
  EXTRA="PATH=$JPATH $OTX $AUX" run_helper auto-updates --job "$AJ"; w200 "automatic updates: a later file switching them off"
  au_env; long
  printf 'ID=raspbian\n' > "$SYSD/etc/os-release"
  EXTRA="PATH=$JPATH $OTX $AUX" run_helper auto-updates --job "$AJ"; w200 "automatic updates: Raspbian"
  au_env; long
  printf 'ID=debian\n' > "$SYSD/etc/os-release"
  EXTRA="PATH=$JPATH $OTX $AUX" run_helper auto-updates --job "$AJ"; w200 "automatic updates: on, Debian"
  gd_env; long
  EXTRA="PATH=$GDB:$JPATH $OTX $GDX" run_helper guard-on --job "$GJ"; w200 "the guard: on"
  gd_env; long
  EXTRA="PATH=$STUBS/f2b:$JPATH $OTX $GDX STUB_F2B=never PINGALING_HELPER_GD_WAIT=1" run_helper guard-on --job "$GJ"; w200 "the guard: never up"
  gd_env; long
  EXTRA="PATH=$GDB:$JPATH $OTX $GDX STUB_F2B_APT_FAIL=1" run_helper guard-on --job "$GJ"; w200 "the guard: didn't install"
  bk_env; long
  EXTRA="PATH=$JPATH $OTX" run_helper backup --job "$BJ"; w200 "Back up now: done"
  bk_env; long
  jq -n --argjson now "$(date +%s)" '{bk: ($now - 60)}' > "$STATE/acts.json"
  EXTRA="PATH=$JPATH $OTX" run_helper backup --job "$BJ"; w200 "Back up now: the 10 minutes' limit"
  bk_env; long
  EXTRA="PATH=$JPATH $OTX STUB_DF_AVAIL=1000" run_helper backup --job "$BJ"; w200 "Back up now: no room"

  section "One-tap (1.3.17): Roll back the access rules (last night's copy put back)"
  RJ=c0c0c0c0c0c0c001
  # rl_env [file|database]: today's rules R2, last night's copy R1, a rollback ask taken for that copy.
  rl_env() {
    ot_env
    pol_conf "${1:-file}"
    if [ "${1:-file}" = file ]; then printf '%s\n' "$R2" > "$(POLF)"; else printf '%s\n' "$R2" > "$T/poldb"; fi
    mkdir -p "$T/backups/nightly"
    printf '%s\n' "$R1" > "$T/backups/nightly/rules-20261204T033000Z.hujson"
    act_seed "$RJ" rules "$D1"
  }
  # The environment for these runs, in this test's own folder.
  rlx() { printf 'PATH=%s %s STUB_POL_DB=%s/poldb' "$JPATH" "$OTX" "$T"; }
  rl_env
  EXTRA="$(rlx)" run_helper rules --job "$RJ"
  check "file mode: each step, then done" test "$(jobposts)" = "running:start running:check running:backup running:rules running:verify done:verify"
  check "  last night's copy is the file now, written in place; headscale restarted once" sh -c "test \"\$(cat '$(POLF)')\" = '$R1' && test \$(grep -c '^restart headscale\$' '$T/log/systemctl.argv') = 1"
  check "  (checked first by this headscale)" grep -qF 'group:admins' "$T/log/pol.checked"
  RREC=$(ls -d "$T/backups"/rules-2026* 2>/dev/null | head -n 1)
  check "  today's kept first, as they were, in a 0700 folder of their own" sh -c "test '$(mode "${RREC:-/nonexistent}" 2>/dev/null)' = 700 &&
    test \"\$(cat '${RREC:-/nonexistent}/policy.file')\" = '$R2' && jq -e '.mode == \"file\" and .d == \"$D2\" and .to == \"$D1\" and .path == \"/etc/headscale/acl.hujson\"' '${RREC:-/nonexistent}/how.json'"
  jqt "  done, in its words" "$STATE/job.json" '.state == "done" and (.detail | test("^The access rules on homelab are back to the nightly copy from before the change \\(.+\\), and headscale answers with all [0-9]+ devices\\. Today.s are kept on homelab\\.$")) and .notes.backup == "Today'"'"'s rules kept on homelab" and .notes.rules == "Put back · headscale restarted"'
  jqt "  acts.json: when, for the 10 minutes' rest" "$STATE/acts.json" '(.rl.at | type) == "number" and .rl.ok == true'
  EXTRA="$(rlx)" run_helper report
  jqt "  the next report: the rules are last night's, by pingaling (no change alert), and its rest" "$(lastpost)" \
    '.health.pol.d == $d and .health.pol.by == "pingaling" and .health.pol.bk.d == $d and .onetap.rl == true and .onetap.acts.rl.ok == true' --arg d "$D1"
  act_seed "$RJ" rules "$D1"
  EXTRA="$(rlx)" run_helper rules --job "$RJ"
  jqt "  again within 10 minutes: not again yet, nothing changed" "$STATE/job.json" '.state == "failed" and .step == "start" and .detail == "The access rules on homelab were rolled back from pingaling less than 10 minutes ago, so nothing was changed. Try again in 10 min."'
  rl_env
  printf '%s\n' "$RBAD" > "$T/backups/nightly/rules-20261204T033000Z.hujson"
  act_seed "$RJ" rules "$DBAD"
  EXTRA="$(rlx)" run_helper rules --job "$RJ"
  jqt "a copy this headscale turns away: refused at the check, nothing changed" "$STATE/job.json" \
    '.state == "failed" and .step == "check" and .detail == "headscale on homelab doesn'"'"'t accept the nightly copy of the access rules, so nothing was changed: parsing policy: hujson: line 2, column 5: invalid character '"'"'B'"'"' looking for beginning of value"'
  check "  (today's untouched, no restart, nothing kept)" sh -c "test \"\$(cat '$(POLF)')\" = '$R2' && ! grep -q '^restart headscale' '$T/log/systemctl.argv' 2>/dev/null && ! ls '$T/backups' | grep -q '^rules-'"
  rl_env
  printf '%s\n' "$R3" > "$T/backups/nightly/rules-20261204T033000Z.hujson"
  act_seed "$RJ" rules "$D3"
  EXTRA="$(rlx) STUB_POL_DOWN_ON=BADBOOT STUB_POL_WATCH=$(POLF)" run_helper rules --job "$RJ"
  jqt "headscale doesn't come back well on the copy: today's put back, and it answers again" "$STATE/job.json" \
    '.state == "failed" and .step == "verify" and .detail == "headscale on homelab didn'"'"'t come back well on the nightly copy of its access rules (/health answered 503), so today'"'"'s were put back, and it answers again."'
  check "  (today's file back, byte for byte; restarted twice)" sh -c "test \"\$(cat '$(POLF)')\" = '$R2' && test \$(grep -c '^restart headscale\$' '$T/log/systemctl.argv') = 2"
  rl_env
  act_seed "$RJ" rules 0123456789abcdef
  EXTRA="$(rlx)" run_helper rules --job "$RJ"
  jqt "a copy other than the one pingaling showed (a newer backup ran): refused" "$STATE/job.json" '.state == "failed" and .step == "start" and (.detail | startswith("The nightly copy on homelab isn'"'"'t the one pingaling showed"))'
  rl_env
  printf '%s\n' "$R2" > "$T/backups/nightly/rules-20261204T033000Z.hujson"
  act_seed "$RJ" rules "$D2"
  EXTRA="$(rlx)" run_helper rules --job "$RJ"
  jqt "already the same as last night's: refused" "$STATE/job.json" '.state == "failed" and .detail == "The access rules on homelab are already the same as the nightly copy from before the change, so nothing was changed."'
  rl_env
  rm -f "$T/backups/nightly"/rules-*
  EXTRA="$(rlx)" run_helper rules --job "$RJ"
  jqt "no nightly copy yet: refused" "$STATE/job.json" '.state == "failed" and .detail == "There'"'"'s no copy of the access rules from a nightly backup on homelab yet, so nothing was changed."'
  rl_env database
  EXTRA="$(rlx)" run_helper rules --job "$RJ"
  check "database mode: each step, then done" test "$(jobposts)" = "running:start running:check running:backup running:rules running:verify done:verify"
  check "  put back with policy set (headscale checks them itself); never restarted" sh -c "grep -qx 'policy set -f /dev/stdin' '$T/log/headscale.argv' && test \"\$(cat '$T/log/pol.db')\" = '$R1' &&
    ! grep -q '^restart headscale' '$T/log/systemctl.argv' 2>/dev/null"
  jqt "  (its step says so)" "$STATE/job.json" '.state == "done" and .notes.rules == "Put back with headscale'"'"'s policy set"'
  RREC=$(ls -d "$T/backups"/rules-2026* 2>/dev/null | head -n 1)
  check "  today's kept first, as policy get said them" sh -c "test \"\$(cat '${RREC:-/nonexistent}/policy.hujson')\" = '$R2' && test ! -e '${RREC:-/nonexistent}/policy.file'"
  rl_env database
  printf '%s\n' "$RBAD" > "$T/backups/nightly/rules-20261204T033000Z.hujson"
  act_seed "$RJ" rules "$DBAD"
  EXTRA="$(rlx) STUB_POL_CHECK=unknown" run_helper rules --job "$RJ"
  jqt "  headscale's policy set turns the copy away: the rules stay as they were" "$STATE/job.json" \
    '.state == "failed" and .step == "rules" and (.detail | startswith("headscale on homelab turned the nightly copy away, so the rules stayed as they were: setting ACL policy:"))'
  check "  (nothing stored)" test ! -e "$T/log/pol.db"
  rl_env
  INPUT=$TYPED EXTRA="$(rlx)" run_helper rules --rollback
  check "by hand (rules --rollback, a typed y): done, in the same words" sh -c "test $RC = 0 && grep -q '^The access rules on homelab are back to the nightly copy from before the change' '$T/out' && test \"\$(cat '$(POLF)')\" = '$R1'"
  # 1.3.17 review. rl_denv: headscale in a container, its config folder mounted from $T/hsconf (today's R2 there),
  # last night's copy R1, a file of this server's own in $T/secret.
  rl_denv() {
    ot_env docker headscale
    mkdir -p "$T/hsconf" "$T/hsdata" "$T/backups/nightly"
    printf 'server_url: https://hs.example.net\nlisten_addr: 127.0.0.1:8080\ndatabase:\n  type: sqlite\n  sqlite:\n    path: /var/lib/headscale/db.sqlite\npolicy:\n  mode: file\n  path: /etc/headscale/acl.hujson\n' > "$T/hsconf/config.yaml"
    printf '%s\n' "$R2" > "$T/hsconf/acl.hujson"
    printf 'SECRET-of-this-server\n' > "$T/secret"
    printf '%s\n' "$R1" > "$T/backups/nightly/rules-20261204T033000Z.hujson"
    act_seed "$RJ" rules "$D1"
  }
  rldx() { printf '%s STUB_MOUNT_SRC=%s STUB_DATA_SRC=%s' "$(rlx)" "$T/hsconf" "$T/hsdata"; }
  ino() { ls -i "$1" | awk '{ print $1 }'; }
  rl_denv
  I0=$(ino "$T/hsconf/acl.hujson")
  EXTRA="$(rldx)" run_helper rules --job "$RJ"
  check "Docker: done; last night's copy written in place (the same file, as a one-file mount needs), never through a link" sh -c "
    jq -e '.state == \"done\"' '$STATE/job.json' && test \"\$(cat '$T/hsconf/acl.hujson')\" = '$R1' && test \"$I0\" = \"\$(ls -i '$T/hsconf/acl.hujson' | awk '{ print \$1 }')\" &&
    grep -q '^of=./acl.hujson oflag=nofollow conv=nocreat,fsync bs=65536\$' '$T/log/dd.argv' && test \$(grep -c '^restart ' '$T/log/docker.argv') = 1"
  rl_denv
  rm -f "$T/hsconf/acl.hujson"; ln -s "$T/secret" "$T/hsconf/acl.hujson"
  mkdir -p "$T/ctr/etc/headscale"; printf '%s\n' "$R2" > "$T/ctr/etc/headscale/acl.hujson"
  EXTRA="$(rldx) STUB_CTR_ROOT=$T/ctr" run_helper rules --job "$RJ"
  jqt "  the rules file a link: refused, never written through it" "$STATE/job.json" '.state == "failed" and .step == "start" and .detail == "headscale'"'"'s access rules file on homelab is reached through a link, so the helper won'"'"'t write it. Nothing was changed."'
  check "  (what it points to untouched, no restart)" sh -c "test \"\$(cat '$T/secret')\" = SECRET-of-this-server && ! grep -q '^restart ' '$T/log/docker.argv' 2>/dev/null"
  rl_denv
  mkdir -p "$T/ctr/etc/headscale"; printf '%s\n' "$R2" > "$T/ctr/etc/headscale/acl.hujson"
  cp "$T/hsconf/config.yaml" "$T/ctr/etc/headscale/config.yaml"  # busybox's dd: headscale's config read inside the container
  EXTRA="$(rldx) STUB_CTR_ROOT=$T/ctr STUB_DD=busybox" run_helper rules --job "$RJ"
  jqt "  a dd without nofollow (busybox's): refused" "$STATE/job.json" '.state == "failed" and .step == "start" and .detail == "dd on homelab can'"'"'t open a file without following a link (busybox'"'"'s can'"'"'t), so the helper won'"'"'t write headscale'"'"'s access rules file. Nothing was changed."'
  check "  (untouched)" sh -c "test \"\$(cat '$T/hsconf/acl.hujson')\" = '$R2' && ! grep -q '^restart ' '$T/log/docker.argv' 2>/dev/null"
  rl_denv
  EXTRA="$(rldx) STUB_POL_SWAP=$T/hsconf/acl.hujson|$T/secret" run_helper rules --job "$RJ"
  jqt "  swapped for a link just before the write: turned down by the write itself, nothing written" "$STATE/job.json" '.state == "failed" and .step == "rules" and .detail == "headscale'"'"'s access rules file on homelab changed as it was about to be written, so it wasn'"'"'t written. Nothing was changed. Look again in Upkeep."'
  check "  (what the link points to untouched, no restart)" sh -c "test -L '$T/hsconf/acl.hujson' && test \"\$(cat '$T/secret')\" = SECRET-of-this-server && ! grep -q '^restart ' '$T/log/docker.argv' 2>/dev/null"
  rl_denv
  LIST=fail EXTRA="$(rldx) STUB_POL_CHECK=restarting STUB_HSVER=fail" run_helper rules --job "$RJ"
  jqt "headscale's container restarting, its version unknown: the check can't say (never a refusal), and /health alone says it came back" "$STATE/job.json" \
    '.state == "done" and (.detail | test("^The access rules on homelab are back to the nightly copy from before the change \\(.+\\), and headscale answers\\. Today.s are kept on homelab\\.$"))'
  check "  (last night's in place)" test "$(cat "$T/hsconf/acl.hujson")" = "$R1"
  rl_env
  EXTRA="$(rlx) STUB_SIGNAL_ON_RESTART=TERM" run_helper rules --job "$RJ"
  jqt "stopped partway (a kill as headscale restarts): today's put back, said" "$STATE/job.json" '.state == "failed" and .step == "rules" and .detail == "Rolling back the access rules on homelab stopped partway, so today'"'"'s were put back."'
  check "  (today's file back; headscale restarted onto them)" sh -c "test \"\$(cat '$(POLF)')\" = '$R2' && test \$(grep -c '^restart headscale\$' '$T/log/systemctl.argv') = 2"
  rl_env database
  EXTRA="$(rlx) STUB_SIGNAL_ON_SET=TERM" run_helper rules --job "$RJ"
  jqt "  database mode (a kill as policy set takes them): the same" "$STATE/job.json" '.state == "failed" and .detail == "Rolling back the access rules on homelab stopped partway, so today'"'"'s were put back."'
  check "  (today's in the database again)" test "$(cat "$T/log/pol.db")" = "$R2"
  rl_env database
  EXTRA="$(rlx) STUB_POL_SET=late" run_helper rules --job "$RJ"
  jqt "database mode, policy set out of time after it took them: read back, so done" "$STATE/job.json" '.state == "done"'
  rl_env database
  EXTRA="$(rlx) STUB_POL_SET=hang" run_helper rules --job "$RJ"
  jqt "  policy set out of time, headscale not answering after: says it can't tell, never \"stayed as they were\"" "$STATE/job.json" \
    '.state == "failed" and .step == "rules" and .detail == "headscale on homelab didn'"'"'t say in time whether it took the nightly copy, and headscale'"'"'s rules now couldn'"'"'t be read (today'"'"'s are kept on homelab)." and .fix == "sudo pingaling-helper rules"'
  rl_env database
  printf '%s\n' "$R3" > "$T/backups/nightly/rules-20261204T033000Z.hujson"
  act_seed "$RJ" rules "$D3"
  EXTRA="$(rlx) STUB_POL_SET=once STUB_POL_DOWN_ON=BADBOOT" run_helper rules --job "$RJ"
  jqt "  headscale not well on the copy, and today's turned away on the way back: said so, never \"put back\"" "$STATE/job.json" \
    '.state == "failed" and .step == "verify" and .detail == "headscale on homelab didn'"'"'t come back well on the nightly copy of its access rules (/health answered 503), and today'"'"'s couldn'"'"'t be put back (they'"'"'re kept on homelab)." and .fix == "sudo pingaling-helper rules"'
  run_helper rules
  check "  (rules, by hand, names where today's were kept)" grep -q "^The rules the last Roll back replaced: $T/backups/rules-[0-9]\{8\}T[0-9]\{6\}Z\$" "$T/out"
  rl_env
  EXTRA="$(rlx) STUB_DD_WRITE_FAIL=1" run_helper rules --job "$RJ"
  jqt "file mode, the write fails: never restarted, today's file put back, said" "$STATE/job.json" \
    '.state == "failed" and .step == "rules" and .detail == "The nightly copy of the access rules couldn'"'"'t be written on homelab, so headscale wasn'"'"'t restarted, and today'"'"'s were put back as they were."'
  check "  (today's file, no restart)" sh -c "test \"\$(cat '$(POLF)')\" = '$R2' && ! grep -q '^restart headscale' '$T/log/systemctl.argv' 2>/dev/null"
  rl_env
  EXTRA="$(rlx) STUB_DD_WRITE_FAIL=partial" run_helper rules --job "$RJ"
  check "  written partway: the same, today's whole again" sh -c "jq -e '.state == \"failed\" and .step == \"rules\"' '$STATE/job.json' && test \"\$(cat '$(POLF)')\" = '$R2' && ! grep -q '^restart headscale' '$T/log/systemctl.argv' 2>/dev/null"
  rl_env
  EXTRA="$(rlx)" run_helper rules --rollback --job "$RJ"
  check "rules --rollback --job: refused (a job comes only through rules --job, with job.json's checks and the lock)" sh -c "test $RC = 2 &&
    grep -qx 'usage: sudo pingaling-helper rules --rollback \\[--yes\\]' '$T/err' && test \"\$(cat '$(POLF)')\" = '$R2' && jq -e '.state == \"running\" and .step == \"start\"' '$STATE/job.json'"
  # The signed ask: kind rules, to the copy's digest; started apart from the report.
  rl_env
  rm -f "$STATE/job.json"
  ask rules "$D1"
  EXTRA="$(rlx)" run_helper report
  check "a signed rules ask: started as its own unit, rules --job" grep -q -- "--unit pingaling-helper-rules-$ASK .* $T/bin/pingaling-helper rules --job $ASK\$" "$T/log/systemd-run.argv"
  rl_env
  rm -f "$STATE/job.json"
  ask rules "not-a-digest"
  EXTRA="$(rlx)" run_helper report
  check "  one whose to isn't a 16-hex digest: ignored" sh -c "test $(started) = 0 && test ! -e '$STATE/job.json' && grep -q \"asked for something this helper doesn't do\" '$T/err'"
  bk_env
  pol_conf file
  printf '%s\n' "$R1" > "$(POLF)"
  EXTRA="PATH=$JPATH $OTX" run_helper backup --job "$BJ"
  check "Back up now: no rules copy in nightly/ (only the nightly run keeps the one Roll back puts back)" sh -c "! ls '$T/backups/nightly' 2>/dev/null | grep -q '^rules-'"

  section "control- server control (1.3.8): tune, peer relay, restarts, relay settings, backups kept and put back"
  ZJ=c7c7c7c7c7c7c7f1
  # tn_sys_env: a kernel with cubic and fq_codel, 15 retries, BBR on disk, eth0 the default route.
  tn_sys_env() {
    mkdir -p "$SYSD/proc/sys/net/ipv4" "$SYSD/proc/sys/net/core" "$SYSD/proc/net" "$SYSD/lib/modules/6.8.0-49-generic/kernel/net/ipv4" "$SYSD/etc"
    printf 'cubic\n' > "$SYSD/proc/sys/net/ipv4/tcp_congestion_control"
    printf 'reno cubic\n' > "$SYSD/proc/sys/net/ipv4/tcp_available_congestion_control"
    printf '15\n' > "$SYSD/proc/sys/net/ipv4/tcp_retries2"
    printf 'fq_codel\n' > "$SYSD/proc/sys/net/core/default_qdisc"
    : > "$SYSD/lib/modules/6.8.0-49-generic/kernel/net/ipv4/tcp_bbr.ko.zst"
    printf 'Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\nwg0\t0000000A\t00000000\t0001\t0\t0\t0\t000000FF\neth0\t00000000\t0100000A\t0003\t0\t0\t100\t00000000\n' > "$SYSD/proc/net/route"
  }
  ot_env; tn_sys_env
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "control-1 tn: the kernel's settings, BBR there, the WAN card and its UDP GRO, can change them" "$(lastpost)" \
    '.health.tn == {cc: "cubic", qd: "fq_codel", r2: 15, bbr: true, if: "eth0", gro: "off", can: true}'
  jqt "control-2 onetap.sc: headscale restarts here (a .deb's unit); no relay settings without a derp section; no exits known; the boot trap's fix (Tailscale here); a backup put back (SQLite)" "$(lastpost)" '.onetap.sc == {sv: ["headscale"], bd: true, ro: true}'
  check "control-3 reading changed nothing (no sysctl, no ethtool -K)" sh -c "test ! -e '$T/log/sysctl.argv' && ! grep -q -- '-K' '$T/log/ethtool.argv' 2>/dev/null"
  ot_env; tn_sys_env
  EXTRA="PATH=$JPATH $OTX STUB_GRO=fixed" run_helper --print
  jqt "control-4 a card that can't take UDP GRO: no gro" "$T/out" '.health.tn | has("gro") | not'

  # tune speed, by its job.
  ot_env; tn_sys_env; act_seed "$ZJ" tune speed
  EXTRA="PATH=$JPATH $OTX" run_helper tune speed --job "$ZJ"
  check "control-5 tune speed: exits 0" test "$RC" = 0
  check "  steps: start, check, apply, verify, done" test "$(jobposts)" = "running:start running:check running:apply running:verify done:verify"
  jqt "  its words and notes, with the undo" "$STATE/job.json" '.state == "done" and .detail == "homelab uses BBR with fq now, and UDP GRO forwarding is on for eth0, kept across reboots. To undo: sudo pingaling-helper tune --undo speed"
    and .notes.check == "Now cubic · fq_codel" and .notes.apply == "BBR with fq · UDP GRO on eth0" and .notes.verify == "bbr · fq"'
  check "  the kernel says bbr and fq; sysctl.d and modules-load.d files written; the oneshot unit for ethtool, enabled" sh -c "
    test \"\$(cat '$SYSD/proc/sys/net/ipv4/tcp_congestion_control')\" = bbr && test \"\$(cat '$SYSD/proc/sys/net/core/default_qdisc')\" = fq &&
    grep -qx 'net.ipv4.tcp_congestion_control = bbr' '$SYSD/etc/sysctl.d/90-pingaling-speed.conf' && grep -qx tcp_bbr '$SYSD/etc/modules-load.d/pingaling-speed.conf' &&
    grep -q 'ExecStart=.*ethtool -K eth0 rx-udp-gro-forwarding on rx-gro-list off' '$T/units/pingaling-udp-gro.service' &&
    grep -qx 'enable pingaling-udp-gro.service' '$T/log/systemctl.argv' && grep -qx -- '-K eth0 rx-udp-gro-forwarding on rx-gro-list off' '$T/log/ethtool.argv'"
  EXTRA="PATH=$JPATH $OTX" run_helper --print
  jqt "control-6 the next report: bbr, fq, gro on, the file named" "$T/out" '.health.tn | .cc == "bbr" and .qd == "fq" and .gro == "on" and .f == ["speed"]'
  check "  the unit keeps what the card said before" grep -qx '# Before: rx-udp-gro-forwarding off rx-gro-list off' "$T/units/pingaling-udp-gro.service"
  INPUT=$TYPED EXTRA="PATH=$JPATH" run_helper tune --undo speed
  check "control-6b tune --undo speed by hand: asked first; its files and unit gone, Linux's defaults back, every sysctl.d file read again, GRO off again" sh -c "
    test $RC = 0 && grep -q 'put Linux.s defaults back' '$T/out' && test ! -e '$SYSD/etc/sysctl.d/90-pingaling-speed.conf' && test ! -e '$SYSD/etc/modules-load.d/pingaling-speed.conf' &&
    test ! -e '$T/units/pingaling-udp-gro.service' && grep -qx 'disable pingaling-udp-gro.service' '$T/log/systemctl.argv' &&
    test \"\$(cat '$SYSD/proc/sys/net/ipv4/tcp_congestion_control')\" = cubic && test \"\$(cat '$SYSD/proc/sys/net/core/default_qdisc')\" = fq_codel &&
    grep -qx -- '--system' '$T/log/sysctl.argv' && grep -qx -- '-K eth0 rx-udp-gro-forwarding off rx-gro-list off' '$T/log/ethtool.argv' && test ! -e '$T/log/gro.on'"
  check "  its words: what the kernel says now" grep -q "Done: pingaling's speed setting is gone from homelab, and Linux's defaults are back: cubic with fq_codel now, and UDP GRO forwarding on eth0 as it was before." "$T/out"
  # UDP GRO already on (Tailscale's tweak in place): left as it is, no unit, and the undo leaves it too.
  ot_env; tn_sys_env; act_seed "$ZJ" tune speed
  EXTRA="PATH=$JPATH $OTX STUB_GRO=on" run_helper tune speed --job "$ZJ"
  jqt "control-6c UDP GRO already on: BBR turned on, GRO left as it is" "$STATE/job.json" '.state == "done" and .notes.apply == "BBR with fq · UDP GRO on eth0 already" and (.detail | startswith("homelab uses BBR with fq now, and UDP GRO forwarding is on for eth0"))'
  check "  (no ethtool -K, no unit)" sh -c "! grep -q -- '-K' '$T/log/ethtool.argv' && test ! -e '$T/units/pingaling-udp-gro.service'"
  INPUT=$TYPED EXTRA="PATH=$JPATH STUB_GRO=on" run_helper tune --undo speed
  check "  and the undo leaves GRO alone" sh -c "test $RC = 0 && ! grep -q -- '-K' '$T/log/ethtool.argv' && grep -q \"Done: pingaling's speed setting is gone from homelab, and Linux's defaults are back: cubic with fq_codel now.\$\" '$T/out'"
  # The kernel keeping its old value: put back.
  ot_env; tn_sys_env; act_seed "$ZJ" tune speed
  EXTRA="PATH=$JPATH $OTX STUB_SYSCTL_IGNORE=net.ipv4.tcp_congestion_control STUB_GRO=none" run_helper tune speed --job "$ZJ"
  jqt "control-7 the kernel not taking bbr: put back as it was" "$STATE/job.json" '.state == "failed" and .step == "verify" and .detail == "homelab still says cubic with fq after the change, so it was put back as it was."'
  check "  (its files gone, fq_codel back)" sh -c "test ! -e '$SYSD/etc/sysctl.d/90-pingaling-speed.conf' && test ! -e '$SYSD/etc/modules-load.d/pingaling-speed.conf' && test \"\$(cat '$SYSD/proc/sys/net/core/default_qdisc')\" = fq_codel"
  ot_env; tn_sys_env; act_seed "$ZJ" tune speed
  rm -f "$SYSD/lib/modules/6.8.0-49-generic/kernel/net/ipv4/tcp_bbr.ko.zst"
  EXTRA="PATH=$JPATH $OTX" run_helper tune speed --job "$ZJ"
  jqt "control-8 no BBR in this kernel: nothing changed" "$STATE/job.json" '.state == "failed" and .step == "check" and .detail == "homelab'"'"'s kernel has no BBR, so nothing was changed."'
  # Quicker offline.
  ot_env; tn_sys_env; act_seed "$ZJ" tune offline
  EXTRA="PATH=$JPATH $OTX" run_helper tune offline --job "$ZJ"
  jqt "control-9 tune offline: 8 retries, kept across reboots, the undo said" "$STATE/job.json" '.state == "done" and .detail == "Devices that drop silently show offline on homelab in about 2 minutes now, kept across reboots. To undo: sudo pingaling-helper tune --undo offline" and .notes.check == "Gives up after 15 retries now"'
  check "  (the sysctl.d file, the kernel at 8)" sh -c "grep -qx 'net.ipv4.tcp_retries2 = 8' '$SYSD/etc/sysctl.d/90-pingaling-offline.conf' && test \"\$(cat '$SYSD/proc/sys/net/ipv4/tcp_retries2')\" = 8"
  INPUT=$TYPED EXTRA="PATH=$JPATH" run_helper tune --undo offline
  check "control-10 tune --undo offline by hand: asked first, its file gone, the default back, every sysctl.d file read again" sh -c "test $RC = 0 && test ! -e '$SYSD/etc/sysctl.d/90-pingaling-offline.conf' && test \"\$(cat '$SYSD/proc/sys/net/ipv4/tcp_retries2')\" = 15 && grep -qx -- '--system' '$T/log/sysctl.argv'"
  check "  its words: what the kernel says now" grep -q "Done: pingaling's offline setting is gone from homelab, and Linux's default is back: tcp_retries2 is 15 now." "$T/out"
  ot_env; tn_sys_env; act_seed "$ZJ" tune offline
  EXTRA="PATH=$JPATH $OTX" run_helper tune offline --job "$ZJ"
  printf 'net.ipv4.tcp_retries2 = 10\n' > "$SYSD/etc/sysctl.d/99-own.conf"
  INPUT=$TYPED EXTRA="PATH=$JPATH" run_helper tune --undo offline
  check "control-10b the server's own sysctl.d file says 10: that wins, and is said" sh -c "test \"\$(cat '$SYSD/proc/sys/net/ipv4/tcp_retries2')\" = 10 && grep -q \"Done: pingaling's offline setting is gone from homelab, and Linux's default is back: tcp_retries2 is 10 now.\" '$T/out'"
  ot_env; tn_sys_env; act_seed "$ZJ" tune offline
  jq -n --argjson now "$(date +%s)" '{tn: {at: ($now - 60), w: "speed"}}' > "$STATE/acts.json"
  EXTRA="PATH=$JPATH $OTX" run_helper tune offline --job "$ZJ"
  jqt "control-11 a setting changed a minute ago: once in 10 minutes" "$STATE/job.json" '.state == "failed" and (.detail | startswith("A network setting changed on homelab from pingaling less than 10 minutes ago, so nothing was changed. Try again in "))'
  ot_env; tn_sys_env
  ask tune speed
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "control-12 a signed tune ask: taken and started (tune speed --job)" sh -c "test $(started) = 1 && grep -q 'tune speed --job $ASK' '$T/log/systemd-run.argv'"
  ot_env; tn_sys_env
  ask tune fast
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "control-13 a tune ask for anything else: ignored" sh -c "test $(started) = 0 && grep -q \"asked for something this helper doesn't do\" '$T/err'"
  EXTRA="PATH=$JPATH" run_helper tune quick
  check "control-14 tune: bad arguments, usage" sh -c "test $RC = 2 && grep -q '^usage: sudo pingaling-helper tune' '$T/err'"
  # uninstall takes the tunes off too, as tune --undo does (1.3.25); never stopped by one that won't come off.
  tn_both() {
    ot_env; tn_sys_env; act_seed "$ZJ" tune speed
    EXTRA="PATH=$JPATH $OTX" run_helper tune speed --job "$ZJ"
    rm -f "$STATE/acts.json"; act_seed "$ZJ" tune offline
    EXTRA="PATH=$JPATH $OTX" run_helper tune offline --job "$ZJ"
    rm -f "$T/log/sysctl.argv" "$T/log/ethtool.argv" "$T/log/systemctl.argv"
  }
  tn_both
  printf 'net.core.somaxconn = 4096\n' > "$SYSD/etc/sysctl.d/99-own.conf"
  mkdir -p "$T/backups/nightly" && printf 'kept\n' > "$T/backups/nightly/headscale-test.tar.gz"
  check "  (both tunes in place first: the unit, the files, bbr, fq, 8 retries)" sh -c "test -e '$T/units/pingaling-udp-gro.service' &&
    test -e '$SYSD/etc/sysctl.d/90-pingaling-speed.conf' -a -e '$SYSD/etc/sysctl.d/90-pingaling-offline.conf' -a -e '$SYSD/etc/modules-load.d/pingaling-speed.conf' &&
    test \"\$(cat '$SYSD/proc/sys/net/ipv4/tcp_congestion_control')\" = bbr && test \"\$(cat '$SYSD/proc/sys/net/ipv4/tcp_retries2')\" = 8"
  EXTRA="PATH=$JPATH" run_helper uninstall
  check "control-14b uninstall with speed and offline in place: the unit and the tune files gone, Linux's defaults back, GRO as it was" sh -c "test $RC = 0 &&
    test ! -e '$T/units/pingaling-udp-gro.service' && grep -qx 'disable pingaling-udp-gro.service' '$T/log/systemctl.argv' &&
    test ! -e '$SYSD/etc/sysctl.d/90-pingaling-speed.conf' -a ! -e '$SYSD/etc/sysctl.d/90-pingaling-offline.conf' -a ! -e '$SYSD/etc/modules-load.d/pingaling-speed.conf' &&
    test \"\$(cat '$SYSD/proc/sys/net/ipv4/tcp_congestion_control')\" = cubic && test \"\$(cat '$SYSD/proc/sys/net/core/default_qdisc')\" = fq_codel &&
    test \"\$(cat '$SYSD/proc/sys/net/ipv4/tcp_retries2')\" = 15 && grep -qx -- '--system' '$T/log/sysctl.argv' &&
    grep -qx -- '-K eth0 rx-udp-gro-forwarding off rx-gro-list off' '$T/log/ethtool.argv' && test ! -e '$T/log/gro.on'"
  check "  its words, then the helper's" sh -c "
    grep -qxF \"pingaling's speed setting is gone, and Linux's defaults are back: cubic with fq_codel now, and UDP GRO forwarding on eth0 as it was before.\" '$T/out' &&
    grep -qxF \"pingaling's offline setting is gone, and Linux's default is back: tcp_retries2 is 15 now.\" '$T/out' && grep -q 'pingaling helper removed from ' '$T/out'"
  check "  the helper removed; the server's own sysctl.d file and the backups kept" sh -c "test ! -e '$ETC' -a ! -e '$STATE' -a ! -e '$T/bin/pingaling-helper' &&
    test -e '$SYSD/etc/sysctl.d/99-own.conf' && test -s '$T/backups/nightly/headscale-test.tar.gz'"
  ot_env; tn_sys_env
  printf 'bbr\n' > "$SYSD/proc/sys/net/ipv4/tcp_congestion_control"
  mkdir -p "$SYSD/etc/sysctl.d" && printf 'net.ipv4.tcp_congestion_control = bbr\n' > "$SYSD/etc/sysctl.d/99-own.conf"
  rm -f "$T/log/sysctl.argv" "$T/log/ethtool.argv"
  EXTRA="PATH=$JPATH" run_helper uninstall
  check "control-14c uninstall with neither tune: as before (no sysctl, no ethtool, no word of them; the server's own BBR kept)" sh -c "test $RC = 0 &&
    test ! -e '$T/log/sysctl.argv' -a ! -e '$T/log/ethtool.argv' && ! grep -q 'gro' '$T/log/systemctl.argv' && ! grep -q 'setting' '$T/out' '$T/err' &&
    test \"\$(cat '$SYSD/proc/sys/net/ipv4/tcp_congestion_control')\" = bbr && test -e '$SYSD/etc/sysctl.d/99-own.conf' &&
    grep -q 'pingaling helper removed from ' '$T/out' && test ! -e '$ETC' -a ! -e '$STATE' -a ! -e '$T/bin/pingaling-helper'"
  tn_both
  EXTRA="PATH=$JPATH STUB_GRO_FAIL=1" run_helper uninstall
  check "control-14d uninstall, the card refusing GRO back: said with the step by hand; the rest undone and the helper removed" sh -c "test $RC = 0 &&
    grep -qxF \"pingaling's speed setting didn't all come off. To finish it by hand: sudo ethtool -K eth0 rx-udp-gro-forwarding off rx-gro-list off\" '$T/err' &&
    grep -qxF \"pingaling's offline setting is gone, and Linux's default is back: tcp_retries2 is 15 now.\" '$T/out' &&
    test ! -e '$T/units/pingaling-udp-gro.service' -a ! -e '$SYSD/etc/sysctl.d/90-pingaling-speed.conf' &&
    grep -q 'pingaling helper removed from ' '$T/out' && test ! -e '$ETC' -a ! -e '$STATE' -a ! -e '$T/bin/pingaling-helper'"
  tn_both
  chmod 0555 "$SYSD/etc/sysctl.d"
  EXTRA="PATH=$JPATH STUB_SYSCTL_FAIL=1" run_helper uninstall
  chmod 0755 "$SYSD/etc/sysctl.d"
  check "  files that won't go and a sysctl that refuses: each said with its steps by hand; the helper still removed" sh -c "test $RC = 0 &&
    grep -qxF \"pingaling's speed setting didn't all come off. To finish it by hand: sudo rm -f /etc/sysctl.d/90-pingaling-speed.conf /etc/modules-load.d/pingaling-speed.conf && sudo sysctl -w net.ipv4.tcp_congestion_control=cubic && sudo sysctl -w net.core.default_qdisc=fq_codel && sudo sysctl --system\" '$T/err' &&
    grep -qxF \"pingaling's offline setting didn't all come off. To finish it by hand: sudo rm -f /etc/sysctl.d/90-pingaling-offline.conf && sudo sysctl -w net.ipv4.tcp_retries2=15 && sudo sysctl --system\" '$T/err' &&
    test ! -e '$T/units/pingaling-udp-gro.service' && grep -q 'pingaling helper removed from ' '$T/out' && test ! -e '$ETC' -a ! -e '$STATE' -a ! -e '$T/bin/pingaling-helper'"

  # The peer relay (10.5): Tailscale's own words, read every 5 minutes, pairs by the node store's disco keys.
  PRT=$ROOTTMP/peer-relay.txt
  printf 'Server port: 40000\nSessions count: 3\n\nVNI: 7\n  203.0.113.20:41641(d:b222222222222222) --> 198.51.100.70:41641(d:b777777777777777), Packets: 120 Bytes: 90000\n  198.51.100.70:41641(d:b777777777777777) --> 203.0.113.20:41641(d:b222222222222222), Packets: 80 Bytes: 60000\nVNI: 8\n  203.0.113.120:41641(d:b121212121212121) --> 203.0.113.30:41641(d:b101010101010101), Packets: 10 Bytes: 900\n  203.0.113.30:41641(d:b101010101010101) --> 203.0.113.120:41641(d:b121212121212121), Packets: 90 Bytes: 9000\nVNI: 9\n  192.0.2.9:1(d:ffffffffffffffff) --> 203.0.113.20:5555(d:0000000000000000), Packets: 500 Bytes: 5000\n  203.0.113.20:5555(d:0000000000000000) --> 192.0.2.9:1(d:ffffffffffffffff), Packets: 500 Bytes: 5000\n' > "$PRT"
  ot_env
  EXTRA="PATH=$JPATH $OTX STUB_PEER_RELAY=$PRT" run_helper report
  jqt "control-15 pr: on at 40000, one pair (2 and 7: 30+ packets each way); 10 packets one way isn't one; an unknown end isn't" "$(lastpost)" \
    '.health.pr == {port: 40000, pairs: [{a: "2", b: "7", by: 150000}]}'
  jqt "  (prelay.json keeps the last look, never an address)" "$STATE/prelay.json" '.s == {"7": [120, 80], "8": [10, 90], "9": [500, 500]} and (tostring | test("203\\.0") | not)'
  EXTRA="PATH=$JPATH $OTX STUB_PEER_RELAY=$PRT" run_helper report
  check "control-16 read every 5 minutes: the next report carries the same, without asking Tailscale" sh -c "test \$(grep -c '^debug peer-relay-sessions' '$T/log/tailscale.argv') = 1"
  jqt "  (the same pr)" "$(lastpost)" '.health.pr == {port: 40000, pairs: [{a: "2", b: "7", by: 150000}]}'
  EXTRA="PATH=$JPATH $OTX STUB_PEER_RELAY=$PRT PINGALING_HELPER_PR_S=0" run_helper report
  jqt "control-17 nothing new since the last look: no pair" "$(lastpost)" '.health.pr == {port: 40000, pairs: []}'
  printf 'Server port: not configured (you can configure the port with '"'"'tailscale set --relay-server-port=<PORT>'"'"')\nSessions count: 0\n' > "$T/pr-off.txt"
  EXTRA="PATH=$JPATH $OTX STUB_PEER_RELAY=$T/pr-off.txt PINGALING_HELPER_PR_S=0" run_helper report
  jqt "control-18 the relay off: port 0" "$(lastpost)" '.health.pr == {port: 0}'
  EXTRA="PATH=$JPATH $OTX PINGALING_HELPER_PR_S=0" run_helper report
  jqt "control-19 a Tailscale that doesn't say: no pr, the last look dropped" "$(lastpost)" '.health | has("pr") | not'
  check "  (prelay.json gone)" test ! -e "$STATE/prelay.json"
  printf '{"UDPPort":40000,"Sessions":[{"VNI":3,"Client1":{"Endpoint":"203.0.113.20:41641","ShortDisco":"d:b222222222222222","PacketsTx":40,"BytesTx":4000},"Client2":{"Endpoint":"198.51.100.70:41641","ShortDisco":"","PacketsTx":45,"BytesTx":5000}}]}\n' > "$T/pr.json"
  EXTRA="PATH=$JPATH $OTX STUB_PEER_RELAY=$T/pr.json PINGALING_HELPER_PR_S=0" run_helper report
  jqt "control-20 the local API's JSON too; an end found by its address when its disco key isn't given" "$(lastpost)" '.health.pr == {port: 40000, pairs: [{a: "2", b: "7", by: 9000}]}'

  # The nightly backups kept (10.6's first half).
  ot_env
  mkdir -p "$T/backups/nightly" "$T/backups/now"
  for d in 20261209T030000Z 20261210T030000Z 20261211T030000Z; do : > "$T/backups/nightly/headscale-$d.tar.gz"; done
  : > "$T/backups/now/headscale-20261211T120000Z.tar.gz"
  touch -t 202612090300 "$T/backups/nightly/headscale-20261209T030000Z.tar.gz"
  EXTRA="PATH=$JPATH $OTX" run_helper --print
  jqt "control-21 bl: 3 nightly backups (newest and oldest by their time), 1 Back up now" "$T/out" '.health.bl | .n == 3 and .now == 1 and .old < .new'

  # Restart headscale while it runs (10.2).
  ot_env; act_seed "$ZJ" service headscale
  EXTRA="PATH=$JPATH $OTX" run_helper service-restart headscale --job "$ZJ"
  jqt "control-22 service headscale: restarted, answers with every device" "$STATE/job.json" '.state == "done" and .detail == "headscale restarted on homelab and answers again with all 10 devices." and .notes.verify == "Answers · all 10 devices"'
  check "  (systemctl restart headscale, once)" test "$(grep -cx 'restart headscale' "$T/log/systemctl.argv")" = 1
  check "  steps: start, check, restart, verify, done" test "$(jobposts)" = "running:start running:check running:restart running:verify done:verify"
  check "  headscale's own configtest first, as the release that runs, on copies of its database and keys" sh -c "
    grep -q '^configtest -c ' '$T/log/configtest.argv' && grep -q '^HEADSCALE_DATABASE_SQLITE_PATH=.*/cfgcheck/db.sqlite\$' '$T/log/configtest.env'"
  jqt "  (said in the check's note)" "$STATE/job.json" '.notes.check == "headscale accepts its config · 10 devices"'
  # A config headscale turns away now: never restarted, its own words said.
  ot_env; act_seed "$ZJ" service headscale
  printf '2026-12-12T03:00:00Z FTL failed to load config error="listen_addr: missing port in address"\n' > "$T/ct.fail"
  EXTRA="PATH=$JPATH $OTX STUB_HS_CONFIGTEST_FAIL=$T/ct.fail" run_helper service-restart headscale --job "$ZJ"
  jqt "control-22b a config headscale's configtest turns away: never restarted, why said, the command to see it" "$STATE/job.json" '.state == "failed" and .step == "check"
    and .detail == "headscale on homelab doesn'"'"'t accept its config now (listen_addr: missing port in address), so it wasn'"'"'t restarted: it wouldn'"'"'t come back." and .fix == "sudo headscale configtest"'
  check "  (no restart)" sh -c "! grep -qx 'restart headscale' '$T/log/systemctl.argv'"
  jqt "  the job keeps its to" "$STATE/job.json" '.to == "headscale"'
  # Not back, with a config it last ran well on: put back, the changed one kept.
  ot_env; act_seed "$ZJ" service headscale
  mkdir -p "$STATE/good"
  cp "$SYSD/etc/headscale/config.yaml" "$STATE/good/headscale"
  printf '%s' "$SYSD/etc/headscale/config.yaml" > "$STATE/good/headscale.path"
  printf 'log:\n  level: debug\n' >> "$SYSD/etc/headscale/config.yaml"
  EXTRA="PATH=$JPATH $OTX STUB_HSLOCAL=503" run_helper service-restart headscale --job "$ZJ"
  jqt "control-23 not back: the config it last ran well on put back, restarted again, said" "$STATE/job.json" '.state == "failed" and .step == "putback" and (.detail | startswith("headscale didn'"'"'t come back on homelab after the restart. The config it last ran well on was put back, but it still doesn'"'"'t answer")) and .fix == "sudo systemctl status headscale"'
  check "  (the good config back in place, the changed one kept in backups, two restarts)" sh -c "cmp -s '$STATE/good/headscale' '$SYSD/etc/headscale/config.yaml' && ls '$T/backups' | grep -q '^headscale-config-' && test \$(grep -cx 'restart headscale' '$T/log/systemctl.argv') = 2"
  ot_env; act_seed "$ZJ" service headscale
  EXTRA="PATH=$JPATH $OTX STUB_HSLOCAL=503" run_helper service-restart headscale --job "$ZJ"
  jqt "control-24 not back, nothing changed since it ran well: said, nothing put back" "$STATE/job.json" '.state == "failed" and .notes.putback == "Nothing changed to put back"'
  ot_env; act_seed "$ZJ" service caddy
  EXTRA="PATH=$JPATH $OTX" run_helper service-restart caddy --job "$ZJ"
  jqt "control-25 service caddy where Caddy isn't its own service: nothing restarted" "$STATE/job.json" '.state == "failed" and .detail == "Caddy doesn'"'"'t run as its own service on homelab, so nothing was restarted."'
  ot_env
  jq -n --argjson now "$(date +%s)" '{sv: [{s: "headscale", at: ($now - 300)}, {s: "headscale", at: ($now - 200)}, {s: "headscale", at: ($now - 100)}]}' > "$STATE/acts.json"
  act_seed "$ZJ" service headscale
  EXTRA="PATH=$JPATH $OTX" run_helper service-restart headscale --job "$ZJ"
  jqt "control-26 3 restarts this hour: not again" "$STATE/job.json" '.state == "failed" and (.detail | startswith("headscale was restarted from pingaling 3 times this hour"))'
  # The known-good config: kept only while headscale answers and the file hasn't changed since its process started
  # (/proc/<pid>/stat's start, in clock ticks after the boot: an hour ago here), never by /proc/<pid>'s own time.
  ot_env
  mkdir -p "$SYSD/proc/4242"
  printf '4242 (headscale) S 1 4242 4242 0 -1 4194560 100 0 0 0 10 5 0 0 20 0 9 0 %s 123456 789\n' "$(( ( $(date +%s) - BOOT - 3600 ) * $(getconf CLK_TCK) ))" > "$SYSD/proc/4242/stat"
  touch -t 202601010000 "$SYSD/etc/headscale/config.yaml"
  EXTRA="PATH=$JPATH $OTX STUB_MAINPID=headscale=4242" run_helper report
  check "control-27 the config headscale runs on, kept as good (unchanged since it started)" sh -c "cmp -s '$STATE/good/headscale' '$SYSD/etc/headscale/config.yaml' && test \"\$(cat '$STATE/good/headscale.path')\" = '$SYSD/etc/headscale/config.yaml'"
  printf 'log:\n  level: debug\n' >> "$SYSD/etc/headscale/config.yaml"
  touch -t "$(date -r $(( $(date +%s) - 600 )) +%Y%m%d%H%M 2>/dev/null || date -d @$(( $(date +%s) - 600 )) +%Y%m%d%H%M)" "$SYSD/etc/headscale/config.yaml"
  touch "$SYSD/proc/4242"
  EXTRA="PATH=$JPATH $OTX STUB_MAINPID=headscale=4242" run_helper report
  check "  an edit 10 minutes ago, after it started an hour ago: never kept as good (though /proc/4242 itself was just looked at)" sh -c "! cmp -s '$STATE/good/headscale' '$SYSD/etc/headscale/config.yaml'"

  # Caddy as its own service: restarted, watched; one whose config Caddy turns away is never restarted.
  ot_env; act_seed "$ZJ" service caddy
  EXTRA="PATH=$STUBS/px:$JPATH $OTX STUB_CD_VER=2.10.2" run_helper report
  jqt "control-42 onetap.sc.sv: Caddy too, where it runs as its own service" "$(lastpost)" '.onetap.sc.sv == ["headscale", "caddy"]'
  EXTRA="PATH=$STUBS/px:$JPATH $OTX STUB_CD_VER=2.10.2 PINGALING_HELPER_SV_WAIT=1 PINGALING_HELPER_CTL_POLL=0.2" run_helper service-restart caddy --job "$ZJ"
  jqt "control-43 service caddy: restarted, stayed up" "$STATE/job.json" '.state == "done" and (.detail | startswith("Caddy restarted on homelab"))'
  check "  (systemctl restart caddy, once)" test "$(grep -cx 'restart caddy' "$T/log/systemctl.argv")" = 1
  ot_env; act_seed "$ZJ" service caddy
  EXTRA="PATH=$STUBS/px:$JPATH $OTX STUB_CD_VER=2.10.2 STUB_CD_VALIDATE_FAIL=1" run_helper service-restart caddy --job "$ZJ"
  jqt "control-44 a Caddy config Caddy turns away: never restarted" "$STATE/job.json" '.state == "failed" and .step == "check" and (.detail | startswith("Caddy on homelab turns its config away now"))'
  check "  (no restart)" sh -c "! grep -qx 'restart caddy' '$T/log/systemctl.argv'"

  # Restart an exit's container (10.1).
  XCTRS=$ROOTTMP/ctrs-exit.tsv
  printf 'e1b2c3d4e5f6\texit-vpn\trunning\t0\tfalse\t0\tunless-stopped\t\n' > "$XCTRS"
  jq '.["7"].ApprovedRoutes = ["0.0.0.0/0", "::/0"]' "$FIX/nodestore.json" > "$ROOTTMP/store-exit.json"
  printf 'wg0\tPRIV\tPUB\t51820\toff\nwg0\tPEER\t(none)\t198.51.100.200:51820\t0.0.0.0/0\t@-0@\t100\t200\t25\n' > "$ROOTTMP/wg-exit.txt"
  # Inside the container's network no name resolves (STUB_NS_NODNS: the host's 127.0.0.53 answers nothing there), so
  # the fetch out works only with the watcher's address looked up on the host (getent) and handed to curl --resolve.
  XRX="STUB_DOCKER_CTRS=$XCTRS STUB_CTR_TSKEY=exit-vpn=nodekey:a777777777777777777777777777777777777777777777777777777777777777 STUB_WG=$ROOTTMP/wg-exit.txt PINGALING_HELPER_XR_WAIT=1 PINGALING_HELPER_XR_HS_S=1 PINGALING_HELPER_CTL_POLL=0.2 STUB_NS_NODNS=1 PINGALING_HELPER_GETENT=$STUBS/dns/getent"
  ot_env; act_seed "$ZJ" exit exit-vpn
  STORE=$ROOTTMP/store-exit.json EXTRA="PATH=$JPATH $OTX $XRX" run_helper restart-exit exit-vpn --job "$ZJ"
  jqt "control-28 exit: a running exit's container restarted, its tunnel shook hands, the internet answers through it" "$STATE/job.json" \
    '.state == "done" and .detail == "exit-vpn restarted on homelab, its tunnel shook hands again, and exit-box reaches the internet." and .notes.check == "Hosts exit-box, an exit node" and .notes.verify == "Tunnel up · Internet answers"'
  check "  (docker restart, that container; wg and curl inside its network)" sh -c "grep -qx 'restart -- exit-vpn' '$T/log/docker.argv' && grep -q -- '-t 4242 -n wg show all dump' '$T/log/nsenter.argv' && grep -q -- '-t 4242 -n curl' '$T/log/nsenter.argv'"
  check "  (the watcher's name looked up on the host, its address handed to curl inside: --resolve)" sh -c "
    grep -qx 'ahostsv4 pingaling.example.workers.dev' '$T/log/getent.argv' && grep -q -- '--resolve pingaling.example.workers.dev:443:203.0.113.20 $WATCHER/logo.svg\$' '$T/log/curl.argv' && test ! -e '$T/log/ns-nodns.urls'"
  # The host can't look it up either: nothing answers in there, said (the stub really keeps names from resolving).
  ot_env; act_seed "$ZJ" exit exit-vpn
  STORE=$ROOTTMP/store-exit.json EXTRA="PATH=$JPATH $OTX $XRX STUB_GETENT_FAIL=1" run_helper restart-exit exit-vpn --job "$ZJ"
  jqt "control-28b no address for the watcher on the host: nothing answers inside, said" "$STATE/job.json" '.state == "failed" and .step == "verify" and (.detail | startswith("exit-vpn is up on homelab and its tunnel shook hands, but nothing answers out through it yet"))'
  check "  (curl inside asked by name, which didn't resolve there)" grep -q 'logo.svg' "$T/log/ns-nodns.urls"
  ot_env; act_seed "$ZJ" exit exit-vpn
  EXTRA="PATH=$JPATH $OTX $XRX" run_helper restart-exit exit-vpn --job "$ZJ"
  jqt "control-29 a container whose node isn't an approved exit: never restarted" "$STATE/job.json" '.state == "failed" and .step == "check" and .detail == "exit-vpn doesn'"'"'t host an exit node headscale approved, so it wasn'"'"'t restarted."'
  check "  (no docker restart)" sh -c "! grep -q '^restart' '$T/log/docker.argv'"
  ot_env; act_seed "$ZJ" exit exit-vpn
  STORE=$ROOTTMP/store-exit.json EXTRA="PATH=$JPATH $OTX $XRX STUB_CTR_TSKEY=" run_helper restart-exit exit-vpn --job "$ZJ"
  jqt "control-30 Tailscale inside not answering: can't tell, never restarted" "$STATE/job.json" '.state == "failed" and .step == "check" and (.detail | startswith("Tailscale inside exit-vpn didn'"'"'t answer"))'
  printf 'wg0\tPRIV\tPUB\t51820\toff\nwg0\tPEER\t(none)\t198.51.100.200:51820\t0.0.0.0/0\t@-9999@\t100\t200\t25\n' > "$ROOTTMP/wg-old.txt"
  ot_env; act_seed "$ZJ" exit exit-vpn
  STORE=$ROOTTMP/store-exit.json EXTRA="PATH=$JPATH $OTX $XRX STUB_WG=$ROOTTMP/wg-old.txt" run_helper restart-exit exit-vpn --job "$ZJ"
  jqt "control-31 its tunnel not shaking hands after the restart: said, with its logs" "$STATE/job.json" '.state == "failed" and .step == "verify" and (.detail | startswith("exit-vpn is up on homelab, but its WireGuard tunnel hasn'"'"'t shaken hands since the restart")) and .fix == "sudo docker logs --tail 50 exit-vpn"'
  ot_env
  jq -n --argjson now "$(date +%s)" '{at: $now, x: {"7": {c: "exit-vpn"}, "../x": {c: "nope"}, "5": {c: "bad name!"}}}' > "$STATE/exits.json"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "control-32 container health off: no onetap.sc.xr (no container names), as ex.c" "$(lastpost)" '.onetap.sc | has("xr") | not'
  printf '{"on":true,"rc":{}}' > "$STATE/docker.json"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  container health on: the exits' containers 9.1 found, by node id (bad ones dropped)" "$(lastpost)" '.onetap.sc.xr == {"7": "exit-vpn"}'
  mkdir -p "$T/podman-only" && ln -sf "$STUBS/docker" "$T/podman-only/podman"
  printf '{"on":true,"rc":{}}' > "$STATE/docker.json"
  EXTRA="PATH=$T/podman-only:$JPATH $OTX PINGALING_HELPER_CLIS=podman" run_helper report
  jqt "  a Podman-only server: the same" "$(lastpost)" '.onetap.sc.xr == {"7": "exit-vpn"}'
  printf '{"on":true,"rc":{}}' > "$STATE/docker.json"
  EXTRA="PATH=$JPATH $OTX PINGALING_HELPER_CLIS=none" run_helper report
  jqt "  neither Docker nor Podman here: none" "$(lastpost)" '.onetap.sc | has("xr") | not'

  # Relay settings (10.3).
  ry_env() {
    ot_env
    printf 'derp:\n  server:\n    enabled: true\n    region_id: 999\n  urls:\n    - https://controlplane.tailscale.com/derpmap/default\n  paths: []\n  # the refresh\n  auto_update_enabled: true\n  update_frequency: 3h\nlog:\n  level: info\n' >> "$SYSD/etc/headscale/config.yaml"
    cp "$SYSD/etc/headscale/config.yaml" "$T/config.before"
    act_seed "$ZJ" relay "$1"
  }
  ry_env refresh-off
  EXTRA="PATH=$JPATH $OTX" run_helper relay refresh-off --job "$ZJ"
  jqt "control-33 relay refresh-off: derp.auto_update_enabled false, headscale restarted and answering" "$STATE/job.json" '.state == "done" and .detail == "headscale on homelab keeps its relay map as it is now, and answers with all 10 devices. To undo: sudo pingaling-helper relay --undo"'
  check "  (that one line changed, everything else as it was; the old config kept)" sh -c "diff '$T/config.before' '$SYSD/etc/headscale/config.yaml' | grep -c '^[<>]' | grep -qx 2 && grep -qx '  auto_update_enabled: false' '$SYSD/etc/headscale/config.yaml' && ls '$T/backups' | grep -q '^headscale-config-.*\\.yaml\$'"
  cp "$SYSD/etc/headscale/config.yaml" "$T/config.after"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "control-34 onetap.sc.ry: a .deb's own config with a derp section" "$(lastpost)" '.onetap.sc.ry == true'
  # relay --undo by hand: the config from before back, headscale restarted and answering; the one from after kept.
  R0=$(grep -cx 'restart headscale' "$T/log/systemctl.argv")
  INPUT=$TYPED EXTRA="PATH=$JPATH" run_helper relay --undo
  check "control-34b relay --undo: asked first, the config from before back, restarted, answering, the one from after kept" sh -c "
    test $RC = 0 && grep -q 'Put headscale.s config on homelab back as it was before pingaling.s relay change (refresh-off)' '$T/out' &&
    cmp -s '$T/config.before' '$SYSD/etc/headscale/config.yaml' && test \$(grep -cx 'restart headscale' '$T/log/systemctl.argv') = $((R0 + 1)) &&
    grep -q 'runs on its config from before pingaling.s relay change again, and answers with all 10 devices' '$T/out' &&
    ls '$T/backups' | grep -q -- '-undone\.yaml\$' && test ! -e '$STATE/relay.json'"
  INPUT=$TYPED EXTRA="PATH=$JPATH" run_helper relay --undo
  check "  again: nothing to undo" sh -c "test $RC = 1 && grep -q 'since it was last undone, so there.s nothing to undo' '$T/err'"
  # An edit after the change: never undone with it; the exact steps by hand said instead.
  ry_env refresh-off
  EXTRA="PATH=$JPATH $OTX" run_helper relay refresh-off --job "$ZJ"
  printf '# an edit of my own\n' >> "$SYSD/etc/headscale/config.yaml"
  cp "$SYSD/etc/headscale/config.yaml" "$T/config.edited"
  INPUT=$TYPED EXTRA="PATH=$JPATH" run_helper relay --undo
  check "control-34c relay --undo after a later edit: not put back, the steps by hand said" sh -c "
    test $RC = 1 && cmp -s '$T/config.edited' '$SYSD/etc/headscale/config.yaml' &&
    grep -q 'To put it back by hand: sudo cp $T/backups/headscale-config-.*\.yaml /etc/headscale/config.yaml && sudo systemctl restart headscale' '$T/err'"
  printf '{"Regions":{"999":{"RegionID":999},"1":{"RegionID":1}}}\n' > "$ROOTTMP/map-ok.json"
  printf '{"Regions":{"999":{"RegionID":999},"870":{"RegionID":870}}}\n' > "$ROOTTMP/map-870.json"
  ry_env avoid-870
  EXTRA="PATH=$JPATH $OTX STUB_DERP_MAP=$ROOTTMP/map-ok.json" run_helper relay avoid-870 --job "$ZJ"
  jqt "control-35 relay avoid-870: region 870 out of the map, headscale answering" "$STATE/job.json" '.state == "done" and (.detail | startswith("Relay region 870 is out of homelab'"'"'s relay map, and headscale answers with all 10 devices."))'
  check "  (the map file: its key bare; derp.paths lists it, nothing else changed)" sh -c "grep -qx '  870: null' '$SYSD/etc/headscale/derp-avoid.yaml' && ! grep -q '\"870\"' '$SYSD/etc/headscale/derp-avoid.yaml' &&
    grep -qx '    - /etc/headscale/derp-avoid.yaml' '$SYSD/etc/headscale/config.yaml' && diff '$T/config.before' '$SYSD/etc/headscale/config.yaml' | grep -c '^[<>]' | grep -qx 3"
  INPUT=$TYPED EXTRA="PATH=$JPATH" run_helper relay --undo
  check "control-35b relay --undo of avoid-870: the config as it was, the map file gone (it wasn't there before)" sh -c "
    test $RC = 0 && cmp -s '$T/config.before' '$SYSD/etc/headscale/config.yaml' && test ! -e '$SYSD/etc/headscale/derp-avoid.yaml'"
  ry_env avoid-870
  EXTRA="PATH=$JPATH $OTX STUB_DERP_MAP=$ROOTTMP/map-870.json PINGALING_HELPER_RY_MAP_WAIT=1 PINGALING_HELPER_CTL_POLL=0.2" run_helper relay avoid-870 --job "$ZJ"
  jqt "control-36 headscale still giving out region 870: put back, said" "$STATE/job.json" '.state == "failed" and .step == "putback" and (.detail | startswith("headscale on homelab still gave out relay region 870 after the change"))'
  check "  (the config as it was, the map file gone)" sh -c "cmp -s '$T/config.before' '$SYSD/etc/headscale/config.yaml' && test ! -e '$SYSD/etc/headscale/derp-avoid.yaml'"
  ry_env avoid-999
  EXTRA="PATH=$JPATH $OTX" run_helper relay avoid-999
  check "control-37 the server's own region: refused by hand too (a usage error, 999 > 899)" sh -c "test $RC != 0"
  ry_env refresh-off
  EXTRA="PATH=$JPATH $OTX STUB_HSLOCAL=503" run_helper relay refresh-off --job "$ZJ"
  jqt "control-38 headscale not coming back after the change: config put back" "$STATE/job.json" '.state == "failed" and .step == "putback"'
  check "  (the config as it was)" cmp -s "$T/config.before" "$SYSD/etc/headscale/config.yaml"
  ot_env; act_seed "$ZJ" relay refresh-off
  EXTRA="PATH=$JPATH $OTX" run_helper relay refresh-off --job "$ZJ"
  jqt "control-39 a config with no derp section: nothing changed" "$STATE/job.json" '.state == "failed" and .step == "check"'
  # The config edit itself, in each form derp.paths comes in.
  A=/etc/headscale/derp-avoid.yaml
  for c in "list|derp:\n  paths:\n    - /etc/a.yaml\n  urls: []\n|derp:\n  paths:\n    - /etc/a.yaml\n    - $A\n  urls: []\n" \
           "flow|derp:\n  paths: [/etc/a.yaml]  # mine\nlog: {}\n|derp:\n  paths: [/etc/a.yaml, $A]\nlog: {}\n" \
           "empty|derp:\n  paths: []\n|derp:\n  paths:\n    - $A\n" \
           "none|derp:\n  # maps\n  urls: []\n|derp:\n  paths:\n    - $A\n  # maps\n  urls: []\n"; do
    IFS='|' read -r what body want <<EOF
$c
EOF
    printf "$body" > "$T/ry.in"
    printf "$want" > "$T/ry.want"
    bash -c "eval \"\$(sed -n '/^ry_edit() {/,/^}/p' '$HELPER')\"; ry_edit path $A '$T/ry.in'" > "$T/ry.out"
    check "control-40 the derp.paths edit, $what: the file added, the rest as it was" cmp -s "$T/ry.want" "$T/ry.out"
  done
  printf 'derp:\n  server:\n    enabled: true\n  auto_update_enabled: true # on\n' > "$T/ry.in"
  bash -c "eval \"\$(sed -n '/^ry_edit() {/,/^}/p' '$HELPER')\"; ry_edit auto '' '$T/ry.in'" > "$T/ry.out"
  check "control-40 the refresh edit: that line only" sh -c "printf 'derp:\n  server:\n    enabled: true\n  auto_update_enabled: false\n' | cmp -s - '$T/ry.out'"
  printf 'derp:\n  paths: /etc/a.yaml\n' > "$T/ry.in"
  check "control-41 derp.paths as one bare value: not a form it writes" sh -c "! bash -c \"eval \\\"\\\$(sed -n '/^ry_edit() {/,/^}/p' '$HELPER')\\\"; ry_edit path /x '$T/ry.in'\""
  # Headscale's config and the relay map file are never read or written through a link anyone but root could
  # have left (here: in a folder others may write), and are written as a new file renamed over the old, its owner and
  # mode kept; relay --undo the same.
  ry_mf() { ry_env "$1"; chmod 0777 "$SYSD/etc/headscale"; printf 'SECRET-of-this-server\n' > "$T/secret"; chmod 0600 "$T/secret"; }
  ino() { stat -c %i "$1" 2>/dev/null || stat -f %i "$1"; }
  ry_mf refresh-off
  mv "$SYSD/etc/headscale/config.yaml" "$T/config.real"; ln -s "$T/config.real" "$SYSD/etc/headscale/config.yaml"
  EXTRA="PATH=$JPATH $OTX" run_helper relay refresh-off --job "$ZJ"
  jqt "control-42 relay refresh-off, headscale's config a link in a folder others may write: refused at the check" "$STATE/job.json" '.state == "failed" and .step == "check"'
  check "  (never written through it)" sh -c "test -L '$SYSD/etc/headscale/config.yaml' && cmp -s '$T/config.before' '$T/config.real' && ! grep -qx '  auto_update_enabled: false' '$T/config.real'"
  ry_mf avoid-870
  ln -s "$T/secret" "$SYSD/etc/headscale/derp-avoid.yaml"
  EXTRA="PATH=$JPATH $OTX STUB_DERP_MAP=$ROOTTMP/map-ok.json" run_helper relay avoid-870 --job "$ZJ"
  jqt "control-43 relay avoid-870, the relay map file a link there: refused at the check, said" "$STATE/job.json" '.state == "failed" and .step == "check"
    and .detail == "/etc/headscale/derp-avoid.yaml on homelab is reached through a link, so nothing was changed."'
  check "  (what it points to untouched, never copied; the config as it was)" sh -c "test -L '$SYSD/etc/headscale/derp-avoid.yaml' &&
    test \"\$(cat '$T/secret')\" = SECRET-of-this-server && ! grep -rq SECRET '$T/backups' 2>/dev/null && cmp -s '$T/config.before' '$SYSD/etc/headscale/config.yaml'"
  ry_mf avoid-870
  chmod 0640 "$SYSD/etc/headscale/config.yaml"
  CI=$(ino "$SYSD/etc/headscale/config.yaml")
  ln -s "$T/secret" "$SYSD/etc/headscale/derp-avoid.yaml.tmp"
  EXTRA="PATH=$JPATH $OTX STUB_DERP_MAP=$ROOTTMP/map-ok.json" run_helper relay avoid-870 --job "$ZJ"
  jqt "control-44 relay avoid-870 with a link left where the old temporary file went: done" "$STATE/job.json" '.state == "done"'
  check "  (never written through it: what it points to untouched)" sh -c "test -L '$SYSD/etc/headscale/derp-avoid.yaml.tmp' && test \"\$(cat '$T/secret')\" = SECRET-of-this-server && test '$(mode "$T/secret")' = 600"
  check "  (the config a new file renamed over the old, its mode kept; the map file 0644; nothing of the copies left)" sh -c "
    test '$(ino "$SYSD/etc/headscale/config.yaml")' != '$CI' && test '$(mode "$SYSD/etc/headscale/config.yaml")' = 640 &&
    grep -qx '    - /etc/headscale/derp-avoid.yaml' '$SYSD/etc/headscale/config.yaml' && test '$(mode "$SYSD/etc/headscale/derp-avoid.yaml")' = 644 &&
    test -z \"\$(ls -a '$SYSD/etc/headscale' | grep pingaling)\""
  rm -f "$SYSD/etc/headscale/derp-avoid.yaml"; ln -s "$T/secret" "$SYSD/etc/headscale/derp-avoid.yaml"
  INPUT=$TYPED EXTRA="PATH=$JPATH" run_helper relay --undo
  check "control-44b relay --undo, the relay map file a link by then: refused, said; never removed or written through" sh -c "test $RC = 1 &&
    grep -qxF '/etc/headscale/derp-avoid.yaml on homelab is reached through a link, so nothing was changed.' '$T/err' &&
    test -L '$SYSD/etc/headscale/derp-avoid.yaml' && test \"\$(cat '$T/secret')\" = SECRET-of-this-server"
  rm -f "$SYSD/etc/headscale/derp-avoid.yaml"
  INPUT=$TYPED EXTRA="PATH=$JPATH" run_helper relay --undo
  check "  (and without it: the config from before renamed back in, its mode kept)" sh -c "test $RC = 0 && cmp -s '$T/config.before' '$SYSD/etc/headscale/config.yaml' &&
    test '$(mode "$SYSD/etc/headscale/config.yaml")' = 640 && test -z \"\$(ls -a '$SYSD/etc/headscale' | grep pingaling)\""
  ry_mf refresh-off
  EXTRA="PATH=$JPATH $OTX" run_helper relay refresh-off --job "$ZJ"
  ln -s "$T/secret" "$SYSD/etc/headscale/derp-avoid.yaml"
  INPUT=$TYPED EXTRA="PATH=$JPATH" run_helper relay --undo
  check "control-44d relay --undo of refresh-off, a link where the relay map file goes: undone, the link never touched (that change never wrote it)" sh -c "
    test $RC = 0 && cmp -s '$T/config.before' '$SYSD/etc/headscale/config.yaml' && test -L '$SYSD/etc/headscale/derp-avoid.yaml' &&
    test \"\$(cat '$T/secret')\" = SECRET-of-this-server && test '$(mode "$T/secret")' = 600"
  ry_mf refresh-off
  chmod 0640 "$SYSD/etc/headscale/config.yaml"
  EXTRA="PATH=$JPATH $OTX STUB_HSLOCAL=503" run_helper relay refresh-off --job "$ZJ"
  check "control-44c headscale not coming back: the config put back the same way (renamed in, its mode kept)" sh -c "jq -e '.state == \"failed\" and .step == \"putback\"' '$STATE/job.json' >/dev/null &&
    cmp -s '$T/config.before' '$SYSD/etc/headscale/config.yaml' && test '$(mode "$SYSD/etc/headscale/config.yaml")' = 640 && test ! -L '$SYSD/etc/headscale/config.yaml'"
  # The MagicDNS boot trap's One-tap (a45): accept-dns off, names checked, the trap read again.
  BDX="PINGALING_HELPER_GETENT=$STUBS/dns/getent PINGALING_HELPER_BD_WAIT=0 PINGALING_HELPER_CTL_POLL=0"
  printf 'nameserver 192.168.1.1\n' > "$ROOTTMP/resolv.plain"
  bd_env() {
    ot_env
    printf '# by tailscaled\nnameserver 100.100.100.100\nsearch tail.example.net\n' > "$SYSD/etc/resolv.conf"
    act_seed "$ZJ" bootdns -
  }
  bd_env
  EXTRA="PATH=$JPATH $OTX $BDX STUB_TS_CORPDNS=true STUB_TS_RESOLV=$ROOTTMP/resolv.plain" run_helper boot-dns --job "$ZJ"
  check "control-45 boot-dns: exits 0" test "$RC" = 0
  check "  steps: start, check, change, verify, done" test "$(jobposts)" = "running:start running:check running:change running:verify done:verify"
  jqt "  its words and notes" "$STATE/job.json" '.state == "done" and .detail == "Tailscale on homelab no longer takes your tailnet'"'"'s DNS, and homelab looks names up through its own DNS servers, so headscale starts on its own after a reboot."
    and .notes.check == "Takes your tailnet'"'"'s DNS · 100.100.100.100 in resolv.conf" and .notes.change == "accept-dns off" and .notes.verify == "Its own DNS servers"'
  check "  tailscale set --accept-dns=false; the watcher's name looked up; resolv.conf never written by the helper" sh -c "
    grep -qx 'set --accept-dns=false' '$T/log/tailscale.argv' && grep -qx 'hosts pingaling.example.workers.dev' '$T/log/getent.argv' && grep -qx 'nameserver 192.168.1.1' '$SYSD/etc/resolv.conf'"
  jqt "  the trap read again at once: gone" "$STATE/mdns.json" '.rc == 0 and .ad == 0'
  jqt "  acts.json: once in 10 minutes from here" "$STATE/acts.json" '.bd.at >= $now' --argjson now "$(( $(date +%s) - 60 ))"
  EXTRA="PATH=$JPATH $OTX" run_helper --print
  jqt "  and the report's onetap.acts carries it" "$T/out" '.onetap.acts.bd.at > 0'
  EXTRA="PATH=$JPATH $OTX" run_helper status
  check "  status: the last One-tap in words, never headscale's" grep -q "^  one tap:    .*, Tailscale's DNS on this server turned off, done: " "$T/out"
  # tailscaled leaving resolv.conf naming 100.100.100.100: done, and what's left said; never rewritten.
  bd_env
  EXTRA="PATH=$JPATH $OTX $BDX STUB_TS_CORPDNS=true" run_helper boot-dns --job "$ZJ"
  jqt "control-46 resolv.conf still naming 100.100.100.100: done, what's left said" "$STATE/job.json" '.state == "done" and .detail == "Tailscale on homelab no longer takes your tailnet'"'"'s DNS. /etc/resolv.conf still names 100.100.100.100: put plain DNS servers there (your router'"'"'s, or your host'"'"'s)."'
  check "  (resolv.conf as it was)" grep -qx 'nameserver 100.100.100.100' "$SYSD/etc/resolv.conf"
  jqt "  (the trap read again: resolv.conf's word only)" "$STATE/mdns.json" '.rc == 1 and .ad == 0'
  # Names not resolving after: put back as it was.
  bd_env
  EXTRA="PATH=$JPATH $OTX $BDX STUB_TS_CORPDNS=true STUB_GETENT_FAIL=1" run_helper boot-dns --job "$ZJ"
  jqt "control-47 names not resolving after: Tailscale takes the tailnet's DNS again, said, with the file to look at" "$STATE/job.json" '.state == "failed" and .step == "putback"
    and (.detail | startswith("homelab couldn'"'"'t look names up after the change, so Tailscale takes your tailnet'"'"'s DNS again, as before.")) and .fix == "cat /etc/resolv.conf"'
  check "  (accept-dns back on)" grep -qx 'set --accept-dns=true' "$T/log/tailscale.argv"
  # A tailnet name the server's own Caddyfile reaches a device by (1.3.25): in the report, named in the by-hand confirm,
  # and checked after; it stops resolving once accept-dns is off, so the setting goes back on, said.
  bd_tn_env() {
    bd_env
    printf 'dns:\n  magic_dns: true\n  base_domain: Tail.Example.NET\n' >> "$SYSD/etc/headscale/config.yaml"
    mkdir -p "$SYSD/etc/caddy"
    printf 'nas-garage.tail.example.net {\n  reverse_proxy 127.0.0.1:8080\n}\nphotos.example.net {\n  # old: reverse_proxy ipad.tail.example.net:80\n  reverse_proxy NAS-Garage.tail.example.net:8096\n}\n' > "$SYSD/etc/caddy/Caddyfile"
  }
  BDT="$BDX STUB_GETENT_TAILNET=.tail.example.net"
  bd_tn_env
  rm -f "$STATE/mdns.json"
  EXTRA="PATH=$JPATH $OTX $BDT STUB_TS_CORPDNS=true" run_helper report
  jqt "control-47b a tailnet name in the Caddyfile (an upstream, not a site address or a comment): in health.mdns" "$(lastpost)" '.health.mdns == {rc: true, ad: true, tn: "nas-garage.tail.example.net", tw: "caddy"}'
  bd_tn_env
  EXTRA="PATH=$JPATH $BDT STUB_TS_CORPDNS=true" run_helper boot-dns
  check "  by hand: the confirm names it, its 100.x address, and the check after" grep -q "homelab goes back to its own DNS servers. Caddy's config on homelab reaches nas-garage.tail.example.net by its tailnet name, which stops resolving on homelab after this. Put that device's 100.x address (100.64.0.7) there first. The helper checks the name still resolves after, and turns the setting back on by itself if not. \[y/N\]" "$T/out"
  bd_tn_env
  EXTRA="PATH=$JPATH $OTX $BDT STUB_TS_CORPDNS=true STUB_TS_RESOLV=$ROOTTMP/resolv.plain" run_helper boot-dns --job "$ZJ"
  jqt "control-47c that name not resolving after: Tailscale takes the tailnet's DNS again, the name and its address said" "$STATE/job.json" '.state == "failed" and .step == "putback"
    and .detail == "nas-garage.tail.example.net stopped resolving after the change, so Tailscale takes your tailnet'"'"'s DNS again. Put its 100.x address (100.64.0.7) in Caddy'"'"'s config, then try again."'
  check "  (accept-dns back on)" sh -c "grep -qx 'set --accept-dns=false' '$T/log/tailscale.argv' && grep -qx 'set --accept-dns=true' '$T/log/tailscale.argv'"
  bd_env
  EXTRA="PATH=$JPATH $BDX STUB_TS_CORPDNS=true" run_helper boot-dns
  check "control-47d no tailnet name found: the confirm still warns, plainly" grep -q "homelab goes back to its own DNS servers. Tailnet names (MagicDNS) stop resolving on homelab itself, so anything there that reaches a device by one (a Caddy upstream, Headplane, a backup target) stops working: use the device's 100.x address there instead. Your devices keep MagicDNS. \[y/N\]" "$T/out"
  # Already off: nothing changed; resolv.conf's own word said.
  bd_env
  EXTRA="PATH=$JPATH $OTX $BDX STUB_TS_CORPDNS=false" run_helper boot-dns --job "$ZJ"
  jqt "control-48 accept-dns already off: nothing changed, resolv.conf's fix said" "$STATE/job.json" '.state == "failed" and .step == "check" and (.detail | startswith("Tailscale on homelab already leaves your tailnet'"'"'s DNS alone, so nothing was changed. /etc/resolv.conf itself names 100.100.100.100"))'
  check "  (no tailscale set)" sh -c "! grep -q '^set ' '$T/log/tailscale.argv'"
  bd_env
  EXTRA="PATH=$JPATH $OTX $BDX STUB_TS_CORPDNS=true STUB_TS_SET_FAIL=1" run_helper boot-dns --job "$ZJ"
  jqt "control-49 tailscale refusing the change: nothing changed, said" "$STATE/job.json" '.state == "failed" and .step == "change" and (.detail | startswith("Tailscale on homelab didn'"'"'t take the change"))'
  bd_env
  jq -n --argjson now "$(date +%s)" '{bd: {at: ($now - 60)}}' > "$STATE/acts.json"
  EXTRA="PATH=$JPATH $OTX $BDX STUB_TS_CORPDNS=true" run_helper boot-dns --job "$ZJ"
  jqt "control-50 changed a minute ago: once in 10 minutes" "$STATE/job.json" '.state == "failed" and (.detail | startswith("Tailscale'"'"'s DNS setting changed on homelab from pingaling less than 10 minutes ago"))'
  ot_env
  ask bootdns -
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "control-51 a signed boot-dns ask: taken and started (boot-dns --job)" sh -c "test $(started) = 1 && grep -q 'boot-dns --job $ASK' '$T/log/systemd-run.argv'"
  ot_env
  ask bootdns now
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "control-52 a boot-dns ask naming anything: ignored" sh -c "test $(started) = 0"
  bd_env
  INPUT=$TYPED EXTRA="PATH=$JPATH $BDX STUB_TS_CORPDNS=true STUB_TS_RESOLV=$ROOTTMP/resolv.plain" run_helper boot-dns
  check "control-53 by hand: asked first, then done" sh -c "test $RC = 0 && cat '$T/out' '$T/err' | grep -q 'Stop Tailscale on homelab taking your tailnet' && grep -qx 'set --accept-dns=false' '$T/log/tailscale.argv'"

  # Put back a backup (10.6's second half): ro_run.
  RZ=c7c7c7c7c7c7c7f2
  RX="TZ=UTC PINGALING_HELPER_CTL_POLL=1 PINGALING_HELPER_RO_BACK_S=2"
  # mkbk <nightly|now> <stamp> <its database's bytes> <the headscale that made it>: a backup as backup_core makes them.
  mkbk() {
    local d=$T/mkbk
    rm -rf "$d"; mkdir -p "$d" "$T/backups/$1"
    printf '%s\n' "$3" > "$d/db.sqlite"
    jq -n --arg hs "$4" '{at: 1765338060, headscale: $hs, host: "homelab", nodes: 6, users: 2}' > "$d/backup.json"
    printf 'server_url: https://hs.example.net\n' > "$d/config.yaml"
    printf 'privkey:old-noise\n' > "$d/noise_private.key"
    COPYFILE_DISABLE=1 tar -czf "$T/backups/$1/headscale-$2.tar.gz" -C "$d" .
    rm -rf "$d"
  }
  # The device list once the backup is in: everyone back but not-in-store (id 30), which joined after it.
  jq 'map(select(.id != 30))' "$FIX/list.json" > "$ROOTTMP/ro-after.json"
  # alice-phone (2) and long-names (3) not back.
  jq 'map(select(.id != 30) | if .id == 2 or .id == 3 then del(.online) else . end)' "$FIX/list.json" > "$ROOTTMP/ro-off.json"
  # Only alice-phone (2) not back.
  jq 'map(select(.id != 30) | if .id == 2 then del(.online) else . end)' "$FIX/list.json" > "$ROOTTMP/ro-flaky.json"
  ro_env() {
    ot_env
    mkbk nightly 20261210T034100Z db-from-backup 0.29.5
    mkbk nightly 20261211T034100Z db-from-backup-2 0.29.5
    act_seed "$RZ" restore "${1:-nightly-20261210T034100Z}"
    chmod 600 "$DBF"
  }
  rolist() { printf 'STUB_LIST_WHEN=%s|db-from-backup|%s' "$DBF" "$1"; }
  untouchedro() { test "$(cat "$DBF")" = db-before && test "$(cat "$DBF-wal")" = wal-before && ! grep -qE '^(stop|start) headscale' "$T/log/systemctl.argv" 2>/dev/null && ! ls "$T/backups" | grep -q '^before-restore-'; }
  ro_env
  EXTRA="PATH=$JPATH $OTX $RX $(rolist "$ROOTTMP/ro-after.json")" run_helper restore nightly-20261210T034100Z --job "$RZ"
  check "control-54 restore: exits 0" test "$RC" = 0
  check "  steps: start, check, keep, restore, verify, done" test "$(jobposts)" = "running:start running:check running:keep running:restore running:verify done:verify"
  jqt "  its words: which backup, how many devices back, who joined after, the undo" "$STATE/job.json" '.state == "done"
    and .detail == "The Dec 10, 3:41 AM backup is back on homelab: 7 of 7 devices back. not-in-store joined after it and signs in again. To undo: sudo pingaling-helper restore --undo"
    and .notes.check == "Whole · headscale 0.29.5 · 6 devices in it · 8 answer now" and (.notes.keep | test("^Today'"'"'s kept · [A-Z][a-z]{2} [0-9]{1,2}, [0-9]{1,2}:[0-9]{2} [AP]M$"))
    and .notes.restore == "The Dec 10 backup in · headscale started" and .notes.verify == "7 of 7 devices back"'
  check "  the backup's database in place with today's owner and mode, today's -wal gone; headscale stopped once and started once" sh -c "
    test \"\$(cat '$DBF')\" = db-from-backup && test ! -e '$DBF-wal' && test '$(mode "$DBF")' = 600 &&
    test \$(grep -cx 'stop headscale' '$T/log/systemctl.argv') = 1 && test \$(grep -cx 'start headscale' '$T/log/systemctl.argv') = 1"
  B=$(ls -d "$T/backups"/before-restore-* 2>/dev/null | head -n 1)
  check "  today's kept (a copy made while it ran, and its files at the stop), 0700, never the config or keys; the unpacked backup gone" sh -c "
    test -n '$B' && test \"\$(cat '$B/db.sqlite')\" = db-before && test \"\$(cat '$B/at-stop/db.sqlite')\" = db-before &&
    test \"\$(cat '$B/at-stop/db.sqlite-wal')\" = wal-before && test '$(mode "$B")' = 700 && jq -e '.db == \"db.sqlite\"' '$B/at-stop/how.json' &&
    ! ls -a '$T/backups' | grep -q '^\\.restore-' && test \"\$(cat '$SYSD/var/lib/headscale/noise_private.key')\" = privkey:made-up-noise"
  check "  every backup still kept" sh -c "test \$(ls '$T/backups/nightly' | wc -l) = 2"
  jqt "  acts.json: once in 10 minutes, by name" "$STATE/acts.json" '.ro.to == "nightly-20261210T034100Z" and .ro.at > 0'
  EXTRA="PATH=$JPATH $OTX $RX" run_helper --print
  jqt "  and the report's onetap.acts carries it" "$T/out" '.onetap.acts.ro.to == "nightly-20261210T034100Z"'
  run_helper report
  jqt "  the timeline says which backup" "$(lastpost)" 'any(.health.tl[]; .[1:] == ["job", "restore:nightly-20261210T034100Z", "done"])'
  # A backup that's damaged: refused at the check, nothing touched.
  ro_env
  mkbk nightly 20261210T034100Z "CORRUPT db" 0.29.5
  EXTRA="PATH=$JPATH $OTX $RX" run_helper restore nightly-20261210T034100Z --job "$RZ"
  jqt "control-55 a damaged backup: refused, nothing changed" "$STATE/job.json" '.state == "failed" and .step == "check" and .detail == "The Dec 10, 3:41 AM backup is damaged (its database didn'"'"'t pass its check), so nothing was changed. Pick another."'
  check "  (headscale and its database untouched, no copy kept)" untouchedro
  # Made by a newer headscale: refused.
  ro_env
  mkbk nightly 20261210T034100Z db-from-backup 0.30.0
  EXTRA="PATH=$JPATH $OTX $RX" run_helper restore nightly-20261210T034100Z --job "$RZ"
  jqt "control-56 a backup a newer headscale made: refused, nothing changed" "$STATE/job.json" '.state == "failed" and .step == "check" and .detail == "The Dec 10, 3:41 AM backup was made by headscale 0.30.0, newer than the 0.29.5 running on homelab, so nothing was changed. Put back one made by 0.29.5 or older."'
  check "  (untouched)" untouchedro
  # An older one goes back.
  ro_env
  mkbk nightly 20261210T034100Z db-from-backup 0.28.0
  EXTRA="PATH=$JPATH $OTX $RX $(rolist "$ROOTTMP/ro-after.json")" run_helper restore nightly-20261210T034100Z --job "$RZ"
  jqt "control-57 a backup an older headscale made: put back" "$STATE/job.json" '.state == "done" and .notes.check == "Whole · headscale 0.28.0 · 6 devices in it · 8 answer now"'
  # PostgreSQL: by hand.
  ro_env
  printf 'server_url: https://hs.example.net\ndatabase:\n  type: postgres\n  postgres:\n    host: localhost\n' > "$SYSD/etc/headscale/config.yaml"
  EXTRA="PATH=$JPATH $OTX $RX" run_helper restore nightly-20261210T034100Z --job "$RZ"
  jqt "control-58 PostgreSQL: by hand, the row's steps said, nothing changed" "$STATE/job.json" '.state == "failed" and .step == "check" and .detail == "headscale on homelab keeps its database in PostgreSQL, which the helper'"'"'s backups don'"'"'t hold, so nothing was changed. Upkeep'"'"'s Backups row has the steps to put one back by hand."'
  check "  (untouched)" untouchedro
  EXTRA="PATH=$JPATH $OTX" run_helper --print
  jqt "  onetap.sc: no ro on PostgreSQL" "$T/out" '.onetap.sc | has("ro") | not'
  rm -rf "$T/backups/nightly"
  printf '{"at":1765338060,"skipped":"postgres"}\n' > "$STATE/backup.json"
  EXTRA="PATH=$JPATH $OTX" run_helper --print
  jqt "  bl: none kept, PostgreSQL said" "$T/out" '.health.bl == {n: 0, pg: true}'
  # headscale not starting on the backup: today's back by itself.
  ro_env
  EXTRA="PATH=$JPATH $OTX $RX STUB_HS_START_FAILS=once $(rolist "$ROOTTMP/ro-after.json")" run_helper restore nightly-20261210T034100Z --job "$RZ"
  jqt "control-59 headscale not starting on it: today's back by itself, started, said" "$STATE/job.json" '.state == "failed" and .step == "putback"
    and .detail == "headscale didn'"'"'t start on the Dec 10, 3:41 AM backup, so today'"'"'s database went back by itself. headscale answers with all 10 devices." and (.log | length) > 0'
  check "  (today's database and its -wal back as they were at the stop; headscale running)" sh -c "test \"\$(cat '$DBF')\" = db-before && test \"\$(cat '$DBF-wal')\" = wal-before && test \"\$(cat '$T/log/hs.active')\" = 1 && test \$(grep -cx 'start headscale' '$T/log/systemctl.argv') = 2"
  check "  steps: ... restore, putback, failed" test "$(jobposts)" = "running:start running:check running:keep running:restore running:putback failed:putback"
  # The devices not coming back: today's back by itself.
  ro_env
  EXTRA="PATH=$JPATH $OTX $RX $(rolist "$ROOTTMP/ro-off.json")" run_helper restore nightly-20261210T034100Z --job "$RZ"
  jqt "control-60 devices not back within the wait: today's back by itself, said" "$STATE/job.json" '.state == "failed" and .step == "putback"
    and .detail == "Only 5 of 7 devices came back within 1 min on the Dec 10, 3:41 AM backup, so today'"'"'s database went back by itself. headscale answers with all 10 devices."'
  check "  (today's database back; the before copy still kept)" sh -c "test \"\$(cat '$DBF')\" = db-before && ls '$T/backups' | grep -q '^before-restore-'"
  jqt "  verify said how many as it waited" "$STATE/job.json" '.notes.verify == "5 of 7 devices back so far"'
  # One that reconnected in the last hour (flaky) may stay away.
  ro_env
  jq -n --argjson now "$(date +%s)" '{at: ($now - 60), e: {}, r: {"2": [$now - 100]}}' > "$STATE/sessions.json"
  EXTRA="PATH=$JPATH $OTX $RX $(rolist "$ROOTTMP/ro-flaky.json")" run_helper restore nightly-20261210T034100Z --job "$RZ"
  jqt "control-61 a flaky device not back: still done, counted" "$STATE/job.json" '.state == "done" and .notes.verify == "6 of 7 devices back"'
  # Killed after the stop: headscale started again on its own database.
  ro_env
  EXTRA="PATH=$JPATH $OTX $RX STUB_SIGNAL_ON_STOP=TERM $(rolist "$ROOTTMP/ro-after.json")" run_helper restore nightly-20261210T034100Z --job "$RZ"
  jqt "control-62 killed as headscale stopped: started again on its own database, said" "$STATE/job.json" '.state == "failed" and (.detail | startswith("It stopped partway, so headscale was started again, on its own database. Today'"'"'s is kept in "))'
  check "  (its database as it was, headscale running)" sh -c "test \"\$(cat '$DBF')\" = db-before && test \"\$(cat '$T/log/hs.active')\" = 1"
  # headscale not stopping: nothing put in.
  ro_env
  EXTRA="PATH=$JPATH $OTX $RX STUB_HS_STOP_FAILS=1" run_helper restore nightly-20261210T034100Z --job "$RZ"
  jqt "control-63 headscale not stopping: nothing put in, it runs on its own database" "$STATE/job.json" '.state == "failed" and .step == "restore" and (.detail | startswith("headscale couldn'"'"'t be stopped on homelab")) and (.detail | contains("so nothing was put in, and it runs on its own database"))'
  check "  (its database as it was)" test "$(cat "$DBF")" = db-before
  # Twice: once in 10 minutes; a job this helper didn't take; the lock held; the same ask again.
  ro_env
  jq -n --argjson now "$(date +%s)" '{ro: {at: ($now - 60), to: "nightly-20261211T034100Z"}}' > "$STATE/acts.json"
  EXTRA="PATH=$JPATH $OTX $RX" run_helper restore nightly-20261210T034100Z --job "$RZ"
  jqt "control-64 a restore a minute ago: once in 10 minutes, nothing changed" "$STATE/job.json" '.state == "failed" and .step == "check" and (.detail | startswith("A backup was put back on homelab from pingaling less than 10 minutes ago, so nothing was changed. Try again in "))'
  check "  (untouched)" untouchedro
  ro_env
  jq '.state = "done"' "$STATE/job.json" > "$T/j" && mv "$T/j" "$STATE/job.json"
  EXTRA="PATH=$JPATH $OTX $RX" run_helper restore nightly-20261210T034100Z --job "$RZ"
  check "control-65 run again for a job that's done: refused, nothing changed" sh -c "test $RC = 1 && grep -q \"That job wasn't taken by this helper from pingaling\" '$T/err'" && check "  (untouched)" untouchedro
  ro_env
  mkdir -p "$T/flockbin"
  printf '#!/bin/sh\nprintf "%%s\\n" "$*" >> "$STUB_DIR/flock.argv"\nexit 1\n' > "$T/flockbin/flock"
  chmod 755 "$T/flockbin/flock"
  EXTRA="PATH=$T/flockbin:$JPATH $OTX $RX" run_helper restore nightly-20261210T034100Z --job "$RZ"
  jqt "control-66 another run holding the lock: not beside it, nothing changed" "$STATE/job.json" '.state == "failed" and .step == "start" and (.detail | startswith("Another pingaling-helper run"))'
  check "  (untouched)" untouchedro
  ot_env
  mkbk nightly 20261210T034100Z db-from-backup 0.29.5
  ask restore nightly-20261210T034100Z
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "control-67 a signed restore ask: taken and started (restore <name> --job)" sh -c "test $(started) = 1 && grep -q 'restore nightly-20261210T034100Z --job $ASK' '$T/log/systemd-run.argv'"
  jqt "  onetap.sc.ro and bl.l: each backup by the name it takes, newest first" "$(lastpost)" '.onetap.sc.ro == true and .health.bl.l == [{f: "nightly-20261210T034100Z", at: 1796874060}]'
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "  the same ask again: not started twice" test "$(started)" = 1
  for bad in "nightly-2026121T034100Z" "weekly-20261210T034100Z" "nightly-20261210T034100Z/../x" "-"; do
    ot_env
    ask restore "$bad"
    EXTRA="PATH=$JPATH $OTX" run_helper report
    check "control-68 a restore ask naming $bad: ignored" test "$(started)" = 0
  done
  # By hand: the list, then one put back after a typed y, then --undo.
  ro_env
  mkdir -p "$T/backups/now"; mkbk now 20261212T090000Z db-from-backup-now 0.29.5
  EXTRA="$RX" run_helper restore
  check "control-69 restore by hand: lists them newest first, by name and time" sh -c "test $RC = 0 && grep -q '^  now-20261212T090000Z  *Dec 12, 9:00 AM$' '$T/out' && grep -q '^  nightly-20261210T034100Z  *Dec 10, 3:41 AM$' '$T/out' &&
    test \"\$(grep -n 'now-20261212' '$T/out' | cut -d: -f1)\" -lt \"\$(grep -n 'nightly-20261211' '$T/out' | cut -d: -f1)\""
  INPUT=$TYPED EXTRA="$RX $(rolist "$ROOTTMP/ro-after.json")" run_helper restore nightly-20261210T034100Z
  check "control-70 restore <name> by hand: asked first, then put back" sh -c "test $RC = 0 && grep -q 'Put the Dec 10, 3:41 AM backup back on homelab?' '$T/out' && test \"\$(cat '$DBF')\" = db-from-backup"
  EXTRA="$RX" run_helper restore --undo --yes
  check "control-71 restore --undo: today's from before put back, and the backup's kept in turn" sh -c "test $RC = 0 && test \"\$(cat '$DBF')\" = db-before && test \"\$(cat '$DBF-wal')\" = wal-before &&
    test \$(ls -d '$T/backups'/before-restore-* | wc -l) = 2 && grep -q 'The copy kept before the last restore is back on homelab: ' '$T/out'"
  EXTRA="$RX" run_helper restore nightly-20261210T034100Z --yes --job "$RZ"
  check "control-72 restore: bad arguments, usage" sh -c "test $RC = 2 && grep -q '^usage: pingaling-helper restore <backup> --job' '$T/err'"
  # A server's own headscale: a link in headscale's own folder (others may write it) is never read or written
  # through: checked before anything stops; one left as headscale stops or starts again, the same.
  ro_mf() { ro_env "$@"; chmod 0777 "$SYSD/var/lib/headscale"; printf 'SQLite format 3 SECRET-of-this-server\n' > "$T/secret"; }
  for where in '' -wal -shm; do
    ro_mf
    rm -f "$DBF$where"; ln -s "$T/secret" "$DBF$where"
    EXTRA="PATH=$JPATH $OTX $RX $(rolist "$ROOTTMP/ro-after.json")" run_helper restore nightly-20261210T034100Z --job "$RZ"
    jqt "control-73 restore, db.sqlite$where a link in headscale's own folder: refused at the check, nothing changed" "$STATE/job.json" '.state == "failed" and .step == "check"
      and .detail == ("headscale'"'"'s database at " + $db + " is reached through a link, so nothing was changed.")' --arg db "$DBF"
    check "  (nothing stopped; the link and what it points to untouched, never copied)" sh -c "test -L '$DBF$where' &&
      test \"\$(cat '$T/secret')\" = 'SQLite format 3 SECRET-of-this-server' && ! grep -rq SECRET '$T/backups' &&
      ! grep -qE '^(stop|start) headscale' '$T/log/systemctl.argv' 2>/dev/null && ! ls '$T/backups' | grep -q '^before-restore-'"
  done
  for where in '' -wal; do
    ro_mf
    mf_plant "$DBF$where"
    EXTRA="PATH=$JPATH $OTX $RX STUB_ON_STOP=$T/plant $(rolist "$ROOTTMP/ro-after.json")" run_helper restore nightly-20261210T034100Z --job "$RZ"
    jqt "control-74 restore, a link left at db.sqlite$where as headscale stops: the backup never put in through it, nor today's put back; said" "$STATE/job.json" '.state == "failed"
      and .step == "putback" and (.detail | startswith("The Dec 10, 3:41 AM backup couldn'"'"'t be put in place (headscale'"'"'s database is reached through a link), and putting today'"'"'s database back didn'"'"'t finish."))'
    check "  (the link and what it points to untouched, never copied; today's kept)" sh -c "test -L '$DBF$where' &&
      test \"\$(cat '$T/secret')\" = 'SQLite format 3 SECRET-of-this-server' && ! grep -rq SECRET '$T/backups' &&
      test \"\$(cat \"\$(ls -d '$T/backups'/before-restore-* | head -n 1)/db.sqlite\")\" = db-before"
  done
  for where in '' -wal; do
    ro_mf
    mf_plant "$DBF$where"
    EXTRA="PATH=$JPATH $OTX $RX STUB_HS_START_FAILS=once STUB_ON_START=$T/plant $(rolist "$ROOTTMP/ro-after.json")" run_helper restore nightly-20261210T034100Z --job "$RZ"
    jqt "control-75 restore's put-back, a link left at db.sqlite$where as headscale starts: today's never written through it; said" "$STATE/job.json" '.state == "failed"
      and .step == "putback" and (.detail | startswith("headscale didn'"'"'t start on the Dec 10, 3:41 AM backup, and putting today'"'"'s database back didn'"'"'t finish."))'
    check "  (the link and what it points to untouched, never copied)" sh -c "test -L '$DBF$where' &&
      test \"\$(cat '$T/secret')\" = 'SQLite format 3 SECRET-of-this-server' && ! grep -rq SECRET '$T/backups'"
  done
  ro_mf
  INPUT=$TYPED EXTRA="$RX $(rolist "$ROOTTMP/ro-after.json")" run_helper restore nightly-20261210T034100Z
  rm -f "$DBF"; ln -s "$T/secret" "$DBF"
  EXTRA="$RX" run_helper restore --undo --yes
  check "control-76 restore --undo, db.sqlite a link by then: refused at the check, said; never written through" sh -c "test $RC = 1 &&
    grep -qxF \"headscale's database at $DBF is reached through a link, so nothing was changed.\" '$T/err' && test -L '$DBF' &&
    test \"\$(cat '$T/secret')\" = 'SQLite format 3 SECRET-of-this-server' && ! grep -rq SECRET '$T/backups'"
  ro_mf
  EXTRA="PATH=$JPATH $OTX $RX $(rolist "$ROOTTMP/ro-after.json")" run_helper restore nightly-20261210T034100Z --job "$RZ"
  check "control-77 a good restore there: the backup's database renamed into place, its owner and mode today's, nothing of the copies left" sh -c "test $RC = 0 &&
    test \"\$(cat '$DBF')\" = db-from-backup && test ! -L '$DBF' && test ! -e '$DBF-wal' && test '$(mode "$DBF")' = 600 &&
    test -z \"\$(ls -a '$SYSD/var/lib/headscale' | grep pingaling)\""
fi

# --------------------------------------------------------- a removed watcher
section "a watcher that answers 404 for a day"
new_env
touch "$T/units/pingaling-helper.timer"
EXTRA="STUB_CODE=404" run_helper report
check "first 404: exit 1, still running" sh -c "test $RC = 1 && ! grep -qs disable '$T/log/systemctl.argv'"
jqt "first 404: the clock starts" "$STATE/last.json" '.code == 404 and (.nf | type) == "number" and (has("stopped") | not)'
run_helper status
check "status: says since when" grep -q 'The watcher has answered 404 since' "$T/out"
seed_last '{at: ($now - 60), code: 404, nf: ($now - 82800)}'
EXTRA="STUB_CODE=404" run_helper report
check "23 hours of 404: still running" sh -c "! grep -qs disable '$T/log/systemctl.argv' && ! grep -q 'Stopped' '$T/err'"
seed_last '{at: ($now - 60), code: 404, nf: ($now - 86460), okAt: ($now - 90000)}'
EXTRA="STUB_CODE=500" run_helper report
jqt "a 500 doesn't reset the clock" "$STATE/last.json" '.code == 500 and .nf < (now - 86400)'
EXTRA="STUB_CODE=404" run_helper report
check "24 hours of 404: disables its own timer" grep -qx 'disable --now pingaling-helper.timer' "$T/log/systemctl.argv"
check "24 hours of 404: logs the line" grep -qxF "$STOP_LINE" "$T/err"
jqt "24 hours of 404: noted as stopped" "$STATE/last.json" '(.stopped | type) == "number"'
check "files stay until uninstall" test -e "$ETC/config" -a -e "$T/bin/pingaling-helper"
run_helper status
check "status says the same" grep -qxF "$STOP_LINE" "$T/out"
EXTRA="STUB_CODE=404" run_helper report
check "stops only once" sh -c "test \"\$(grep -c disable '$T/log/systemctl.argv')\" = 1 && ! grep -q 'Stopped' '$T/err'"
run_helper report
jqt "a 200 resets the clock" "$STATE/last.json" '.code == 200 and ((has("nf") or has("stopped")) | not)'
run_helper status
check "status: no 404 lines after a 200" sh -c "! grep -q '404' '$T/out'"

new_env
touch "$T/cron.d/pingaling-helper"
seed_last '{at: ($now - 60), code: 404, nf: ($now - 86460)}'
EXTRA="STUB_CODE=404" run_helper report
check "cron install: removes its cron line instead" sh -c "test ! -e '$T/cron.d/pingaling-helper' && grep -qxF '$STOP_LINE' '$T/err'"
new_env
touch "$T/units/pingaling-helper.timer" "$T/units/pingaling-helper-backup.timer" "$T/cron.d/pingaling-helper-backup"
seed_last '{at: ($now - 60), code: 404, nf: ($now - 86460)}'
EXTRA="STUB_CODE=404" run_helper report
check "stopped over a gone watcher: the nightly backup goes on (its timer, its cron file)" \
  sh -c "! grep -q 'backup' '$T/log/systemctl.argv' && test -e '$T/cron.d/pingaling-helper-backup'"

# ---------------------------------------------------------- sha256 fallback
section "sha256 without sha256sum"
fn=$(sed -n '/^have() /p; /^sha256() {/,/^}/p' "$HELPER")
# A PATH with shasum and cut only: Linux has sha256sum in /usr/bin too.
NOSHA=$ROOTTMP/nosha; mkdir -p "$NOSHA"
for c in shasum cut; do ln -sf "$(command -v "$c")" "$NOSHA/$c"; done
got=$(env -i PATH="$NOSHA" /bin/bash -c "$fn"'
have sha256sum && exit 9
printf "%s|%s" 0123456789abcdef0123456789abcdef 203.0.113.20 | sha256 | cut -c1-16')
check "shasum -a 256 gives the same digest" test "$got" = "$(dg 203.0.113.20)"

# ------------------------------------------------------------------ Docker
section "Docker"
new_env 0.0.0.0:9090 docker headscale
seed_sessions
run_helper report
check "sent" test "$RC" = 0 -a "$(posts)" = 1
# But the access rules: this container's config isn't mounted or readable here, so the helper can't say
# where they are (no pol), where the .deb install reads its config and says none.
check "the same report as the .deb install (the access rules aside)" test "$(jq -cS 'del(.nodes[].r, .health.pol)' "$(lastpost)")" = "$(jq -cS 'del(.nodes[].r, .health.pol)' "$PRINT")"
jqt "  (the access rules: not said, never none, with its config unreadable)" "$(lastpost)" '(.health | has("pol") | not) and ($p[0].health.pol == {m: "file", none: true})' --slurpfile p "$PRINT"
check "listed through docker exec" grep -qx 'exec headscale headscale nodes list -o json' "$T/log/docker.argv"
check "version through docker exec" grep -qx 'exec headscale headscale version' "$T/log/docker.argv"
check "node store read inside the container's network (nsenter)" grep -q '^-t 4242 -n curl .*http://127.0.0.1:9090/debug/nodestore' "$T/log/nsenter.argv"

# ------------------------------------------- software around headscale (1.1.3)
section "software around headscale (1.1.3): Caddy, Headplane, Docker, Tailscale"
new_env
EXTRA="STUB_DOCKER_VERSION=29.9.3 STUB_DOCKER_PS=a1|ghcr.io/tale/headplane:0.7.2;b2|caddy:2.11-alpine;c3|nginx:1.27 STUB_CTR_CADDY=v2.11.9" run_helper --print
jqt "Docker's engine, Headplane from its image tag, Caddy inside its container, this server's Tailscale" "$T/out" \
  '.versions == {headscale: "0.29.6", helper: $hv, tailscale: "1.104.2", docker: "29.9.3", headplane: "0.7.2", caddy: "2.11.9"}' --arg hv "$HV"
check "Caddy asked inside its own container only" sh -c "grep -qx 'exec b2 caddy version' '$T/log/docker.argv' && ! grep -q 'exec c3' '$T/log/docker.argv'"
EXTRA="STUB_DOCKER_VERSION=29.9.3 STUB_DOCKER_PS=a1|ghcr.io/tale/headplane:0.7.2;b2|caddy:2.11-alpine STUB_CTR_CADDY=v2.11.9" run_helper report
jqt "sw.json: kept for the hour" "$STATE/sw.json" '(.at | type) == "number" and .docker == "29.9.3" and .caddy == "2.11.9"'
jqt "and sent in the report" "$(lastpost)" '.versions.docker == "29.9.3" and .versions.headplane == "0.7.2" and .versions.caddy == "2.11.9"'
N1=$(grep -c '^version ' "$T/log/docker.argv")
EXTRA="STUB_DOCKER_VERSION=30.0.0" run_helper report
jqt "the next minute: the hour's versions, not asked again" "$(lastpost)" '.versions.docker == "29.9.3" and .versions.headplane == "0.7.2"'
check "docker version asked once in the hour" test "$(grep -c '^version ' "$T/log/docker.argv")" = "$N1"
jq '.at -= 3700' "$STATE/sw.json" > "$T/sw" && mv "$T/sw" "$STATE/sw.json"
EXTRA="STUB_DOCKER_VERSION=30.0.0" run_helper report
jqt "an hour on: asked again (Headplane and Caddy gone)" "$(lastpost)" '.versions.docker == "30.0.0" and (.versions | has("headplane") or has("caddy") | not)'

new_env
EXTRA="STUB_DOCKER_VERSION=29.9.3 STUB_DOCKER_PS=a1|ghcr.io/tale/headplane:latest STUB_CTR_LABEL=v0.7.1" run_helper --print
jqt "Headplane on :latest: its image's version label" "$T/out" '.versions.headplane == "0.7.1"'

new_env
mkdir -p "$T/sw"; printf '#!/bin/sh\n[ "$1" = version ] && echo "v2.11.8 h1:abc="\n' > "$T/sw/caddy"; chmod 755 "$T/sw/caddy"
EXTRA="PATH=$T/sw:$TPATH STUB_DOCKER_VERSION=29.9.3 STUB_DOCKER_PS=b2|caddy:2" run_helper --print
jqt "Caddy's own program first; its container then isn't asked" "$T/out" '.versions.caddy == "2.11.8"'
check "no docker exec for Caddy" sh -c "! grep -q 'exec b2 caddy' '$T/log/docker.argv'"

new_env
EXTRA="STUB_DOCKER_PS=a1|ghcr.io/tale/headplane:0.7.2" run_helper --print
jqt "no Docker engine answering: no docker, no Headplane" "$T/out" '.versions | (has("docker") or has("headplane")) | not'

new_env
LIST=fail EXTRA="STUB_DOCKER_VERSION=29.9.3" run_helper report
jqt "headscale's list down: the health-only report still carries them" "$(lastpost)" '.nodes == [] and .versions.docker == "29.9.3" and .versions.tailscale == "1.104.2"'

# nginx and Traefik (1.3.5): their programs, else their containers' image tags.
new_env
EXTRA="STUB_DOCKER_VERSION=29.9.3 STUB_DOCKER_PS=web|nginx:1.27.3-alpine;edge|traefik:v3.2.1" run_helper --print
jqt "1.3.5: nginx and Traefik from their containers' image tags" "$T/out" '.versions.nginx == "1.27.3" and .versions.traefik == "3.2.1"'
mkdir -p "$T/sw"
printf '#!/bin/sh\n[ "$1" = -v ] && echo "nginx version: nginx/1.26.2 (Ubuntu)" >&2\n' > "$T/sw/nginx"
printf '#!/bin/sh\n[ "$1" = version ] && printf "Version:      3.3.4\\nCodename:     saint-nectaire\\nGo version:   go1.23.4\\n"\n' > "$T/sw/traefik"
chmod 755 "$T/sw/nginx" "$T/sw/traefik"
EXTRA="PATH=$T/sw:$TPATH STUB_DOCKER_VERSION=29.9.3 STUB_DOCKER_PS=web|nginx:1.27.3-alpine;edge|traefik:v3.2.1" run_helper --print
jqt "  their own programs first (nginx -v says it on stderr)" "$T/out" '.versions.nginx == "1.26.2" and .versions.traefik == "3.3.4"'
EXTRA="STUB_DOCKER_VERSION=29.9.3 STUB_DOCKER_PS=web|nginx:stable" run_helper --print
jqt "  a tag that isn't a version, and no label: no nginx" "$T/out" '.versions | has("nginx") | not'

# ---------------------------------------------------- server checks (1.3.5)
section "server checks (1.3.5): automatic updates, the firewall, container images"
new_env
mkdir -p "$SYSD/usr/bin" "$SYSD/etc/apt/apt.conf.d"
printf '#!/bin/sh\n' > "$SYSD/usr/bin/unattended-upgrade"; chmod 755 "$SYSD/usr/bin/unattended-upgrade"
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > "$SYSD/etc/apt/apt.conf.d/20auto-upgrades"
# apt's daily job runs from apt-daily-upgrade.timer under systemd (this made-up system has systemd).
AUTOX="STUB_ENABLED=apt-daily-upgrade.timer"
EXTRA="$AUTOX" run_helper report
jqt "apt: unattended-upgrades installed and set to run each day: on" "$(lastpost)" '.health.auto == {by: "unattended-upgrades", inst: true, on: true}'
jqt "  kept for the hour (chk.json)" "$STATE/chk.json" '(.at | type) == "number" and .auto.on == true'
printf 'APT::Periodic::Unattended-Upgrade "0";\n' > "$SYSD/etc/apt/apt.conf.d/20auto-upgrades"
EXTRA="$AUTOX" run_helper report
jqt "  the next minute: the hour's answer, not read again" "$(lastpost)" '.health.auto.on == true'
jq '.at -= 3700' "$STATE/chk.json" > "$T/c" && mv "$T/c" "$STATE/chk.json"
EXTRA="$AUTOX" run_helper report
jqt "  an hour on: read again, off now" "$(lastpost)" '.health.auto == {by: "unattended-upgrades", inst: true, on: false}'
# As apt's own daily job reads it (the VM test, 2026-11-27): the value apt ends up with (its files in order, the
# last one set winning, comments skipped, apt.conf last), and, with systemd, its daily timer on. --print reads it
# afresh each time here (no chk.json in the state).
new_env
mkdir -p "$SYSD/usr/bin" "$SYSD/etc/apt/apt.conf.d"
printf '#!/bin/sh\n' > "$SYSD/usr/bin/unattended-upgrade"; chmod 755 "$SYSD/usr/bin/unattended-upgrade"
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > "$SYSD/etc/apt/apt.conf.d/20auto-upgrades"
AD=$SYSD/etc/apt/apt.conf.d
for c in "apt-daily-upgrade.timer disabled or masked: it never runs, off||-|false" \
         "a later file says \"0\" (the last one set wins): off|$AUTOX|99-no-auto|APT::Periodic::Unattended-Upgrade \"0\";|false" \
         "  in apt's other spelling (keys ignore case): off|$AUTOX|99-no-auto|apt::periodic::unattended-upgrade \"0\";|false" \
         "  the same line commented out (// or #): still on|$AUTOX|99-no-auto|// APT::Periodic::Unattended-Upgrade \"0\";|true" \
         "  in a file apt skips (.disabled): still on|$AUTOX|99-no-auto.disabled|APT::Periodic::Unattended-Upgrade \"0\";|true" \
         "every 2 days (\"2d\"): on|$AUTOX|99-every-2|APT::Periodic::Unattended-Upgrade \"2d\";|true" \
         "\"always\": on|$AUTOX|99-always|APT::Periodic::Unattended-Upgrade \"always\";|true"; do
  IFS='|' read -r what x f line on <<EOF
$c
EOF
  rm -f "$AD"/99-*
  [ "$f" = - ] || printf '%s\n# %s\n' "$line" "${line#// }" > "$AD/$f"
  EXTRA="$x" run_helper --print
  jqt "apt: $what" "$T/out" '.health.auto == {by: "unattended-upgrades", inst: true, on: ($on == "true")}' --arg on "$on"
done
rm -f "$AD"/99-*
printf 'APT::Periodic::Unattended-Upgrade "0";\n' > "$SYSD/etc/apt/apt.conf"
EXTRA="$AUTOX" run_helper --print
jqt "apt: apt.conf, read after apt.conf.d, says \"0\": off" "$T/out" '.health.auto.on == false'
rm -f "$SYSD/etc/apt/apt.conf"; rm -rf "$SYSD/run/systemd"
run_helper --print
jqt "apt: no systemd (cron runs apt's daily job): on without the timer" "$T/out" '.health.auto.on == true'
new_env
run_helper --print
jqt "apt without unattended-upgrades: off, not installed" "$T/out" '.health.auto == {by: "unattended-upgrades", inst: false, on: false}'
# dnf-automatic.
for c in "the install timer|dnf-automatic-install.timer||true" "its timer, apply_updates = yes|dnf-automatic.timer|yes|true" \
         "its timer, downloads only|dnf-automatic.timer|no|false" "installed, no timer on|||false"; do
  IFS='|' read -r what units apply on <<EOF
$c
EOF
  new_env
  rm -f "$SYSD/var/lib/dpkg/status"; mkdir -p "$SYSD/var/lib/rpm" "$SYSD/etc/dnf"
  printf '[commands]\nupgrade_type = security\napply_updates = %s\n' "${apply:-no}" > "$SYSD/etc/dnf/automatic.conf"
  EXTRA="STUB_ENABLED=$units" run_helper --print
  jqt "dnf-automatic, $what: on $on" "$T/out" '.health.auto == {by: "dnf-automatic", inst: true, on: ($on == "true")}' --arg on "$on"
done
new_env
rm -f "$SYSD/var/lib/dpkg/status"; mkdir -p "$SYSD/var/lib/pacman/local"
run_helper --print
jqt "pacman: no automatic-updates check (nothing to say)" "$T/out" '.health | has("auto") | not'
# The firewall.
new_env
run_helper --print
jqt "no ufw, no firewalld: no firewall check" "$T/out" '.health | has("fw") | not'
mkdir -p "$SYSD/etc/ufw"; printf '# /etc/ufw/ufw.conf\nENABLED=yes\nLOGLEVEL=low\n' > "$SYSD/etc/ufw/ufw.conf"
run_helper --print
jqt "ufw on" "$T/out" '.health.fw == {by: "ufw", on: true}'
printf 'ENABLED=no\n' > "$SYSD/etc/ufw/ufw.conf"
run_helper --print
jqt "ufw installed, off" "$T/out" '.health.fw == {by: "ufw", on: false}'
rm -rf "$SYSD/etc/ufw"; mkdir -p "$SYSD/etc/firewalld"
EXTRA="STUB_FIREWALLD=active" run_helper --print
jqt "firewalld running: on" "$T/out" '.health.fw == {by: "firewalld", on: true}'
run_helper --print
jqt "firewalld stopped: off" "$T/out" '.health.fw == {by: "firewalld", on: false}'
# Container images: only while container health is on, a HEAD to each registry, every 6 hours.
IMGS=$ROOTTMP/img-digests.txt REG=$ROOTTMP/reg.txt
A64=$(printf 'a%.0s' $(seq 64)) B64=$(printf 'b%.0s' $(seq 64)) C64=$(printf 'c%.0s' $(seq 64)) D64=$(printf 'd%.0s' $(seq 64))
printf 'photos/app:latest photos/app@sha256:%s\nghcr.io/acme/wiki:2 ghcr.io/acme/wiki@sha256:%s\npostgres:16 postgres@sha256:%s\n' "$A64" "$B64" "$C64" > "$IMGS"
printf 'registry-1.docker.io/photos/app:latest sha256:%s\nghcr.io/acme/wiki:2 sha256:%s\n' "$A64" "$D64" > "$REG"
IMGX="STUB_DOCKER_PS=photos|photos/app:latest;wiki|ghcr.io/acme/wiki:2;db|postgres:16;wiki2|ghcr.io/acme/wiki:2;cache|redis@sha256:$C64;mine|myapp:dev STUB_IMG_DIGESTS=$IMGS STUB_REG=$REG"
new_env
EXTRA="$IMGX" run_helper report
jqt "container health off: no images, no registry asked" "$(lastpost)" '.health | has("images") | not'
check "  (nothing asked)" test ! -e "$T/log/reg.urls"
printf '{"on":true,"rc":{}}' > "$STATE/docker.json"
jq -c '. + {docker: true}' "$T/resp.json" > "$T/r" && mv "$T/r" "$T/resp.json"
EXTRA="$IMGX" run_helper report
jqt "on: wiki has a newer build under its tag; photos current; postgres not found, so skipped, not current; pinned and local ones not asked" "$(lastpost)" \
  '.health.images.n == 2 and .health.images.skip == 1 and .health.images.upd == [{c: "wiki", i: "ghcr.io/acme/wiki:2"}]'
check "  each image once, by HEAD, Docker Hub's short names as library/" sh -c "test \$(wc -l < '$T/log/reg.urls') -ge 3 &&
  grep -qx 'https://registry-1.docker.io/v2/library/postgres/manifests/16' '$T/log/reg.urls' &&
  grep -qx 'https://ghcr.io/v2/acme/wiki/manifests/2' '$T/log/reg.urls' &&
  ! grep -q 'redis\|myapp' '$T/log/reg.urls' && test \$(grep -c 'acme/wiki' '$T/log/reg.urls') = 2 &&
  grep -q ' -I ' '$T/log/curl.argv' && grep -q 'auth.registry.test/token' '$T/log/token.urls'"
N=$(wc -l < "$T/log/reg.urls" | tr -d ' ')
EXTRA="$IMGX" run_helper report
jqt "  the next minute: the 6 hours' answer, kept" "$(lastpost)" '.health.images.upd == [{c: "wiki", i: "ghcr.io/acme/wiki:2"}]'
check "  (no registry asked again)" test "$(wc -l < "$T/log/reg.urls" | tr -d ' ')" = "$N"
EXTRA="$IMGX" run_helper --print
check "--print never asks a registry" test "$(wc -l < "$T/log/reg.urls" | tr -d ' ')" = "$N"
# No registry answered (down, or the server offline): none of them counts as current (2026-11-27: it read
# "all current"), each one skipped.
EXTRA="PINGALING_HELPER_IMG_S=0 STUB_REG_DOWN=1 $IMGX" run_helper report
jqt "no registry answered: nothing counted, all 3 skipped" "$(lastpost)" '.health.images.n == 0 and .health.images.skip == 3 and .health.images.upd == []'
EXTRA="PINGALING_HELPER_IMG_S=0 $IMGX" run_helper report
jqt "  the registries answering again: 2 checked, postgres (no such tag there) still skipped" "$(lastpost)" '.health.images.n == 2 and .health.images.skip == 1'
printf '{"on":false}' > "$STATE/docker.json"
EXTRA="$IMGX" run_helper report
jqt "container health switched off: the images go too" "$(lastpost)" '.health | has("images") | not'
check "  (images.json removed)" test ! -e "$STATE/images.json"
# A tag pulled newer here since its container was made (docker pull, or docker compose pull without up -d; the VM
# test, 2026-11-27): `docker ps` shows only the image's id, and the container still runs the older build. It's judged
# by the image it runs (its own id's RepoDigests) and the tag it was made from (Config.Image).
E64=$(printf 'e%.0s' $(seq 64)) IMGS2=$ROOTTMP/img-digests2.txt REG2=$ROOTTMP/reg2.txt
printf 'sha256:%s nginx@sha256:%s\nnginx:1.30-alpine nginx@sha256:%s\n' "$E64" "$A64" "$B64" > "$IMGS2"
printf 'registry-1.docker.io/library/nginx:1.30-alpine sha256:%s\n' "$B64" > "$REG2"
new_env
printf '{"on":true,"rc":{}}' > "$STATE/docker.json"
jq -c '. + {docker: true}' "$T/resp.json" > "$T/r" && mv "$T/r" "$T/resp.json"
EXTRA="STUB_DOCKER_PS=web|${E64:0:12} STUB_CTR_RUNS=web=nginx:1.30-alpine=sha256:$E64 STUB_IMG_DIGESTS=$IMGS2 STUB_REG=$REG2" run_helper report
jqt "a tag pulled newer since its container was made (ps shows an id): it still runs the older build, so it waits" "$(lastpost)" \
  '.health.images.n == 1 and .health.images.upd == [{c: "web", i: "nginx:1.30-alpine"}]'
check "  (its registry asked for the tag it was made from)" grep -qx 'https://registry-1.docker.io/v2/library/nginx/manifests/1.30-alpine' "$T/log/reg.urls"
EXTRA="PINGALING_HELPER_IMG_S=0 STUB_DOCKER_PS=web|nginx:1.30-alpine STUB_IMG_DIGESTS=$IMGS2 STUB_REG=$REG2" run_helper report
jqt "  made again from the newer build: current" "$(lastpost)" '.health.images.n == 1 and .health.images.upd == []'
EXTRA="PINGALING_HELPER_IMG_S=0 STUB_DOCKER_PS=old|${E64:0:12} STUB_CTR_RUNS=old=$E64=sha256:$E64 STUB_IMG_DIGESTS=$IMGS2 STUB_REG=$REG2" run_helper report
jqt "  one made from an image id, not a tag: not asked about" "$(lastpost)" '.health.images.n == 0 and .health.images.upd == []'
# (1.3.17) Docker's containerd image store: a pulled image's id and RepoDigests are its index's, every platform's
# builds together. A tag rebuilt for another platform has a new index while this server's own build stays the same
# (as seen on a real server: nginx:1.30-alpine's Nov 24 and Nov 26 indexes name the same arm64 image). The container's
# own platform manifest (ImageManifestDescriptor) decides, against the registry's index, read by GET at most once a day.
REGIDX=$ROOTTMP/regidx; mkdir -p "$REGIDX"
# reg_idx <manifest digest>...: an index naming them, kept as the registry serves it; prints its digest.
reg_idx() {
  local j h
  j=$(printf '%s\n' "$@" | jq -Rcn '{schemaVersion: 2, mediaType: "application/vnd.oci.image.index.v1+json",
    manifests: [inputs | {mediaType: "application/vnd.oci.image.manifest.v1+json", digest: ., size: 1234}]}')
  h=$(printf '%s' "$j" | sha); printf '%s' "$j" > "$REGIDX/$h"; printf 'sha256:%s' "$h"
}
F64=$(printf 'f%.0s' $(seq 64)) P1=sha256:$(printf '1%.0s' $(seq 64)) P2=sha256:$(printf '2%.0s' $(seq 64)) P3=sha256:$(printf '3%.0s' $(seq 64))
IDX_NEW=$(reg_idx "$P1" "$P2") IDX_NEWER=$(reg_idx "$P1" "$P3")
IMGS3=$ROOTTMP/img-digests3.txt REG3=$ROOTTMP/reg3.txt
# The container runs the Nov 24 index (its id E64, pulled as A64); the registry's tag names the Nov 26 index now.
printf 'sha256:%s nginx@sha256:%s\n' "$E64" "$A64" > "$IMGS3"
printf 'registry-1.docker.io/library/nginx:1.30-alpine %s\n' "$IDX_NEW" > "$REG3"
CTRD="STUB_DOCKER_PS=web|${E64:0:12} STUB_CTR_RUNS=web=nginx:1.30-alpine=sha256:$E64 STUB_IMG_DIGESTS=$IMGS3 STUB_REG=$REG3 STUB_REG_IDX=$REGIDX"
new_env
printf '{"on":true,"rc":{}}' > "$STATE/docker.json"
jq -c '. + {docker: true}' "$T/resp.json" > "$T/r" && mv "$T/r" "$T/resp.json"
EXTRA="$CTRD STUB_CTR_PLAT=web=$P2" run_helper report
jqt "containerd store: the index moved, but it still names this server's own build (arm64): current" "$(lastpost)" \
  '.health.images.n == 1 and .health.images.upd == []'
check "  (its index read once, by GET, by digest, with the anonymous token)" sh -c "test \$(wc -l < '$T/log/reg.gets') = 1 &&
  grep -qx 'https://registry-1.docker.io/v2/library/nginx/manifests/$IDX_NEW' '$T/log/reg.gets'"
check "  (and kept in imgidx.json)" jq -e --arg d "$IDX_NEW" --arg p "$P2" '.["nginx:1.30-alpine"] | .d == $d and (.m | index($p)) != null' "$STATE/imgidx.json"
EXTRA="PINGALING_HELPER_IMG_S=0 $CTRD STUB_CTR_PLAT=web=$P2" run_helper report
jqt "  6 hours on, the same index: still current" "$(lastpost)" '.health.images.n == 1 and .health.images.upd == []'
check "  (no second GET: the kept index answers)" test "$(wc -l < "$T/log/reg.gets" | tr -d ' ')" = 1
# The tag moves again the same day, to an index without this server's build: no GET till a day after the last.
printf 'registry-1.docker.io/library/nginx:1.30-alpine %s\n' "$IDX_NEWER" > "$REG3"
EXTRA="PINGALING_HELPER_IMG_S=0 $CTRD STUB_CTR_PLAT=web=$P2" run_helper report
jqt "  moved again the same day: no GET (once a day an image), so the index digest decides: a newer build waits" "$(lastpost)" \
  '.health.images.upd == [{c: "web", i: "nginx:1.30-alpine"}]'
check "  (still one GET)" test "$(wc -l < "$T/log/reg.gets" | tr -d ' ')" = 1
EXTRA="PINGALING_HELPER_IMG_S=0 PINGALING_HELPER_IMG_GET_S=0 $CTRD STUB_CTR_PLAT=web=$P2" run_helper report
jqt "  a day on: read by GET, and it names another arm64 build: a newer build waits" "$(lastpost)" \
  '.health.images.n == 1 and .health.images.upd == [{c: "web", i: "nginx:1.30-alpine"}]'
check "  (the second GET, for the new index)" sh -c "test \$(wc -l < '$T/log/reg.gets') = 2 && tail -n 1 '$T/log/reg.gets' | grep -q '$IDX_NEWER\$'"
# An index whose bytes aren't its digest is never trusted.
printf '{"manifests":[{"digest":"%s"}]}' "$P2" > "$REGIDX/${F64}"
printf 'registry-1.docker.io/library/nginx:1.30-alpine sha256:%s\n' "$F64" > "$REG3"
EXTRA="PINGALING_HELPER_IMG_S=0 PINGALING_HELPER_IMG_GET_S=0 $CTRD STUB_CTR_PLAT=web=$P2" run_helper report
jqt "  an index whose bytes don't match its digest: not trusted, the index digest decides" "$(lastpost)" \
  '.health.images.upd == [{c: "web", i: "nginx:1.30-alpine"}]'
check "  (that failed GET counts for the day)" jq -e '.["nginx:1.30-alpine"] | .d == "" and .m == []' "$STATE/imgidx.json"
# One build under the tag (no index): the registry's digest is the platform manifest itself, no GET.
printf 'registry-1.docker.io/library/nginx:1.30-alpine %s manifest\n' "$P2" > "$REG3"
N=$(wc -l < "$T/log/reg.gets" | tr -d ' ')
EXTRA="PINGALING_HELPER_IMG_S=0 PINGALING_HELPER_IMG_GET_S=0 $CTRD STUB_CTR_PLAT=web=$P2" run_helper report
jqt "  one build, no index, and it's this server's: current" "$(lastpost)" '.health.images.n == 1 and .health.images.upd == []'
check "  (no GET)" test "$(wc -l < "$T/log/reg.gets" | tr -d ' ')" = "$N"
printf '{"on":false}' > "$STATE/docker.json"
EXTRA="$CTRD" run_helper report
check "  container health off: the kept indexes go with images.json" test ! -e "$STATE/imgidx.json"
# overlay2 (Docker's classic store, or Docker before 28): no platform manifest said, so no GET; the index digest decides.
printf 'registry-1.docker.io/library/nginx:1.30-alpine %s\n' "$IDX_NEW" > "$REG3"
new_env
printf '{"on":true,"rc":{}}' > "$STATE/docker.json"
jq -c '. + {docker: true}' "$T/resp.json" > "$T/r" && mv "$T/r" "$T/resp.json"
EXTRA="$CTRD" run_helper report
jqt "overlay2 store: no platform manifest, the index digest decides as before (a newer build waits)" "$(lastpost)" \
  '.health.images.n == 1 and .health.images.upd == [{c: "web", i: "nginx:1.30-alpine"}]'
check "  (no GET, no kept index)" sh -c "test ! -e '$T/log/reg.gets' && test ! -e '$STATE/imgidx.json'"
printf 'sha256:%s nginx@sha256:%s nginx@%s\n' "$E64" "$A64" "$IDX_NEW" > "$IMGS3"
EXTRA="PINGALING_HELPER_IMG_S=0 $CTRD" run_helper report
jqt "  overlay2 after docker pull (the same build gets the new index's digest too): current, no GET" "$(lastpost)" \
  '.health.images.n == 1 and .health.images.upd == []'
check "  (still no GET)" test ! -e "$T/log/reg.gets"
printf 'sha256:%s nginx@sha256:%s\n' "$E64" "$A64" > "$IMGS3"
EXTRA="PINGALING_HELPER_IMG_S=0 STUB_DOCKER_PODMAN=1 $CTRD STUB_CTR_PLAT=web=$P2" run_helper report
jqt "Podman (its inspect has no such field): the index digest decides as before, no GET" "$(lastpost)" \
  '.health.images.n == 1 and .health.images.upd == [{c: "web", i: "nginx:1.30-alpine"}]'
check "  (no GET)" test ! -e "$T/log/reg.gets"

# ------------------------------------------------------- WireGuard (1.2.0)
section "a plain WireGuard server (1.2.0): the peers wg lists"
# The fixtures' keys are made up (test/fixtures/wg-keys.env): SHA-256 of a test word, never a real key.
. "$FIX/wg-keys.env"
# wg_env [container]: a helper installed on a WireGuard server, its configs where wg-quick keeps them.
wg_env() {
  new_env '' wireguard "${1:-}"
  mkdir -p "$T/sys/etc/wireguard"
  cp "$FIX/wireguard/wg0.conf" "$FIX/wireguard/wg1.conf" "$T/sys/etc/wireguard/"
}
wid() { printf 'p%s' "$(printf '%s' "$1" | shasum -a 256 | cut -c1-16)"; }
wg_env
EXTRA="STUB_WG=$FIX/wg-dump.tsv" run_helper --print
WGP=$T/wg-print.json; cp "$T/out" "$WGP"
check "--print exits 0 and sends nothing" test "$RC" = 0 -a "$(posts)" = 0
jqt "v 1, seven peers on two interfaces, nothing else at the top (1.3: onetap too)" "$WGP" '.v == 1 and (.nodes | length) == 7 and .wg == {ifaces: ["wg0", "wg1"]} and (keys - ["v", "nodes", "wg", "versions", "selfUpdate", "health", "docker", "onetap"]) == []'
jqt "versions: the helper's alone (no headscale here)" "$WGP" '.versions == {helper: $hv}' --arg hv "$HV"
jqt "each id is p and 16 hex of the public key's SHA-256, never the key" "$WGP" \
  '([.nodes[].id] | sort) == ($ids | split(" ") | sort) and all(.nodes[]; .id | test("^p[0-9a-f]{16}$"))' \
  --arg ids "$(wid "$WGK_macbook_pro") $(wid "$WGK_iphone") $(wid "$WGK_nas_garage") $(wid "$WGK_dns_pi") $(wid "$WGK_unnamed") $(wid "$WGK_ipad") $(wid "$WGK_office_exit")"
jqt "names from the config's comments: Name =, begin/end, friendly_name, Client: x (id), Client x" "$WGP" \
  '[.nodes[].name] | sort == ["dns-pi", "ipad", "iphone", "macbook-pro", "nas-garage", "office-exit", $short]' --arg short "peer ${WGK_unnamed:0:8}"
jqt "a commented-out setting above [Peer] is not a name: that peer reads as its short key" "$WGP" \
  '.nodes[] | select(.id == $id) | .name == $short' --arg id "$(wid "$WGK_unnamed")" --arg short "peer ${WGK_unnamed:0:8}"
jqt "online: a handshake in the last 3 minutes (45 s, 110 s, 9 s, 170 s ago)" "$WGP" '[.nodes[] | select(.online) | .name] | sort == ["dns-pi", "iphone", "macbook-pro", "office-exit"]'
jqt "quiet: 14 minutes ago, 3 days ago, never" "$WGP" '[.nodes[] | select(.online | not) | .name] | sort == ["ipad", "nas-garage", $short]' --arg short "peer ${WGK_unnamed:0:8}"
NOW=$(date +%s)
jqt "hs: the last handshake's time; none for a peer that never made one" "$WGP" \
  '(.nodes | map({key: .name, value: .hs}) | from_entries) as $h | ($h["nas-garage"] - ($now - 840) | fabs) < 30 and ($h["ipad"] - ($now - 259200) | fabs) < 30 and $h[$short] == null' \
  --argjson now "$NOW" --arg short "peer ${WGK_unnamed:0:8}"
jqt "allowed addresses, a single host without its /32 or /128, a subnet as it is" "$WGP" \
  '(.nodes | map({key: .name, value: .ips}) | from_entries) as $a | $a["macbook-pro"] == ["10.8.0.2"] and $a["iphone"] == ["10.8.0.3", "fd42:42:42::3"] and $a["nas-garage"] == ["10.8.0.4", "192.168.50.0/24"]'
jqt "transfer counters, received and sent" "$WGP" '.nodes[] | select(.name == "macbook-pro") | .rx == 184467440 and .tx == 9876543210'
jqt "transfer counters past 2^40 stay whole" "$WGP" '.nodes[] | select(.name == "nas-garage") | .rx == 1099511627776 and .tx == 2199023255552'
jqt "where it connects from: the salted digest and the address (IPv4)" "$WGP" '.nodes[] | select(.name == "macbook-pro") | .ep == [$d] and .eip == "203.0.113.24"' --arg d "$(dg 203.0.113.24)"
jqt "two peers behind one address share its digest" "$WGP" '(.nodes[] | select(.name == "dns-pi") | .ep) == [$d]' --arg d "$(dg 203.0.113.24)"
jqt "an IPv6 endpoint counts by its /64" "$WGP" '.nodes[] | select(.name == "nas-garage") | .ep == [$d] and .eip == "2001:db8:51:7::9"' --arg d "$(dg 2001:db8:51:7)"
jqt "a LAN endpoint, or none, is no address" "$WGP" '[.nodes[] | select(.name == "ipad" or (.name | startswith("peer "))) | has("ep") or has("eip")] == [false, false]'
jqt "health: this server's own, with nothing of headscale's" "$WGP" '.health | .disk == 41 and .memTotal == 3800 and (has("svc") or has("hsLocal") or has("backup") | not)'
check "the interface's private key, the preshared key and the public keys never leave wg" sh -c "! grep -qF -e '$WGK_priv0' -e '$WGK_priv1' -e '$WGK_psk_iphone' -e '$WGK_macbook_pro' -e '$WGK_pub0' '$WGP'"
check "headscale wasn't asked anything" test ! -e "$T/log/headscale.argv"

EXTRA="STUB_WG=$FIX/wg-dump.tsv" run_helper report
check "report: sent" test "$RC" = 0 -a "$(posts)" = 1
check "the same report as --print" test "$(jq -cS 'del(.nodes[].hs)' "$(lastpost)")" = "$(jq -cS 'del(.nodes[].hs)' "$WGP")"
check "no secret in what was sent, nor in anything kept" sh -c "! grep -rqF -e '$WGK_priv0' -e '$WGK_priv1' -e '$WGK_psk_iphone' '$T/log' '$STATE' '$T/tmp'"
check "asked wg for the dump once a run (--print, then report), and nothing else" test "$(cat "$T/log/wg.argv")" = "$(printf 'show all dump\nshow all dump')"
EXTRA="STUB_WG=$FIX/wg-dump.tsv" run_helper status
check "status: a WireGuard server, and nothing of headscale's backups or updates" sh -c "grep -qx '  wireguard:  on this server' '$T/out' && ! grep -q 'backup:' '$T/out' && ! grep -q 'headscale' '$T/out'"

wg_env
EXTRA="STUB_WG=$FIX/wg-quiet.tsv" run_helper report
jqt "every peer quiet (idle, no keepalive): still the whole list, nobody online, sent" "$(lastpost)" '(.nodes | length) == 4 and all(.nodes[]; .online == false) and .wg.ifaces == ["wg0"]'
check "and said nothing of a misread" sh -c "! grep -q 'no device online' '$T/err'"

wg_env
EXTRA="STUB_WG=$FIX/wg-nopeers.tsv" run_helper report
jqt "an interface with no peers: an empty list, its interface named" "$(lastpost)" '.nodes == [] and .wg == {ifaces: ["wg0"]} and (.health | type) == "object"'

wg_env
EXTRA="STUB_WG=$FIX/wg-none.tsv" run_helper report
check "no interface up: still sent" test "$RC" = 0 -a "$(posts)" = 1
jqt "no interface up: no peers, no interfaces, the health still" "$(lastpost)" '.nodes == [] and .wg == {ifaces: []} and .health.disk == 41'
check "no interface up: the log says so" grep -qx "pingaling-helper: no WireGuard interface is up here; the report says so" "$T/err"

wg_env
run_helper report
check "wg didn't answer: still sent" test "$RC" = 0 -a "$(posts)" = 1
jqt "wg didn't answer: said as read false, never as an interface gone" "$(lastpost)" '.nodes == [] and .wg == {ifaces: [], read: false} and .health.disk == 41'
check "wg didn't answer: the log says so" grep -qx "pingaling-helper: wg didn't answer here; sent this server's health and no peers this minute" "$T/err"

# In a container (wg-easy and the like): wg and the config are read inside it.
wg_env wg-easy
mkdir -p "$T/ctr/etc/wireguard"; cp "$FIX/wireguard/wg0.conf" "$T/ctr/etc/wireguard/"; rm -rf "$T/sys/etc/wireguard"
EXTRA="STUB_WG=$FIX/wg-dump.tsv STUB_CTR_ROOT=$T/ctr" run_helper report
check "container: sent" test "$RC" = 0 -a "$(posts)" = 1
check "container: wg asked inside it" grep -qx 'exec wg-easy wg show all dump' "$T/log/docker.argv"
check "container: the config read inside it" grep -qx 'exec wg-easy cat /etc/wireguard/wg0.conf' "$T/log/docker.argv"
jqt "container: wg0's names; wg1's config isn't there, so its peer reads as its short key" "$(lastpost)" \
  '([.nodes[].name] | sort) == ["dns-pi", "ipad", "iphone", "macbook-pro", "nas-garage", $a, $b]' --arg a "peer ${WGK_unnamed:0:8}" --arg b "peer ${WGK_office_exit:0:8}"
EXTRA="STUB_WG=$FIX/wg-dump.tsv" run_helper status
check "container: status names it" grep -qx '  wireguard:  in the container wg-easy' "$T/out"

# headscale's commands have nothing to do here.
wg_env
for c in "backup" "update headscale" "rollback headscale"; do
  # shellcheck disable=SC2086
  EXTRA="STUB_WG=$FIX/wg-dump.tsv" run_helper $c
  check "$c: refused on a WireGuard server, nothing touched" sh -c "test $RC = 1 && grep -q \"This helper watches a WireGuard server: there's no headscale here\" '$T/err' && test ! -e '$T/backups' && test ! -e '$T/log/systemctl.argv'"
done

# A big server: 300 peers, the first 256 reported, inside the watcher's limit.
wg_env
{ head -n 1 "$FIX/wg-dump.tsv"
  i=0; while [ "$i" -lt 300 ]; do
    printf 'wg0\t%s\t(none)\t203.0.%d.%d:51820\t10.8.%d.%d/32,fd42:42:42::%x/128\t@-%d@\t%d\t%d\toff\n' \
      "$(printf 'big-%04d' "$i" | shasum -a 256 | cut -c1-43)=" $((i / 250)) $((i % 250 + 1)) $((i / 250)) $((i % 250 + 2)) "$i" $((i * 7)) $((i * 1000003)) $((i * 2000003))
    i=$((i + 1))
  done; } > "$T/wg-big.tsv"
EXTRA="STUB_WG=$T/wg-big.tsv" run_helper report
jqt "300 peers: the first 256, every one listed with an id and a name" "$(lastpost)" '(.nodes | length) == 256 and all(.nodes[]; (.id | test("^p[0-9a-f]{16}$")) and (.name | startswith("peer ")))'
check "300 peers: says the rest are left out" grep -q 'wg lists more than 256 peers' "$T/err"
check "300 peers: inside the watcher's 64 KiB" test "$(wc -c < "$(lastpost)" | tr -d ' ')" -le 65536

# ------------------------------------------------- a plain machine (1.3.12)
section "a plain helper's machine (1.3.12, Tailscale or NetBird): its own health, no devices"
# plain_env: a helper installed on one of the owner's own machines on a tailnet: KIND=plain, named for its device
# (nas-garage), nothing of headscale's on it.
plain_env() {
  new_env '' plain
  sed -i.bak "s/^NAME=.*/NAME='nas-garage'/" "$ETC/config" && rm -f "$ETC/config.bak"
  rm -rf "$T/sys/etc/headscale" "$T/sys/var/lib/headscale"
}
plain_env
run_helper --print
PLP=$T/plain-print.json; cp "$T/out" "$PLP"
check "--print exits 0 and sends nothing" test "$RC" = 0 -a "$(posts)" = 0
jqt "v 1, no devices, nothing of headscale's or WireGuard's at the top" "$PLP" \
  '.v == 1 and .nodes == [] and (keys - ["v", "nodes", "versions", "selfUpdate", "health", "docker", "onetap"]) == [] and (has("wg") or has("self") or has("update") or has("jobs") or has("rollback") | not)'
jqt "versions: the software it runs and the helper's own, never headscale's" "$PLP" '.versions.helper == $hv and (.versions | has("headscale") | not)' --arg hv "$HV"
jqt "health: this machine's own (disk, memory, updates), with nothing of headscale's" "$PLP" \
  '.health | .disk == 41 and .memTotal == 3800 and (.updates | type) == "number" and (has("svc") or has("hsLocal") or has("backup") | not)'
check "headscale wasn't asked anything, nor its node store, and no device was pinged" sh -c "test ! -e '$T/log/headscale.argv' && ! grep -q nodestore '$T/log/curl.argv' 2>/dev/null && test ! -e '$T/log/pinged'"
run_helper report
check "report: sent" test "$RC" = 0 -a "$(posts)" = 1
check "the same report as --print" test "$(jq -cS 'del(.health.images)' "$(lastpost)")" = "$(jq -cS 'del(.health.images)' "$PLP")"
printf '{"ok":true,"stored":true,"latest":{"docker":"29.2.1","caddy":"2.11.0","nginx":"1.28.0"},"helper":{"version":"%s","sha256":"x"}}' "$HV" > "$T/resp.json"
run_helper report
jqt "the watcher's answer names no headscale on a tailnet: Docker's, Caddy's and nginx's newest kept for their updates" "$STATE/latest.json" \
  '. == {docker: "29.2.1", caddy: "2.11.0", nginx: "1.28.0"}'
run_helper status
check "status: the machine it watches, and nothing of headscale's backups or updates" sh -c "grep -qx '  watches:    nas-garage, one of your machines (no headscale here)' '$T/out' &&
  ! grep -q -e '^  backup:' -e '^  update:' -e '^  network:' -e '^  headscale:' '$T/out'"
for c in "update headscale" "rollback headscale"; do
  plain_env
  # shellcheck disable=SC2086
  run_helper $c
  check "$c: refused on a plain machine, nothing touched" sh -c "test $RC = 1 && grep -q \"This helper watches nas-garage as one of your machines: there's no headscale here to\" '$T/err' && test ! -e '$T/backups' && test ! -e '$T/log/systemctl.argv'"
done
# 1.3.14: with no headscale here, a job's last words start with our own "Nothing", capitalized; a unit's name stays.
check "lead: \"Nothing new failed\" where it starts a sentence, a unit's name as it is" bash -c "eval \"\$(grep -E '^(failed_words|lead)\\(\\)' '$HELPER')\"
  test \"\$(lead \"\$(failed_words '')\")\" = 'Nothing new failed' && test \"\$(lead \"\$(failed_words media-sync.service)\")\" = 'media-sync.service failed since'"
# 1.3.13: a backup there is NetBird's server's, when one runs there; none does here.
plain_env
run_helper backup
check "backup: refused on a plain machine with no NetBird server, nothing touched" sh -c "test $RC = 1 &&
  grep -qx \"This helper watches nas-garage as one of your machines: there's no headscale or NetBird server here to back up.\" '$T/err' && test ! -e '$T/backups'"
if [ -n "$OSSL" ]; then
  plain_env; sj_trust
  sjob update 0.29.6 1111111111111111
  EXTRA="$SJX" run_helper report
  jqt "a headscale install handed to a plain machine: refused in its own words, nothing started" "$STATE/job.json" \
    '.id == "1111111111111111" and .state == "failed" and .detail == "There'"'"'s no headscale on nas-garage to update, so nothing was changed."'
  check "  (nothing started)" test ! -e "$T/log/systemd-run.argv"
fi
if [ -n "$OSSL" ]; then
  # The One-taps: a machine's own go through as anywhere; Update Tailscale and Back up now are refused there.
  plain_env
  printf '%s iPhone\n' "$KA" > "$ETC/trusted"; chmod 0600 "$ETC/trusted"
  printf 'ID=ubuntu\nVERSION_ID="24.04"\n' > "$SYSD/etc/os-release"
  ask tailscale 1.106.1
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "an Update Tailscale ask: refused, in its own words" "$STATE/job.json" '.id == $id and .state == "failed" and (.detail | startswith("One-tap doesn'"'"'t update Tailscale on nas-garage"))' --arg id "$ASK"
  ask backup -
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "a Back up now ask: refused, no headscale or NetBird server here" "$STATE/job.json" '.id == $id and .state == "failed" and .detail == "There'"'"'s no headscale or NetBird server on nas-garage to back up, so nothing was changed."' --arg id "$ASK"
  check "  (neither started anything)" test "$(started)" = 0
  ask security 3
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "a security fixes ask: taken and started, as on any server" "$STATE/job.json" '.id == $id and .state == "running" and .kind == "security"' --arg id "$ASK"
  check "  (started apart from the report)" test "$(started)" = 1
else
  echo "  skip  no OpenSSL 3 on this machine: the plain machine's One-tap checks need it"
fi

# ------------------------------------------- a self-hosted NetBird server (1.3.13)
section "a self-hosted NetBird server on a plain machine (1.3.13): found, reported, backed up, updated"
# nb_env [combined|split]: a plain helper's machine with NetBird's own setup in docker compose ($T/nb): the combined
# server with Traefik and the dashboard, NetBird's images tagged latest (NetBird's getting-started); or the older one,
# management, signal, relay, the dashboard, Caddy and coturn, NetBird's images pinned to 0.59.1. Its data in $T/nbdata.
NBP="$STUBS/nb:$JPATH"
NBJ=0b0b0b0b0b0b0b01 NBK=0b0b0b0b0b0b0b02
nb_env() {
  plain_env
  NBD=$T/nb NBDATA=$T/nbdata
  mkdir -p "$NBD/certs" "$NBDATA" "$SYSD/proc/4242/root/go/bin"
  if [ "${1:-combined}" = combined ]; then
    printf 'services:\n  traefik:\n    image: traefik:v3.7.18\n    container_name: netbird-traefik\n  dashboard:\n    image: netbirdio/dashboard:latest\n    container_name: netbird-dashboard\n  netbird-server:\n    image: netbirdio/netbird-server:latest\n    container_name: netbird-server\n    volumes:\n      - netbird_data:/var/lib/netbird\n      - ./config.yaml:/etc/netbird/config.yaml\n' > "$NBD/docker-compose.yml"
    printf 'server:\n  listenAddress: ":80"\n  exposedAddress: "https://netbird.example.net:443"\n  dataDir: "/var/lib/netbird"\n  store:\n    engine: "sqlite"\n    encryptionKey: "made-up-key="\n' > "$NBD/config.yaml"
    printf 'netbird-traefik|traefik|traefik:v3.7.18|sha256:aaa1|running\nnetbird-dashboard|dashboard|netbirdio/dashboard:latest|sha256:dda1|running\nnetbird-server|netbird-server|netbirdio/netbird-server:latest|sha256:5591|running\n' > "$T/nb.ctrs"
    printf 'traefik:v3.7.18|sha256:aaa1\nnetbirdio/dashboard:latest|sha256:dda1\nnetbirdio/netbird-server:latest|sha256:5591\n' > "$T/nb.images"
    printf 'made-up build info: github.com/netbirdio/netbird/version.version=0.59.1 -X main.commit=0a1b2c3\n' > "$SYSD/proc/4242/root/go/bin/netbird-server"
    NBX="STUB_NB_CTRS=$T/nb.ctrs STUB_NB_IMAGES=$T/nb.images STUB_NB_REG=$T/nb.reg STUB_NB_DIR=$NBD STUB_NB_FILES=$NBD/docker-compose.yml STUB_NB_MOUNTS=$NBDATA|/var/lib/netbird;$NBD/config.yaml|/etc/netbird/config.yaml"
    NBS=netbird-server
  else
    printf 'services:\n  caddy:\n    image: caddy\n  dashboard:\n    image: netbirdio/dashboard:v2.20.1\n  signal:\n    image: netbirdio/signal:0.59.1\n  relay:\n    image: netbirdio/relay:0.59.1\n  management:\n    image: netbirdio/management:0.59.1\n  coturn:\n    image: coturn/coturn\n' > "$NBD/docker-compose.yml"
    printf '{"StoreConfig":{"Engine":"sqlite"},"Datadir":"/var/lib/netbird"}\n' > "$NBD/management.json"
    printf 'netbird-caddy-1|caddy|caddy|sha256:cad1|running\nnetbird-dashboard-1|dashboard|netbirdio/dashboard:v2.20.1|sha256:dd20|running\nnetbird-signal-1|signal|netbirdio/signal:0.59.1|sha256:5191|running\nnetbird-relay-1|relay|netbirdio/relay:0.59.1|sha256:7e91|running\nnetbird-management-1|management|netbirdio/management:0.59.1|sha256:3a91|running\nnetbird-coturn-1|coturn|coturn/coturn|sha256:c071|running\n' > "$T/nb.ctrs"
    printf 'caddy:latest|sha256:cad1\nnetbirdio/dashboard:v2.20.1|sha256:dd20\nnetbirdio/signal:0.59.1|sha256:5191\nnetbirdio/relay:0.59.1|sha256:7e91\nnetbirdio/management:0.59.1|sha256:3a91\ncoturn/coturn:latest|sha256:c071\n' > "$T/nb.images"
    NBX="STUB_NB_SERVER=netbird-management-1 STUB_NB_CTRS=$T/nb.ctrs STUB_NB_IMAGES=$T/nb.images STUB_NB_REG=$T/nb.reg STUB_NB_DIR=$NBD STUB_NB_FILES=$NBD/docker-compose.yml STUB_NB_ARGS=--port=80 STUB_NB_MOUNTS=$NBDATA|/var/lib/netbird;$NBD/management.json|/etc/netbird/management.json"
    NBS=netbird-management-1
  fi
  printf 'NETBIRD_MGMT_API_ENDPOINT=https://netbird.example.net\nAUTH_AUTHORITY=https://netbird.example.net/oauth2\n' > "$NBD/dashboard.env"
  printf 'NB_AUTH_SECRET=made-up-secret\n' > "$NBD/.env"
  printf 'private key of another service\n' > "$NBD/certs/key.pem"
  printf '{"letsencrypt":"made-up"}\n' > "$NBD/acme.json"
  printf 'SQLite format 3 (store, 6 peers)\n' > "$NBDATA/store.db"
  printf 'SQLite format 3 (idp, 2 users)\n' > "$NBDATA/idp.db"
  printf 'SQLite format 3 (events)\n' > "$NBDATA/events.db"
  printf 'made-up GeoLite\n' > "$NBDATA/GeoLite2-City_20261101.mmdb"
  printf 'netbirdio/netbird-server:0.60.2 sha256:5602\nnetbirdio/netbird-server:0.59.1 sha256:5591\nnetbirdio/dashboard:latest sha256:dda2\nnetbirdio/management:0.60.2 sha256:3a02\nnetbirdio/signal:0.60.2 sha256:5102\nnetbirdio/relay:0.60.2 sha256:7e02\n' > "$T/nb.reg"
  printf '{"ok":true,"stored":true,"latest":{"netbird":"0.60.2"},"helper":{"version":"%s","sha256":"x"}}' "$HV" > "$T/resp.json"
}
# nb_seed <id> <kind> <to>: the job.json a taken ask leaves (job_take's), for running the job by itself.
nb_seed() { jq -n --arg id "$1" --arg kind "$2" --arg to "$3" --argjson at "$(date +%s)" '{id: $id, to: $to, state: "running", step: "start", at: $at, kind: $kind, ok: true}' > "$STATE/job.json"; }
nb_untouched() { test ! -e "$T/log/nbcompose.argv" && test ! -e "$T/log/nbtag.argv" && test ! -e "$T/log/nbpull.argv" && cmp -s "$NBDATA/store.db" "$T/store.was" 2>/dev/null; }

# The report: its version, how it runs, its backup's state.
nb_env
EXTRA="PATH=$NBP $NBX" run_helper report
jqt "report: NetBird's version (its images tagged latest: read from its program's build info, as a file)" "$(lastpost)" '.versions.netbird == "0.59.1"'
jqt "  how it runs: docker compose, the combined server, its store in SQLite" "$(lastpost)" '.onetap.nb == "compose" and .onetap.nbset == "combined" and .onetap.nbdb == "sqlite"'
jqt "  no nightly backup scheduled here yet: said (off)" "$(lastpost)" '.health.backup == {off: true}'
jqt "  NetBird's newest from the watcher's answer kept, for update netbird" "$STATE/latest.json" '.netbird == "0.60.2"'
check "  read hourly into nb.json; nothing pulled, nothing asked of NetBird" sh -c "jq -e '.how == \"compose\" and .v == \"0.59.1\" and .img == \"sha256:5591\" and .tag == \"latest\"' '$STATE/nb.json' >/dev/null &&
  test ! -e '$T/log/nbpull.argv' && test ! -e '$T/log/nb.urls' && ! grep -q '^exec' '$T/log/docker.argv'"
: > "$T/units/pingaling-helper-backup.timer"
rm -f "$STATE/nb.json"
EXTRA="PATH=$NBP $NBX" run_helper report
jqt "  its nightly backup scheduled, none made yet: no note (Upkeep says the first one tonight)" "$(lastpost)" '.health | has("backup") | not'
EXTRA="PATH=$NBP $NBX" run_helper status
check "status: NetBird, how it runs, its backups" sh -c "grep -qx '  netbird:    NetBird 0.59.1, docker compose, the combined server' '$T/out' && grep -q '^  backup:     none yet' '$T/out'"
nb_env
sed -i.bak 's|netbirdio/netbird-server:latest|netbirdio/netbird-server:0.59.4|' "$T/nb.ctrs"; rm -f "$SYSD/proc/4242/root/go/bin/netbird-server"
EXTRA="PATH=$NBP $NBX" run_helper report
jqt "  its image tagged 0.59.4: that version, compose" "$(lastpost)" '.versions.netbird == "0.59.4" and .onetap.nb == "compose"'
nb_env
sed -i.bak 's|netbirdio/netbird-server:latest|ghcr.io/netbirdio/netbird-server:0.59|' "$T/nb.ctrs"
EXTRA="PATH=$NBP $NBX" run_helper report
jqt "  ghcr.io's, pinned to a tag the helper doesn't move (0.59): pinned" "$(lastpost)" '.onetap.nb == "pinned"'
nb_env
rm -f "$SYSD/proc/4242/root/go/bin/netbird-server"; printf 'netbirdio/netbird-server:0.59.2|sha256:5591\n' >> "$T/nb.images"
EXTRA="PATH=$NBP $NBX" run_helper report
jqt "  a version tag on the image it runs (the update pulls by version): that version" "$(lastpost)" '.versions.netbird == "0.59.2"'
nb_env
rm -f "$SYSD/proc/4242/root/go/bin/netbird-server"
EXTRA="PATH=$NBP $NBX" run_helper report
jqt "  no version to read: none (so no Upkeep row), how it runs still said" "$(lastpost)" '(.versions | has("netbird") | not) and .onetap.nb == "compose"'
nb_env split
EXTRA="PATH=$NBP $NBX" run_helper report
jqt "the older setup (management, signal, relay, coturn): split, its version from its tag" "$(lastpost)" '.versions.netbird == "0.59.1" and .onetap.nbset == "split" and .onetap.nb == "compose"'
nb_env
EXTRA="PATH=$NBP $NBX STUB_NB_NOCOMPOSE=1" run_helper report
jqt "started with docker run: docker" "$(lastpost)" '.onetap.nb == "docker"'
rm -f "$STATE/nb.json"
EXTRA="PATH=$NBP $NBX STUB_NB_K8S=1" run_helper report
jqt "  a Kubernetes pod's: k8s, and no backup note (its store isn't on this disk)" "$(lastpost)" '.onetap.nb == "k8s" and (.health | has("backup") | not)'
nb_env
sed -i.bak 's/engine: "sqlite"/engine: "postgres"/' "$NBD/config.yaml"
EXTRA="PATH=$NBP $NBX" run_helper report
jqt "its store in PostgreSQL (config.yaml): nbdb postgres" "$(lastpost)" '.onetap.nbdb == "postgres"'
rm -f "$STATE/nb.json"
EXTRA="PATH=$NBP $NBX STUB_NB_ENV=NETBIRD_STORE_ENGINE=mysql" run_helper report
jqt "  the container's own environment wins: mysql" "$(lastpost)" '.onetap.nbdb == "mysql"'
nb_env
printf 'netbird-client|netbird|netbirdio/netbird:latest|sha256:c11e|running\n' > "$T/nb.ctrs"
EXTRA="PATH=$NBP $NBX" run_helper report
jqt "NetBird's client in a container isn't its server: nothing of NetBird's" "$(lastpost)" '(.versions | has("netbird") | not) and (.onetap | has("nb") | not) and (.health | has("backup") | not)'
# A systemd service of it (a program put in place by hand).
nb_env
printf 'netbird-traefik|traefik|traefik:v3.7.18|sha256:aaa1|running\n' > "$T/nb.ctrs"
mkdir -p "$SYSD/usr/local/bin" "$SYSD/etc/netbird" "$SYSD/srv/nb"
printf 'build: github.com/netbirdio/netbird/version.version=0.58.3\n' > "$SYSD/usr/local/bin/netbird-mgmt"
printf '{"StoreConfig":{"Engine":"sqlite"},"Datadir":"/srv/nb"}\n' > "$SYSD/etc/netbird/management.json"
printf 'SQLite format 3 (store)\n' > "$SYSD/srv/nb/store.db"
printf '/usr/local/bin/netbird-mgmt management --config /etc/netbird/management.json' > "$T/nb.exec"
NBU="STUB_NB_UNIT=netbird-management STUB_NB_EXECF=$T/nb.exec"
EXTRA="PATH=$NBP $NBX $NBU" run_helper report
jqt "a systemd service (netbird-management): systemd, the older setup, its version from its program" "$(lastpost)" '.onetap.nb == "systemd" and .onetap.nbset == "split" and .versions.netbird == "0.58.3"'
EXTRA="PATH=$NBP $NBX $NBU" run_helper backup
check "  backed up from its own folders (Datadir in its config)" sh -c "test $RC = 0 && tar -tzf \"\$(ls -d '$T/backups/nightly'/netbird-*.tar.gz)\" | grep -qx './config/management.json'"

# The nightly backup: its store (SQLite's online copy, checked) and its own config files, nothing else.
nb_env
EXTRA="PATH=$NBP $NBX" run_helper backup
NBA=$(ls -d "$T/backups/nightly"/netbird-*.tar.gz 2>/dev/null | head -1)
check "backup: exit 0, one archive, said with its size and devices" sh -c "test $RC = 0 && test -n '$NBA' && grep -Eq '^Backed up NetBird \\([0-9]+ KB, 6 devices\\): $T/backups/nightly/netbird-[0-9]{8}T[0-9]{6}Z\\.tar\\.gz\$' '$T/out'"
tar -tzf "$NBA" > "$T/nb.list" 2>/dev/null
check "  its store and its built-in sign-in's users, copied online with sqlite3's .backup, each checked" sh -c "grep -qx './store.db' '$T/nb.list' && grep -qx './idp.db' '$T/nb.list' &&
  test \$(grep -c '^-readonly .*store.db .backup' '$T/log/sqlite3.argv') = 1 && test \$(grep -c 'PRAGMA integrity_check' '$T/log/sqlite3.argv') = 2"
check "  its config files: compose, config.yaml, dashboard.env, .env" sh -c "for f in docker-compose.yml config.yaml dashboard.env .env; do grep -qx \"./config/\$f\" '$T/nb.list' || exit 1; done"
check "  never another service's keys or certificates, the activity log or the GeoLite files" sh -c "! grep -Eq 'key\\.pem|acme\\.json|certs|events\\.db|GeoLite' '$T/nb.list'"
check "  root's alone (0600 in 0700), kept on this machine" test "$(mode "$NBA")$(mode "$T/backups/nightly")" = 600700
jqt "  backup.json: done, its size and devices" "$STATE/backup.json" '.ok == true and .nodes == 6 and .bytes > 0'
mkdir -p "$T/x" && tar -xzf "$NBA" -C "$T/x" ./backup.json 2>/dev/null
jqt "  and in the archive: NetBird's version and setup" "$T/x/backup.json" '.netbird == "0.59.1" and .set == "combined" and .nodes == 6'
EXTRA="PATH=$NBP $NBX" run_helper report
jqt "  the report says how it went" "$(lastpost)" '.health.backup | .ok == true and .nodes == 6'
for i in $(seq 1 15); do : > "$T/backups/nightly/netbird-202611$(printf '%02d' "$i")T033000Z.tar.gz"; done
EXTRA="PATH=$NBP $NBX" run_helper backup
check "  the newest 14 stay" test "$(ls "$T/backups/nightly" | grep -c '^netbird-')" = 14
nb_env
EXTRA="PATH=$NBP $NBX STUB_SQLITE_CHECK=corrupt" run_helper backup
jqt "  a copy that fails sqlite's check: failed, in its words" "$STATE/backup.json" '.ok == false and .why == "the copy of store.db failed sqlite'"'"'s integrity check (corrupt)."'
nb_env
sed -i.bak 's/engine: "sqlite"/engine: "postgres"/' "$NBD/config.yaml"
EXTRA="PATH=$NBP $NBX" run_helper backup
check "  its store in PostgreSQL: skipped, exit 0, its own tools" sh -c "test $RC = 0 && grep -qx 'NetBird keeps its store in PostgreSQL here; back it up with your own tools. Nothing was copied.' '$T/out' && test ! -d '$T/backups/nightly'"
jqt "  noted as skipped" "$STATE/backup.json" '.skipped == "postgres"'
nb_env
EXTRA="PATH=$NBP $NBX STUB_NB_K8S=1" run_helper backup
check "  Kubernetes: refused, in plain words" sh -c "test $RC = 1 && grep -q \"NetBird's server here runs in Kubernetes, so its store isn't on this machine's own disk\" '$T/err'"

# 1.3.17 review: its config and store on its container's mounts are never reached through a link (its container can
# write those folders: a link there could point anywhere on this machine). nb_ctr: the container's own view of its
# config in $T/ctr; a file of this machine's own in $T/secret.
nb_ctr() {
  mkdir -p "$T/ctr/etc/netbird"
  { printf '# the container own\n'; cat "$NBD/config.yaml"; } > "$T/ctr/etc/netbird/config.yaml"
  printf 'SQLite format 3 SECRET-of-this-machine\n' > "$T/secret"
}
nb_arx() { rm -rf "$T/x"; mkdir -p "$T/x"; tar -xzf "$(ls "$T/backups/nightly"/netbird-*.tar.gz 2>/dev/null | head -n 1)" -C "$T/x" 2>/dev/null || true; }
nb_env; nb_ctr
EXTRA="PATH=$NBP $NBX STUB_CTR_ROOT=$T/ctr" run_helper backup
nb_arx
check "backup, its config (a mount of the one file) plain: copied from its own folder, as it is, nothing left out" sh -c "test $RC = 0 &&
  cmp -s '$T/x/config/config.yaml' '$NBD/config.yaml' && ! grep -q '^Left out' '$T/out' && ! grep -q '^exec netbird-server cat' '$T/log/docker.argv'"
nb_env; nb_ctr
rm -f "$NBD/config.yaml"; ln -s "$T/secret" "$NBD/config.yaml"
EXTRA="PATH=$NBP $NBX STUB_CTR_ROOT=$T/ctr" run_helper backup
nb_arx
check "  its config a link (to a file of this machine's): read inside its container instead, never through the link" sh -c "test $RC = 0 &&
  head -n 1 '$T/x/config/config.yaml' | grep -qx '# the container own' && grep -qx 'exec netbird-server cat /etc/netbird/config.yaml' '$T/log/docker.argv' &&
  ! grep -rq SECRET-of-this-machine '$T/x' && ! grep -q '^Left out' '$T/out'"
nb_env; nb_ctr
rm -f "$NBD/config.yaml"; ln -s "$T/secret" "$NBD/config.yaml"
EXTRA="PATH=$NBP $NBX" run_helper backup
nb_arx
check "  and none inside it: left out, and said; the rest backed up" sh -c "test $RC = 0 && test ! -e '$T/x/config/config.yaml' && test -s '$T/x/store.db' &&
  grep -qx 'Left out of the backup: config.yaml (reached through a link, and not readable inside its container).' '$T/out' && ! grep -rq SECRET-of-this-machine '$T/x'"
jqt "  (in backup.json too)" "$STATE/backup.json" '.ok == true and .left == "config.yaml (reached through a link, and not readable inside its container)"'
nb_env; nb_ctr
rm -f "$NBDATA/store.db"; ln -s "$T/secret" "$NBDATA/store.db"
EXTRA="PATH=$NBP $NBX" run_helper backup
check "  its store a link: never opened; the backup fails, and says why" sh -c "test $RC = 1 && grep -qxF \"The backup failed: NetBird's store.db is reached through a link.\" '$T/err' &&
  ! grep -q 'store.db .backup' '$T/log/sqlite3.argv' 2>/dev/null && ! grep -rq SECRET-of-this-machine '$T/backups' 2>/dev/null"
nb_env; nb_ctr
mkdir -p "$T/varlib"; ln -s "$NBDATA" "$T/varlib/netbird"
EXTRA="PATH=$NBP $NBX STUB_NB_MOUNTS=$T/varlib|/var/lib;$NBD/config.yaml|/etc/netbird/config.yaml" run_helper backup
check "  its data folder a link on the way (a wider mount): the same" sh -c "test $RC = 1 && grep -qxF \"The backup failed: NetBird's store.db is reached through a link.\" '$T/err' &&
  ! grep -q 'store.db .backup' '$T/log/sqlite3.argv' 2>/dev/null"
nb_env
EXTRA="PATH=$NBP $NBX STUB_DD=busybox" run_helper backup
nb_arx
check "  a dd without nofollow (busybox's): backed up all the same (cp -P and sqlite3 from their own folders, no dd)" sh -c "test $RC = 0 &&
  test -s '$T/x/store.db' && cmp -s '$T/x/config/config.yaml' '$NBD/config.yaml' && grep -q '^-readonly ./store.db .backup' '$T/log/sqlite3.argv'"
# Back up now (backup --job), from pingaling: its own folder, its words.
nb_env
nb_seed "$NBK" backup -
EXTRA="PATH=$NBP $NBX" run_helper backup --job "$NBK"
check "Back up now: each step, then done" test "$(jobposts)" = "running:start running:backup running:verify done:verify"
jqt "  in its words, kept in now/ with the last 3" "$STATE/job.json" '.state == "done" and (.detail | test("^Backed up nas-garage just now: [0-9]+ KB, 6 devices\\. It.s kept on nas-garage with the last 3 from pingaling, never sent anywhere\\.$"))'
check "  (the archive in now/, none in nightly/)" sh -c "ls '$T/backups/now' | grep -Eq '^netbird-[0-9]{8}T[0-9]{6}Z\\.tar\\.gz\$' && test ! -d '$T/backups/nightly'"

# update netbird: backed up, NetBird's own images pulled by version, recreated, checked.
nb_env
cp "$NBDATA/store.db" "$T/store.was"
nb_seed "$NBJ" netbird 0.60.2
EXTRA="PATH=$NBP $NBX" run_helper update netbird --to 0.60.2 --job "$NBJ"
check "update netbird: exit 0" test "$RC" = 0
check "  each step said, as it went" test "$(jobposts)" = "running:start running:check running:install running:verify done:verify"
jqt "  done, in its words" "$STATE/job.json" '.state == "done" and .detail == "NetBird 0.60.2 is running on nas-garage, and its management answers."'
jqt "  each step's note" "$STATE/job.json" '(.notes.check | test("^Backed up its store \\([0-9]+ KB, 6 devices\\) · pulled NetBird.s 0\\.60\\.2 images · its management answers$")) and .notes.install == "dashboard, netbird-server recreated" and .notes.verify == "Version 0.60.2 · every NetBird container running · its management answers"'
check "  NetBird's server's image pulled by its version, its dashboard's latest; never Traefik's" test "$(tr '\n' ' ' < "$T/log/nbpull.argv")" = "netbirdio/dashboard:latest netbirdio/netbird-server:0.60.2 "
check "  latest moved onto 0.60.2 here (the compose file untouched)" sh -c "grep -qx 'netbirdio/netbird-server:0.60.2 netbirdio/netbird-server:latest' '$T/log/nbtag.argv' && grep -q 'image: netbirdio/netbird-server:latest' '$NBD/docker-compose.yml'"
check "  only NetBird's own containers recreated, nothing else started" test "$(cat "$T/log/nbcompose.argv")" = "up -d --force-recreate --no-deps dashboard netbird-server"
check "  netbird-server runs 0.60.2's image; Traefik as it was" sh -c "grep -qx 'netbird-server|netbird-server|netbirdio/netbird-server:latest|sha256:5602|running' '$T/log/nb/ctrs' && grep -qx 'netbird-traefik|traefik|traefik:v3.7.18|sha256:aaa1|running' '$T/log/nb/ctrs'"
NBB=$(ls -d "$T/backups"/netbird-0.59.1-* 2>/dev/null | head -1)
check "  its own backup first: the store, the sign-in's users, its config, the images each service ran" sh -c "test -n '$NBB' && test -s '$NBB/store.db' && test -s '$NBB/idp.db' && test -s '$NBB/config/config.yaml' &&
  grep -qx 'netbird-server|netbird-server|netbirdio/netbird-server:latest|netbird-server|sha256:5591' '$NBB/svcs' && test ! -e '$NBB/config/acme.json'"
check "  (0700, root's alone)" test "$(mode "$NBB")" = 700
check "  its management asked through the web server here (as the world asks it)" grep -q '^https://netbird.example.net/api/instance netbird.example.net:443:127.0.0.1$' "$T/log/nb.urls"
jqt "  acts.json: the try, worked" "$STATE/acts.json" '.nb.to == "0.60.2" and .nb.ok == true'
EXTRA="PATH=$NBP $NBX ${OTX:-}" run_helper report
jqt "  the next report: NetBird 0.60.2 (a version tag on its image now), its try in onetap.acts" "$(lastpost)" '.versions.netbird == "0.60.2" and (.onetap.acts.nb.ok == true or $o == "")' --arg o "$OSSL"
# An older server's management (no /api/instance): its 401 on /api/users/current counts.
nb_env
nb_seed "$NBJ" netbird 0.60.2
EXTRA="PATH=$NBP $NBX STUB_NB_API=404" run_helper update netbird --to 0.60.2 --job "$NBJ"
jqt "  a server older than /api/instance: its /api/users/current 401 says it answers" "$STATE/job.json" '.state == "done"'
# Not healthy after: the old images and the store from before the update go back by themselves.
nb_env
cp "$NBDATA/store.db" "$T/store.was"
nb_seed "$NBJ" netbird 0.60.2
EXTRA="PATH=$NBP $NBX STUB_NB_BAD_ID=sha256:5602 STUB_NB_MIGRATE=$NBDATA/store.db PINGALING_HELPER_NB_WAIT=2 PINGALING_HELPER_NB_GAP=0" run_helper update netbird --to 0.60.2 --job "$NBJ"
jqt "unhealthy after: 0.59.1 and its store put back by itself, in plain words" "$STATE/job.json" '.state == "failed" and .step == "putback" and .detail == "NetBird 0.60.2 wasn'"'"'t healthy on nas-garage (its management answers 502), so the helper put 0.59.1 and its store back, and it runs. Try again in an hour."'
check "  latest back on the old images, the store as it was before (the new version's change gone)" sh -c "grep -qx 'sha256:5591 netbirdio/netbird-server:latest' '$T/log/nbtag.argv' && grep -qx 'sha256:dda1 netbirdio/dashboard:latest' '$T/log/nbtag.argv' &&
  cmp -s '$NBDATA/store.db' '$T/store.was' && grep -qx 'netbird-server|netbird-server|netbirdio/netbird-server:latest|sha256:5591|running' '$T/log/nb/ctrs'"
check "  its server stopped for the store, then both recreated again" test "$(tr '\n' ';' < "$T/log/nbcompose.argv")" = "up -d --force-recreate --no-deps dashboard netbird-server;stop netbird-server;up -d --force-recreate --no-deps dashboard netbird-server;"
jqt "  its last log lines kept, for What now?" "$STATE/job.json" '(.log | length) >= 1'
jqt "  acts.json: the try didn't work" "$STATE/acts.json" '.nb.to == "0.60.2" and .nb.ok == false'
nb_seed "$NBJ" netbird 0.60.2
EXTRA="PATH=$NBP $NBX" run_helper update netbird --to 0.60.2 --job "$NBJ"
jqt "  asked again within the hour: rests, nothing changed" "$STATE/job.json" '.state == "failed" and .step == "check" and (.detail | test("^Updating NetBird to 0\\.60\\.2 didn.t work on nas-garage less than an hour ago\\. Nothing was changed; it can be tried again in ([0-9]+ min|1 h)\\.$"))'
nb_env
nb_seed "$NBJ" netbird 0.60.2
EXTRA="PATH=$NBP $NBX STUB_NB_DOWN_AFTER_UP=1 PINGALING_HELPER_NB_WAIT=1 PINGALING_HELPER_NB_GAP=0" run_helper update netbird --to 0.60.2 --job "$NBJ"
jqt "  the put-back didn't fix it either: said, with its container's last log lines to read" "$STATE/job.json" '.state == "failed" and .step == "putback" and .fix == "sudo docker logs --tail 50 netbird-server" and (.detail | startswith("NetBird 0.60.2 wasn'"'"'t healthy on nas-garage (its management doesn'"'"'t answer), and putting 0.59.1 back didn'"'"'t fix it."))'
# The older setup, its images pinned to 0.59.1: the compose file moves to 0.60.2, and back on failure.
nb_env split
cp "$NBD/docker-compose.yml" "$T/compose.was"
nb_seed "$NBK" netbird 0.60.2
EXTRA="PATH=$NBP $NBX" run_helper update netbird --to 0.60.2 --job "$NBK"
jqt "split, pinned: done" "$STATE/job.json" '.state == "done" and .notes.install == "management, relay, signal recreated"'
check "  management, signal and relay set to 0.60.2 in its compose file; the dashboard, Caddy and coturn as they were" sh -c "
  grep -qx '    image: netbirdio/management:0.60.2' '$NBD/docker-compose.yml' && grep -qx '    image: netbirdio/signal:0.60.2' '$NBD/docker-compose.yml' &&
  grep -qx '    image: netbirdio/relay:0.60.2' '$NBD/docker-compose.yml' && grep -qx '    image: netbirdio/dashboard:v2.20.1' '$NBD/docker-compose.yml' &&
  grep -qx '    image: caddy' '$NBD/docker-compose.yml' && test \"\$(tr '\n' ' ' < '$T/log/nbpull.argv')\" = 'netbirdio/signal:0.60.2 netbirdio/relay:0.60.2 netbirdio/management:0.60.2 '"
nb_env split
cp "$NBD/docker-compose.yml" "$T/compose.was"
nb_seed "$NBK" netbird 0.60.2
EXTRA="PATH=$NBP $NBX STUB_NB_BAD_ID=sha256:3a02 PINGALING_HELPER_NB_WAIT=2 PINGALING_HELPER_NB_GAP=0" run_helper update netbird --to 0.60.2 --job "$NBK"
check "  unhealthy: its compose file back as it was, management on 0.59.1 again" sh -c "cmp -s '$NBD/docker-compose.yml' '$T/compose.was' &&
  grep -qx 'netbird-management-1|management|netbirdio/management:0.59.1|sha256:3a91|running' '$T/log/nb/ctrs'"
jqt "  in its words" "$STATE/job.json" '.state == "failed" and .step == "putback" and (.detail | test("^NetBird 0\\.60\\.2 wasn.t healthy on nas-garage \\(its management answers 502\\), so the helper put 0\\.59\\.1 and its store"))'
# 1.3.17 review: the update's backup and put-back never reach its config or store through a link its container left.
nb_env; nb_ctr
rm -f "$NBDATA/store.db"; ln -s "$T/secret" "$NBDATA/store.db"
nb_seed "$NBJ" netbird 0.60.2
EXTRA="PATH=$NBP $NBX" run_helper update netbird --to 0.60.2 --job "$NBJ"
jqt "update netbird, its store a link: refused before anything changes, saying why" "$STATE/job.json" '.state == "failed" and .step == "check" and .detail == "The backup before the update didn'"'"'t finish on nas-garage (NetBird'"'"'s store.db is reached through a link), so nothing was changed."'
check "  (never opened; nothing pulled, recreated or written)" sh -c "! grep -q 'store.db .backup' '$T/log/sqlite3.argv' 2>/dev/null && test ! -e '$T/log/nbcompose.argv' &&
  test ! -e '$T/log/nbpull.argv' && test \"\$(cat '$T/secret')\" = 'SQLite format 3 SECRET-of-this-machine'"
nb_env; nb_ctr
rm -f "$NBD/config.yaml"; ln -s "$T/secret" "$NBD/config.yaml"
nb_seed "$NBJ" netbird 0.60.2
EXTRA="PATH=$NBP $NBX" run_helper update netbird --to 0.60.2 --job "$NBJ"
NBB=$(ls -d "$T/backups"/netbird-0.59.1-* 2>/dev/null | head -1)
jqt "  its config a link, none inside its container: updated; left out of its backup, and its note says so" "$STATE/job.json" '.state == "done" and (.notes.check | endswith(" · left out: config.yaml"))'
check "  (never copied)" sh -c "test -n '$NBB' && test ! -e '$NBB/config/config.yaml' && ! grep -rq SECRET-of-this-machine '$NBB'"
nb_env; nb_ctr
cp "$NBDATA/store.db" "$T/store.was"
nb_seed "$NBJ" netbird 0.60.2
EXTRA="PATH=$NBP $NBX STUB_NB_BAD_ID=sha256:5602 STUB_NB_PLANT=$NBDATA/store.db|$T/secret PINGALING_HELPER_NB_WAIT=2 PINGALING_HELPER_NB_GAP=0" run_helper update netbird --to 0.60.2 --job "$NBJ"
jqt "  unhealthy after, its store left a link by the new version: 0.59.1 back, its store never written through the link; said" "$STATE/job.json" '.state == "failed" and .step == "putback" and .detail == "NetBird 0.60.2 wasn'"'"'t healthy on nas-garage (its management answers 502). 0.59.1 runs again, but its store wasn'"'"'t put back: it'"'"'s reached through a link." and (.notes.putback | startswith("Its store wasn'"'"'t put back: it'"'"'s reached through a link. The backup is in "))'
NBB=$(ls -d "$T/backups"/netbird-0.59.1-* 2>/dev/null | head -1)
check "  (what it points to untouched, the link left as it is, the backup kept; 0.59.1 running)" sh -c "test \"\$(cat '$T/secret')\" = 'SQLite format 3 SECRET-of-this-machine' &&
  test -L '$NBDATA/store.db' && cmp -s '$NBB/store.db' '$T/store.was' && grep -qx 'netbird-server|netbird-server|netbirdio/netbird-server:latest|sha256:5591|running' '$T/log/nb/ctrs'"
# Refused before anything changes, each in its own words.
for c in "docker run|0.60.2|STUB_NB_NOCOMPOSE=1|start|NetBird's server on nas-garage was started with docker run, not docker compose, so nothing was changed. Update it the way it was started." \
         "Kubernetes|0.60.2|STUB_NB_K8S=1|start|NetBird's server on nas-garage runs in Kubernetes, so nothing was changed. Update it with your cluster's own tools." \
         "its store in MySQL|0.60.2|STUB_NB_ENV=NB_STORE_ENGINE=mysql|start|NetBird on nas-garage keeps its store in MySQL, which the helper can't back up or put back, so nothing was changed. Back it up, then update NetBird by hand." \
         "a new major version|1.0.0||start|NetBird 1.0.0 is a new major version (from 0.59.1), which wants its release notes read first. Nothing was changed; read them, then update it by hand." \
         "an older version|0.58.0||start|NetBird 0.58.0 is older than 0.59.1, which runs on nas-garage now, so nothing was changed." \
         "the dashboard restarting|0.60.2|STUB_NB_CRASH_ID=sha256:dda1|check|Nothing was changed on nas-garage: dashboard isn't running right now. Its last log lines say why:" \
         "its management failing now|0.60.2|STUB_NB_API=503|check|Nothing was changed on nas-garage: its management answers 503 right now. Its last log lines say why:"; do
  IFS='|' read -r what to x step words <<EOF2
$c
EOF2
  nb_env
  cp "$NBDATA/store.db" "$T/store.was"
  nb_seed "$NBJ" netbird "$to"
  # shellcheck disable=SC2086
  EXTRA="PATH=$NBP $NBX $x" run_helper update netbird --to "$to" --job "$NBJ"
  jqt "refused, $what: in its words" "$STATE/job.json" '.state == "failed" and .step == $s and .detail == $w' --arg s "$step" --arg w "$words"
  check "  (nothing pulled, recreated or written)" nb_untouched
done
nb_env
sed -i.bak 's|netbirdio/netbird-server:latest|netbirdio/netbird-server:0.59|' "$T/nb.ctrs"
nb_seed "$NBJ" netbird 0.60.2
EXTRA="PATH=$NBP $NBX" run_helper update netbird --to 0.60.2 --job "$NBJ"
jqt "refused, pinned to 0.59: in its words" "$STATE/job.json" '.state == "failed" and .detail == "NetBird'"'"'s images on nas-garage are pinned to 0.59 in its compose file, which the helper doesn'"'"'t move, so nothing was changed. Update them there by hand."'
nb_env
nb_seed "$NBJ" netbird 0.59.1
EXTRA="PATH=$NBP $NBX" run_helper update netbird --to 0.59.1 --job "$NBJ"
jqt "the version that runs: done, nothing to do" "$STATE/job.json" '.state == "done" and .detail == "NetBird 0.59.1 already runs on nas-garage."'
nb_env
nb_seed "$NBJ" netbird 0.60.3
EXTRA="PATH=$NBP $NBX" run_helper update netbird --to 0.60.3 --job "$NBJ"
jqt "its images not out yet: nothing changed, in plain words" "$STATE/job.json" '.state == "failed" and .step == "check" and (.detail | test("^NetBird.s 0\\.60\\.3 images aren.t ready yet \\(.+\\), so nothing was changed\\. They usually follow within a day\\.$"))'
check "  (nothing recreated, no tag moved)" sh -c "test ! -e '$T/log/nbcompose.argv' && test ! -e '$T/log/nbtag.argv'"
plain_env
EXTRA="PATH=$NBP" run_helper update netbird --to 0.60.2 --yes
check "no NetBird server here: by hand, refused, in plain words" sh -c "test $RC = 1 && grep -qx \"There's no NetBird server on nas-garage for the helper to update, so nothing was changed.\" '$T/err'"
EXTRA="PATH=$NBP" run_helper update netbird --to latest
check "  --to that isn't a version: usage" test "$RC" = 2

if [ -n "$OSSL" ]; then
  # The signed asks: Update NetBird and Back up now go to NetBird's server's own commands, apart from the report.
  nb_env
  printf '%s iPhone\n' "$KA" > "$ETC/trusted"; chmod 0600 "$ETC/trusted"
  printf 'ID=ubuntu\nVERSION_ID="24.04"\n' > "$SYSD/etc/os-release"
  ask netbird 0.60.2
  EXTRA="PATH=$NBP $OTX $NBX" run_helper report
  check "a signed netbird ask: its own update netbird --to 0.60.2 --job, apart from the report" grep -q -- "--unit pingaling-helper-netbird-$ASK .* $T/bin/pingaling-helper update netbird --to 0.60.2 --job $ASK\$" "$T/log/systemd-run.argv"
  ask backup -
  EXTRA="PATH=$NBP $OTX $NBX" run_helper report
  check "  a Back up now ask on a machine with NetBird's server: started" grep -q -- "--unit pingaling-helper-backup-$ASK .* $T/bin/pingaling-helper backup --job $ASK\$" "$T/log/systemd-run.argv"
  # A system One-tap leaves alone (Synology) doesn't stop NetBird's images; its own updates stay refused.
  mkdir -p "$SYSD/etc.defaults" && printf 'productversion="7.2.2"\n' > "$SYSD/etc.defaults/VERSION"
  ask netbird 0.60.2
  EXTRA="PATH=$NBP $OTX $NBX" run_helper report
  jqt "  on Synology DSM: Update NetBird taken" "$STATE/job.json" '.id == $id and .state == "running" and .kind == "netbird"' --arg id "$ASK"
  ask security 3
  EXTRA="PATH=$NBP $OTX $NBX" run_helper report
  jqt "  (its security fixes still DSM's own)" "$STATE/job.json" '.id == $id and .state == "failed" and (.detail | test("Synology DSM"))' --arg id "$ASK"
  for t in "netbird|latest" "netbird|v0.60.2" "netbird|-"; do
    nb_env
    printf '%s iPhone\n' "$KA" > "$ETC/trusted"; chmod 0600 "$ETC/trusted"
    ask "${t%%|*}" "${t#*|}"
    EXTRA="PATH=$NBP $OTX $NBX" run_helper report
    check "  a netbird ask naming '${t#*|}': ignored, nothing started" sh -c "test ! -e '$T/log/systemd-run.argv' && grep -q \"doesn't do; ignored\" '$T/err'"
  done
  ot_env
  ask netbird 0.60.2
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "a netbird ask on headscale's server: refused, nothing started" "$STATE/job.json" '.id == $id and .state == "failed" and .detail == "There'"'"'s no NetBird server on homelab for the helper to update, so nothing was changed."' --arg id "$ASK"
  # The words fit the app's 200 characters with a 40-character name.
  nb_env; sed -i.bak "s/^NAME=.*/NAME='a-very-long-server-name-for-the-test-box'/" "$ETC/config"
  nb_seed "$NBJ" netbird 0.60.2
  EXTRA="PATH=$NBP $NBX STUB_NB_DOWN_AFTER_UP=1 PINGALING_HELPER_NB_WAIT=1 PINGALING_HELPER_NB_GAP=0" run_helper update netbird --to 0.60.2 --job "$NBJ"
  jqt "  the words fit 200 characters (the put-back didn't fix it, a 40-character name): $(jq -r '.detail | length' "$STATE/job.json") characters" "$STATE/job.json" '(.detail | length) <= 200 and ([(.notes // {})[] | length] | all(. <= 160))'
  nb_env; sed -i.bak "s/^NAME=.*/NAME='a-very-long-server-name-for-the-test-box'/" "$ETC/config"
  nb_seed "$NBJ" netbird 0.60.2
  EXTRA="PATH=$NBP $NBX STUB_NB_NOCOMPOSE=1" run_helper update netbird --to 0.60.2 --job "$NBJ"
  jqt "  (docker run's words): $(jq -r '.detail | length' "$STATE/job.json") characters" "$STATE/job.json" '(.detail | length) <= 200'
else
  echo "  skip  no OpenSSL 3 on this machine: NetBird's One-tap asks need it"
fi


# ------------------------------------------- Headplane beside headscale (1.3.15)
section "Headplane beside headscale (1.3.15): found, reported, updated in its compose setup, put back on failure"
# hp_env [tag] [repo]: headscale's server (its package) with Headplane in docker compose ($T/hp), its image
# ghcr.io/tale/headplane:0.7.1 (or the tag named: latest, 0.7, 0.7.1-shell, @sha256:..., next; or another repo), beside
# a headscale container in the same compose project that nothing here may touch. Its config, its data and a copy of
# headscale's config (mounted read-only into it, as Headplane's own docs do) in $T/hp.
HPP="$STUBS/hp:$JPATH"
HPJ=0c0c0c0c0c0c0c01
hp_env() {
  local tag=${1:-0.7.1} repo=${2:-ghcr.io/tale/headplane} ref
  up_env deb
  HPD=$T/hp HPDATA=$T/hp/headplane-data
  mkdir -p "$HPDATA" "$HPD/headscale-config"
  case "$tag" in @*) ref="$repo$tag" ;; *) ref="$repo:$tag" ;; esac
  printf 'services:\n  headscale:\n    image: headscale/headscale:0.29.5\n    container_name: headscale\n  headplane:\n    image: %s\n    container_name: headplane\n    volumes:\n      - ./config.yaml:/etc/headplane/config.yaml\n      - ./headplane-data:/var/lib/headplane\n      - ./headscale-config/config.yaml:/etc/headscale/config.yaml:ro\n' "$ref" > "$HPD/compose.yaml"
  printf 'server:\n  host: "0.0.0.0"\n  port: 3000\n  cookie_secret: "made-up-cookie-secret-0123456789"\nheadscale:\n  url: "https://hs.example.net"\n' > "$HPD/config.yaml"
  printf 'server_url: https://hs.example.net\n' > "$HPD/headscale-config/config.yaml"
  printf 'SQLite format 3 (headplane: 2 users)\n' > "$HPDATA/hp_persist.db"
  printf 'headscale|headscale|headscale/headscale:0.29.5|sha256:hs29|running\nheadplane|headplane|%s|sha256:hp71|running\n' "$ref" > "$T/hp.ctrs"
  printf 'headscale/headscale:0.29.5|sha256:hs29\n%s|sha256:hp71\n' "$ref" > "$T/hp.images"
  printf 'ghcr.io/tale/headplane:0.7.2 sha256:hp72\nghcr.io/tale/headplane:0.7.2-shell sha256:hs72\nghcr.io/tale/headplane:0.8.0 sha256:hp80\n' > "$T/hp.reg"
  HPX="STUB_HP_CTRS=$T/hp.ctrs STUB_HP_IMAGES=$T/hp.images STUB_HP_REG=$T/hp.reg STUB_HP_DIR=$HPD STUB_HP_FILES=$HPD/compose.yaml STUB_HP_LABEL=0.7.1 PINGALING_HELPER_HP_GAP=0 STUB_HP_MOUNTS=$HPD/config.yaml|/etc/headplane/config.yaml;$HPDATA|/var/lib/headplane;$HPD/headscale-config/config.yaml|/etc/headscale/config.yaml"
  printf '{"ok":true,"stored":true,"latest":{"headscale":"0.29.6","headplane":"0.7.2"},"helper":{"version":"%s","sha256":"%s"}}' "$HV" "$(sha < "$HELPER")" > "$T/resp.json"
  cp "$HPD/compose.yaml" "$T/compose.was"; cp "$HPDATA/hp_persist.db" "$T/data.was"; cp "$HPD/headscale-config/config.yaml" "$T/hsconf.was"
}
# hp_seed <id> <to>: the job.json a taken ask leaves (job_take's), for running the job by itself.
hp_seed() { jq -n --arg id "$1" --arg to "$2" --argjson at "$(date +%s)" '{id: $id, to: $to, state: "running", step: "start", at: $at, kind: "headplane", ok: true}' > "$STATE/job.json"; }
hp_untouched() {
  test ! -e "$T/log/hpcompose.argv" && test ! -e "$T/log/hptag.argv" && test ! -e "$T/log/hppull.argv" &&
    cmp -s "$HPD/compose.yaml" "$T/compose.was" && cmp -s "$HPDATA/hp_persist.db" "$T/data.was" && test -z "$(ls -d "$T/backups"/headplane-* 2>/dev/null)"
}
# headscale's own container, config and database: never touched by anything here.
hs_untouched() {
  grep -qx 'headscale|headscale|headscale/headscale:0.29.5|sha256:hs29|running' "$T/log/hp/ctrs" && cmp -s "$HPD/headscale-config/config.yaml" "$T/hsconf.was" &&
    ! grep -q 'headscale$' "$T/log/hpcompose.argv" 2>/dev/null && test "$(cat "$DBF")" = db-before && ! grep -qE '^(stop|start|restart) ' "$T/log/systemctl.argv" 2>/dev/null
}

# The report: its version and how it runs, for each way Headplane is installed.
hp_env
EXTRA="PATH=$HPP $HPX" run_helper report
jqt "report: Headplane's version (its image's tag) and how it runs: docker compose" "$(lastpost)" '.versions.headplane == "0.7.1" and .onetap.hp == "compose"'
jqt "  Headplane's newest from the watcher's answer kept, for update headplane" "$STATE/latest.json" '.headplane == "0.7.2" and .headscale == "0.29.6"'
check "  read hourly into hp.json; nothing pulled, Headplane itself not asked" sh -c "jq -e '.how == \"compose\" and .v == \"0.7.1\" and .img == \"sha256:hp71\" and .tag == \"version\"' '$STATE/hp.json' >/dev/null &&
  test ! -e '$T/log/hppull.argv' && test ! -e '$T/log/hp.urls'"
N1=$(grep -c '^ps --format {{.Names}}|{{.Image}}' "$T/log/docker.argv")
EXTRA="PATH=$HPP $HPX" run_helper report
check "  the next minute: not looked for again" test "$(grep -c '^ps --format {{.Names}}|{{.Image}}' "$T/log/docker.argv")" = "$N1"
for c in "latest|latest|compose|0.7.1" "Headplane's own minor tag|0.7|compose|0.7.1" "a -shell image|0.7.1-shell|compose|0.7.1" \
         "pinned by digest (its version from its image's label)|@sha256:4d1f0b7c6e2a9d8f3b5c7e1a2d4f6b8c0e2a4c6e8f0b2d4f6a8c0e2b4d6f8a0c|pinned|0.7.1" \
         "Headplane's next tag|next|pinned|0.7.1"; do
  IFS='|' read -r what tag how v <<EOF2
$c
EOF2
  hp_env "$tag"
  EXTRA="PATH=$HPP $HPX" run_helper report
  jqt "  its image tagged $what: $how, Headplane $v" "$(lastpost)" '.onetap.hp == $h and .versions.headplane == $v' --arg h "$how" --arg v "$v"
done
for c in "started with docker run|STUB_HP_NOCOMPOSE=1|docker" "in Podman|STUB_HP_PODMAN=1|podman" "in Kubernetes|STUB_HP_K8S=1|k8s"; do
  IFS='|' read -r what x how <<EOF2
$c
EOF2
  hp_env
  # shellcheck disable=SC2086
  EXTRA="PATH=$HPP $HPX $x" run_helper report
  jqt "  $what: $how" "$(lastpost)" '.onetap.hp == $h and .versions.headplane == "0.7.1"' --arg h "$how"
done
hp_env 0.7.1 example.org/someone/headplane
EXTRA="PATH=$HPP $HPX" run_helper report
jqt "  in compose, from another image named headplane: image" "$(lastpost)" '.onetap.hp == "image"'
hp_env
printf 'headscale|headscale|headscale/headscale:0.29.5|sha256:hs29|running\n' > "$T/hp.ctrs"
mkdir -p "$SYSD/opt/headplane"; printf '{"name":"headplane","version":"0.7.1","type":"module"}\n' > "$SYSD/opt/headplane/package.json"
EXTRA="PATH=$HPP $HPX STUB_HP_UNIT=1 STUB_HP_WD=/opt/headplane" run_helper report
jqt "  its own systemd service (a build from its source): native, its version from its package.json" "$(lastpost)" '.onetap.hp == "native" and .versions.headplane == "0.7.1"'
hp_env
printf 'headscale|headscale|headscale/headscale:0.29.5|sha256:hs29|running\n' > "$T/hp.ctrs"
EXTRA="PATH=$HPP $HPX" run_helper report
jqt "  no Headplane here: no version, nothing of it in onetap" "$(lastpost)" '(.versions | has("headplane") | not) and (.onetap | has("hp") | not)'
plain_env
EXTRA="PATH=$HPP" run_helper report
jqt "  a plain helper's machine: never looked for" "$(lastpost)" '.onetap | has("hp") | not'

# 1.3.16: Headplane's own state each minute (the report's health.hpl, for a34 Headplane down), where the hourly look found
# it (hpl.json): its container's state and health, or its systemd service's.
hpl_set() { awk -F'|' -v OFS='|' -v s="$1" '$1 == "headplane" { $5 = s } 1' "$T/log/hp/ctrs" > "$T/log/hp/ctrs.new" && mv "$T/log/hp/ctrs.new" "$T/log/hp/ctrs"; }
hp_env
EXTRA="PATH=$HPP $HPX" run_helper report
jqt "hpl: Headplane running and healthy: up, in the minute's report" "$(lastpost)" '.health.hpl == {s: "up"}'
jqt "  where it runs kept for the minutes between looks" "$STATE/hpl.json" '. == {ctr: "headplane", cli: "docker"}'
hpl_set exited
EXTRA="PATH=$HPP $HPX STUB_HP_EXIT=1" run_helper report
jqt "  its container stopped: stopped, with its exit code" "$(lastpost)" '.health.hpl == {s: "stopped", x: 1}'
hpl_set restarting
EXTRA="PATH=$HPP $HPX" run_helper report
jqt "  restarting over and over: restarting" "$(lastpost)" '.health.hpl == {s: "restarting"}'
hpl_set paused
EXTRA="PATH=$HPP $HPX" run_helper report
jqt "  paused: paused" "$(lastpost)" '.health.hpl == {s: "paused"}'
hpl_set running
EXTRA="PATH=$HPP $HPX STUB_HP_HEALTH=unhealthy" run_helper report
jqt "  failing its own health check: unhealthy" "$(lastpost)" '.health.hpl == {s: "unhealthy"}'
EXTRA="PATH=$HPP $HPX STUB_HP_HEALTH=starting" run_helper report
jqt "  its health check's first wait: starting (never down)" "$(lastpost)" '.health.hpl == {s: "starting"}'
# 1.3.24 (the 1.3.7 server review's sixth bug): Compose recreated it under another name, or a hung Docker. 1.3.23 said
# both were gone (a false Headplane down until the hourly look found it again).
hp_rename() { awk -F'|' -v OFS='|' -v a="$1" -v b="$2" '$1 == a { $1 = b } 1' "$T/log/hp/ctrs" > "$T/log/hp/ctrs.new" && mv "$T/log/hp/ctrs.new" "$T/log/hp/ctrs"; }
hp_rename headplane homelab-headplane-1
EXTRA="PATH=$HPP $HPX" run_helper report
jqt "  recreated under another name (homelab-headplane-1): looked for again at once, up, never gone (1.3.24)" "$(lastpost)" '.health.hpl == {s: "up"}'
jqt "  (kept by its new name)" "$STATE/hpl.json" '. == {ctr: "homelab-headplane-1", cli: "docker"}'
EXTRA="PATH=$HPP $HPX STUB_HP_INSPECT_RC=124" run_helper report
jqt "  Docker not answering in time: nothing said this minute (no hpl), never gone" "$(lastpost)" '.health | has("hpl") | not'
jqt "  (no gone time kept)" "$STATE/hpl.json" '. == {ctr: "homelab-headplane-1", cli: "docker"}'
EXTRA="PATH=$HPP $HPX" run_helper report
jqt "  and it answers again: up" "$(lastpost)" '.health.hpl == {s: "up"}'
hp_rename homelab-headplane-1 headplane
EXTRA="PATH=$HPP $HPX" run_helper report
jqt "  (its old name back: found again)" "$STATE/hpl.json" '. == {ctr: "headplane", cli: "docker"}'
awk -F'|' '$1 != "headplane"' "$T/log/hp/ctrs" > "$T/log/hp/ctrs.new" && mv "$T/log/hp/ctrs.new" "$T/log/hp/ctrs"
EXTRA="PATH=$HPP $HPX" run_helper report
jqt "  its container removed: gone" "$(lastpost)" '.health.hpl == {s: "gone"}'
jqt "  (since when, kept)" "$STATE/hpl.json" '.gone | type == "number"'
P0=$(grep -cF 'ps --format {{.Names}}|{{.Image}}' "$T/log/docker.argv" || true)
EXTRA="PATH=$HPP $HPX" run_helper report
jqt "  the next minute: still gone" "$(lastpost)" '.health.hpl == {s: "gone"}'
check "  (not looked for again each minute while it's gone: the hourly look does that, 1.3.24)" \
  test "$(grep -cF 'ps --format {{.Names}}|{{.Image}}' "$T/log/docker.argv" || true)" = "$P0"
EXTRA="PATH=$HPP $HPX PINGALING_HELPER_HPL_FORGET=0" run_helper report
jqt "  gone a day: forgotten, nothing said any more" "$(lastpost)" '.health | has("hpl") | not'
check "  (hpl.json gone too)" test ! -e "$STATE/hpl.json"
hp_env
EXTRA="PATH=$HPP $HPX" run_helper report
jq -n '{ctr: "headplane", cli: "sh"}' > "$STATE/hpl.json"
EXTRA="PATH=$HPP $HPX" run_helper report
jqt "  a CLI it doesn't use itself in hpl.json: nothing run, nothing said" "$(lastpost)" '.health | has("hpl") | not'
jq -n '{ctr: "headplane; reboot", cli: "docker"}' > "$STATE/hpl.json"
EXTRA="PATH=$HPP $HPX" run_helper report
jqt "  a container's name Docker never writes: nothing said" "$(lastpost)" '.health | has("hpl") | not'
check "  (never asked of Docker)" sh -c "! grep -q 'reboot' '$T/log/docker.argv'"
hp_env
printf 'headscale|headscale|headscale/headscale:0.29.5|sha256:hs29|running\n' > "$T/hp.ctrs"
mkdir -p "$SYSD/opt/headplane"; printf '{"name":"headplane","version":"0.7.1","type":"module"}\n' > "$SYSD/opt/headplane/package.json"
EXTRA="PATH=$HPP $HPX STUB_HP_UNIT=1 STUB_HP_WD=/opt/headplane" run_helper report
jqt "hpl: its own systemd service, active: up, said as a service's" "$(lastpost)" '.health.hpl == {s: "up", w: "unit"}'
EXTRA="PATH=$HPP $HPX STUB_HP_UNIT=1 STUB_HP_WD=/opt/headplane STUB_HP_ACTIVE=failed" run_helper report
jqt "  failed: failed" "$(lastpost)" '.health.hpl == {s: "failed", w: "unit"}'
EXTRA="PATH=$HPP $HPX STUB_HP_UNIT=1 STUB_HP_WD=/opt/headplane STUB_HP_ACTIVE=inactive" run_helper report
jqt "  stopped: stopped" "$(lastpost)" '.health.hpl == {s: "stopped", w: "unit"}'
hp_env
printf 'headscale|headscale|headscale/headscale:0.29.5|sha256:hs29|running\n' > "$T/hp.ctrs"
EXTRA="PATH=$HPP $HPX" run_helper report
jqt "hpl: no Headplane here: nothing" "$(lastpost)" '.health | has("hpl") | not'

# update headplane, its image tagged with its version: backed up, the new image pulled, its compose file's line changed,
# its data copied with it stopped, only its own service recreated, checked.
hp_env
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX" run_helper update headplane --to 0.7.2 --job "$HPJ"
check "update headplane: exit 0" test "$RC" = 0
check "  each step said, as it went" test "$(jobposts)" = "running:start running:check running:install running:verify done:verify"
jqt "  done, in its words" "$STATE/job.json" '.state == "done" and .detail == "Headplane 0.7.2 is running on homelab, and it'"'"'s healthy."'
jqt "  each step's note" "$STATE/job.json" '.notes.check == "Backed up its compose file and config · pulled Headplane'"'"'s 0.7.2 image · it answers" and .notes.install == "Copied its data · headplane recreated on 0.7.2" and .notes.verify == "Version 0.7.2 · running and healthy · it answers"'
check "  Headplane's own image pulled by its version, nothing else" test "$(cat "$T/log/hppull.argv")" = "ghcr.io/tale/headplane:0.7.2"
check "  its compose file's image line moved to 0.7.2; headscale's line as it was" sh -c "grep -qx '    image: ghcr.io/tale/headplane:0.7.2' '$HPD/compose.yaml' && grep -qx '    image: headscale/headscale:0.29.5' '$HPD/compose.yaml' &&
  test \"\$(diff '$T/compose.was' '$HPD/compose.yaml' | grep -c '^[<>]')\" = 2"
check "  only Headplane stopped (for its data) and recreated, --no-deps" test "$(tr '\n' ';' < "$T/log/hpcompose.argv")" = "stop headplane;up -d --force-recreate --no-deps headplane;"
check "  headplane runs 0.7.2's image; headscale's container, config and database untouched" sh -c "grep -qx 'headplane|headplane|ghcr.io/tale/headplane:0.7.2|sha256:hp72|running' '$T/log/hp/ctrs'" && check "  (headscale untouched)" hs_untouched
HPB=$(ls -d "$T/backups"/headplane-0.7.1-* 2>/dev/null | head -1)
check "  its own backup first: its compose file (and where it was), its config, its data; never headscale's" sh -c "test -n '$HPB' && cmp -s \"\$(ls '$HPB'/compose.* | grep -v '\\.path\$' | grep -v '\\.edited\$' | head -1)\" '$T/compose.was' &&
  grep -qx '$HPD/compose.yaml' '$HPB'/compose.*.path && cmp -s '$HPB/config.yaml' '$HPD/config.yaml' && cmp -s '$HPB/data/hp_persist.db' '$T/data.was' &&
  ! grep -rq 'server_url' '$HPB'"
check "  (0700, root's alone)" test "$(mode "$HPB")" = 700
check "  /admin/healthz asked of its container" grep -q '^http://172.31.0.5:3000/admin/healthz$' "$T/log/hp.urls"
jqt "  acts.json: the try, worked" "$STATE/acts.json" '.hp.to == "0.7.2" and .hp.ok == true'
EXTRA="PATH=$HPP $HPX ${OTX:-}" run_helper report
jqt "  the next report: Headplane 0.7.2 at once (read again), its try in onetap.acts" "$(lastpost)" '.versions.headplane == "0.7.2" and (.onetap.acts.hp.ok == true or $o == "")' --arg o "$OSSL"
# latest (Headplane's own docs' compose file): latest moves onto 0.7.2 here; the compose file isn't changed.
hp_env latest
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX" run_helper update headplane --to 0.7.2 --job "$HPJ"
jqt "its image tagged latest: done" "$STATE/job.json" '.state == "done"'
check "  0.7.2 pulled, latest moved onto it here, the compose file untouched" sh -c "test \"\$(cat '$T/log/hppull.argv')\" = ghcr.io/tale/headplane:0.7.2 &&
  grep -qx 'ghcr.io/tale/headplane:0.7.2 ghcr.io/tale/headplane:latest' '$T/log/hptag.argv' && cmp -s '$HPD/compose.yaml' '$T/compose.was' &&
  grep -qx 'headplane|headplane|ghcr.io/tale/headplane:latest|sha256:hp72|running' '$T/log/hp/ctrs'"
EXTRA="PATH=$HPP $HPX" run_helper report
jqt "  the next report: 0.7.2 (the version tag the update left on its image)" "$(lastpost)" '.versions.headplane == "0.7.2"'
hp_env 0.7
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX" run_helper update headplane --to 0.7.2 --job "$HPJ"
check "its minor tag (0.7): done, 0.7 moved onto 0.7.2 here" sh -c "jq -e '.state == \"done\"' '$STATE/job.json' >/dev/null && grep -qx 'ghcr.io/tale/headplane:0.7.2 ghcr.io/tale/headplane:0.7' '$T/log/hptag.argv'"
hp_env 0.7.1-shell
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX" run_helper update headplane --to 0.7.2 --job "$HPJ"
check "a -shell image: its 0.7.2-shell pulled, and set in its compose file" sh -c "jq -e '.state == \"done\"' '$STATE/job.json' >/dev/null &&
  test \"\$(cat '$T/log/hppull.argv')\" = ghcr.io/tale/headplane:0.7.2-shell && grep -qx '    image: ghcr.io/tale/headplane:0.7.2-shell' '$HPD/compose.yaml'"
hp_env
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX STUB_HP_IP_DOWN=1" run_helper update headplane --to 0.7.2 --job "$HPJ"
check "its container's own address not answering: asked on this machine's port instead, done" sh -c "jq -e '.state == \"done\"' '$STATE/job.json' >/dev/null && grep -q '^http://127.0.0.1:3000/admin/healthz$' '$T/log/hp.urls'"
hp_env
rm -rf "$HPDATA"
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX STUB_HP_MOUNTS=$HPD/config.yaml|/etc/headplane/config.yaml STUB_HP_HEALTH=none" run_helper update headplane --to 0.7.2 --job "$HPJ"
check "no data folder of its own, no health check: done, not stopped first" sh -c "jq -e '.state == \"done\" and .notes.install == \"headplane recreated on 0.7.2\"' '$STATE/job.json' >/dev/null &&
  test \"\$(cat '$T/log/hpcompose.argv')\" = 'up -d --force-recreate --no-deps headplane'"
# Not healthy after: the old image, its compose file and its data from before the update go back by themselves.
hp_env
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX STUB_HP_BAD_ID=sha256:hp72 STUB_HP_MIGRATE=$HPDATA/hp_persist.db PINGALING_HELPER_HP_WAIT=2 PINGALING_HELPER_HP_GAP=0" run_helper update headplane --to 0.7.2 --job "$HPJ"
jqt "unhealthy after: 0.7.1 and its data put back by itself, in plain words" "$STATE/job.json" '.state == "failed" and .step == "putback" and .detail == "Headplane 0.7.2 wasn'"'"'t healthy on homelab (it answers 500), so the helper put 0.7.1 and its data back, and it runs. Try again in an hour."'
check "  its compose file and data as they were (the new version's change gone), 0.7.1's image running" sh -c "cmp -s '$HPD/compose.yaml' '$T/compose.was' && cmp -s '$HPDATA/hp_persist.db' '$T/data.was' &&
  grep -qx 'headplane|headplane|ghcr.io/tale/headplane:0.7.1|sha256:hp71|running' '$T/log/hp/ctrs'"
check "  stopped for its data each time, recreated twice, never anything else" test "$(tr '\n' ';' < "$T/log/hpcompose.argv")" = "stop headplane;up -d --force-recreate --no-deps headplane;stop headplane;up -d --force-recreate --no-deps headplane;"
check "  (headscale untouched)" hs_untouched
jqt "  its last log lines kept, for What now?" "$STATE/job.json" '(.log | length) >= 1'
jqt "  acts.json: the try didn't work" "$STATE/acts.json" '.hp.to == "0.7.2" and .hp.ok == false'
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX" run_helper update headplane --to 0.7.2 --job "$HPJ"
jqt "  asked again within the hour: rests, nothing changed" "$STATE/job.json" '.state == "failed" and .step == "check" and (.detail | test("^Updating Headplane to 0\\.7\\.2 didn.t work on homelab less than an hour ago\\. Nothing was changed; it can be tried again in ([0-9]+ min|1 h)\\.$"))'
hp_env latest
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX STUB_HP_CRASH_ID=sha256:hp72 PINGALING_HELPER_HP_WAIT=2 PINGALING_HELPER_HP_GAP=0" run_helper update headplane --to 0.7.2 --job "$HPJ"
jqt "latest, restarting after: put back by itself" "$STATE/job.json" '.state == "failed" and .step == "putback" and (.detail | startswith("Headplane 0.7.2 wasn'"'"'t healthy on homelab (it keeps restarting), so the helper put 0.7.1 and its data back"))'
check "  latest back on the old image" sh -c "grep -qx 'sha256:hp71 ghcr.io/tale/headplane:latest' '$T/log/hptag.argv' && grep -qx 'headplane|headplane|ghcr.io/tale/headplane:latest|sha256:hp71|running' '$T/log/hp/ctrs'"
hp_env
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX STUB_HP_DOWN_AFTER_UP=1 PINGALING_HELPER_HP_WAIT=1 PINGALING_HELPER_HP_GAP=0" run_helper update headplane --to 0.7.2 --job "$HPJ"
jqt "the put-back didn't fix it either: said, with its container's last log lines to read" "$STATE/job.json" '.state == "failed" and .step == "putback" and .fix == "sudo docker logs --tail 50 headplane" and (.detail | startswith("Headplane 0.7.2 wasn'"'"'t healthy on homelab (it doesn'"'"'t answer), and putting 0.7.1 back didn'"'"'t fix it."))'
hp_env
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX STUB_HP_UP_FAIL=1 PINGALING_HELPER_HP_WAIT=1 PINGALING_HELPER_HP_GAP=0" run_helper update headplane --to 0.7.2 --job "$HPJ"
jqt "docker compose failing: put back, in its words" "$STATE/job.json" '.state == "failed" and .step == "putback" and (.detail | startswith("Headplane 0.7.2 wasn'"'"'t healthy on homelab (docker compose didn'"'"'t start it)"))'
check "  (its compose file back as it was)" cmp -s "$HPD/compose.yaml" "$T/compose.was"
hp_env
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX STUB_HP_STOP_FAIL=1" run_helper update headplane --to 0.7.2 --job "$HPJ"
jqt "it couldn't be stopped to copy its data: nothing changed, started again" "$STATE/job.json" '.state == "failed" and .step == "install" and .detail == "Headplane couldn'"'"'t be stopped on homelab to copy its data first, so nothing was changed. Try again in a few minutes."'
check "  (its compose file as it was, no tag moved)" sh -c "cmp -s '$HPD/compose.yaml' '$T/compose.was' && test ! -e '$T/log/hptag.argv'"
# 1.3.17 review: its update's backup and put-back never reach its config or data through a link its container left.
hp_ctr() {
  mkdir -p "$T/ctr/etc/headplane"
  { printf '# the container own\n'; cat "$HPD/config.yaml"; } > "$T/ctr/etc/headplane/config.yaml"
  printf 'SQLite format 3 SECRET-of-this-server\n' > "$T/secret"
}
hp_env; hp_ctr
rm -f "$HPD/config.yaml"; ln -s "$T/secret" "$HPD/config.yaml"
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX STUB_CTR_ROOT=$T/ctr" run_helper update headplane --to 0.7.2 --job "$HPJ"
HPB=$(ls -d "$T/backups"/headplane-0.7.1-* 2>/dev/null | head -1)
check "update headplane, its config a link (to a file of this server's): updated; read inside its container instead, never through the link" sh -c "
  jq -e '.state == \"done\" and (.notes.check | startswith(\"Backed up its compose file and config \"))' '$STATE/job.json' >/dev/null &&
  head -n 1 '$HPB/config.yaml' | grep -qx '# the container own' && grep -qx 'exec headplane cat /etc/headplane/config.yaml' '$T/log/docker.argv' && ! grep -rq SECRET-of-this-server '$HPB'"
hp_env; hp_ctr
rm -f "$HPD/config.yaml"; ln -s "$T/secret" "$HPD/config.yaml"
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX" run_helper update headplane --to 0.7.2 --job "$HPJ"
HPB=$(ls -d "$T/backups"/headplane-0.7.1-* 2>/dev/null | head -1)
jqt "  and none inside it (Headplane's own image has no shell): updated, its config left out of the backup, and its note says so" "$STATE/job.json" '.state == "done" and .notes.check == "Backed up its compose file (not its config: reached through a link) · pulled Headplane'"'"'s 0.7.2 image · it answers"'
check "  (never copied)" sh -c "test -n '$HPB' && test ! -e '$HPB/config.yaml' && ! grep -rq SECRET-of-this-server '$HPB'"
hp_env; hp_ctr
rm -f "$HPDATA/hp_persist.db"; ln -s "$T/secret" "$HPDATA/hp_persist.db"
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX" run_helper update headplane --to 0.7.2 --job "$HPJ"
jqt "  its data a link: nothing changed, started again, saying why" "$STATE/job.json" '.state == "failed" and .step == "install" and .detail == "The backup before the update didn'"'"'t finish on homelab (its data is reached through a link), so nothing was changed."'
check "  (never copied; its compose file as it was, no tag moved, Headplane up again)" sh -c "! grep -rq SECRET-of-this-server '$T/backups' && cmp -s '$HPD/compose.yaml' '$T/compose.was' &&
  test ! -e '$T/log/hptag.argv' && test \"\$(tr '\n' ';' < '$T/log/hpcompose.argv')\" = 'stop headplane;up -d --no-deps headplane;'"
hp_env; hp_ctr
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX STUB_HP_BAD_ID=sha256:hp72 STUB_HP_PLANT=$HPDATA/hp_persist.db|$T/secret PINGALING_HELPER_HP_WAIT=2 PINGALING_HELPER_HP_GAP=0" run_helper update headplane --to 0.7.2 --job "$HPJ"
jqt "  unhealthy after, its data left a link by the new version: 0.7.1 back, its data never written through the link; said" "$STATE/job.json" '.state == "failed" and .step == "putback" and .detail == "Headplane 0.7.2 wasn'"'"'t healthy on homelab (it answers 500). 0.7.1 runs again, but its data wasn'"'"'t put back: it'"'"'s reached through a link." and (.notes.putback | startswith("Its data wasn'"'"'t put back: it'"'"'s reached through a link. The backup is in "))'
HPB=$(ls -d "$T/backups"/headplane-0.7.1-* 2>/dev/null | head -1)
check "  (what it points to untouched, the link left as it is, the backup kept; 0.7.1 running; headscale untouched)" sh -c "test \"\$(cat '$T/secret')\" = 'SQLite format 3 SECRET-of-this-server' &&
  test -L '$HPDATA/hp_persist.db' && cmp -s '$HPB/data/hp_persist.db' '$T/data.was' && grep -qx 'headplane|headplane|ghcr.io/tale/headplane:0.7.1|sha256:hp71|running' '$T/log/hp/ctrs'"
check "  (headscale untouched)" hs_untouched
hp_env
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX STUB_DD=busybox" run_helper update headplane --to 0.7.2 --job "$HPJ"
HPB=$(ls -d "$T/backups"/headplane-0.7.1-* 2>/dev/null | head -1)
check "  a dd without nofollow (busybox's): updated all the same, its config and data copied (cp -P from their own folders, no dd)" sh -c "
  jq -e '.state == \"done\"' '$STATE/job.json' >/dev/null && cmp -s '$HPB/config.yaml' '$HPD/config.yaml' && cmp -s '$HPB/data/hp_persist.db' '$T/data.was'"
# Refused before anything changes, each in its own words.
for c in "docker run, its settings unreadable (1.3.25: docker run's own section below)|0.7.2|STUB_HP_NOCOMPOSE=1|check|The helper couldn't read how Headplane's container on homelab was started, so nothing was changed. Try again in a few minutes." \
         "Podman|0.7.2|STUB_HP_PODMAN=1|start|Headplane on homelab runs in Podman, and the helper updates Headplane in Docker only, so nothing was changed. Update it with podman." \
         "Kubernetes|0.7.2|STUB_HP_K8S=1|start|Headplane on homelab runs in Kubernetes, so nothing was changed. Update it with your cluster's own tools." \
         "a new minor version|0.8.0||start|Headplane 0.8.0 is a new minor version (from 0.7.1), and its settings can change between those. Nothing was changed; read its release notes, then update it by hand." \
         "an older version|0.7.0||start|Headplane 0.7.0 is older than 0.7.1, which runs on homelab now, so nothing was changed." \
         "failing its health check now|0.7.2|STUB_HP_HEALTH=unhealthy|check|Nothing was changed on homelab: Headplane fails its health check right now. Its last log lines say why:" \
         "still starting|0.7.2|STUB_HP_HEALTH=starting|check|Nothing was changed on homelab: Headplane is still starting right now. Its last log lines say why:" \
         "restarting now|0.7.2|STUB_HP_CRASH_ID=sha256:hp71|check|Nothing was changed on homelab: Headplane keeps restarting right now. Its last log lines say why:" \
         "its /admin/healthz failing now|0.7.2|STUB_HP_HEALTHZ=500|check|Nothing was changed on homelab: Headplane answers 500 right now. Its last log lines say why:"; do
  IFS='|' read -r what to x step words <<EOF2
$c
EOF2
  hp_env
  hp_seed "$HPJ" "$to"
  # shellcheck disable=SC2086
  EXTRA="PATH=$HPP $HPX $x" run_helper update headplane --to "$to" --job "$HPJ"
  jqt "refused, $what: in its words" "$STATE/job.json" '.state == "failed" and .step == $s and .detail == $w' --arg s "$step" --arg w "$words"
  check "  (nothing pulled, stopped, recreated or written)" hp_untouched
done
for c in "pinned by digest|@sha256:4d1f0b7c6e2a9d8f3b5c7e1a2d4f6b8c0e2a4c6e8f0b2d4f6a8c0e2b4d6f8a0c|ghcr.io/tale/headplane|Headplane's image on homelab is pinned to a digest in its compose file, which the helper doesn't move, so nothing was changed. Update it there by hand." \
         "on next|next|ghcr.io/tale/headplane|Headplane's image on homelab is pinned to next in its compose file, which the helper doesn't move, so nothing was changed. Update it there by hand." \
         "another image|0.7.1|example.org/someone/headplane|Headplane on homelab runs an image other than Headplane's own (ghcr.io/tale/headplane), so nothing was changed. Update it the way it was set up."; do
  IFS='|' read -r what tag repo words <<EOF2
$c
EOF2
  hp_env "$tag" "$repo"
  hp_seed "$HPJ" 0.7.2
  EXTRA="PATH=$HPP $HPX" run_helper update headplane --to 0.7.2 --job "$HPJ"
  jqt "refused, $what: in its words" "$STATE/job.json" '.state == "failed" and .step == "start" and .detail == $w' --arg w "$words"
  check "  (nothing pulled, stopped, recreated or written)" hp_untouched
done
hp_env
sed -i.bak 's|image: ghcr.io/tale/headplane:0.7.1|image: ghcr.io/tale/headplane:${HEADPLANE_TAG}|' "$HPD/compose.yaml"; cp "$HPD/compose.yaml" "$T/compose.was"
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX" run_helper update headplane --to 0.7.2 --job "$HPJ"
jqt "refused, its image set by a variable in its compose file: in its words" "$STATE/job.json" '.state == "failed" and .step == "start" and .detail == "Headplane'"'"'s compose file on homelab doesn'"'"'t name its image as it runs (ghcr.io/tale/headplane:0.7.1), so the helper can'"'"'t change it. Nothing was changed; update it there by hand."'
check "  (nothing pulled, stopped, recreated or written)" hp_untouched
hp_env
printf 'headscale|headscale|headscale/headscale:0.29.5|sha256:hs29|running\n' > "$T/hp.ctrs"
mkdir -p "$SYSD/opt/headplane"; printf '{"name":"headplane","version":"0.7.1"}\n' > "$SYSD/opt/headplane/package.json"
hp_seed "$HPJ" 0.7.2
EXTRA="PATH=$HPP $HPX STUB_HP_UNIT=1 STUB_HP_WD=/opt/headplane" run_helper update headplane --to 0.7.2 --job "$HPJ"
jqt "refused, its own systemd service: in its words" "$STATE/job.json" '.state == "failed" and .step == "start" and .detail == "Headplane on homelab runs as its own service, not in Docker, so nothing was changed. Update it the way it was installed."'
check "  (its service never stopped or restarted)" sh -c "! grep -qE '^(stop|start|restart).*headplane' '$T/log/systemctl.argv' 2>/dev/null"
hp_env
hp_seed "$HPJ" 0.7.1
EXTRA="PATH=$HPP $HPX" run_helper update headplane --to 0.7.1 --job "$HPJ"
jqt "the version that runs: done, nothing to do" "$STATE/job.json" '.state == "done" and .detail == "Headplane 0.7.1 already runs on homelab."'
hp_env
hp_seed "$HPJ" 0.7.3
EXTRA="PATH=$HPP $HPX" run_helper update headplane --to 0.7.3 --job "$HPJ"
jqt "its image not out yet: nothing changed, in plain words" "$STATE/job.json" '.state == "failed" and .step == "check" and (.detail | test("^Headplane.s 0\\.7\\.3 image isn.t ready yet \\(.+\\), so nothing was changed\\. It usually follows within a day\\.$"))'
check "  (nothing stopped or recreated, no tag moved, the compose file as it was)" sh -c "test ! -e '$T/log/hpcompose.argv' && test ! -e '$T/log/hptag.argv' && cmp -s '$HPD/compose.yaml' '$T/compose.was'"
hp_env
printf 'headscale|headscale|headscale/headscale:0.29.5|sha256:hs29|running\n' > "$T/hp.ctrs"
EXTRA="PATH=$HPP $HPX" run_helper update headplane --to 0.7.2 --yes
check "no Headplane here: by hand, refused, in plain words" sh -c "test $RC = 1 && grep -qx \"There's no Headplane on homelab for the helper to update, so nothing was changed.\" '$T/err'"
hp_env
EXTRA="PATH=$HPP $HPX" run_helper update headplane --to latest
check "  --to that isn't a version: usage" test "$RC" = 2
hp_env
printf '{"headscale":"0.29.6","headplane":"0.7.2"}\n' > "$STATE/latest.json"
EXTRA="PATH=$HPP $HPX" run_helper update headplane --yes
check "  by hand, no --to: the newest the watcher said (0.7.2), done" sh -c "test $RC = 0 && grep -q '^Headplane 0.7.2 is running on homelab, and it.s healthy\\.\$' '$T/out'"
plain_env
EXTRA="PATH=$HPP" run_helper update headplane --to 0.7.2 --yes
check "  on a plain helper's machine: no headscale here, refused" sh -c "test $RC = 1 && grep -qx \"This helper watches nas-garage as one of your machines: there's no headscale here to update.\" '$T/err'"

if [ -n "$OSSL" ]; then
  # The signed ask: Update Headplane goes to its own update headplane, apart from the report.
  hp_env
  printf '%s iPhone\n' "$KA" > "$ETC/trusted"; chmod 0600 "$ETC/trusted"
  printf 'ID=ubuntu\nVERSION_ID="24.04"\n' > "$SYSD/etc/os-release"
  ask headplane 0.7.2
  EXTRA="PATH=$HPP $OTX $HPX" run_helper report
  check "a signed headplane ask: its own update headplane --to 0.7.2 --job, apart from the report" grep -q -- "--unit pingaling-helper-headplane-$ASK .* $T/bin/pingaling-helper update headplane --to 0.7.2 --job $ASK\$" "$T/log/systemd-run.argv"
  # A system One-tap leaves alone (Synology) doesn't stop Headplane's image; its own updates stay refused.
  mkdir -p "$SYSD/etc.defaults" && printf 'productversion="7.2.2"\n' > "$SYSD/etc.defaults/VERSION"
  ask headplane 0.7.2
  EXTRA="PATH=$HPP $OTX $HPX" run_helper report
  jqt "  on Synology DSM: Update Headplane taken" "$STATE/job.json" '.id == $id and .state == "running" and .kind == "headplane"' --arg id "$ASK"
  for t in "headplane|latest" "headplane|v0.7.2" "headplane|-"; do
    hp_env
    printf '%s iPhone\n' "$KA" > "$ETC/trusted"; chmod 0600 "$ETC/trusted"
    ask "${t%%|*}" "${t#*|}"
    EXTRA="PATH=$HPP $OTX $HPX" run_helper report
    check "  a headplane ask naming '${t#*|}': ignored, nothing started" sh -c "test ! -e '$T/log/systemd-run.argv' && grep -q \"doesn't do; ignored\" '$T/err'"
  done
  nb_env
  printf '%s iPhone\n' "$KA" > "$ETC/trusted"; chmod 0600 "$ETC/trusted"
  ask headplane 0.7.2
  EXTRA="PATH=$NBP $OTX $NBX" run_helper report
  jqt "a headplane ask on a plain helper's machine: refused, nothing started" "$STATE/job.json" '.id == $id and .state == "failed" and .detail == "There'"'"'s no Headplane on nas-garage for the helper to update, so nothing was changed."' --arg id "$ASK"
  # The words fit the app's 200 characters with a 40-character name.
  for x in "STUB_HP_DOWN_AFTER_UP=1 PINGALING_HELPER_HP_WAIT=1 PINGALING_HELPER_HP_GAP=0" "STUB_HP_PODMAN=1" "STUB_HP_HEALTHZ=500"; do
    hp_env; sed -i.bak "s/^NAME=.*/NAME='a-very-long-server-name-for-the-test-box'/" "$ETC/config"
    hp_seed "$HPJ" 0.7.2
    # shellcheck disable=SC2086
    EXTRA="PATH=$HPP $HPX $x" run_helper update headplane --to 0.7.2 --job "$HPJ"
    jqt "  the words fit 200 characters (${x%% *}, a 40-character name): $(jq -r '.detail | length' "$STATE/job.json") characters" "$STATE/job.json" '(.detail | length) <= 200 and ([(.notes // {})[] | length] | all(. <= 160))'
  done
  hp_env 0.7.1 example.org/someone/headplane; sed -i.bak "s/^NAME=.*/NAME='a-very-long-server-name-for-the-test-box'/" "$ETC/config"
  hp_seed "$HPJ" 0.7.2
  EXTRA="PATH=$HPP $HPX" run_helper update headplane --to 0.7.2 --job "$HPJ"
  jqt "  (another image's words): $(jq -r '.detail | length' "$STATE/job.json") characters" "$STATE/job.json" '(.detail | length) <= 200'
else
  echo "  skip  no OpenSSL 3 on this machine: Headplane's One-tap asks need it"
fi

# ------------------------------------- Headplane started by docker run (1.3.25)
section "Headplane started by docker run (1.3.25): made again with the same settings, put back on failure"
# hpd_env [fixture]: headscale's server with Headplane started by plain docker run (the hpd docker stand-in). By
# default the real shape (fixtures/hpd/real.json): host networking, 3 bind mounts (2 read-only), restart unless-stopped,
# its own TZ beside 3 env settings its image sets, ghcr.io/tale/headplane:0.7.2, healthy; 0.7.3 in the registry (its
# image's own env, command and labels changed). The fixture's /srv paths moved into this test's folder.
HDP="$STUBS/hpd:$JPATH"
HFX=$FIX/hpd
HDJ=0c0c0c0c0c0c0c02
hpd_env() {
  up_env deb
  HPS=$T/srv/headplane
  mkdir -p "$HPS/data" "$T/srv/headscale"
  printf 'server:\n  host: "0.0.0.0"\n  port: 3000\n  cookie_secret: "made-up-cookie-secret-0123456789"\nheadscale:\n  url: "https://hs.example.net"\n' > "$HPS/config.yaml"
  printf 'SQLite format 3 (headplane: 2 users)\n' > "$HPS/data/hp_persist.db"
  printf 'server_url: https://hs.example.net\n' > "$T/srv/headscale/config.yaml"
  sed "s|/srv/|$T/srv/|g" "${1:-$HFX/real.json}" > "$T/hpd.ctrs.json"
  cp "$HFX/images.json" "$T/hpd.images.json"
  HDX="STUB_HPD_CTRS=$T/hpd.ctrs.json STUB_HPD_IMAGES=$T/hpd.images.json STUB_HPD_REG=$HFX/reg.json PINGALING_HELPER_HP_GAP=0 PINGALING_HELPER_HP_WAIT=2"
  printf '{"ok":true,"stored":true,"latest":{"headscale":"0.29.6","headplane":"0.7.3"},"helper":{"version":"%s","sha256":"%s"}}' "$HV" "$(sha < "$HELPER")" > "$T/resp.json"
  printf '{"headscale":"0.29.6","headplane":"0.7.3"}\n' > "$STATE/latest.json"
  cp "$HPS/data/hp_persist.db" "$T/data.was"; cp "$T/srv/headscale/config.yaml" "$T/hsconf.was"
}
# hpd_fx <jq filter>: the real shape, changed by the filter, as the fixture hpd_env takes.
hpd_fx() { jq "map($1)" "$HFX/real.json" > "$ROOTTMP/hpd-fx.json" && hpd_env "$ROOTTMP/hpd-fx.json"; }
hpd_seed() { jq -n --arg id "$1" --arg to "$2" --argjson at "$(date +%s)" '{id: $id, to: $to, state: "running", step: "start", at: $at, kind: "headplane", ok: true}' > "$STATE/job.json"; }
hpd_ctr() { jq -c --arg n "/${1:-headplane}" '[.[] | select(.Name == $n)][0] // empty' "$T/log/hpd/ctrs.json"; }
OLDID=3f1a9c0d7e2b4a6c8e0f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f
# Nothing changed: no container renamed, stopped, made or removed, no image pulled or tagged, its data and headscale's
# config as they were, no backup.
hpd_untouched() {
  test ! -e "$T/log/hpd.ops" && test ! -e "$T/log/hppull.argv" && test ! -e "$T/log/hptag.argv" && cmp -s "$HPS/data/hp_persist.db" "$T/data.was" &&
    test -z "$(ls -d "$T/backups"/headplane-* 2>/dev/null)" && cmp -s "$T/srv/headscale/config.yaml" "$T/hsconf.was"
}
# The old container running again as it was: its id, its name, its image.
hpd_old_back() { test "$(hpd_ctr | jq -r '[.Id, .Image, .State.Status] | join("|")')" = "$OLDID|sha256:hp72|running" && test "$(jq length "$T/log/hpd/ctrs.json")" = 1; }
# An env value (fixtures: TZ=Example/Homelab, the rich one's API_KEY) in anything the helper printed, logged or sent.
hpd_leak() { grep -rlF -- "$1" "$T/out" "$T/err" "$T/log" "$STATE" 2>/dev/null | grep -vE '/log/hpd/|/log/curl\.cfg' || true; }
# jqs <name> <file> <other file> <filter>: jqt with the other file as $o.
jqs() { jqt "$1" "$2" "$4" --slurpfile o "$3"; }
hpd_noleak() { [ -z "$(hpd_leak "$1")" ]; }
hpd_noenv() { hpd_noleak Example/Homelab && grep -q -- '--env-file ' "$T/log/docker.argv"; }
hpd_back_ok() { hpd_old_back && cmp -s "$HPS/data/hp_persist.db" "$T/data.was"; }
hpd_own_name() { [ "$(hpd_ctr | jq -r .Id)" = "$OLDID" ] && ! grep -q '^create' "$T/log/hpd.ops"; }
hpd_hook_ok() { [ "$(cat "$T/hook.ran" 2>/dev/null)" = '0.7.2 0.7.3' ] && hpd_noleak hook-output-never-sent; }

# The report: started by docker run, and its update can make it again exactly.
hpd_env
EXTRA="PATH=$HDP $HDX" run_helper report
jqt "report: Headplane by docker run, its version, and the update can carry its settings (hpr ok)" "$(lastpost)" '.versions.headplane == "0.7.2" and .onetap.hp == "docker" and .onetap.hpr == "ok"'
jqt "  read hourly into hp.json (run: ok); nothing pulled, nothing changed" "$STATE/hp.json" '.how == "docker" and .v == "0.7.2" and .run == "ok"'
check "  (reads only)" sh -c "test ! -e '$T/log/hpd.ops' && test ! -e '$T/log/hppull.argv'"
check "  its env's value never in the report" test -z "$(hpd_leak Example/Homelab)"

# headplane --plan: what the update would run, env by name only; changes nothing.
hpd_env
EXTRA="PATH=$HDP $HDX" run_helper headplane --plan
check "headplane --plan (the real shape): exit 0" test "$RC" = 0
check "  the docker create line: its name, host networking, its restart policy, its 3 mounts with their modes, TZ by name, the new image" sh -c "
  grep -qx '  docker create --name headplane \\\\' '$T/out' && grep -qx '    --network host \\\\' '$T/out' && grep -qx '    --restart unless-stopped \\\\' '$T/out' &&
  grep -qx '    -v $T/srv/headplane/config.yaml:/etc/headplane/config.yaml:ro \\\\' '$T/out' && grep -qx '    -v $T/srv/headplane/data:/var/lib/headplane \\\\' '$T/out' &&
  grep -qx '    -v $T/srv/headscale/config.yaml:/etc/headscale/config.yaml:ro \\\\' '$T/out' && grep -qx '    -e TZ=… \\\\' '$T/out' && grep -qx '    ghcr.io/tale/headplane:0.7.3' '$T/out'"
check "  nothing else carried: no hostname, user, workdir, command, health check, log driver, shm, ipc, cgroupns or runtime" sh -c "
  ! grep -qE -- '--(hostname|user|workdir|entrypoint|health|log-|shm-size|ipc|cgroupns|runtime|label)' '$T/out' && test \"\$(grep -c '^    ' '$T/out')\" = 7"
check "  what's left to the new image and to Docker, and why" sh -c "grep -qx '  env: 3 set by the image (the new image brings its own)' '$T/out' &&
  grep -qx '  hostname: the host name, from host networking (never set with it)' '$T/out' &&
  grep -qx '  log driver json-file, shm 64 MB, ipc private, cgroupns private, runtime runc: Docker defaults here' '$T/out' && grep -qx 'Env: 1 of its own (TZ), carried in a file (0600); values are never shown.' '$T/out'"
check "  its env's value never printed; nothing changed" sh -c "test -z \"\$(grep -F Example/Homelab '$T/out' '$T/err')\" && test ! -e '$T/log/hpd.ops' && test ! -e '$T/log/hppull.argv' && tail -n 1 '$T/out' | grep -qx 'Nothing was changed.'"
cp "$T/out" "$ROOTTMP/hpd-plan-real.txt"

# The update, the real shape: backed up, pulled, renamed, stopped, made again, checked, the old one removed.
hpd_env
hpd_seed "$HDJ" 0.7.3
EXTRA="PATH=$HDP $HDX" run_helper update headplane --to 0.7.3 --job "$HDJ"
check "update headplane (docker run): exit 0" test "$RC" = 0
check "  each step said, as it went" test "$(jobposts)" = "running:start running:check running:install running:verify done:verify"
jqt "  done, in its words" "$STATE/job.json" '.state == "done" and .detail == "Headplane 0.7.3 ✓ · same settings · 0.7.2 kept for undo"'
jqt "  each step's note" "$STATE/job.json" '.notes.check == "Backed up its config and container settings · pulled Headplane'"'"'s 0.7.3 image · it answers" and .notes.install == "Old one stopped · copied its data · new container started on 0.7.3" and .notes.verify == "Version 0.7.3 · healthy · it answers · same settings"'
NEWID=$(hpd_ctr | jq -r .Id)
check "  renamed, stopped, made again, started, the old one removed (by its id, no -f, no -v)" sh -c "
  sed -n 1p '$T/log/hpd.ops' | grep -Eqx 'rename $OLDID headplane-before-0\\.7\\.2-[0-9]{8}T[0-9]{6}Z' && sed -n 2p '$T/log/hpd.ops' | grep -qx 'stop $OLDID' &&
  sed -n 3p '$T/log/hpd.ops' | grep -qx 'create --name headplane ghcr.io/tale/headplane:0.7.3' && sed -n 4p '$T/log/hpd.ops' | grep -qx 'start $NEWID' &&
  sed -n 5p '$T/log/hpd.ops' | grep -qx 'rm $OLDID' && test \"\$(wc -l < '$T/log/hpd.ops' | tr -d ' ')\" = 5"
jqs "  the new one: its name, 0.7.3's image, host networking, the same 3 mounts and restart policy, TZ, running and healthy" "$T/log/hpd/ctrs.json" "$T/hpd.ctrs.json" '
  length == 1 and (.[0] | .Name == "/headplane" and .Image == "sha256:hp73" and .Config.Image == "ghcr.io/tale/headplane:0.7.3" and .State.Health.Status == "healthy"
  and .HostConfig.NetworkMode == "host" and .HostConfig.Binds == $o[0][0].HostConfig.Binds and .HostConfig.RestartPolicy == $o[0][0].HostConfig.RestartPolicy
  and ([.Mounts[] | {Source, Destination, RW, Propagation}] == [$o[0][0].Mounts[] | {Source, Destination, RW, Propagation}]) and (.Config.Env | index("TZ=Example/Homelab")))'
jqt "  the image's own not copied: 0.7.3's env, command and labels, not 0.7.2's" "$T/log/hpd/ctrs.json" '.[0].Config | (.Env | index("SSL_CERT_FILE=/etc/ssl/cert.pem")) and (.Env | length) == 4 and .Cmd == ["/app/build/server/main.js"] and .Labels["org.opencontainers.image.version"] == "0.7.3"'
check "  its env never on a command line, in a log, a note or the report (an env file)" hpd_noenv
check "  both images kept" sh -c "jq -e '[.[].Id] | index(\"sha256:hp72\") and index(\"sha256:hp73\")' '$T/log/hpd/images.json' >/dev/null"
HDB=$(ls -d "$T/backups"/headplane-0.7.2-* 2>/dev/null | head -1)
hpd_backup_ok() {
  test -n "$HDB" && cmp -s "$HDB/inspect.json" "$T/hpd.ctrs.json" && test "$(mode "$HDB/inspect.json")" = 600 && test "$(mode "$HDB")" = 700 &&
    cmp -s "$HDB/config.yaml" "$HPS/config.yaml" && cmp -s "$HDB/data/hp_persist.db" "$T/data.was" &&
    jq -e '.how == "docker" and .name == "headplane"' "$HDB/how.json" >/dev/null && ! grep -rq server_url "$HDB"
}
check "  its own backup first: its container's settings (0600), its config, its data; 0700; never headscale's" hpd_backup_ok
jqt "  kept for --undo" "$STATE/hpundo.json" '.name == "headplane" and .from == "0.7.2" and .to == "0.7.3" and .ref == "ghcr.io/tale/headplane:0.7.2" and .img == "sha256:hp72" and .dir == $d' --arg d "$HDB"
check "  its web page asked on this machine (host networking: 127.0.0.1, its config's port)" grep -qx 'http://127.0.0.1:3000/admin/' "$T/log/hp.urls"
jqt "  acts.json: the try, worked" "$STATE/acts.json" '.hp.to == "0.7.3" and .hp.ok == true'
check "  headscale's config untouched" cmp -s "$T/srv/headscale/config.yaml" "$T/hsconf.was"
EXTRA="PATH=$HDP $HDX" run_helper report
jqt "  the next report: Headplane 0.7.3, still by docker run, ok" "$(lastpost)" '.versions.headplane == "0.7.3" and .onetap.hpr == "ok"'

# --undo: back to 0.7.2, the settings it had then, the same way.
EXTRA="PATH=$HDP $HDX" run_helper headplane --undo --yes
check "headplane --undo: exit 0, in its words" sh -c "test $RC = 0 && tail -n 1 '$T/out' | grep -qx 'Headplane 0.7.2 ✓ · same settings · back from 0.7.3'"
jqs "  0.7.2's container again, by its own tag, with the settings it had" "$T/log/hpd/ctrs.json" "$T/hpd.ctrs.json" '
  length == 1 and (.[0] | .Name == "/headplane" and .Image == "sha256:hp72" and .Config.Image == "ghcr.io/tale/headplane:0.7.2" and .HostConfig.NetworkMode == "host"
  and .HostConfig.Binds == $o[0][0].HostConfig.Binds and .HostConfig.RestartPolicy == $o[0][0].HostConfig.RestartPolicy and (.Config.Env | index("TZ=Example/Homelab"))
  and .Config.Cmd == ["/app/build/server/index.js"])'
check "  the undo used up; both images kept; 0.7.3's container removed" sh -c "test ! -e '$STATE/hpundo.json' && jq -e '[.[].Id] | index(\"sha256:hp72\") and index(\"sha256:hp73\")' '$T/log/hpd/images.json' >/dev/null &&
  grep -Eqx 'rm [0-9a-f]{64}' '$T/log/hpd.ops' && test \"\$(grep -c '^rm ' '$T/log/hpd.ops')\" = 2"
EXTRA="PATH=$HDP $HDX" run_helper headplane --undo --yes
check "  again: nothing to undo, in plain words" sh -c "test $RC = 1 && grep -qx \"There's no Headplane update on homelab for the helper to undo, so nothing was changed.\" '$T/err'"
hpd_env
hpd_seed "$HDJ" 0.7.3
EXTRA="PATH=$HDP $HDX" run_helper update headplane --to 0.7.3 --job "$HDJ"
jq 'map(select(.Id != "sha256:hp72"))' "$T/log/hpd/images.json" > "$T/i.json" && mv "$T/i.json" "$T/log/hpd/images.json"
: > "$T/log/hpd.ops"
EXTRA="PATH=$HDP $HDX" run_helper headplane --undo --yes
check "--undo with 0.7.2's image gone: said, nothing changed" sh -c "test $RC = 1 && grep -qx \"Headplane 0.7.2's image isn't on homelab any more, so the helper can't go back to it. Nothing was changed.\" '$T/err' && test ! -s '$T/log/hpd.ops' && test -e '$STATE/hpundo.json'"
# (sweep, 2026-12-13) --undo takes its settings only from one of the update's own backups: a folder in the backups
# folder, by its name, no link, whatever hpundo.json says.
for v in elsewhere dotdot link; do
  hpd_env
  hpd_seed "$HDJ" 0.7.3
  EXTRA="PATH=$HDP $HDX" run_helper update headplane --to 0.7.3 --job "$HDJ"
  HDB2=$(jq -r .dir "$STATE/hpundo.json")
  mkdir -p "$T/elsewhere" && cp "$HDB2/inspect.json" "$T/elsewhere/inspect.json"
  case "$v" in
    elsewhere) u=$T/elsewhere ;;
    dotdot) u=$HDB2/../../elsewhere ;;
    link) ln -s "$T/elsewhere" "$T/backups/headplane-0.7.2-20261213T000000Z"; u=$T/backups/headplane-0.7.2-20261213T000000Z ;;
  esac
  jq --arg d "$u" '.dir = $d' "$STATE/hpundo.json" > "$T/u.json" && mv "$T/u.json" "$STATE/hpundo.json"
  : > "$T/log/hpd.ops"
  EXTRA="PATH=$HDP $HDX" run_helper headplane --undo --yes
  check "--undo whose kept folder isn't one of the update's own backups ($v): said, nothing changed" sh -c "test $RC = 1 &&
    grep -qx \"The settings Headplane 0.7.2 had aren't in its backup on homelab any more, so nothing was changed.\" '$T/err' && test ! -s '$T/log/hpd.ops'"
done
hpd_env
hpd_seed "$HDJ" 0.7.3
EXTRA="PATH=$HDP $HDX" run_helper update headplane --to 0.7.3 --job "$HDJ"
EXTRA="PATH=$HDP $HDX" run_helper update headplane --to 0.7.3 --job "$HDJ"
check "the same job again (done): refused, nothing changed" sh -c "test $RC = 1 && grep -qx \"That job wasn't taken by this helper from pingaling, so nothing was changed.\" '$T/err' && test \"\$(grep -c '^create ' '$T/log/hpd.ops')\" = 1"
hpd_env
hpd_seed "$HDJ" 0.7.3
EXTRA="PATH=$HDP $HDX" run_helper update headplane --to 0.7.3 --job 0c0c0c0c0c0c0c03
check "a job id this helper didn't take: refused, nothing changed" sh -c "test $RC = 1 && grep -qx \"That job wasn't taken by this helper from pingaling, so nothing was changed.\" '$T/err'"
check "  (untouched)" hpd_untouched

# The rich shape: a user network with an alias and a fixed address, a second network, published ports, labels, a named
# volume, a --mount, and most of docker run's other settings, made by the stand-in as docker run would have.
hpd_rich() {
  hpd_env
  echo '[]' > "$T/hpd.ctrs.json"
  mkdir -p "$HPS/extra"
  STUB_DIR=$T/log STUB_HPD_CTRS=$T/hpd.ctrs.json STUB_HPD_IMAGES=$T/hpd.images.json "$STUBS/hpd/docker" create --name headplane --hostname hp-box \
    --network proxy --network-alias headplane-web --ip 172.20.0.10 --restart always -p 127.0.0.1:3000:3000 -p 8443:443/tcp \
    -v "$HPS/config.yaml:/etc/headplane/config.yaml:ro" -v "$HPS/data:/var/lib/headplane:rw,rslave" -v hp-cache:/var/cache/headplane \
    --mount "type=bind,source=$HPS/extra,target=/extra,readonly" -e TZ=Example/Homelab -e API_KEY=env-secret-value-7f3a -e HEADPLANE_LOAD_ENV_OVERRIDES=true \
    --label traefik.enable=true --label 'traefik.http.routers.hp.rule=Host(`hp.example.net`)' --cap-add NET_ADMIN --cap-drop MKNOD \
    --device /dev/net/tun:/dev/net/tun:rwm --dns 10.0.0.53 --dns-search example.net --add-host relay-box:10.0.0.5 --security-opt no-new-privileges:true \
    --tmpfs /tmp:rw,size=64m --sysctl net.ipv4.ip_forward=1 --ulimit nofile=4096:8192 --log-opt max-size=10m --log-opt max-file=3 \
    --memory 536870912 --cpus 1.5 --init --read-only --shm-size 134217728 --user 1000:1000 --health-interval 60000000000ns --stop-timeout 30 \
    ghcr.io/tale/headplane:0.7.2 > "$T/rich.id"
  STUB_DIR=$T/log "$STUBS/hpd/docker" network connect --alias hp-metrics monitoring headplane
  STUB_DIR=$T/log "$STUBS/hpd/docker" start headplane > /dev/null
  rm -f "$T/log/hpd.ops" "$T/log/docker.argv"
  jq '.' "$T/log/hpd/ctrs.json" > "$T/rich.was"
  RICHID=$(cat "$T/rich.id")
}
hpd_rich
EXTRA="PATH=$HDP $HDX" run_helper headplane --plan
check "--plan, the rich shape: env and labels by name, a log option's value and the health check hidden" sh -c "grep -qx '    -e API_KEY=… \\\\' '$T/out' && grep -qx '    --label traefik.enable=… \\\\' '$T/out' &&
  grep -qx '    --log-opt max-file=… \\\\' '$T/out' && grep -qx '  docker network connect monitoring --alias hp-metrics <new container>' '$T/out' &&
  ! grep -qF env-secret-value-7f3a '$T/out' && ! grep -qF 'Host(' '$T/out' && ! grep -qF '10m' '$T/out'"
hpd_seed "$HDJ" 0.7.3
EXTRA="PATH=$HDP $HDX" run_helper update headplane --to 0.7.3 --job "$HDJ"
jqt "the rich shape: done, every setting carried" "$STATE/job.json" '.state == "done" and .detail == "Headplane 0.7.3 ✓ · same settings · 0.7.2 kept for undo"'
jqs "  each carried exactly (read independently of the helper)" "$T/log/hpd/ctrs.json" "$T/rich.was" '
  (.[0]) as $n | ($o[0][0]) as $w | $n.Id != $w.Id and $n.Image == "sha256:hp73" and
  ([$n, $w] | map(.HostConfig | {Binds, PortBindings, RestartPolicy, CapAdd, CapDrop, Devices, Dns, DnsSearch, ExtraHosts, SecurityOpt, Tmpfs, Sysctls, Ulimits, LogConfig,
     Memory, NanoCpus, Init, ReadonlyRootfs, ShmSize, NetworkMode, Mounts}) | .[0] == .[1]) and
  ([$n, $w] | map(.Config | {Hostname, User, Healthcheck, StopTimeout, Tty, OpenStdin}) | .[0] == .[1]) and
  ([$n, $w] | map([.Mounts[] | {Type, Source, Name, Destination, RW, Propagation}] | sort_by(.Destination)) | .[0] == .[1]) and
  ([$n, $w] | map(.NetworkSettings.Networks | with_entries(.value |= {IPAMConfig, Aliases: ((.Aliases // []) | map(select(length != 12)) | sort)})) | .[0] == .[1]) and
  ([$w.Config.Env[] | select(startswith("TZ=") or startswith("API_KEY=") or startswith("HEADPLANE_"))] - $n.Config.Env == []) and
  ($n.Config.Labels["traefik.enable"] == "true" and ($n.Config.Labels["traefik.http.routers.hp.rule"] | startswith("Host(")) and $n.Config.Labels["org.opencontainers.image.version"] == "0.7.3")'
check "  its second network connected before it started" sh -c "grep -n '' '$T/log/hpd.ops' | grep -A1 '^3:create' | tail -1 | grep -qE '^4:network connect --alias hp-metrics monitoring [0-9a-f]{64}$' && sed -n 5p '$T/log/hpd.ops' | grep -q '^start '"
check "  its web page asked on the port published for it" grep -qx 'http://127.0.0.1:3000/admin/' "$T/log/hp.urls"
check "  its env (an API key) never on a command line, in a log, a note or the report" hpd_noleak env-secret-value-7f3a

# Settings it can't carry over exactly: by hand, named, before anything changes.
for c in "a legacy --link~.HostConfig.Links = [\"/headscale:/headplane/headscale\"]~link~a legacy --link" \
         "another container's network~.HostConfig.NetworkMode = \"container:vpn-gate\" | .NetworkSettings.Networks = {}~netctr~another container's network" \
         "a GPU~.HostConfig.DeviceRequests = [{Driver: \"\", Count: -1, Capabilities: [[\"gpu\"]]}]~gpu~a GPU (--gpus)" \
         "--rm~.HostConfig.AutoRemove = true~autorm~--rm" \
         "--volumes-from~.HostConfig.VolumesFrom = [\"relay-box\"]~volfrom~--volumes-from" \
         "a line break in a word of its command~.Config.Cmd = [\"node\", \"a\\nb\"]~other~a setting it can't repeat"; do
  IFS='~' read -r what f word said <<EOF2
$c
EOF2
  hpd_fx "$f"
  EXTRA="PATH=$HDP $HDX" run_helper report
  jqt "started with $what: the report says why the update is by hand ($word)" "$(lastpost)" '.onetap.hp == "docker" and .onetap.hpr == $w' --arg w "$word"
  hpd_seed "$HDJ" 0.7.3
  EXTRA="PATH=$HDP $HDX" run_helper update headplane --to 0.7.3 --job "$HDJ"
  jqt "  the update: refused, the setting named" "$STATE/job.json" '.state == "failed" and .step == "check" and .detail == "Headplane on homelab was started with \($s), which the helper can'"'"'t carry over exactly. Nothing was changed; update it the way it was started."' --arg s "$said"
  check "  (nothing pulled, stopped, made or written)" hpd_untouched
done

# Anything failing after the stop: the new one removed, the old one back by itself, said.
for c in "Docker can't make its container|STUB_HPD_CREATE_FAIL=1|Docker couldn't make its container|Its 0.7.2 container" \
         "Docker can't start it|STUB_HPD_START_FAIL_ID=sha256:hp73|Docker couldn't start it|Its 0.7.2 container and data" \
         "its web page doesn't answer|STUB_HPD_NOWEB_ID=sha256:hp73|it answers 502|Its 0.7.2 container and data" \
         "it fails its health check|STUB_HPD_UNHEALTHY_ID=sha256:hp73|it fails its health check|Its 0.7.2 container and data" \
         "it keeps restarting|STUB_HPD_CRASH_ID=sha256:hp73|it keeps restarting|Its 0.7.2 container and data"; do
  IFS='|' read -r what x why back <<EOF2
$c
EOF2
  hpd_env
  hpd_seed "$HDJ" 0.7.3
  # shellcheck disable=SC2086
  EXTRA="PATH=$HDP $HDX $x" run_helper update headplane --to 0.7.3 --job "$HDJ"
  jqt "$what: the old container back by itself, in plain words" "$STATE/job.json" '.state == "failed" and .step == "putback" and .detail == "Headplane 0.7.3 wasn'"'"'t healthy on homelab (\($y)). \($b) went back, and it answers. Try again in an hour."' --arg y "$why" --arg b "$back"
  check "  the old one running again under its own name, the new one gone; its data as it was" hpd_back_ok
  check "  (no -v; no image removed; the try kept)" sh -c "! grep -q -- ' -v' '$T/log/hpd.ops' && jq -e '[.[].Id] | index(\"sha256:hp72\") and index(\"sha256:hp73\")' '$T/log/hpd/images.json' >/dev/null &&
    jq -e '.hp.to == \"0.7.3\" and .hp.ok == false' '$STATE/acts.json' >/dev/null && test ! -e '$STATE/hpundo.json'"
done
hpd_env
hpd_seed "$HDJ" 0.7.3
EXTRA="PATH=$HDP $HDX STUB_HPD_DROP=--restart" run_helper update headplane --to 0.7.3 --job "$HDJ"
jqt "a setting that didn't carry over (its restart policy): put back, the setting named" "$STATE/job.json" '.state == "failed" and .step == "putback" and .detail == "Headplane 0.7.3 came out different on homelab (its restart policy). Its 0.7.2 container and data went back, and it answers. Try again in an hour."'
check "  (the old one back)" hpd_old_back
hpd_env
hpd_seed "$HDJ" 0.7.3
EXTRA="PATH=$HDP $HDX STUB_HPD_RESTART_ON_PULL=1" run_helper update headplane --to 0.7.3 --job "$HDJ"
jqt "its container changed while the update got ready (started again): refused, nothing changed" "$STATE/job.json" '.state == "failed" and .step == "install" and .detail == "Headplane on homelab changed while the update was getting ready (something else may be updating it), so nothing was changed. Try again in a few minutes."'
check "  (never renamed, stopped or made)" test ! -e "$T/log/hpd.ops"
hpd_env
hpd_seed "$HDJ" 0.7.3
EXTRA="PATH=$HDP $HDX STUB_HPD_STOP_FAIL=1" run_helper update headplane --to 0.7.3 --job "$HDJ"
jqt "it couldn't be stopped: its name back, nothing changed" "$STATE/job.json" '.state == "failed" and .step == "install" and .detail == "Headplane couldn'"'"'t be stopped on homelab to make its new container, so nothing was changed. Try again in a few minutes."'
check "  (its own name again, never made anew)" hpd_own_name

# Refused before anything changes, each in its own words.
mkdir -p "$ROOTTMP/hpdflock"
printf '#!/bin/sh\ncase " $* " in *" 7 "*) exit 1 ;; esac\nexit 0\n' > "$ROOTTMP/hpdflock/flock"; chmod +x "$ROOTTMP/hpdflock/flock"
for c in "another Headplane update holds its lock|0.7.3|PATH=$ROOTTMP/hpdflock:$HDP|start|Another Headplane update is still going on homelab, so nothing was changed. Try again in a few minutes." \
         "a new minor version|0.8.0||start|Headplane 0.8.0 is a new minor version (from 0.7.2), and its settings can change between those. Nothing was changed; read its release notes, then update it by hand." \
         "Podman|0.7.3|STUB_HPD_PODMAN=1|start|Headplane on homelab runs in Podman, and the helper updates Headplane in Docker only, so nothing was changed. Update it with podman." \
         "restarting now|0.7.3|STUB_HPD_CRASH_ID=sha256:hp72|check|Nothing was changed on homelab: Headplane keeps restarting right now. Its last log lines say why:" \
         "its web page not answering now|0.7.3|STUB_HPD_NOWEB_ID=sha256:hp72|check|Nothing was changed on homelab: Headplane answers 502 right now. Its last log lines say why:"; do
  IFS='|' read -r what to x step words <<EOF2
$c
EOF2
  hpd_env
  hpd_seed "$HDJ" "$to"
  # shellcheck disable=SC2086
  EXTRA="PATH=$HDP $HDX $x" run_helper update headplane --to "$to" --job "$HDJ"
  jqt "refused, $what: in its words" "$STATE/job.json" '.state == "failed" and .step == $s and .detail == $w' --arg s "$step" --arg w "$words"
  check "  (nothing pulled, stopped, made or written)" hpd_untouched
done
hpd_fx '.State.Health.Status = "unhealthy"'
hpd_seed "$HDJ" 0.7.3
EXTRA="PATH=$HDP $HDX" run_helper update headplane --to 0.7.3 --job "$HDJ"
jqt "refused, failing its health check now: in its words" "$STATE/job.json" '.state == "failed" and .step == "check" and .detail == "Nothing was changed on homelab: Headplane fails its health check right now. Its last log lines say why:"'
check "  (untouched)" hpd_untouched
for c in "by digest|ghcr.io/tale/headplane@sha256:4d1f0b7c6e2a9d8f3b5c7e1a2d4f6b8c0e2a4c6e8f0b2d4f6a8c0e2b4d6f8a0c|pinned|a digest" \
         "on next|ghcr.io/tale/headplane:next|pinned|next"; do
  IFS='|' read -r what ref word pin <<EOF2
$c
EOF2
  hpd_fx ".Config.Image = \"$ref\""
  EXTRA="PATH=$HDP $HDX" run_helper report
  jqt "pinned $what: the report says so (hpr pinned)" "$(lastpost)" '.onetap.hp == "docker" and .onetap.hpr == "pinned"'
  hpd_seed "$HDJ" 0.7.3
  EXTRA="PATH=$HDP $HDX" run_helper update headplane --to 0.7.3 --job "$HDJ"
  jqt "  the update: refused, in its words" "$STATE/job.json" '.state == "failed" and .step == "start" and .detail == "Headplane'"'"'s image on homelab is pinned to \($p) in its docker run command, which the helper doesn'"'"'t move, so nothing was changed. Update it by hand."' --arg p "$pin"
  check "  (untouched)" hpd_untouched
done
hpd_fx '.Config.Image = "example.org/someone/headplane:0.7.2"'
EXTRA="PATH=$HDP $HDX" run_helper report
jqt "another image named headplane: hpr image" "$(lastpost)" '.onetap.hp == "docker" and .onetap.hpr == "image"'

# latest: 0.7.3 pulled, latest moved onto it here, the new container made from latest.
hpd_fx '.Config.Image = "ghcr.io/tale/headplane:latest"'
jq 'map(.RepoTags += ["ghcr.io/tale/headplane:latest"])' "$HFX/images.json" > "$T/hpd.images.json"
hpd_seed "$HDJ" 0.7.3
EXTRA="PATH=$HDP $HDX" run_helper update headplane --to 0.7.3 --job "$HDJ"
jqt "its image tagged latest: done" "$STATE/job.json" '.state == "done"'
check "  0.7.3 pulled, latest moved onto it, made from latest" sh -c "test \"\$(cat '$T/log/hppull.argv')\" = ghcr.io/tale/headplane:0.7.3 &&
  grep -qx 'ghcr.io/tale/headplane:0.7.3 ghcr.io/tale/headplane:latest' '$T/log/hptag.argv' && grep -qx 'create --name headplane ghcr.io/tale/headplane:latest' '$T/log/hpd.ops'"
hpd_fx '.Config.Image = "ghcr.io/tale/headplane:latest"'
jq 'map(.RepoTags += ["ghcr.io/tale/headplane:latest"])' "$HFX/images.json" > "$T/hpd.images.json"
hpd_seed "$HDJ" 0.7.3
EXTRA="PATH=$HDP $HDX STUB_HPD_UNHEALTHY_ID=sha256:hp73" run_helper update headplane --to 0.7.3 --job "$HDJ"
check "  failing after: latest back on 0.7.2's image, the old one running" sh -c "grep -qx 'sha256:hp72 ghcr.io/tale/headplane:latest' '$T/log/hptag.argv' &&
  jq -e '.[] | select(.Id == \"sha256:hp72\") | .RepoTags | index(\"ghcr.io/tale/headplane:latest\")' '$T/log/hpd/images.json' >/dev/null && jq -e '.state == \"failed\" and .step == \"putback\"' '$STATE/job.json' >/dev/null"

# The owner's own step after the update (<etc>/after-update.d/headplane).
hpd_hook_env() {
  hpd_env
  mkdir -p "$ETC/after-update.d"; chmod 0755 "$ETC/after-update.d"
  printf '#!/bin/sh\necho "hook-output-never-sent"\nprintf "%%s %%s\\n" "$PINGALING_FROM" "$PINGALING_TO" > "%s/hook.ran"\n%s\n' "$T" "${1:-exit 0}" > "$ETC/after-update.d/headplane"
  chmod 0755 "$ETC/after-update.d/headplane"
  hpd_seed "$HDJ" 0.7.3
}
hpd_hook_env
EXTRA="PATH=$HDP $HDX" run_helper update headplane --to 0.7.3 --job "$HDJ"
jqt "after-update step: run after the check, said ran" "$STATE/job.json" '.state == "done" and .notes.verify == "Version 0.7.3 · healthy · it answers · same settings · after-update step ran ✓"'
check "  with PINGALING_FROM and PINGALING_TO; its output never kept or sent" hpd_hook_ok
hpd_hook_env 'exit 3'
EXTRA="PATH=$HDP $HDX" run_helper update headplane --to 0.7.3 --job "$HDJ"
jqt "  failing (exit 3): Headplane stays updated, said" "$STATE/job.json" '.state == "done" and .notes.verify == "Headplane is on 0.7.3; your after-update step failed (exit 3)"'
check "  (never put back)" sh -c "test \"\$(grep -c '^rename' '$T/log/hpd.ops')\" = 1"
hpd_hook_env 'sleep 5'
EXTRA="PATH=$HDP $HDX PINGALING_HELPER_HPD_HOOK_S=1" run_helper update headplane --to 0.7.3 --job "$HDJ"
jqt "  running over its time: stopped, said" "$STATE/job.json" '.state == "done" and .notes.verify == "Headplane is on 0.7.3; your after-update step failed (it ran over 1 min)"'
hpd_hook_env
chmod 0775 "$ETC/after-update.d/headplane"
EXTRA="PATH=$HDP $HDX" run_helper update headplane --to 0.7.3 --job "$HDJ"
jqt "  its group can write it: skipped, said" "$STATE/job.json" '.state == "done" and .notes.verify == "Version 0.7.3 · healthy · it answers · same settings · after-update step skipped: not root'"'"'s own, or others can change it"'
check "  (never run)" test ! -e "$T/hook.ran"
hpd_hook_env
mkdir -p "$ROOTTMP/hpdstat"
printf '#!/bin/bash\ncase "$*" in *after-update.d/headplane) case "$*" in *-c*) echo "1000:755" ;; *) echo "1000:755" ;; esac; exit 0 ;; esac\nexec /usr/bin/stat "$@"\n' > "$ROOTTMP/hpdstat/stat"; chmod +x "$ROOTTMP/hpdstat/stat"
EXTRA="PATH=$ROOTTMP/hpdstat:$HDP $HDX" run_helper update headplane --to 0.7.3 --job "$HDJ"
jqt "  another user's: skipped, said" "$STATE/job.json" '.state == "done" and (.notes.verify | endswith("after-update step skipped: not root'"'"'s own, or others can change it"))'
check "  (never run)" test ! -e "$T/hook.ran"
hpd_hook_env
rm -f "$ETC/after-update.d/headplane"; ln -s /bin/echo "$ETC/after-update.d/headplane"
EXTRA="PATH=$HDP $HDX" run_helper update headplane --to 0.7.3 --job "$HDJ"
jqt "  a link: skipped, said" "$STATE/job.json" '.state == "done" and (.notes.verify | endswith("after-update step skipped: not root'"'"'s own, or others can change it"))'
hpd_env
mkdir -p "$SYSD/opt/stack"; printf 'image: ghcr.io/tale/headplane:0.7.20\n' > "$SYSD/opt/stack/notes.txt"
hpd_seed "$HDJ" 0.7.3
EXTRA="PATH=$HDP $HDX" run_helper update headplane --to 0.7.3 --job "$HDJ"
jqt "  none there: nothing said of it (and a file naming 0.7.20 isn't 0.7.2's)" "$STATE/job.json" '.state == "done" and .notes.verify == "Version 0.7.3 · healthy · it answers · same settings" and .detail == "Headplane 0.7.3 ✓ · same settings · 0.7.2 kept for undo"'

# A file here that still starts the old version: named, never changed.
hpd_env
mkdir -p "$SYSD/root"
printf '#!/bin/sh\ndocker run -d --name headplane -p 3000:3000 ghcr.io/tale/headplane:0.7.2\n' > "$SYSD/root/start-headplane.sh"
cp "$SYSD/root/start-headplane.sh" "$T/script.was"
hpd_seed "$HDJ" 0.7.3
EXTRA="PATH=$HDP $HDX" run_helper update headplane --to 0.7.3 --job "$HDJ"
jqt "a script that still starts 0.7.2: named in the done words, by its name only" "$STATE/job.json" '.state == "done" and .detail == "Headplane 0.7.3 ✓ · same settings · 0.7.2 kept for undo. start-headplane.sh still starts 0.7.2: change it to 0.7.3 there, or running it brings back 0.7.2."'
check "  (never changed)" cmp -s "$SYSD/root/start-headplane.sh" "$T/script.was"

# The words fit the app's 200 characters with a 40-character name.
for x in "STUB_HPD_NOWEB_ID=sha256:hp73" "STUB_HPD_DROP=--restart" "STUB_HPD_RESTART_ON_PULL=1" "STUB_HPD_STOP_FAIL=1"; do
  hpd_env; sed -i.bak "s/^NAME=.*/NAME='a-very-long-server-name-for-the-test-box'/" "$ETC/config"
  hpd_seed "$HDJ" 0.7.3
  # shellcheck disable=SC2086
  EXTRA="PATH=$HDP $HDX $x" run_helper update headplane --to 0.7.3 --job "$HDJ"
  jqt "  the words fit 200 characters (${x%%=*}, a 40-character name): $(jq -r '.detail | length' "$STATE/job.json") characters" "$STATE/job.json" '(.detail | length) <= 200 and ([(.notes // {})[] | length] | all(. <= 160))'
done
hpd_fx '.HostConfig.NetworkMode = "container:vpn-gate" | .HostConfig.DeviceRequests = [{Count: -1}]'; sed -i.bak "s/^NAME=.*/NAME='a-very-long-server-name-for-the-test-box'/" "$ETC/config"
hpd_seed "$HDJ" 0.7.3
EXTRA="PATH=$HDP $HDX" run_helper update headplane --to 0.7.3 --job "$HDJ"
jqt "  (the by-hand words, the longest setting): $(jq -r '.detail | length' "$STATE/job.json") characters" "$STATE/job.json" '(.detail | length) <= 200'

# ------------------------------------------------ container health (1.3)
section "container health (1.3): opt-in, names and states only"
DK=$FIX/docker
# answer_docker <true|false|none>: the watcher's answer, with container health on, off, or not said (an older watcher).
answer_docker() {
  answer "$HV"
  case "$1" in
    true | false) jq -c --argjson d "$1" '. + {docker: $d}' "$T/resp.json" > "$T/resp2" && mv "$T/resp2" "$T/resp.json" ;;
  esac
}
dkcalls() { grep -cE '^(ps -aq|inspect --type container)' "$T/log/docker.argv" 2>/dev/null || true; }

new_env
EXTRA="STUB_DOCKER_CTRS=$DK/mixed.tsv" run_helper --print
jqt "off until pingaling switches it on: the report says only that this helper can" "$T/out" '.docker == {on: false}'
check "off: docker isn't asked about containers" test "$(dkcalls)" = 0
answer_docker true
EXTRA="STUB_DOCKER_CTRS=$DK/mixed.tsv" run_helper report
jqt "the answer that switches it on: this minute's report was already sent, still off" "$(lastpost)" '.docker == {on: false}'
jqt "docker.json: on, kept on this server" "$STATE/docker.json" '.on == true'
check "the log says it was switched on" grep -qx "pingaling-helper: container health was switched on in pingaling: this server's containers are read from the next run" "$T/err"
EXTRA="STUB_DOCKER_CTRS=$DK/mixed.tsv DOCKER_HOST=tcp://198.51.100.7:2375 DOCKER_CONTEXT=far-away" run_helper report
DKP=$T/dk-post.json; cp "$(lastpost)" "$DKP"
check "on: sent" test "$RC" = 0 -a "$(posts)" = 2
jqt "on: thirteen containers, docker, the whole list" "$DKP" '.docker | .on == true and .rt == "docker" and .n == 13 and (.cs | length) == 13 and (has("part") | not)'
jqt "unhealthy: running with its health check failing" "$DKP" '.docker.cs[] | select(.n == "web") == {n: "web", s: "unhealthy"}'
jqt "exited 137 out of memory: stopped, with the code and oom" "$DKP" '.docker.cs[] | select(.n == "db") == {n: "db", s: "stopped", x: 137, oom: true}'
jqt "exited 1 with no restart policy: stopped" "$DKP" '.docker.cs[] | select(.n == "photos") == {n: "photos", s: "stopped", x: 1}'
jqt "on-failure that gave up (137, not out of memory): stopped" "$DKP" '.docker.cs[] | select(.n == "media") == {n: "media", s: "stopped", x: 137}'
jqt "dead: stopped" "$DKP" '.docker.cs[] | select(.n == "search") | .s == "stopped"'
jqt "stopped on purpose: exit 0, SIGTERM 143, unless-stopped, created, paused" "$DKP" \
  '[.docker.cs[] | select(.s == "off") | .n] | sort == ["backup-job", "cache", "metrics", "notes", "wiki"]'
jqt "running, starting its health check, or restarting once: running" "$DKP" '[.docker.cs[] | select(.s == "running") | .n] | sort == ["caddy", "dns", "headscale"]'
jqt "trouble first, then running, then off" "$DKP" '[.docker.cs[].s] == ["stopped", "stopped", "stopped", "stopped", "unhealthy", "running", "running", "running", "off", "off", "off", "off", "off"]'
jqt "each container: its name and state, and for a stopped one its exit code; nothing else" "$DKP" 'all(.docker.cs[]; (keys - ["n", "s", "x", "oom", "r"]) == [])'
check "nothing of the restart policy, health text, image or id leaves" sh -c "! grep -qE 'unless-stopped|on-failure|\"healthy\"|starting|a1b2c3d4e5f6|always' '$DKP'"
check "the inspect template names only the fields used: no environment, labels, mounts, image or logs" sh -c \
  "grep '^inspect --type container' '$T/log/docker.argv' | head -1 | grep -q 'RestartPolicy' && ! grep '^inspect --type container' '$T/log/docker.argv' | grep -qiE 'Env|Labels|Mounts|Image|Cmd|Args|LogPath|json'"
check "this server's own socket only: DOCKER_HOST and DOCKER_CONTEXT never reach docker" test ! -e "$T/log/docker.env"
check "the devices and the health still go beside it" sh -c "jq -e '(.nodes | length) > 0 and (.health | type) == \"object\"' '$DKP' >/dev/null"
EXTRA="STUB_DOCKER_CTRS=$DK/mixed.tsv" run_helper status
check "status: container health on, how many" grep -qE '^  docker:     container health on, 13 containers at ' "$T/out"
EXTRA="STUB_DOCKER_CTRS=$DK/healthy.tsv" run_helper report
jqt "all running (one still starting its health check): nothing in trouble" "$(lastpost)" '.docker.n == 4 and all(.docker.cs[]; .s == "running")'

# A restart loop: 3 restarts inside 15 minutes, until 10 minutes pass without one.
rc_ctrs() { printf 'c3d4e5f6a1b2\tweb\trunning\t0\tfalse\t%s\talways\t\n' "$1" > "$T/loop.tsv"; }
age_rc() { jq --argjson s "$1" '.rc.web.t |= map(. - $s)' "$STATE/docker.json" > "$T/dkj" && mv "$T/dkj" "$STATE/docker.json"; }
printf '{"on":true,"rc":{}}' > "$STATE/docker.json"
rc_ctrs 41
EXTRA="STUB_DOCKER_CTRS=$T/loop.tsv" run_helper report
jqt "restarts counted before: learned, not a loop" "$(lastpost)" '.docker.cs == [{n: "web", s: "running"}]'
rc_ctrs 43; age_rc 120
EXTRA="STUB_DOCKER_CTRS=$T/loop.tsv" run_helper report
jqt "two restarts: not yet" "$(lastpost)" '.docker.cs == [{n: "web", s: "running"}]'
rc_ctrs 44; age_rc 120
EXTRA="STUB_DOCKER_CTRS=$T/loop.tsv" run_helper report
jqt "a third inside 15 minutes: a restart loop, with how many" "$(lastpost)" '.docker.cs == [{n: "web", s: "loop", r: 3}]'
age_rc 420
EXTRA="STUB_DOCKER_CTRS=$T/loop.tsv" run_helper report
jqt "7 quiet minutes: still the loop" "$(lastpost)" '.docker.cs[0].s == "loop"'
age_rc 240
EXTRA="STUB_DOCKER_CTRS=$T/loop.tsv" run_helper report
jqt "11 quiet minutes: running again" "$(lastpost)" '.docker.cs == [{n: "web", s: "running"}]'
check "a loop that ended counts afresh: its restart times gone" sh -c "jq -e '.rc.web.t == [] and .rc.web.c == 44 and (.rc.web | has(\"loop\") | not)' '$STATE/docker.json' >/dev/null"
rc_ctrs 2
EXTRA="STUB_DOCKER_CTRS=$T/loop.tsv" run_helper report
jqt "the count going down (the container made again): no restarts counted" "$(lastpost)" '.docker.cs == [{n: "web", s: "running"}]'
jqt "and its new count kept" "$STATE/docker.json" '.rc.web.c == 2'
printf 'c3d4e5f6a1b2\tweb\texited\t1\tfalse\t9\ton-failure\t\n' > "$T/loop.tsv"
jq '.rc.web += {t: [now - 60, now - 50, now - 40], loop: true}' "$STATE/docker.json" > "$T/dkj" && mv "$T/dkj" "$STATE/docker.json"
EXTRA="STUB_DOCKER_CTRS=$T/loop.tsv" run_helper report
jqt "a loop that gave up and stays stopped: stopped wins" "$(lastpost)" '.docker.cs == [{n: "web", s: "stopped", x: 1}]'

printf '{"on":true,"rc":{}}' > "$STATE/docker.json"

# Docker that can't be read: said as that, the report still goes.
# (PINGALING_HELPER_CLIS: the commands looked for, so a docker installed on the test machine is never found.)
EXTRA="PINGALING_HELPER_CLIS=docker-not-here" run_helper report
jqt "no docker or podman here: read false, why none; the report still goes" "$(lastpost)" '.docker == {on: true, read: false, why: "none"} and (.nodes | length) > 0'
check "no docker here: the log says so" grep -qx "pingaling-helper: container health is on in pingaling, but there's no docker or podman command here" "$T/err"
EXTRA="STUB_DOCKER_CTRS=$DK/mixed.tsv STUB_DOCKER_ERR=$DK/err-denied.txt" run_helper report
jqt "permission denied on the socket: why denied" "$(lastpost)" '.docker == {on: true, read: false, why: "denied"}'
check "docker's own words stay on this server" sh -c "! grep -q 'docker.sock' '$(lastpost)'"
EXTRA="STUB_DOCKER_CTRS=$DK/mixed.tsv STUB_DOCKER_ERR=$DK/err-daemon.txt" run_helper report
jqt "the daemon not answering: why daemon" "$(lastpost)" '.docker == {on: true, read: false, why: "daemon"}'
EXTRA="STUB_DOCKER_CTRS=$DK/mixed.tsv STUB_DOCKER_ERR=$DK/err-daemon.txt" run_helper status
check "status: says Docker isn't answering" grep -qx "  docker:     container health on, but Docker isn't answering here" "$T/out"
EXTRA="STUB_DOCKER_CTRS=$DK/mixed.tsv" run_helper report
jqt "read again the next minute" "$(lastpost)" '.docker.n == 13 and (.docker | has("read") | not)'

# Podman's docker-compatible CLI, Podman alone, and an older Podman with no State.Health.
EXTRA="STUB_DOCKER_CTRS=$DK/mixed.tsv STUB_DOCKER_PODMAN=1" run_helper report
jqt "Podman's docker command: rt podman, the same states" "$(lastpost)" '.docker.rt == "podman" and .docker.n == 13 and (.docker.cs[] | select(.n == "db") | .s) == "stopped"'
mkdir -p "$T/pm"; ln -s "$STUBS/docker" "$T/pm/podman"
EXTRA="PATH=$T/pm:$TPATH PINGALING_HELPER_CLIS=docker-not-here,podman STUB_DOCKER_CTRS=$DK/mixed.tsv" run_helper report
jqt "no docker, podman alone: read with podman" "$(lastpost)" '.docker.rt == "podman" and .docker.n == 13'
check "and podman was what was asked" grep -q '^inspect --type container' "$T/log/podman.argv"
EXTRA="STUB_DOCKER_CTRS=$DK/mixed.tsv STUB_DOCKER_PODMAN=1 STUB_DOCKER_OLDHEALTH=1" run_helper report
jqt "an older Podman with no State.Health: still read, its health checks not" "$(lastpost)" '.docker.n == 13 and (.docker.cs[] | select(.n == "web") | .s) == "running"'

# Two hundred containers, and past the limit.
EXTRA="STUB_DOCKER_CTRS=$DK/many.tsv" run_helper report
jqt "200 containers: every one, the four unhealthy and four stopped first" "$(lastpost)" \
  '.docker.n == 200 and (.docker.cs | length) == 200 and ([.docker.cs[0:8][].s] | sort) == ["stopped", "stopped", "stopped", "stopped", "unhealthy", "unhealthy", "unhealthy", "unhealthy"] and (.docker | has("part") | not)'
check "200 containers: inside the watcher's 64 KiB, with the devices" test "$(wc -c < "$(lastpost)" | tr -d ' ')" -le 65536
{ cat "$DK/many.tsv"; i=200; while [ $i -lt 300 ]; do printf '%012x\tsvc-%03d\trunning\t0\tfalse\t0\tno\t\n' $((0xc0ffee000000 + i)) $i; i=$((i + 1)); done; } > "$T/300.tsv"
EXTRA="STUB_DOCKER_CTRS=$T/300.tsv" run_helper report
jqt "300 containers: the first 256, trouble first, and it says the list isn't whole" "$(lastpost)" '.docker.n == 300 and (.docker.cs | length) == 256 and .docker.part == true and .docker.cs[0].s != "running"'
check "300 containers: the log says so" grep -q 'Docker lists more than 256 containers' "$T/err"

# Beside a health-only report, and beside a WireGuard server's peers: any network kind.
LIST=fail EXTRA="STUB_DOCKER_CTRS=$DK/mixed.tsv" run_helper report
jqt "headscale's list down: the health-only report carries the containers too" "$(lastpost)" '.nodes == [] and .docker.n == 13'

# Switched off: the next answer says so, and docker isn't asked again.
answer_docker false
EXTRA="STUB_DOCKER_CTRS=$DK/mixed.tsv" run_helper report
jqt "switched off in pingaling: docker.json off, the restart counts gone" "$STATE/docker.json" '. == {on: false}'
check "the log says it was switched off" grep -qx "pingaling-helper: container health was switched off in pingaling: containers are no longer read" "$T/err"
N1=$(dkcalls)
EXTRA="STUB_DOCKER_CTRS=$DK/mixed.tsv" run_helper report
jqt "off: the next report says only that this helper can" "$(lastpost)" '.docker == {on: false}'
check "off: docker isn't asked again" test "$(dkcalls)" = "$N1"
run_helper status
check "status: off, and where to switch it on" grep -qx '  docker:     container health off (it can be switched on in pingaling)' "$T/out"
answer_docker true
run_helper report
answer_docker none
run_helper report
jqt "an older watcher's answer (no docker in it) is off" "$STATE/docker.json" '. == {on: false}'

wg_env
answer_docker true
EXTRA="STUB_WG=$FIX/wg-dump.tsv STUB_DOCKER_CTRS=$DK/mixed.tsv" run_helper report
EXTRA="STUB_WG=$FIX/wg-dump.tsv STUB_DOCKER_CTRS=$DK/mixed.tsv" run_helper --print
jqt "a WireGuard server: its peers and its containers in one report (--print too)" "$T/out" '(.nodes | length) == 7 and .docker.n == 13'
jqt "--print changed nothing kept" "$STATE/docker.json" '. == {on: true, rc: {}}'
check "--print sent nothing" test "$(posts)" = 1

# ------------------------------------------------------------------ limits
section "limits (the watcher takes 64 KiB and 256 devices)"
# big <count> <first id - 1> <long names: true|false> <IPv6 only: true|false>:
# a made-up network, every device online with 9 public addresses, its OS,
# client, netcheck and exit node; device i's node key is nodekey:big<i>.
big() {
  jq -n --argjson n "$1" --argjson b "$2" --argjson long "$3" '[range(1; $n + 1) | ($b + .) as $id | {id: $id, name: "node-\($id)",
    given_name: (if $long then ("device-\($id)-" + ("x" * 63))[0:63] else "device-number-\(.)" end),
    user: {name: (if $long then "u" * 32 else "someone" end)}, online: true,
    ip_addresses: ["100.64.\((. / 250) | floor).\(. % 250 + 1)"], approved_routes: []}]' > "$T/big-list.json"
  jq -n --argjson n "$1" --argjson b "$2" --argjson v6 "$4" '[range(1; $n + 1) | ($b + .) as $id | . as $i | {key: ($id | tostring),
    value: {ID: $id, IsOnline: true, SessionEpoch: 1, NodeKey: "nodekey:big\($i)",
      Endpoints: (if $v6 then [range(0; 9) as $k | "[2001:db8:\($i):\($k)abc:1:2:3:4]:41641"]
                  else ([range(0; 8) as $k | "203.0.113.\((($i + $k) % 16) + 1):41641"] + ["[2001:db8:\($i)::1]:41641"]) end),
      Hostinfo: {ExitNodeID: "\($b + 1)", OS: "linux", IPNVersion: "1.104.2-t0000000-g0000000",
        NetInfo: {WorkingUDP: true, MappingVariesByDestIP: false, PreferredDERP: 870}}}}] | from_entries' > "$T/big-store.json"
}
new_env
big 256 0 false false
LIST=$T/big-list.json STORE=$T/big-store.json EXTRA="STUB_TS_SELFKEY=nodekey:big5" run_helper report
P=$(lastpost)
check "256 devices, 9 addresses each: sent, at most 64 KiB" sh -c "test $RC = 0 && test -n '$P' && test \$(wc -c < '${P:-/dev/null}') -le 65536"
jqt "trimmed only as far as needed: two digests each; netcheck, os, client kept" "$P" \
  '(.nodes | length) == 256 and all(.nodes[]; (.ep | length) == 2 and has("u") and has("d") and has("os") and has("client"))'
jqt "self kept (device 5)" "$P" '.self == "5"'
P1=$(jq -r '.nodes[0].eip' "$P")
jqt "device 1: ep[0] is still the digest of its eip" "$P" '.nodes[0].ep[0] == $a' --arg a "$(dg "$P1")"
check "no warning when it fits" sh -c "! grep -q 'over the watcher' '$T/err'"

new_env
big 300 0 true false
LIST=$T/big-list.json STORE=$T/big-store.json EXTRA="STUB_TS_SELFKEY=nodekey:big300" run_helper --print
jqt "300 devices: the first 256 by id go" "$T/out" '(.nodes | length) == 256 and .nodes[0].id == "1" and .nodes[-1].id == "256"'
check "said it cut the list" grep -q 'more than 256' "$T/err"
jqt "long names: one digest each, netcheck details gone, os and client kept" "$T/out" \
  'all(.nodes[]; (.ep | length) == 1 and (has("u") or has("h") or has("d") or has("r") | not) and has("os") and has("client"))'
jqt "self left out when its device was cut" "$T/out" 'has("self") | not'
check "fits 64 KiB" test "$(jq -c . "$T/out" | wc -c)" -le 65536

new_env
big 300 1000000000 true true
LIST=$T/big-list.json STORE=$T/big-store.json EXTRA="STUB_TS_SELFKEY=nodekey:big1" run_helper --print
jqt "10-digit ids and IPv6 eips: os and client go next, every device still listed with ep and eip" "$T/out" \
  '(.nodes | length) == 256 and all(.nodes[]; (.ep | length) == 1 and has("eip") and has("x") and (has("u") or has("os") or has("client") | not))'
jqt "self kept (device 1000000001)" "$T/out" '.self == "1000000001"'
check "the worst case still fits 64 KiB, so no warning" sh -c "test \$(jq -c . '$T/out' | wc -c) -le 65536 && ! grep -q 'over the watcher' '$T/err'"

section "the 64 KiB boundary, to the byte"
# 256 devices with 8 public addresses each and nothing else to trim; names
# padded by <pad> characters in all (each name at most 63).
edge() {
  jq -n --argjson pad "$1" '[range(1; 257) | {id: ., name: "n\(.)", user: {name: "u"}, online: true, ip_addresses: ["100.64.9.\(.)"]}]
    | reduce range(0; length) as $i ({l: ., left: $pad};
        ([63 - (.l[$i].name | length), .left] | min) as $add
        | .l[$i].name += ("x" * $add) | .left -= $add) | .l' > "$T/edge-list.json"
  LIST=$T/edge-list.json STORE=$T/edge-store.json EXTRA="STUB_TS_STATUS=1" run_helper report
  EDGE=$(lastpost)
}
new_env
jq -n '[range(1; 257) | {key: tostring, value: {ID: ., IsOnline: true,
  Endpoints: [range(0; 8) as $k | "203.0.113.\(((. + $k) % 16) + 1):41641"]}}] | from_entries' > "$T/edge-store.json"
edge 0
B0=$(wc -c < "$EDGE" | tr -d ' ')
D=$((65536 - B0))
if [ "$D" -gt 0 ] && [ "$D" -lt 14000 ] && jq -e 'all(.nodes[]; (.ep | length) == 8)' "$EDGE" >/dev/null; then
  edge "$D"
  check "exactly 65536 bytes: sent whole, nothing trimmed" \
    sh -c "test \$(wc -c < '$EDGE') = 65536 && jq -e 'all(.nodes[]; (.ep | length) == 8)' '$EDGE' >/dev/null"
  edge $((D + 1))
  check "one byte more: trimmed (two digests each) to at most 65536" \
    sh -c "test \$(wc -c < '$EDGE') -le 65536 && jq -e 'all(.nodes[]; (.ep | length) == 2)' '$EDGE' >/dev/null"
else
  bad "the boundary test's network didn't come out as planned" "untrimmed $B0 bytes"
fi

# --------------------------------------------------------------- uninstall
section "uninstall"
new_env
run_helper report
touch "$T/units/pingaling-helper.service" "$T/units/pingaling-helper.timer" "$T/cron.d/pingaling-helper"
touch "$T/units/pingaling-helper-backup.service" "$T/units/pingaling-helper-backup.timer" "$T/cron.d/pingaling-helper-backup"
run_helper backup
run_helper status
check "status names the systemd timer when its unit is there" grep -q 'timer:      active (systemd, every minute)' "$T/out"
run_helper uninstall
check "exits 0" test "$RC" = 0
check "removed the units and the cron line" test ! -e "$T/units/pingaling-helper.service" -a ! -e "$T/units/pingaling-helper.timer" -a ! -e "$T/cron.d/pingaling-helper"
check "and the nightly backup's units and cron line" test ! -e "$T/units/pingaling-helper-backup.service" -a ! -e "$T/units/pingaling-helper-backup.timer" -a ! -e "$T/cron.d/pingaling-helper-backup"
check "stopped and disabled the backup's timer" grep -qx 'disable --now pingaling-helper-backup.timer' "$T/log/systemctl.argv"
check "kept the backups, and says where" sh -c "test \$(ls '$T/backups/nightly' | wc -l) = 1 && grep -qx 'Its backups of headscale stay in $T/backups; remove them yourself when you no longer need them.' '$T/out'"
check "told the watcher goodbye, with the token" sh -c "test \"\$(cat '$T/log/goodbye.urls')\" = '$WATCHER/helper/goodbye' && grep -q 'has forgotten' '$T/out'"
check "stopped and disabled the timer" grep -qx 'disable --now pingaling-helper.timer' "$T/log/systemctl.argv"
check "removed the config, the state and the script" test ! -e "$ETC" -a ! -e "$STATE" -a ! -e "$T/bin/pingaling-helper"
check "says where it was removed from" grep -q 'pingaling helper removed from test-box.' "$T/out"
new_env
EXTRA="STUB_BYE_CODE=503" run_helper uninstall
check "goodbye fails: still removes everything" test "$RC" = 0 -a ! -e "$ETC" -a ! -e "$STATE" -a ! -e "$T/bin/pingaling-helper"
check "goodbye fails: says where to remove it" \
  grep -qxF "Couldn't reach the watcher (HTTP 503). It shows this helper as quiet until you remove it in pingaling (Settings › headscale › Server helper)." "$T/out"
new_env
EXTRA="STUB_BYE_CODE=404" run_helper uninstall
check "goodbye answers 404: the watcher already doesn't know it" grep -q 'no longer knows this helper (HTTP 404)' "$T/out"

# --------------------------------------------------------------- install.sh
section "install.sh"
SH=sh; if command -v dash >/dev/null 2>&1; then SH=dash; fi
CODE=7Hk2pQ9w
HSHA=$(sha < "$HELPER")
# run_install [VAR=value…]: the served installer under $SH with $R as /.
run_install() {
  # IKEYS: the release keys the served installer carries (the tests' own throwaways), else its own.
  sed -e "s|@@WATCHER@@|$WATCHER|" -e "s|@@CODE@@|$CODE|" "$INSTALL" |
    if [ -n "${IKEYS:-}" ]; then sed "s|^RELEASE_KEYS=\".*\"\$|RELEASE_KEYS=\"$IKEYS\"|"; else cat; fi > "$T/served.sh"
  # shellcheck disable=SC2086
  env -i HOME="$HOME" PATH="$TPATH" TMPDIR="$T/tmp" LC_ALL=C PINGALING_HELPER_ROOT="$R" \
    STUB_DIR="$T/log" STUB_LIST="$FIX/list.json" STUB_STORE="${STORE:-$FIX/nodestore.json}" STUB_PINGS="$FIX/pings" \
    STUB_TOKEN="$TOKEN" STUB_RESP="$T/resp.json" STUB_SCRIPT="${SCRIPT:-$HELPER}" STUB_ENROLL="$T/enroll.json" PINGALING_HELPER_WAKERS=none ${EXTRA:-} \
    "$SH" "$T/served.sh" > "$T/out" 2> "$T/err"
  RC=$?
}
new_install() {
  new_env
  R=$T/root
  mkdir -p "$R/etc/headscale" "$R/run/systemd/system"
  printf 'server_url: https://hs.example.net\nlisten_addr: 0.0.0.0:8080\nmetrics_listen_addr: "127.0.0.1:9090"   # local only\ngrpc_listen_addr: 127.0.0.1:50443\n' > "$R/etc/headscale/config.yaml"
  jq -n --arg t "$TOKEN" --arg s "$SALT" --arg h "${1:-$HSHA}" --arg w "$WATCHER" \
    '{token: $t, epSalt: $s, name: "homelab", watcher: $w, version: "1.1.1", sha256: $h}' > "$T/enroll.json"
  answer "$HV"
}

new_install
run_install
check "systemd, .deb: exits 0" test "$RC" = 0
check "prints the three lines" sh -c "grep -qx '✓ pingaling helper $HV is running on test-box.' '$T/out' &&
  grep -qx '  Open pingaling: your devices show on the map once Device locations is on.' '$T/out' &&
  grep -qx '  Remove it any time:  sudo pingaling-helper uninstall' '$T/out'"
check "  and ends with its thanks" test "$(tail -n 1 "$T/out")" = "Thanks for running pingaling ⚡ ThreeLuckyStars.com"
check "no debug-listener note when the node store answered" sh -c "! grep -q 'debug listener' '$T/out'"
jqt "enrolled with the code and hostname" "$T/log/enroll.body" '. == {code: "7Hk2pQ9w", hostname: "test-box"}'
check "enrolled at WATCHER/helper/enroll" test "$(cat "$T/log/enroll.url")" = "$WATCHER/helper/enroll"
check "enrolled first, before any other request" test "$(cat "$T/log/enroll.n")" = 1
check "the enroll body went on stdin, never on curl's command line" sh -c "grep -q -- '--data-binary @-' '$T/log/curl.argv' && ! grep -q '$CODE' '$T/log/curl.argv'"
CONF=$R/etc/pingaling-helper/config
check "config reads back in sh" test "$(sh -c ". '$CONF'; echo \"\$WATCHER|\$NAME|\$EPSALT|\$METRICS|\$LISTEN|\$KIND|\$CONTAINER\"")" = \
  "$WATCHER|homelab|$SALT|127.0.0.1:9090|127.0.0.1:8080|deb|"
check "config 0644" test "$(mode "$CONF")" = 644
check "token 0600, the enrolled one" test "$(mode "$R/etc/pingaling-helper/token")" = 600 -a "$(cat "$R/etc/pingaling-helper/token")" = "$TOKEN"
check "state folder 0700" test "$(mode "$R/var/lib/pingaling-helper")" = 700
check "script installed 0755, the checked one" test "$(mode "$R/usr/local/bin/pingaling-helper")" = 755 -a "$(sha < "$R/usr/local/bin/pingaling-helper")" = "$HSHA"
U=$R/etc/systemd/system
check "service: oneshot, ExecStart, After" sh -c "grep -qx 'Type=oneshot' '$U/pingaling-helper.service' &&
  grep -qx 'ExecStart=/usr/local/bin/pingaling-helper report' '$U/pingaling-helper.service' &&
  grep -qx 'After=network-online.target headscale.service' '$U/pingaling-helper.service'"
check "timer: OnBootSec=15s, OnUnitActiveSec=1min, AccuracySec=5s" sh -c "grep -qx 'OnBootSec=15s' '$U/pingaling-helper.timer' &&
  grep -qx 'OnUnitActiveSec=1min' '$U/pingaling-helper.timer' && grep -qx 'AccuracySec=5s' '$U/pingaling-helper.timer'"
check "daemon-reload, then the timer enabled and started" sh -c "grep -qx 'daemon-reload' '$T/log/systemctl.argv' && grep -qx 'enable --now pingaling-helper.timer' '$T/log/systemctl.argv'"
check "no cron file next to systemd" test ! -e "$R/etc/cron.d/pingaling-helper"
check "the nightly backup: its service and timer (about 3:30 AM, caught up after a night off)" sh -c "grep -qx 'ExecStart=/usr/local/bin/pingaling-helper backup' '$U/pingaling-helper-backup.service' &&
  grep -qx 'OnCalendar=\*-\*-\* 03:30:00' '$U/pingaling-helper-backup.timer' && grep -qx 'Persistent=true' '$U/pingaling-helper-backup.timer' &&
  grep -qx 'enable --now pingaling-helper-backup.timer' '$T/log/systemctl.argv'"
check "says headscale is backed up each night, on this server only" grep -qx '  headscale is backed up each night, on this server only: /var/backups/pingaling-helper/nightly' "$T/out"
check "fetched the script with the token on stdin" sh -c "test -s '$T/log/script.urls' && grep -lqx 'header = \"Authorization: Bearer $TOKEN\"' '$T/log'/curl.cfg.*"
check "ran the first report" test "$(posts)" = 1
check "the token was never on curl's command line" sh -c "! grep -q '$TOKEN' '$T/log/curl.argv'"
check "no OpenSSL 3 here: the helper's signature not checked, said plainly (trust on first install)" grep -qxF \
  "The helper's signature wasn't checked (no OpenSSL 3.0 or later here), so it's trusted as your watcher served it." "$T/out"
check "the installer carries watcher/release-config.json's keys (RELEASE_KEYS), as the helper does" test \
  "$(sed -n 's/^RELEASE_KEYS="\(.*\)"$/\1/p' "$INSTALL" | tr ' ' '\n' | sed '/^$/d' | sort | tr '\n' ' ')" = \
  "$(jq -r '.keys[].key' "$HDIR/../watcher/release-config.json" | sort | tr '\n' ' ')"
# Where OpenSSL 3 is, the helper's signature by the release key, checked before anything is written.
if [ -n "$OSSL" ] && [ -n "${PUBA:-}" ]; then
  { signit helper-script "$HELPER" "$KD/a.pem"; echo; } > "$ROOTTMP/helper.sig"
  { signit helper-script "$HELPER" "$KD/b.pem"; echo; } > "$ROOTTMP/helper-b.sig"
  printf 'another script\n' > "$ROOTTMP/other"
  { signit helper-script "$ROOTTMP/other" "$KD/a.pem"; echo; } > "$ROOTTMP/other.sig"
  new_install
  IKEYS="$PUBB $PUBA" EXTRA="STUB_OPENSSL=$OSSL STUB_SIG=$ROOTTMP/helper.sig" run_install
  IS=$(sha < "$R/usr/local/bin/pingaling-helper" 2>/dev/null)
  check "signed by a release key: checked with OpenSSL 3's pkeyutl -verify -rawin, said, installed" sh -c "test $RC = 0 &&
    grep -qxF \"The helper is signed by pingaling's release key: checked.\" '$T/out' && grep -q '^pkeyutl -verify -pubin -inkey .* -rawin ' '$T/log/openssl.argv' &&
    test '$IS' = '$HSHA' && test -s '$T/log/sig.urls'"
  for c in "another key's|$ROOTTMP/helper-b.sig" "a signature over other bytes|$ROOTTMP/other.sig" "junk|$ROOTTMP/other"; do
    what=${c%%|*} sig=${c#*|}
    new_install
    IKEYS="$PUBA" EXTRA="STUB_OPENSSL=$OSSL STUB_SIG=$sig" run_install
    check "  $what: refused, nothing installed, the code used up" sh -c "test $RC = 1 &&
      grep -qxF \"The helper script's signature didn't check out against pingaling's release key. Nothing was installed.\" '$T/err' &&
      grep -qx 'This install code is used up now: run a new command from pingaling ($NAV).' '$T/err' &&
      test ! -e '$R/etc/pingaling-helper' -a ! -e '$R/usr/local/bin/pingaling-helper'"
  done
  new_install
  mkdir -p "$R/var/lib/pingaling-helper" && printf '{"v":"9.9.9","at":1}\n' > "$R/var/lib/pingaling-helper/signed.json"
  IKEYS="$PUBA" EXTRA="STUB_OPENSSL=$OSSL" run_install
  IS=$(sha < "$R/usr/local/bin/pingaling-helper" 2>/dev/null)
  check "  a watcher with no signature for it (an unsigned build): said plainly, installed as served" sh -c "test $RC = 0 &&
    grep -qxF \"The helper's signature wasn't checked (your watcher has no signature for it), so it's trusted as your watcher served it.\" '$T/out' &&
    test '$IS' = '$HSHA'"
  jqt "  a new install keeps the newest signed helper seen here" "$R/var/lib/pingaling-helper/signed.json" '.v == "9.9.9"' 
fi

new_install
rm -rf "$R/run/systemd" "$R/etc/headscale"
mkdir -p "$T/hsconf"
printf 'metrics_listen_addr: 0.0.0.0:9090\nlisten_addr: "0.0.0.0:8080"\n' > "$T/hsconf/config.yaml"
STORE=fail EXTRA="STUB_HS_ACTIVE=0 STUB_DOCKER_PS=headscale|ghcr.io/juanfont/headscale:0.26.1 STUB_COMPOSE_LABEL=/srv/compose.yaml STUB_MOUNT_SRC=$T/hsconf" run_install
check "compose, cron, node store down: exits 0" test "$RC" = 0
CONF=$R/etc/pingaling-helper/config
check "config: KIND=compose, CONTAINER, metrics from the container's mount" \
  test "$(sh -c ". '$CONF'; echo \"\$KIND|\$CONTAINER|\$METRICS|\$LISTEN\"")" = "compose|headscale|127.0.0.1:9090|127.0.0.1:8080"
check "cron file with the contract's line" grep -qx '\* \* \* \* \* root /usr/local/bin/pingaling-helper report' "$R/etc/cron.d/pingaling-helper"
check "the nightly backup in its own cron file" grep -qx '37 3 \* \* \* root /usr/local/bin/pingaling-helper backup' "$R/etc/cron.d/pingaling-helper-backup"
check "prints the debug-listener note" grep -qx "The map needs headscale's debug listener (metrics_listen_addr) on this server." "$T/out"
check "asked the node store inside the container (nsenter)" grep -q 'debug/nodestore' "$T/log/nsenter.argv"
check "still prints the running and removal lines" sh -c "grep -qx '✓ pingaling helper $HV is running on test-box.' '$T/out' &&
  grep -qx '  Remove it any time:  sudo pingaling-helper uninstall' '$T/out'"
check "  its thanks the last line, after the note" test "$(tail -n 1 "$T/out")" = "Thanks for running pingaling ⚡ ThreeLuckyStars.com"
check "no map line when the node store didn't answer" sh -c "! grep -q 'show on the map' '$T/out'"

# jq 1.6 (Debian 12, Ubuntu 22.04) answers -e with 0 when its input is empty, where 1.7 answers 4: with the debug
# listener off, the install said the map would work (seen in a container test). A stand-in with 1.6's answer, in
# front of the test's jq (with a real jq 1.6 first on PATH, every test here runs with it anyway).
mkdir -p "$ROOTTMP/jq16"
cat > "$ROOTTMP/jq16/jq" <<EOF
#!/bin/sh
e=''
for a in "\$@"; do case "\$a" in --*) ;; -*e*) e=1 ;; esac; done
"$ROOTTMP/jq/jq" "\$@"; rc=\$?
if [ -n "\$e" ] && [ "\$rc" = 4 ]; then exit 0; fi
exit \$rc
EOF
chmod 755 "$ROOTTMP/jq16/jq"
check "jq 1.6 stand-in: -e on empty input answers 0" sh -c "printf '' | '$ROOTTMP/jq16/jq' -e 'type == \"object\"'"
new_install
STORE=fail EXTRA="PATH=$STUBS:$ROOTTMP/jq16:$TPATH" run_install
check "jq 1.6, node store down: exits 0, the debug-listener note, no map line" sh -c "test $RC = 0 &&
  grep -qx \"The map needs headscale's debug listener (metrics_listen_addr) on this server.\" '$T/out' && ! grep -q 'show on the map' '$T/out'"
new_install
EXTRA="PATH=$STUBS:$ROOTTMP/jq16:$TPATH" run_install
check "jq 1.6, node store answering: the map line, no note" sh -c "test $RC = 0 &&
  grep -qx '  Open pingaling: your devices show on the map once Device locations is on.' '$T/out' && ! grep -q 'debug listener' '$T/out'"

new_install
printf 'listen_addr: 0.0.0.0:8080\ndatabase:\n  type: postgres\n  postgres:\n    host: db.internal\n' > "$R/etc/headscale/config.yaml"
run_install
check "Postgres: says to back it up with its own tools" sh -c "test $RC = 0 && grep -qx '  headscale uses PostgreSQL here: back it up with your own tools.' '$T/out' && ! grep -q 'backed up each night' '$T/out'"

new_install "$(printf 'not the script' | sha)"
run_install
check "sha256 mismatch: exits 1" test "$RC" = 1
check "sha256 mismatch: says so" grep -q "didn't match" "$T/err"
check "sha256 mismatch: nothing installed" test ! -e "$R/etc/pingaling-helper" -a ! -e "$R/usr/local/bin/pingaling-helper"
check "sha256 mismatch: says the code is used up" grep -qx "This install code is used up now: run a new command from pingaling ($NAV)." "$T/err"

# A value from the watcher with a newline in it never passes on one good line.
new_install
jq --arg w "https://other.example.net
$WATCHER" '.watcher = $w' "$T/enroll.json" > "$T/e" && mv "$T/e" "$T/enroll.json"
run_install
W2=$(sh -c ". '$R/etc/pingaling-helper/config' 2>/dev/null; printf '%s|' \"\$WATCHER\"")
check "SF-17e enroll answer: a watcher address with a newline in it isn't taken (the one this command came from stays)" sh -c "test $RC = 0 &&
  test '$W2' = '$WATCHER|' && ! grep -rq other.example.net '$R/etc/pingaling-helper'"
new_install
jq --arg t "$TOKEN
$TOKEN" '.token = $t' "$T/enroll.json" > "$T/e" && mv "$T/e" "$T/enroll.json"
run_install
check "  a token with a newline in it: refused, nothing installed" sh -c "test $RC = 1 && grep -qx \"Your watcher's answer wasn't what this installer expects; update your watcher.\" '$T/err' &&
  test ! -e '$R/etc/pingaling-helper' -a ! -e '$R/usr/local/bin/pingaling-helper'"

new_install
EXTRA="STUB_ENROLL_CODE=404" run_install
check "used or expired code: exits 1 and says so" sh -c "test $RC = 1 && grep -qx 'This install code has expired or was already used. Run a new command from pingaling ($NAV).' '$T/err'"
check "used or expired code: nothing else asked or installed" sh -c "test ! -e '$T/log/systemctl.argv' && test ! -e '$R/etc/pingaling-helper' && test \"\$(cat '$T/log/curl.n')\" = 1"

new_install
EXTRA="STUB_HS_ACTIVE=0" run_install
check "no headscale here: the contract's words, exit 1" sh -c "test $RC = 1 && grep -qx \"headscale isn't running here. Run this on the server headscale runs on.\" '$T/err'"
check "no headscale here: enrolled first, so says the code is used up" sh -c "test -e '$T/log/enroll.body' && grep -qx 'This install code is used up now: run a new command from pingaling ($NAV).' '$T/err'"

new_install
env -i PATH="$TPATH" STUB_DIR="$T/log" "$SH" "$INSTALL" > "$T/out" 2> "$T/err"; RC=$?
check "not filled in by a watcher: exit 1, nothing done" sh -c "test $RC = 1 && test ! -e '$T/log/enroll.body'"

# A plain WireGuard server (1.2.0): the watcher fills in @@KIND@@.
run_wg_install() {
  sed -e "s|@@WATCHER@@|$WATCHER|" -e "s|@@CODE@@|$CODE|" -e "s|@@KIND@@|wireguard|" "$INSTALL" > "$T/served.sh"
  # shellcheck disable=SC2086
  env -i HOME="$HOME" PATH="${WGPATH:-$TPATH}" TMPDIR="$T/tmp" LC_ALL=C PINGALING_HELPER_ROOT="$R" \
    STUB_DIR="$T/log" STUB_TOKEN="$TOKEN" STUB_RESP="$T/resp.json" STUB_SCRIPT="$HELPER" STUB_ENROLL="$T/enroll.json" ${EXTRA:-} \
    "$SH" "$T/served.sh" > "$T/out" 2> "$T/err"
  RC=$?
}
new_install
rm -rf "$R/etc/headscale"
EXTRA="STUB_HS_ACTIVE=0 STUB_WG=$FIX/wg-dump.tsv" run_wg_install
check "WireGuard server, systemd: exits 0" test "$RC" = 0
check "WireGuard: its three lines, and nothing about headscale, backups or the map" sh -c "grep -qx '✓ pingaling helper $HV is running on test-box.' '$T/out' &&
  grep -qx '  Open pingaling: your WireGuard peers show in Devices within a minute.' '$T/out' &&
  grep -qx '  Remove it any time:  sudo pingaling-helper uninstall' '$T/out' && ! grep -qi -e headscale -e backed -e 'the map' '$T/out'"
check "  WireGuard: ends with its thanks" test "$(tail -n 1 "$T/out")" = "Thanks for running pingaling ⚡ ThreeLuckyStars.com"
CONF=$R/etc/pingaling-helper/config
check "WireGuard: config KIND=wireguard, no container" test "$(sh -c ". '$CONF'; echo \"\$WATCHER|\$NAME|\$EPSALT|\$KIND|\$CONTAINER\"")" = "$WATCHER|homelab|$SALT|wireguard|"
U=$R/etc/systemd/system
check "WireGuard: the report's service and timer, named for what it reports" sh -c "grep -qx \"Description=Pingaling helper: report this server's WireGuard peers to the watcher\" '$U/pingaling-helper.service' &&
  grep -qx 'After=network-online.target' '$U/pingaling-helper.service' && grep -qx 'enable --now pingaling-helper.timer' '$T/log/systemctl.argv'"
check "WireGuard: no nightly backup (that is headscale's)" sh -c "test ! -e '$U/pingaling-helper-backup.timer' && test ! -e '$U/pingaling-helper-backup.service' && ! grep -qx 'enable --now pingaling-helper-backup.timer' '$T/log/systemctl.argv'"
check "WireGuard: headscale never looked for" sh -c "! grep -q headscale '$T/log/systemctl.argv' && test ! -e '$T/log/headscale.argv'"
check "WireGuard: ran the first report, with the peers" sh -c "test \"\$(ls '$T/log'/post.*.json | wc -l | tr -d ' ')\" = 1 && jq -e '(.nodes | length) == 7 and .wg.ifaces == [\"wg0\", \"wg1\"]' '$T/log'/post.*.json >/dev/null"

new_install
rm -rf "$R/etc/headscale" "$R/run/systemd"
EXTRA="STUB_HS_ACTIVE=0 STUB_WG=$FIX/wg-none.tsv STUB_DOCKER_PS=web|nginx:1.27;wg-easy|ghcr.io/wg-easy/wg-easy:15" run_wg_install
check "WireGuard, cron, no interface up: installed anyway, and says so" sh -c "test $RC = 0 && grep -qx '  No WireGuard interface is up here right now: pingaling says so until one is.' '$T/out'"
check "WireGuard, cron: the report's line, and no backup's" sh -c "grep -qx '\* \* \* \* \* root /usr/local/bin/pingaling-helper report' '$R/etc/cron.d/pingaling-helper' && test ! -e '$R/etc/cron.d/pingaling-helper-backup'"
check "WireGuard: only a container named for WireGuard is asked" sh -c "grep -qx 'exec wg-easy wg show interfaces' '$T/log/docker.argv' && ! grep -q 'exec web' '$T/log/docker.argv'"

# In a container: this server has no interface of its own (the stub's wg answers for both, so the server's is hidden).
new_install
rm -rf "$R/etc/headscale"
mkdir -p "$T/nowg"; for f in "$STUBS"/*; do [ "$(basename "$f")" = wg ] || ln -s "$f" "$T/nowg/"; done
printf '#!/bin/sh\nexit 1\n' > "$T/nowg/wg"; chmod 755 "$T/nowg/wg"
mkdir -p "$T/ctrbin"; printf '#!/bin/sh\nprintf "%%s\\n" "$*" >> "$STUB_DIR/docker.argv"\ncase "$1" in ps) echo "wg-easy ghcr.io/wg-easy/wg-easy:15" ;; exec) shift; shift; [ "$1" = wg ] && { shift; exec "%s/wg" "$@"; }; exit 1 ;; *) exit 1 ;; esac\n' "$STUBS" > "$T/ctrbin/docker"; chmod 755 "$T/ctrbin/docker"
WGPATH="$T/ctrbin:$T/nowg:/usr/bin:/bin:/usr/sbin:/sbin" EXTRA="STUB_HS_ACTIVE=0 STUB_WG=$FIX/wg-dump.tsv" run_wg_install
check "WireGuard in a container: found, and the config names it" sh -c "test $RC = 0 && test \"\$(sh -c \". '$R/etc/pingaling-helper/config'; echo \\\"\\\$KIND|\\\$CONTAINER\\\"\")\" = 'wireguard|wg-easy'"
check "WireGuard in a container: says where it reads" grep -qx '  Open pingaling: your WireGuard peers show in Devices within a minute (read in the container wg-easy).' "$T/out"

new_install
rm -rf "$R/etc/headscale"
mkdir -p "$T/nowg2"; for f in "$STUBS"/*; do [ "$(basename "$f")" = wg ] || ln -s "$f" "$T/nowg2/"; done
WGPATH="$T/nowg2:/usr/bin:/bin:/usr/sbin:/sbin" EXTRA="STUB_HS_ACTIVE=0" run_wg_install
check "no WireGuard here: says so, exit 1, the code used up, nothing installed" sh -c "test $RC = 1 && grep -qx \"WireGuard isn't here: no wg command, and no container with one. Run this on your WireGuard server.\" '$T/err' &&
  grep -qx 'This install code is used up now: run a new command from pingaling (Settings › WireGuard).' '$T/err' && test ! -e '$R/etc/pingaling-helper'"

# A plain helper's machine on a Tailscale or NetBird network (1.3.12): the watcher fills in @@KIND@@ with plain.
run_plain_install() {
  sed -e "s|@@WATCHER@@|$WATCHER|" -e "s|@@CODE@@|$CODE|" -e "s|@@KIND@@|plain|" "$INSTALL" > "$T/served.sh"
  # shellcheck disable=SC2086
  env -i HOME="$HOME" PATH="${PLPATH:-$TPATH}" TMPDIR="$T/tmp" LC_ALL=C PINGALING_HELPER_ROOT="$R" \
    STUB_DIR="$T/log" STUB_TOKEN="$TOKEN" STUB_RESP="$T/resp.json" STUB_SCRIPT="$HELPER" STUB_ENROLL="$T/enroll.json" ${EXTRA:-} \
    "$SH" "$T/served.sh" "$@" > "$T/out" 2> "$T/err"
  RC=$?
}
# plain_install: the watcher's enroll answer names the machine as the device list does (nas-garage).
plain_install() {
  new_install
  rm -rf "$R/etc/headscale"
  jq '.name = "nas-garage"' "$T/enroll.json" > "$T/e" && mv "$T/e" "$T/enroll.json"
}
plain_install
EXTRA="STUB_HS_ACTIVE=0 STUB_TS_IPS=100.101.0.3" run_plain_install
check "plain machine, systemd: exits 0" test "$RC" = 0
check "plain: its two lines (the line on the helper's signature, and the thanks), by its device's name, and nothing about headscale, backups, the map or WireGuard" sh -c "
  grep -qx '✓ pingaling helper $HV is running on nas-garage. Upkeep shows it within a minute.' '$T/out' &&
  grep -qx '  Remove it any time:  sudo pingaling-helper uninstall' '$T/out' && test \"\$(grep -c . '$T/out')\" = 4 &&
  test \"\$(tail -n 1 '$T/out')\" = \"Thanks for running pingaling ⚡ ThreeLuckyStars.com\" &&
  grep -qxF \"The helper's signature wasn't checked (no OpenSSL 3.0 or later here), so it's trusted as your watcher served it.\" '$T/out' &&
  ! grep -qi -e headscale -e backed -e 'the map' -e wireguard '$T/out'"
jqt "plain: enrolled with the code, the hostname and its tailnet address" "$T/log/enroll.body" '. == {code: "7Hk2pQ9w", hostname: "test-box", ip: "100.101.0.3"}'
CONF=$R/etc/pingaling-helper/config
check "plain: config KIND=plain, NAME the device's, no container" test "$(sh -c ". '$CONF'; echo \"\$WATCHER|\$NAME|\$EPSALT|\$KIND|\$CONTAINER\"")" = "$WATCHER|nas-garage|$SALT|plain|"
U=$R/etc/systemd/system
check "plain: the report's service and timer, named for what it reports" sh -c "grep -qx \"Description=Pingaling helper: report this machine's health to the watcher\" '$U/pingaling-helper.service' &&
  grep -qx 'After=network-online.target' '$U/pingaling-helper.service' && grep -qx 'enable --now pingaling-helper.timer' '$T/log/systemctl.argv'"
check "plain: no nightly backup, no sqlite3 (those are headscale's)" sh -c "test ! -e '$U/pingaling-helper-backup.timer' && test ! -e '$U/pingaling-helper-backup.service' &&
  ! grep -qx 'enable --now pingaling-helper-backup.timer' '$T/log/systemctl.argv' && ! grep -q sqlite '$T/log/'*.argv 2>/dev/null"
check "plain: headscale and WireGuard never looked for" sh -c "! grep -q headscale '$T/log/systemctl.argv' && test ! -e '$T/log/headscale.argv' && test ! -e '$T/log/wg.argv'"
check "plain: ran the first report: no devices, this machine's health" sh -c "test \"\$(ls '$T/log'/post.*.json | wc -l | tr -d ' ')\" = 1 &&
  jq -e '.nodes == [] and (.health | type) == \"object\" and (.versions | has(\"headscale\") | not)' '$T/log'/post.*.json >/dev/null"

# No Tailscale here: NetBird's own word for the address; neither: the hostname alone, and the name the watcher gave.
# The stand-ins without Tailscale's (notail), and with a NetBird one that says its address (nb).
mkdir -p "$ROOTTMP/notail" "$ROOTTMP/nb"
for f in "$STUBS"/*; do [ "$(basename "$f")" = tailscale ] || ln -s "$f" "$ROOTTMP/notail/"; done
printf '#!/bin/sh\n[ "$1" = status ] || exit 1\nprintf "OS: linux/amd64\\nDaemon version: 0.60.2\\nManagement: Connected\\nNetBird IP: 100.92.14.7/16\\nInterface type: Kernel\\n"\n' > "$ROOTTMP/nb/netbird"
chmod 755 "$ROOTTMP/nb/netbird"
plain_install
PLPATH="$ROOTTMP/nb:$ROOTTMP/notail:$ROOTTMP/jq:/usr/bin:/bin:/usr/sbin:/sbin" EXTRA="STUB_HS_ACTIVE=0" run_plain_install
check "NetBird: exits 0" test "$RC" = 0
jqt "NetBird: enrolled with its NetBird address" "$T/log/enroll.body" '. == {code: "7Hk2pQ9w", hostname: "test-box", ip: "100.92.14.7"}'
plain_install
jq '.name = ""' "$T/enroll.json" > "$T/e" && mv "$T/e" "$T/enroll.json"
PLPATH="$ROOTTMP/notail:$ROOTTMP/jq:/usr/bin:/bin:/usr/sbin:/sbin" EXTRA="STUB_HS_ACTIVE=0" run_plain_install
check "neither answers: enrolled by hostname alone, and says the hostname" sh -c "test $RC = 0 && jq -e '. == {code: \"7Hk2pQ9w\", hostname: \"test-box\"}' '$T/log/enroll.body' >/dev/null &&
  grep -qx '✓ pingaling helper $HV is running on test-box. Upkeep shows it within a minute.' '$T/out'"
plain_install
EXTRA="STUB_HS_ACTIVE=0 STUB_ENROLL_CODE=404" run_plain_install
check "plain: a used code says so, with Upkeep as where the command is" sh -c "test $RC = 1 && grep -qx 'This install code has expired or was already used. Run a new command from pingaling (Upkeep).' '$T/err'"
if [ -n "${KA:-}" ]; then
  plain_install
  EXTRA="STUB_HS_ACTIVE=0" run_plain_install --trust "$KA" --name iPhone
  check "plain, with --trust: the iPhone trusted, and the One-tap line" sh -c "test $RC = 0 && grep -qx '$KA iPhone' '$R/etc/pingaling-helper/trusted' &&
    grep -qx '  One-tap fixes from pingaling on this iPhone are on: it asks with Face ID or its passcode.' '$T/out'"
fi

# install.sh on a machine NetBird's own server runs on: sqlite3, the nightly backup of NetBird's store, its words.
plain_install
nb_env_install() {
  NBD=$T/nb
  mkdir -p "$NBD"
  printf 'netbird-server|netbird-server|netbirdio/netbird-server:latest|sha256:5591|running\n' > "$T/nb.ctrs"
  : > "$T/nb.images"
}
nb_env_install
EXTRA="STUB_HS_ACTIVE=0 STUB_TS_IPS=100.92.14.3 STUB_NB_CTRS=$T/nb.ctrs STUB_NB_IMAGES=$T/nb.images STUB_NB_FILES=$NBD/docker-compose.yml" PLPATH="$STUBS/nb:$TPATH" run_plain_install
U=$R/etc/systemd/system
check "plain with NetBird's server: exits 0, its nightly backup and update lines" sh -c "test $RC = 0 &&
  grep -qx '  NetBird'\"'\"'s server is backed up each night, on this machine only: /var/backups/pingaling-helper/nightly' '$T/out' &&
  grep -qx '  Update NetBird safely any time:  sudo pingaling-helper update netbird' '$T/out'"
check "  the nightly backup's service and timer, named for NetBird" sh -c "grep -qx 'Description=Pingaling helper: back NetBird up (kept on this machine)' '$U/pingaling-helper-backup.service' &&
  grep -qx 'After=docker.service' '$U/pingaling-helper-backup.service' && grep -qx \"Description=Pingaling helper's backup of NetBird, each night\" '$U/pingaling-helper-backup.timer' &&
  grep -qx 'enable --now pingaling-helper-backup.timer' '$T/log/systemctl.argv'"
plain_install
nb_env_install
EXTRA="STUB_HS_ACTIVE=0 STUB_TS_IPS=100.92.14.3 STUB_NB_CTRS=$T/nb.ctrs STUB_NB_IMAGES=$T/nb.images STUB_NB_NOCOMPOSE=1" PLPATH="$STUBS/nb:$TPATH" run_plain_install
check "  started with docker run: backed up each night, no update line" sh -c "test $RC = 0 && grep -q 'backed up each night' '$T/out' && ! grep -q 'update netbird' '$T/out' && test -e '$U/pingaling-helper-backup.timer'"

# ------------------------------------------------- Update image and Wake (helper 1.3.18)
section "Update image (1.3.18): a Compose container's own image, one pull per tap"
IMP="$STUBS/im:$JPATH"
IMC=$ROOTTMP/im-ctrs.txt
printf '%s\n' 'photos|homelab|photos|ghcr.io/example/photos:latest|sha256:aaa1|running|0' \
  'website|homelab|website|nginx:1.27|sha256:bbb1|running|0' \
  'plainredis|-|-|redis:7|sha256:ccc1|running|0' \
  'idlejob|homelab|idlejob|busybox|sha256:ddd1|exited|0' \
  'headscale|homelab|headscale|headscale/headscale:0.29.6|sha256:eee1|running|0' \
  'pingaling|pingaling|pingaling|ghcr.io/example/pingaling-watcher:latest|sha256:fff1|running|0' \
  'tailscale|pingaling|tailscale|tailscale/tailscale:latest|sha256:fff2|running|0' \
  'pinned|homelab|pinned|alpine@sha256:0123|sha256:ggg1|running|0' > "$IMC"
IMR=$ROOTTMP/im-reg.txt
printf '%s\n' 'ghcr.io/example/photos:latest sha256:aaa2' 'nginx:1.27 sha256:bbb1' > "$IMR"
im_files() {
  mkdir -p "$T/compose"
  printf 'services:\n  photos:\n    image: ghcr.io/example/photos:latest\n' > "$T/compose/compose.yaml"
  printf 'PHOTOS_PORT=2342\n' > "$T/compose/.env"
}
imx() { printf 'STUB_IM_CTRS=%s STUB_IM_REG=%s STUB_IM_DIR=%s STUB_IM_FILES=%s PINGALING_HELPER_CT_WAIT=1 PINGALING_HELPER_CT_HEALTH_WAIT=2 PINGALING_HELPER_CT_POLL=0.2' \
  "$IMC" "$IMR" "$T/compose" "$T/compose/compose.yaml"; }
up_env deb
im_files
printf '{"on":true,"rc":{}}' > "$STATE/docker.json"
EXTRA="PATH=$IMP $(imx)" run_helper report
jqt "report: im true; Compose's containers c, pingaling's own watcher project self, headscale own, docker run's none" "$(lastpost)" \
  '.docker.im == true and ([.docker.cs[] | {key: .n, value: (.im // "-")}] | from_entries) == {photos: "c", website: "c", plainredis: "-", idlejob: "c", headscale: "own", pingaling: "self", tailscale: "self", pinned: "c"}'
check "  (compose asked on this server's own Docker only)" test ! -e "$T/log/docker.env"
check "  (no compose label's value in the report)" sh -c "! grep -q 'compose.yaml' '$(lastpost)'"
printf '{"on":true,"rc":{}}' > "$STATE/docker.json"
EXTRA="PATH=$IMP $(imx) STUB_IM_NOCOMPOSE=1" run_helper report
jqt "  no compose plugin here: no im, no marks" "$(lastpost)" '(.docker | has("im") | not) and all(.docker.cs[]; has("im") | not)'

if [ -n "$OSSL" ]; then
  IJ=1a1a1a1a1a1a1a01
  ot_env
  ask image photos
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "a signed image ask: its own update-image photos --job, apart from the report" grep -q -- "--unit pingaling-helper-image-$ASK .* $T/bin/pingaling-helper update-image photos --job $ASK\$" "$T/log/systemd-run.argv"
  for to in "../etc" "-q" "a b" ""; do
    ot_env
    ask image "$to"
    EXTRA="PATH=$JPATH $OTX" run_helper report
    check "  an image ask naming '$to': ignored, nothing started" sh -c "test $(started) = 0 && grep -q \"doesn't do; ignored\" '$T/err'"
  done
  ot_env
  jq -n --argjson now "$(date +%s)" '{im: [{n: "photos", at: ($now - 600)}, {n: "photos", at: ($now - 500)}, {n: "photos", at: ($now - 400)}]}' > "$STATE/acts.json"
  ask image photos
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  updated 3 times in the hour already: refused before it starts, its logs as the fix" "$STATE/job.json" \
    '.state == "failed" and .detail == "The image for photos was updated from pingaling 3 times this hour, so nothing was changed. Its last log lines may say why:" and .fix == "sudo docker logs --tail 50 photos"'
  check "  (nothing started)" test "$(started)" = 0
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  the report's acts.im: that container's last updates" "$(lastpost)" '.onetap.acts.im.photos | length == 3'

  im_job() { ot_env; im_files; act_seed "$IJ" image "${1:-photos}"; }
  im_job
  EXTRA="PATH=$IMP $OTX $(imx) STUB_IM_ENVF=$T/compose/.env,$T/compose/missing.env" run_helper update-image photos --job "$IJ"
  check "update-image: the old image tagged as the way back, then pull and up -d of that service only" sh -c "test $RC = 0 &&
    grep -qx 'sha256:aaa1 pingaling-rollback:homelab.photos' '$T/log/imtag.argv' && test \$(wc -l < '$T/log/imtag.argv') = 1 &&
    grep -qx -- '-p homelab -f $T/compose/compose.yaml --env-file $T/compose/.env --project-directory $T/compose pull photos' '$T/log/imcompose.argv' &&
    grep -qx -- '-p homelab -f $T/compose/compose.yaml --env-file $T/compose/.env --project-directory $T/compose up -d --no-deps --pull never photos' '$T/log/imcompose.argv' &&
    test \$(wc -l < '$T/log/imcompose.argv') = 2"
  check "  each step: started, checked, pulling, recreating, watching, done" test "$(jobposts)" = "running:start running:check running:pull running:up running:verify done:verify"
  jqt "  done, in its words, each step's note" "$STATE/job.json" '.state == "done" and .detail == "photos runs its newest image on homelab, and stayed up for 1 second."
    and .notes.check == "ghcr.io/example/photos:latest · service photos" and .notes.pull == "Pulled a newer image" and .notes.up == "Recreated on the new image" and .notes.verify == "Up 1 second · no restarts"'
  check "  (compose on this server's own Docker only)" test ! -e "$T/log/docker.env"
  check "  it runs the new image" grep -qx 'photos|homelab|photos|ghcr.io/example/photos:latest|sha256:aaa2|running|0' "$T/log/im/ctrs"
  jqt "  acts.json: kept for the hour's limit" "$STATE/acts.json" '.im | length == 1 and .[0].n == "photos"'
  im_job
  EXTRA="PATH=$IMP $OTX $(imx) STUB_IM_HEALTH=healthy" run_helper update-image photos --job "$IJ"
  jqt "with a health check that passes: done, healthy" "$STATE/job.json" '.state == "done" and .detail == "photos runs its newest image on homelab, stayed up for 1 second and is healthy." and .notes.verify == "Up 1 second · healthy"'
  im_job website
  EXTRA="PATH=$IMP $OTX $(imx)" run_helper update-image website --job "$IJ"
  jqt "the same image as before: done after the pull, nothing changed" "$STATE/job.json" '.state == "done" and .step == "pull" and .detail == "website already runs the newest image for its tag, so nothing changed." and .notes.pull == "Already the newest"'
  check "  (not recreated)" sh -c "! grep -q ' up ' '$T/log/imcompose.argv'"
  im_job
  EXTRA="PATH=$IMP $OTX $(imx) STUB_IM_CRASH_ID=sha256:aaa2" run_helper update-image photos --job "$IJ"
  jqt "the new image stopping: the old one put back by itself, said, its logs as the fix" "$STATE/job.json" '.state == "failed" and .step == "putback"
    and .detail == "The new image failed (it stopped after 1 s, exit code 1), so the helper put the old one back by itself, and photos runs again. Its logs say why:"
    and .fix == "sudo docker logs --tail 50 photos" and .notes.putback == "The old image runs again" and (.log | type) == "array"'
  check "  the old image tagged back under its own name, recreated on it" sh -c "grep -qx 'sha256:aaa1 ghcr.io/example/photos:latest' '$T/log/imtag.argv' &&
    test \$(grep -c ' up -d --no-deps' '$T/log/imcompose.argv') = 2 && grep -qx 'photos|homelab|photos|ghcr.io/example/photos:latest|sha256:aaa1|running|0' '$T/log/im/ctrs'"
  check "  each step: ..., watching, putting back" test "$(jobposts)" = "running:start running:check running:pull running:up running:verify running:putback failed:putback"
  im_job
  EXTRA="PATH=$IMP $OTX $(imx) STUB_IM_HEALTH=unhealthy" run_helper update-image photos --job "$IJ"
  jqt "the new image unhealthy: put back, said" "$STATE/job.json" '.state == "failed" and .step == "putback" and (.detail | startswith("The new image failed (its health check said unhealthy), and putting the old one back failed too"))'
  im_job
  EXTRA="PATH=$IMP $OTX $(imx) STUB_IM_UP_FAIL=once" run_helper update-image photos --job "$IJ"
  jqt "docker compose refusing the new one: put back, said" "$STATE/job.json" '.state == "failed" and .step == "putback" and .detail == "The new image failed (docker compose didn'"'"'t start it), so the helper put the old one back by itself, and photos runs again. Its logs say why:"'
  im_job
  EXTRA="PATH=$IMP $OTX $(imx) STUB_IM_UP_FAIL=1" run_helper update-image photos --job "$IJ"
  jqt "docker compose refusing both: said plainly, the way back kept" "$STATE/job.json" '.state == "failed" and .step == "putback" and .detail == "The new image failed (docker compose didn'"'"'t start it), and putting the old one back failed too, so photos may be down. Its logs say why:"'
  check "  (the job's own log names the way back)" grep -q 'The old image is kept as pingaling-rollback:homelab.photos' "$STATE/job.log"
  for c in "tailscale|tailscale is part of pingaling's own watcher, which updates its own way, so nothing was changed." \
           "pingaling|pingaling is part of pingaling's own watcher, which updates its own way, so nothing was changed." \
           "headscale|headscale has an update of its own in Upkeep, with a backup first, so its image wasn't changed here." \
           "plainredis|plainredis wasn't started by Docker Compose, so its image can't be updated from here. Nothing was changed; update it the way it was started." \
           "idlejob|idlejob is stopped on purpose on homelab, and updating it would start it, so nothing was changed." \
           "pinned|The image for pinned is pinned to a digest in its compose file, so there's nothing newer to pull. Nothing was changed." \
           "gone|gone isn't a container on homelab now, so nothing was changed."; do
    n=${c%%|*} words=${c#*|}
    im_job "$n"
    EXTRA="PATH=$IMP $OTX $(imx)" run_helper update-image "$n" --job "$IJ"
    jqt "$n: refused at the check, in its words" "$STATE/job.json" '.state == "failed" and .step == "check" and .detail == $w' --arg w "$words"
    check "  (nothing tagged or pulled)" sh -c "test ! -e '$T/log/imtag.argv' && test ! -e '$T/log/imcompose.argv'"
  done
  for c in "the disk 95% full|STUB_DF_USE=95|homelab's disk is 95% full, and a new image needs room. Nothing was changed. Free up space there first:|sudo pingaling-helper free-space" \
           "no compose plugin|STUB_IM_NOCOMPOSE=1|docker compose isn't on homelab, so the helper can't update the image for photos. Nothing was changed.|" \
           "its compose file gone|STUB_IM_FILES=/nonexistent/compose.yaml|The compose file for photos isn't readable on homelab, so nothing was changed.|"; do
    IFS='|' read -r what x words fix <<EOF2
$c
EOF2
    im_job
    EXTRA="PATH=$IMP $OTX $(imx) $x" run_helper update-image photos --job "$IJ"
    jqt "$what: refused at the check, in its words" "$STATE/job.json" '.state == "failed" and .step == "check" and .detail == $w and (.fix // "") == $f' --arg w "$words" --arg f "$fix"
    check "  (nothing tagged or pulled)" sh -c "test ! -e '$T/log/imtag.argv' && test ! -e '$T/log/imcompose.argv'"
  done
  im_job
  jq -n --argjson now "$(date +%s)" '{im: [{n: "photos", at: ($now - 600)}, {n: "photos", at: ($now - 500)}, {n: "photos", at: ($now - 400)}]}' > "$STATE/acts.json"
  EXTRA="PATH=$IMP $OTX $(imx)" run_helper update-image photos --job "$IJ"
  jqt "updated 3 times in the hour already: not again" "$STATE/job.json" '.state == "failed" and .step == "check" and (.detail | startswith("The image for photos was updated from pingaling 3 times this hour"))'
  im_job
  EXTRA="PATH=$IMP $OTX $(imx) STUB_IM_BUILT=1" run_helper update-image photos --job "$IJ"
  jqt "built here from its own files: nothing to pull, said" "$STATE/job.json" '.state == "failed" and .step == "pull" and .detail == "photos is built on homelab from its own files, so there'"'"'s no image to pull. Nothing was changed."'
  check "  (not recreated)" sh -c "! grep -q ' up ' '$T/log/imcompose.argv'"
  im_job
  EXTRA="PATH=$IMP $OTX $(imx) STUB_IM_REG=/dev/null" run_helper update-image photos --job "$IJ"
  jqt "the pull failing: said, in its own words" "$STATE/job.json" '.state == "failed" and .step == "pull" and (.detail | startswith("docker compose couldn'"'"'t pull the image for photos on homelab (Error response from daemon: manifest for"))'
  im_job
  INPUT=$TYPED EXTRA="PATH=$IMP $(imx)" run_helper update-image photos
  check "by hand: asks first (y), then updates it" sh -c "test $RC = 0 && grep -q 'Pull ghcr.io/example/photos:latest and restart photos on homelab with it?' '$T/out' && grep -q ' up -d --no-deps --pull never photos\$' '$T/log/imcompose.argv'"
  # 1.3.24 (the 1.3.7 server review's fourth bug): a container docker-compose v1 made, with no container_name, is
  # shop_web_1; Compose v2 recreates it as shop-web-1. 1.3.23 watched the old name, said "it was gone" and rolled back.
  IMC1=$ROOTTMP/im-ctrs-v1.txt IMR1=$ROOTTMP/im-reg-v1.txt
  printf '%s\n' 'shop_web_1|shop|web|ghcr.io/example/shop:latest|sha256:sss1|running|0' 'shop_db_1|shop|db|postgres:16|sha256:ppp1|running|0' > "$IMC1"
  printf '%s\n' 'ghcr.io/example/shop:latest sha256:sss2' > "$IMR1"
  im_job shop_web_1
  EXTRA="PATH=$IMP $OTX $(imx) STUB_IM_CTRS=$IMC1 STUB_IM_REG=$IMR1 STUB_IM_V2NAMES=1" run_helper update-image shop_web_1 --job "$IJ"
  jqt "a container docker-compose v1 made (shop_web_1), recreated by Compose v2 as shop-web-1: found by its compose labels, done (1.3.24)" "$STATE/job.json" \
    '.state == "done" and .step == "verify" and .detail == "shop_web_1 runs its newest image on homelab, and stayed up for 1 second."'
  check "  (it runs the new image under its new name; never put back)" sh -c "grep -qx 'shop-web-1|shop|web|ghcr.io/example/shop:latest|sha256:sss2|running|0' '$T/log/im/ctrs' &&
    test \$(grep -c ' up -d --no-deps' '$T/log/imcompose.argv') = 1 && ! grep -qx 'sha256:sss1 ghcr.io/example/shop:latest' '$T/log/imtag.argv'"
  check "  (looked for by project and service, never a one-off)" grep -q -- "ps -a --filter label=com.docker.compose.project=shop --filter label=com.docker.compose.service=web --filter label=com.docker.compose.oneoff=False" "$T/log/docker.argv"
  im_job shop_web_1
  EXTRA="PATH=$IMP $OTX $(imx) STUB_IM_CTRS=$IMC1 STUB_IM_REG=$IMR1 STUB_IM_V2NAMES=1 STUB_IM_CRASH_ID=sha256:sss2" run_helper update-image shop_web_1 --job "$IJ"
  jqt "  the new image stopping there: put back by itself, its logs by its new name" "$STATE/job.json" '.state == "failed" and .step == "putback"
    and .detail == "The new image failed (it stopped after 1 s, exit code 1), so the helper put the old one back by itself, and shop_web_1 runs again. Its logs say why:"
    and .fix == "sudo docker logs --tail 50 shop-web-1"'
  check "  (the old image runs again, under its new name)" grep -qx 'shop-web-1|shop|web|ghcr.io/example/shop:latest|sha256:sss1|running|0' "$T/log/im/ctrs"
  for args in "" "../etc" "-q" "photos --to 1.0.0"; do
    im_job
    # shellcheck disable=SC2086
    EXTRA="PATH=$IMP $(imx)" run_helper update-image $args
    check "update-image: bad arguments, usage: '$args'" sh -c "test $RC = 2 && grep -q '^usage: ' '$T/err' && test ! -e '$T/log/imcompose.argv'"
  done
fi

section "Wake (1.3.18): a device on this server's own network, nothing to set up"
WKP="$STUBS/wk:$JPATH"
WKS=$ROOTTMP/wk-store.json
jq '.["10"].Endpoints = ["203.0.113.10:41641", "10.0.0.42:41641", "[2001:db8:10::1]:41641"]' "$FIX/nodestore.json" > "$WKS"
WKON=$ROOTTMP/wk-store-on.json
jq '.["10"].IsOnline = true' "$WKS" > "$WKON"
WKA=$ROOTTMP/wk-addr.txt
printf '%s\n' '1: lo    inet 127.0.0.1/8 scope host lo\       valid_lft forever preferred_lft forever' \
  '2: eth0    inet 10.0.0.5/24 brd 10.0.0.255 scope global eth0\       valid_lft forever preferred_lft forever' \
  '3: tailscale0    inet 100.64.0.1/32 scope global tailscale0\       valid_lft forever preferred_lft forever' \
  '4: docker0    inet 172.17.0.1/16 brd 172.17.255.255 scope global docker0\       valid_lft forever preferred_lft forever' > "$WKA"
WKN=$ROOTTMP/wk-neigh.txt
printf '%s\n' '10.0.0.42 dev eth0 lladdr AA:BB:CC:00:11:42 STALE' '10.0.0.1 dev eth0 lladdr 02:00:00:00:00:01 REACHABLE' \
  '10.0.0.77 dev eth0  FAILED' '10.0.0.66 dev eth0 lladdr 01:00:5e:00:00:66 STALE' '172.17.0.2 dev docker0 lladdr 02:42:ac:11:00:02 REACHABLE' \
  '10.0.0.43 dev eth0 lladdr aa:bb:cc:00:11:43 PERMANENT' '8.8.4.4 dev eth0 lladdr 00:11:22:33:44:55 REACHABLE' \
  '192.168.1.20 dev eth0 lladdr 00:11:22:33:44:20 DELAY' > "$WKN"
WKX="PINGALING_HELPER_WAKERS=etherwake PINGALING_HELPER_LAN=on STUB_IP_ADDR=$WKA STUB_IP_NEIGH=$WKN PINGALING_HELPER_WK_WAIT=2 PINGALING_HELPER_WK_POLL=0.2"
DGW=$(dg 10.0.0.42)
new_env
jq -n --argjson now "$(date +%s)" '{v: 1, n: {"10.0.0.9": {m: "aa:bb:cc:00:00:09", d: "eth0", t: ($now - 86400)}, "10.0.0.8": {m: "aa:bb:cc:00:00:08", d: "eth0", t: ($now - 31 * 86400)}}}' > "$STATE/lan.json"
STORE=$WKS EXTRA="PATH=$WKP $WKX" run_helper report
jqt "report: the laptop on this server's own network (its public address) gets wk, its LAN address's digest; no other device" "$(lastpost)" \
  '([.nodes[] | select(.wk) | {key: .id, value: .wk}] | from_entries) == {"10": $d}' --arg d "$DGW"
check "  no MAC in the report, and no LAN address but the gadgets' own (1.3.19)" sh -c "! grep -qi 'aa:bb:cc' '$(lastpost)' && ! jq -c 'del(.gadgets)' '$(lastpost)' | grep -qiE '10\\.0\\.0\\.42|\"lan\"'"
jqt "  lan.json: LAN neighbors only (no multicast, Docker's, public, failed or permanent ones), the newest MAC and interface" "$STATE/lan.json" \
  '.v == 1 and (.n | keys) == ["10.0.0.1", "10.0.0.42", "10.0.0.9", "192.168.1.20"] and .n["10.0.0.42"].m == "aa:bb:cc:00:11:42" and .n["10.0.0.42"].d == "eth0"'
check "  lan.json is 0600, on this server only" test "$(mode "$STATE/lan.json")" = 600
jqt "  wakeids.json: which device that digest is" "$STATE/wakeids.json" '. == {($d): ["10"]}' --arg d "$DGW"
new_env
STORE=$WKS EXTRA="PATH=$WKP $WKX PINGALING_HELPER_WAKERS=none" run_helper report
jqt "no way to send a wake-up here: no wk" "$(lastpost)" 'all(.nodes[]; has("wk") | not)'
jqt "  (lan.json kept all the same, for the gadgets, 1.3.19)" "$STATE/lan.json" '.n | has("10.0.0.42")'
new_env
STORE=$WKS EXTRA="PATH=$WKP $WKX STUB_TS_SELFKEY=" run_helper report
jqt "this server's own device unknown: no wk (the same network can't be told)" "$(lastpost)" 'all(.nodes[]; has("wk") | not)'

if [ -n "$OSSL" ]; then
  WJ=3e3e3e3e3e3e3e01
  ot_env
  ask wake "$DGW"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "a signed wake ask: its own wake <digest> --job, apart from the report" grep -q -- "--unit pingaling-helper-wake-$ASK .* $T/bin/pingaling-helper wake $DGW --job $ASK\$" "$T/log/systemd-run.argv"
  for to in 10.0.0.42 aa:bb:cc:00:11:42 "${DGW}0" "-"; do
    ot_env
    ask wake "$to"
    EXTRA="PATH=$JPATH $OTX" run_helper report
    check "  a wake ask naming '$to': ignored, nothing started" sh -c "test $(started) = 0 && grep -q \"doesn't do; ignored\" '$T/err'"
  done
  ot_env plain
  ask wake "$DGW"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  on a plain helper's machine: refused, nothing started" "$STATE/job.json" '.state == "failed" and .detail == "Wake reads headscale'"'"'s device list, and there'"'"'s no headscale on homelab, so nothing was sent."'
  check "  (nothing started)" test "$(started)" = 0

  wk_job() {
    ot_env
    cp "$WKS" "$T/store.json"
    jq -n --argjson now "$(date +%s)" '{v: 1, n: {"10.0.0.42": {m: "aa:bb:cc:00:11:42", d: "eth0", t: ($now - 300)}}}' > "$STATE/lan.json"
    chmod 0600 "$STATE/lan.json"
    printf '{"%s":["10"]}' "$DGW" > "$STATE/wakeids.json"
    act_seed "$WJ" wake "${1:-$DGW}"
  }
  wk_job
  STORE=$T/store.json EXTRA="PATH=$WKP $OTX $WKX STUB_WAKE_THEN=$WKON" run_helper wake "$DGW" --job "$WJ"
  check "wake: the magic packet sent three times, on the interface it was seen on" sh -c "test $RC = 0 && test \$(grep -cx -- '-i eth0 aa:bb:cc:00:11:42' '$T/log/etherwake.argv') = 3"
  check "  each step: started, checked, sending, waiting, done" test "$(jobposts)" = "running:start running:check running:send running:wait done:wait"
  jqt "  done, in its words, each step's note" "$STATE/job.json" '.state == "done" and (.detail | test("^It woke up and came online [0-9]+ s after the wake-up\\.$"))
    and .notes.check == "Last seen on eth0 5 min ago" and .notes.send == "Sent with etherwake on eth0" and (.notes.wait | test("^Online after [0-9]+ s$"))'
  wk_job
  STORE=$T/store.json EXTRA="PATH=$WKP $OTX $WKX PINGALING_HELPER_WAKERS=wakeonlan STUB_WAKE_THEN=$WKON" run_helper wake "$DGW" --job "$WJ"
  check "  with wakeonlan: to that network's broadcast address" sh -c "test $RC = 0 && test \$(grep -cx -- '-i 10.0.0.255 aa:bb:cc:00:11:42' '$T/log/wakeonlan.argv') = 3"
  wk_job
  cp "$WKON" "$T/store.json"
  STORE=$T/store.json EXTRA="PATH=$WKP $OTX $WKX" run_helper wake "$DGW" --job "$WJ"
  jqt "already online: done at the check, nothing sent" "$STATE/job.json" '.state == "done" and .step == "check" and .detail == "It'"'"'s already online, so nothing was sent." and .notes.check == "Already online"'
  check "  (no wake-up sent)" test ! -e "$T/log/etherwake.argv"
  wk_job
  STORE=$T/store.json EXTRA="PATH=$WKP $OTX $WKX PINGALING_HELPER_WK_WAIT=1" run_helper wake "$DGW" --job "$WJ"
  jqt "not online within the wait: said, with what it needs" "$STATE/job.json" '.state == "failed" and .step == "wait"
    and .detail == "It didn'"'"'t come online within 1 second. Wake-on-LAN has to be on in its own settings (BIOS or network adapter), and it has to be wired to homelab'"'"'s network."'
  wk_job
  STORE=$T/store.json EXTRA="PATH=$WKP $OTX $WKX STUB_WAKE_FAIL=1" run_helper wake "$DGW" --job "$WJ"
  jqt "the sender refusing: said, in its words" "$STATE/job.json" '.state == "failed" and .step == "send" and .detail == "etherwake couldn'"'"'t send the wake-up on eth0 (etherwake: socket: Operation not permitted), so nothing was sent."'
  wk_job
  STORE=$T/store.json EXTRA="PATH=$WKP $OTX $WKX PINGALING_HELPER_WAKERS=none" run_helper wake "$DGW" --job "$WJ"
  jqt "no way to send a wake-up: refused at the check, says what to install" "$STATE/job.json" '.state == "failed" and .step == "check"
    and .detail == "There'"'"'s no way to send a wake-up on homelab (etherwake, wakeonlan or python3), so nothing was sent. Install wakeonlan there."'
  wk_job "$(dg 10.0.0.99)"
  STORE=$T/store.json EXTRA="PATH=$WKP $OTX $WKX" run_helper wake "$(dg 10.0.0.99)" --job "$WJ"
  jqt "a digest of no address seen here: refused, nothing sent" "$STATE/job.json" '.state == "failed" and .step == "check"
    and .detail == "That device'"'"'s address isn'"'"'t one the helper has seen on homelab'"'"'s own network in the last 30 days, so nothing was sent. Only a device on the same network can be woken."'
  check "  (no wake-up sent)" test ! -e "$T/log/etherwake.argv"
  wk_job
  jq --argjson now "$(date +%s)" '.n["10.0.0.42"].t = ($now - 31 * 86400)' "$STATE/lan.json" > "$T/lan" && mv "$T/lan" "$STATE/lan.json"
  STORE=$T/store.json EXTRA="PATH=$WKP $OTX $WKX" run_helper wake "$DGW" --job "$WJ"
  jqt "last seen more than 30 days ago: refused" "$STATE/job.json" '.state == "failed" and .step == "check" and (.detail | startswith("That device'"'"'s address isn'"'"'t one"))'
  wk_job
  INPUT=$TYPED STORE=$T/store.json EXTRA="PATH=$WKP $WKX STUB_WAKE_THEN=$WKON" run_helper wake 10.0.0.42
  check "by hand, by its address: asks first (y), then wakes it" sh -c "test $RC = 0 && grep -q \"Send a wake-up to 10.0.0.42 on homelab's network?\" '$T/out' && grep -q 'It woke up and came online' '$T/out'"
  for args in "" "8.8.8.8" "-q" "10.0.0.42 --to 1.0.0"; do
    wk_job
    # shellcheck disable=SC2086
    EXTRA="PATH=$WKP $WKX" run_helper wake $args
    check "wake: bad arguments, usage: '$args'" sh -c "test $RC = 2 && grep -q '^usage: ' '$T/err' && test ! -e '$T/log/etherwake.argv'"
  done
  wk_job
  EXTRA="PATH=$WKP $WKX" run_helper wake 10.0.0.42 --job "$WJ"
  check "wake --job takes only a digest (as the app asks)" sh -c "test $RC = 2 && grep -q '^usage: ' '$T/err'"
fi

section "Home-network gadgets (1.3.19): this server's own LAN, the watched ones pinged"
LNP="$STUBS/lan:$STUBS/wk:$JPATH"
LNA=$ROOTTMP/ln-addr.txt
printf '%s\n' '1: lo    inet 127.0.0.1/8 scope host lo\       valid_lft forever preferred_lft forever' \
  '2: eth0    inet 192.168.1.5/24 brd 192.168.1.255 scope global eth0\       valid_lft forever preferred_lft forever' \
  '3: tailscale0    inet 100.64.0.1/32 scope global tailscale0\       valid_lft forever preferred_lft forever' \
  '4: docker0    inet 172.17.0.1/16 brd 172.17.255.255 scope global docker0\       valid_lft forever preferred_lft forever' \
  '5: wg0    inet 10.8.0.1/24 scope global wg0\       valid_lft forever preferred_lft forever' > "$LNA"
LNN=$ROOTTMP/ln-neigh.txt
printf '%s\n' '192.168.1.20 dev eth0 lladdr 00:11:22:33:44:20 REACHABLE' '192.168.1.31 dev eth0 lladdr 00:11:22:33:44:31 STALE' \
  '192.168.1.32 dev eth0 lladdr 00:11:22:33:44:32 STALE' '192.168.1.40 dev eth0 lladdr 00:11:22:33:44:40 DELAY' \
  '192.168.1.1 dev eth0 lladdr 02:00:00:00:00:01 REACHABLE' '192.168.1.66 dev eth0 lladdr 01:00:5e:00:00:66 STALE' \
  '192.168.1.77 dev eth0  FAILED' '172.17.0.2 dev docker0 lladdr 02:42:ac:11:00:02 REACHABLE' \
  '10.8.0.2 dev wg0 lladdr 02:00:00:00:08:02 REACHABLE' > "$LNN"
LNUP=$ROOTTMP/ln-up.txt
printf '%s\n' '192.168.1.20 3.41' '192.168.1.1 0.52' > "$LNUP"
LNARP=$ROOTTMP/ln-arp.txt
printf '%s\n' '192.168.1.31 1.204' > "$LNARP"
LNNAMES=$ROOTTMP/ln-names.txt
printf '%s\n' '192.168.1.20 printer.lan' '192.168.1.40 192-168-1-40.lan' '192.168.1.1 router.lan' > "$LNNAMES"
LNMDNS=$ROOTTMP/ln-mdns.txt
printf '%s\n' '192.168.1.31 cam-porch.local' > "$LNMDNS"
LNX="PINGALING_HELPER_LAN=on STUB_IP_ADDR=$LNA STUB_IP_NEIGH=$LNN STUB_LAN_UP=$LNUP STUB_LAN_ARP=$LNARP STUB_LAN_NAMES=$LNNAMES STUB_LAN_MDNS=$LNMDNS"
GP=$(dg 00:11:22:33:44:20) GC=$(dg 00:11:22:33:44:31) GG=$(dg 00:11:22:33:44:32) GS=$(dg 00:11:22:33:44:40) GR=$(dg 02:00:00:00:00:01)
# watch <ids…>: the watcher's answer names them (none: it names none).
watch() { jq -c '. + {gadgets: $ARGS.positional}' "$T/resp.json" --args "$@" > "$T/resp.j" && mv "$T/resp.j" "$T/resp.json"; }
# gad_back <seconds>: gad.json's miss times (1.3.24: f, the first miss; t, the last one counted) moved back that long,
# as if that much time had passed since.
gad_back() { jq -c --argjson d "$1" '.f |= ((. // {}) | map_values(. - $d)) | .t |= ((. // {}) | map_values(. - $d))' "$STATE/gad.json" > "$T/gad.j" && mv "$T/gad.j" "$STATE/gad.json"; }
new_env
EXTRA="PATH=$LNP $LNX" run_helper report
P=$(lastpost)
jqt "report: the LAN neighbors, by the salted digest of each MAC, with their own address (no Docker, WireGuard, multicast or failed ones)" "$P" \
  '.gadgets.n == 5 and ([.gadgets.gs[] | {key: .id, value: .ip}] | from_entries) == {($p): "192.168.1.20", ($c): "192.168.1.31", ($g): "192.168.1.32", ($s): "192.168.1.40", ($r): "192.168.1.1"}' \
  --arg p "$GP" --arg c "$GC" --arg g "$GG" --arg s "$GS" --arg r "$GR"
jqt "  names: getent's first label, else avahi's; none that's only numbers" "$P" \
  '([.gadgets.gs[] | {key: .id, value: .name}] | from_entries) == {($p): "printer", ($c): "cam-porch", ($g): null, ($s): null, ($r): "router"}' \
  --arg p "$GP" --arg c "$GC" --arg g "$GG" --arg s "$GS" --arg r "$GR"
jqt "  nothing watched: nothing pinged, no up or ms" "$P" 'all(.gadgets.gs[]; has("up") or has("ms") or has("miss") | not)'
check "  (no ping, no arping)" sh -c "test ! -e '$T/log/ping.argv' && test ! -e '$T/log/arping.argv'"
check "  no MAC in the report" sh -c "! grep -qiE '00:11:22|02:00:00|lladdr' '$P'"
jqt "  lan.json: each gadget by its id, its MAC and newest address, kept here (0600)" "$STATE/lan.json" \
  '.g[$p].m == "00:11:22:33:44:20" and .g[$p].i == "192.168.1.20" and .g[$p].nm == "printer" and (.g | length) == 5 and (.n | length) == 5' --arg p "$GP"
check "  (0600)" test "$(mode "$STATE/lan.json")" = 600
jqt "  no wake-up sender here: no wk all the same" "$P" 'all(.nodes[]; has("wk") | not)'
N0=$(wc -l < "$T/log/getent.argv" | tr -d ' ')
run_helper status
check "status: the gadgets seen today, and none watched" grep -qx "  gadgets:    5 seen on this server's own network today, 0 watched" "$T/out"

watch "$GG" "$GP" "$GC" "$GP" nothex "${GP}0"
EXTRA="PATH=$LNP $LNX" run_helper report
jqt "the watcher's answer names three: gad.json keeps them (sorted, each once, only 16-hex ids)" "$STATE/gad.json" '.w == ([$a, $b, $c] | sort) and .m == {}' \
  --arg a "$GG" --arg b "$GP" --arg c "$GC"
check "  said once in the log" grep -q 'home-network gadgets watched: 3, pinged from the next run' "$T/err"
EXTRA="PATH=$LNP $LNX" run_helper report
P=$(lastpost)
jqt "next report: the three watched first; the printer answers a ping (ms), cam-porch only ARP, cam-garage nothing (miss 1)" "$P" \
  '(.gadgets.gs[0:3] | map(.id) | sort) == ([$p, $c, $g] | sort)
   and (.gadgets.gs[] | select(.id == $p)) == {id: $p, ip: "192.168.1.20", name: "printer", up: true, ms: 3.4}
   and (.gadgets.gs[] | select(.id == $c)) == {id: $c, ip: "192.168.1.31", name: "cam-porch", up: true, ms: 1.2}
   and (.gadgets.gs[] | select(.id == $g)) == {id: $g, ip: "192.168.1.32", up: false, miss: 1, ago: 0}
   and all(.gadgets.gs[3:][]; has("up") | not)' --arg p "$GP" --arg c "$GC" --arg g "$GG"
check "  one ping each (-c 1 -W 1), only the watched ones: nothing scanned" sh -c "test \$(wc -l < '$T/log/ping.argv') = 3 &&
  grep -qx -- '-c 1 -W 1 192.168.1.20' '$T/log/ping.argv' && grep -qx -- '-c 1 -W 1 192.168.1.31' '$T/log/ping.argv' && grep -qx -- '-c 1 -W 1 192.168.1.32' '$T/log/ping.argv'"
check "  arping only for the two a ping didn't answer, on their interface" sh -c "test \$(wc -l < '$T/log/arping.argv') = 2 &&
  grep -qx -- '-c 1 -w 1 -I eth0 192.168.1.31' '$T/log/arping.argv' && grep -qx -- '-c 1 -w 1 -I eth0 192.168.1.32' '$T/log/arping.argv'"
check "  names aren't asked again the same day" test "$(wc -l < "$T/log/getent.argv" | tr -d ' ')" = "$N0"
jqt "  gad.json: cam-garage's one miss, when it was (f) and when it was counted (t)" "$STATE/gad.json" \
  '.m == {($g): 1} and (.f | keys) == [$g] and .f[$g] == .t[$g] and (.f[$g] - $now | fabs) <= 30' --arg g "$GG" --argjson now "$(date +%s)"
# 1.3.24 (the 1.3.7 server review's first bug): while a One-tap ask waits, the watcher's soon has the helper report
# every 5 s. 1.3.23 counted a miss each report, so a gadget that dozed 10 s had two misses and read as off (a39).
EXTRA="PATH=$LNP $LNX" run_helper report
jqt "fast reports (soon: 5 s apart): a second miss within 50 s isn't counted (still miss 1)" "$(lastpost)" \
  '(.gadgets.gs[] | select(.id == $g)) | .up == false and .miss == 1 and .ago >= 0 and .ago <= 20' --arg g "$GG"
EXTRA="PATH=$LNP $LNX" run_helper report
jqt "  a third: still miss 1" "$(lastpost)" '(.gadgets.gs[] | select(.id == $g)) | .miss == 1' --arg g "$GG"
gad_back 30
EXTRA="PATH=$LNP $LNX" run_helper report
jqt "  30 s on: still miss 1, the first miss 30 s ago (ago)" "$(lastpost)" '(.gadgets.gs[] | select(.id == $g)) | .miss == 1 and .ago >= 30 and .ago <= 45' --arg g "$GG"
gad_back 30
EXTRA="PATH=$LNP $LNX" run_helper report
jqt "and 50 s or more after the one counted: two misses in a row, since the first (ago 60)" "$(lastpost)" \
  '(.gadgets.gs[] | select(.id == $g)) | .up == false and .miss == 2 and .ago >= 60 and .ago <= 80' --arg g "$GG"
jqt "  gad.json: the first miss kept (f), the second counted now (t)" "$STATE/gad.json" \
  '.m[$g] == 2 and .t[$g] - .f[$g] >= 60 and (.t[$g] - $now | fabs) <= 30' --arg g "$GG" --argjson now "$(date +%s)"
jqt "  (the watcher's answer keeps them: lan_answer)" "$STATE/gad.json" '.w == ([$a, $b, $c] | sort) and (.f | has($b)) and (.t | has($b))' \
  --arg a "$GP" --arg b "$GG" --arg c "$GC"
run_helper status
check "status: 3 watched" grep -qx "  gadgets:    5 seen on this server's own network today, 3 watched" "$T/out"
gad_back 60
snapshot "$STATE" > "$T/snap.before"
EXTRA="PATH=$LNP $LNX" run_helper --print
jqt "--print: the same part, the misses as they'd be" "$T/out" '(.gadgets.gs[] | select(.id == $g)) | .up == false and .miss == 3 and .ago >= 120' --arg g "$GG"
snapshot "$STATE" > "$T/snap.after"
check "  and nothing under the state folder changed" cmp -s "$T/snap.before" "$T/snap.after"
printf '%s\n' '192.168.1.32 12.07' >> "$LNUP"
EXTRA="PATH=$LNP $LNX" run_helper report
jqt "cam-garage answers again: up, its ms, no miss" "$(lastpost)" '(.gadgets.gs[] | select(.id == $g)) == {id: $g, ip: "192.168.1.32", up: true, ms: 12}' --arg g "$GG"
jqt "  (gad.json: no misses, and no times)" "$STATE/gad.json" '.m == {} and .f == {} and .t == {}'

# The printer gets a new address from the router: found again by its MAC.
LNN2=$ROOTTMP/ln-neigh2.txt
sed 's/^192\.168\.1\.20 /192.168.1.21 /' "$LNN" > "$LNN2"
printf '%s\n' '192.168.1.21 2.9' >> "$LNUP"
: > "$T/log/ping.argv"
EXTRA="PATH=$LNP $LNX STUB_IP_NEIGH=$LNN2" run_helper report
jqt "a watched gadget's new address: the same id, pinged there" "$(lastpost)" '(.gadgets.gs[] | select(.id == $p)) | .ip == "192.168.1.21" and .up == true' --arg p "$GP"
check "  (pinged at the new address only)" sh -c "grep -qx -- '-c 1 -W 1 192.168.1.21' '$T/log/ping.argv' && ! grep -q '192.168.1.20' '$T/log/ping.argv'"

# Out of the neighbor table (asleep, unplugged): still reported while watched, pinged at its last address.
LNN3=$ROOTTMP/ln-neigh3.txt
grep -v '^192\.168\.1\.32 ' "$LNN" > "$LNN3"
grep -v '^192\.168\.1\.32 ' "$LNUP" > "$LNUP.3"
EXTRA="PATH=$LNP $LNX STUB_IP_NEIGH=$LNN3 STUB_LAN_UP=$LNUP.3" run_helper report
jqt "gone from the neighbor table: still listed while watched, down at its last address (miss 1)" "$(lastpost)" \
  '(.gadgets.gs[] | select(.id == $g)) == {id: $g, ip: "192.168.1.32", up: false, miss: 1, ago: 0}' --arg g "$GG"

# No arping here: ICMP blocked means down. (Only where this machine has no arping of its own.)
if ! PATH="$JPATH" command -v arping >/dev/null 2>&1; then
  NOARP=$ROOTTMP/ln-noarp; mkdir -p "$NOARP"
  for f in ping getent avahi-resolve; do ln -sf "$STUBS/lan/$f" "$NOARP/$f"; done
  EXTRA="PATH=$NOARP:$STUBS/wk:$JPATH $LNX" run_helper report
  jqt "no arping here: cam-porch (ICMP blocked) is down" "$(lastpost)" '(.gadgets.gs[] | select(.id == $c)) | .up == false and .miss == 1' --arg c "$GC"
fi

jq -c --arg g "$GG" '{w: .w, m: {($g): 1}}' "$STATE/gad.json" > "$T/gad.j" && mv "$T/gad.j" "$STATE/gad.json"
EXTRA="PATH=$LNP $LNX STUB_IP_NEIGH=$LNN3 STUB_LAN_UP=$LNUP.3" run_helper report
jqt "a 1.3.23 gad.json (a miss, no times): the next miss counts at once, no ago (the watcher's own reckoning then)" "$(lastpost)" \
  '(.gadgets.gs[] | select(.id == $g)) | .miss == 2 and (has("ago") | not)' --arg g "$GG"
jqt "  (its last count's time kept from now on)" "$STATE/gad.json" '(.t[$g] | type) == "number" and (.f | has($g) | not)' --arg g "$GG"

watch
EXTRA="PATH=$LNP $LNX" run_helper report
check "the watcher names none: gad.json goes, said" sh -c "test ! -e '$STATE/gad.json' && grep -q 'no home-network gadget is watched now' '$T/err'"
: > "$T/log/ping.argv"
EXTRA="PATH=$LNP $LNX" run_helper report
check "  and nothing is pinged" test ! -s "$T/log/ping.argv"
jqt "  the list goes on all the same" "$(lastpost)" '.gadgets.n == 5 and all(.gadgets.gs[]; has("up") | not)'
watch "$GP"
EXTRA="PATH=$LNP $LNX" run_helper report
answer "$HV"
EXTRA="PATH=$LNP $LNX" run_helper report
check "a watcher that doesn't say (older): none watched" test ! -e "$STATE/gad.json"

new_env
jq -n --argjson now "$(date +%s)" '{v: 1, n: {}, s: "0000000000000000", g: {"aaaaaaaaaaaaaaaa": {m: "00:11:22:33:44:99", i: "192.168.1.99", d: "eth0", t: $now}}}' > "$STATE/lan.json"
EXTRA="PATH=$LNP $LNX" run_helper report
jqt "ids made with another EPSALT: forgotten, the neighbors' worked out again" "$(lastpost)" '.gadgets.n == 5 and all(.gadgets.gs[]; .id != "aaaaaaaaaaaaaaaa")'
new_env
jq -n --argjson now "$(date +%s)" '{v: 1, n: {"10.0.0.9": {m: "aa:bb:cc:00:00:09", d: "eth0", t: ($now - 86400)}}}' > "$STATE/lan.json"
EXTRA="PATH=$LNP $LNX" run_helper report
jqt "a 1.3.18 lan.json: Wake's addresses kept, the gadgets' added" "$STATE/lan.json" '(.n | has("10.0.0.9")) and (.g | length) == 5'

# 1.3.24: Incus's, Multipass's and systemd-nspawn's bridges are never the LAN (their containers and VMs aren't gadgets).
LNAV=$ROOTTMP/ln-addr-virt.txt LNNV=$ROOTTMP/ln-neigh-virt.txt
{ cat "$LNA"
  printf '%s\n' '6: incusbr0    inet 10.149.20.1/24 brd 10.149.20.255 scope global incusbr0\       valid_lft forever preferred_lft forever' \
    '7: mpqemubr0    inet 10.83.7.1/24 brd 10.83.7.255 scope global mpqemubr0\       valid_lft forever preferred_lft forever' \
    '8: ve-web    inet 192.168.77.1/28 brd 192.168.77.15 scope global ve-web\       valid_lft forever preferred_lft forever' \
    '9: vb-db    inet 192.168.78.1/28 brd 192.168.78.15 scope global vb-db\       valid_lft forever preferred_lft forever' \
    '10: vz-lab    inet 192.168.79.1/28 brd 192.168.79.15 scope global vz-lab\       valid_lft forever preferred_lft forever'; } > "$LNAV"
{ cat "$LNN"
  printf '%s\n' '10.149.20.12 dev incusbr0 lladdr 00:16:3e:00:00:12 REACHABLE' '10.83.7.40 dev mpqemubr0 lladdr 52:54:00:00:00:40 STALE' \
    '192.168.77.2 dev ve-web lladdr 0a:00:00:00:77:02 REACHABLE' '192.168.78.2 dev vb-db lladdr 0a:00:00:00:78:02 REACHABLE' \
    '192.168.79.2 dev vz-lab lladdr 0a:00:00:00:79:02 STALE'; } > "$LNNV"
new_env
EXTRA="PATH=$LNP $LNX STUB_IP_ADDR=$LNAV STUB_IP_NEIGH=$LNNV" run_helper report
jqt "Incus (incusbr0), Multipass (mpqemubr0) and systemd-nspawn (ve-, vb-, vz-) containers and VMs: never gadgets (1.3.24)" "$(lastpost)" \
  '.gadgets.n == 5 and all(.gadgets.gs[]; .ip | test("^(10[.]149|10[.]83|192[.]168[.]7[789])[.]") | not)'
jqt "  (nor kept in lan.json)" "$STATE/lan.json" '[.n | keys[] | select(test("^(10[.]149|10[.]83|192[.]168[.]7[789])[.]"))] == []'

# Many neighbors: at most 64 go, the watched first, and at most 8 names asked a report.
new_env
LNNB=$ROOTTMP/ln-neigh-big.txt
for i in $(seq 100 179); do printf '192.168.1.%s dev eth0 lladdr 00:11:22:33:45:%02x STALE\n' "$i" "$((i - 100))"; done > "$LNNB"
EXTRA="PATH=$LNP $LNX STUB_IP_NEIGH=$LNNB" run_helper report
jqt "80 neighbors: 64 reported, n says 80" "$(lastpost)" '.gadgets.n == 80 and (.gadgets.gs | length) == 64'
check "  at most 8 names asked a report" test "$(wc -l < "$T/log/getent.argv" | tr -d ' ')" -le 8
GB=$(dg 00:11:22:33:45:4f)
watch "$GB"
EXTRA="PATH=$LNP $LNX STUB_IP_NEIGH=$LNNB" run_helper report
EXTRA="PATH=$LNP $LNX STUB_IP_NEIGH=$LNNB" run_helper report
jqt "  a watched one is first, whatever its place" "$(lastpost)" '.gadgets.gs[0].id == $b and .gadgets.gs[0].ip == "192.168.1.179" and (.gadgets.gs | length) == 64' --arg b "$GB"

# Every kind of helper: a plain helper's machine and a WireGuard server read their LAN too.
plain_env
EXTRA="PATH=$LNP $LNX" run_helper report
jqt "a plain helper's machine: its LAN's gadgets" "$(lastpost)" '.gadgets.n == 5'
if ! PATH="$JPATH" command -v ip >/dev/null 2>&1; then
  new_env
  EXTRA="PATH=$JPATH PINGALING_HELPER_LAN=on" run_helper report
  jqt "no ip command here: no gadgets part at all" "$(lastpost)" 'has("gadgets") | not'
fi

# The 64 KiB the watcher takes: the gadgets' part is room the devices leave.
new_env
big 300 1000000000 true true
LNNL=$ROOTTMP/ln-neigh-long.txt LNNML=$ROOTTMP/ln-names-long.txt
for i in $(seq 100 163); do printf '192.168.1.%s dev eth0 lladdr 00:11:22:33:46:%02x STALE\n' "$i" "$((i - 100))"; done > "$LNNL"
for i in $(seq 100 163); do printf '192.168.1.%s gadget-%s-%s.lan\n' "$i" "$i" "$(printf 'x%.0s' $(seq 1 50))"; done > "$LNNML"
watch "$(dg 00:11:22:33:46:3f)"
for r in 1 2 3 4 5 6 7 8 9; do
  LIST=$T/big-list.json STORE=$T/big-store.json EXTRA="PATH=$LNP $LNX STUB_IP_NEIGH=$LNNL STUB_LAN_NAMES=$LNNML STUB_TS_SELFKEY=nodekey:big1" run_helper report
done
P=$(lastpost)
check "the worst-case 256 devices and 64 long-named gadgets: at most 64 KiB, the devices whole" sh -c "test \$(wc -c < '$P') -le 65536 && jq -e '(.nodes | length) == 256' '$P' >/dev/null"
jqt "  the gadgets cut to fit (part), the watched one always in" "$P" '.gadgets.part == true and .gadgets.n == 64 and any(.gadgets.gs[]; .id == $w and .ip == "192.168.1.163" and has("up"))' \
  --arg w "$(dg 00:11:22:33:46:3f)"
new_env
big 20 0 false false
for r in 1 2 3 4 5 6 7 8; do
  LIST=$T/big-list.json STORE=$T/big-store.json EXTRA="PATH=$LNP $LNX STUB_IP_NEIGH=$LNNL STUB_LAN_NAMES=$LNNML STUB_TS_SELFKEY=nodekey:big1" run_helper report
done
jqt "20 devices and the same 64 gadgets: all of them go, named" "$(lastpost)" '(.gadgets | has("part") | not) and (.gadgets.gs | length) == 64 and all(.gadgets.gs[]; (.name | length) > 50)'

# ------------------------------------------------- soon (1.3.23)
section "Tonight at 3 AM (1.3.8): One-taps set for the next 3:00 AM on this server's clock, started then"
if [ -z "$OSSL" ]; then
  echo "  skip  no OpenSSL 3 on this machine (brew install openssl@3): the One-tap checks need it"
else
  ot_env
  EXTRA="PATH=$JPATH $OTX TZ=Asia/Kolkata" run_helper report
  jqt "report: it takes them (lt), and this server's offset in minutes (India: 330); nothing set" "$(lastpost)" '.onetap.lt == true and .onetap.tz == 330 and (.onetap | has("later") | not)'
  EXTRA="PATH=$JPATH $OTX TZ=Etc/GMT+6" run_helper report
  jqt "  (six hours behind UTC: -360)" "$(lastpost)" '.onetap.tz == -360'
  # Set: nothing starts; later.json keeps it; job.json says so (done at later, with when).
  NOW=$(date +%s)
  ASK_RUN=03:00 ask security 4
  L1=$ASK
  EXTRA="PATH=$JPATH $OTX TZ=Etc/GMT+6" run_helper report
  check "a security ask set for 3 AM: nothing started now" test "$(started)" = 0
  jqt "  job.json: done at its later step, with its 3 AM" "$STATE/job.json" '.id == $id and .kind == "security" and .state == "done" and .step == "later" and (.when | type) == "number" and (.detail | startswith("Set for 3:00 AM, homelab'"'"'s time."))' --arg id "$L1"
  WHEN=$(jq -r '.when' "$STATE/job.json")
  check "  its time: 3:00 AM on this server's clock (UTC-6: 09:00 UTC), 5 minutes to a day ahead" sh -c "test \$(( $WHEN % 86400 )) = 32400 && test $WHEN -ge $((NOW + 300)) && test $WHEN -le $((NOW + 86400 + 360))"
  jqt "  later.json: the one set" "$STATE/later.json" '. == [{id: $id, k: "security", to: "4", at: ($w | tonumber)}]' --arg id "$L1" --arg w "$WHEN"
  EXTRA="PATH=$JPATH $OTX TZ=Etc/GMT+6" run_helper report
  jqt "  the next report lists it, and carries the job's word with when" "$(lastpost)" '.onetap.later == [{id: $id, k: "security", to: "4", at: ($w | tonumber)}] and .job.id == $id and .job.step == "later" and .job.when == ($w | tonumber) and (.job | has("later") | not)' --arg id "$L1" --arg w "$WHEN"
  check "  (still nothing started: the same ask is taken once)" test "$(started)" = 0
  # What it never takes: another kind, another time, a run line that wasn't signed, or one signed and taken off.
  ASK_RUN=03:00 ask autoupdates -
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "run on a kind that doesn't take it (autoupdates): ignored, nothing written or started" sh -c "test \"\$(jq -r .id '$STATE/job.json')\" = '$L1' && test $(started) = 0"
  ASK_RUN=04:00 ask reboot -
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "  run=04:00: ignored" sh -c "test \"\$(jq -r .id '$STATE/job.json')\" = '$L1' && test $(started) = 0"
  ask reboot -
  jq '.job.run = "03:00"' "$T/resp.json" > "$T/resp.tmp" && mv "$T/resp.tmp" "$T/resp.json"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  a run the device didn't sign (added on the way): the signature fails, nothing set or started" "$STATE/job.json" '.id == $id and .state == "failed" and .detail == "The ask'"'"'s signature didn'"'"'t check out, so nothing was changed."' --arg id "$ASK"
  check "    (later.json as it was, nothing started)" sh -c "test \"\$(jq -c '[.[].id]' '$STATE/later.json')\" = '[\"$L1\"]' && test $(started) = 0"
  ASK_RUN=03:00 ask reboot -
  jq 'del(.job.run)' "$T/resp.json" > "$T/resp.tmp" && mv "$T/resp.tmp" "$T/resp.json"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  one signed for 3 AM with its run taken off (to run it now): the signature fails, nothing started" "$STATE/job.json" '.id == $id and .state == "failed" and (.detail | startswith("The ask'"'"'s signature"))' --arg id "$ASK"
  check "    (nothing started)" test "$(started)" = 0
  # One of a kind: a newer one takes its place. Four at most.
  ASK_RUN=03:00 ask security 4
  L2=$ASK
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "a second security ask for 3 AM: takes the first one's place" "$STATE/later.json" '[.[].id] == [$id]' --arg id "$L2"
  ASK_RUN=03:00 ask reboot -
  LR=$ASK
  EXTRA="PATH=$JPATH $OTX" run_helper report
  ASK_RUN=03:00 ask image photos
  EXTRA="PATH=$JPATH $OTX" run_helper report
  ASK_RUN=03:00 ask image website
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  security, the reboot and two containers' images: four" "$STATE/later.json" '[.[].k] == ["security", "reboot", "image", "image"]'
  ASK_RUN=03:00 ask docker 29.2.1
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  a fifth: refused in its words, the four kept" "$STATE/job.json" '.id == $id and .state == "failed" and .step == "later" and (.detail | startswith("4 One-taps are set for 3 AM on homelab already"))' --arg id "$ASK"
  check "    (four)" test "$(jq length "$STATE/later.json")" = 4
  # Cancel: a signed ask of its own.
  ask cancel "$L2"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "cancel: taken off, said in plain words" "$STATE/job.json" '.id == $id and .kind == "cancel" and .state == "done" and .detail == "Canceled. Security updates won'"'"'t run at 3 AM; nothing was changed."' --arg id "$ASK"
  jqt "  (later.json without it)" "$STATE/later.json" 'map(.id) | index($id) == null and length == 3' --arg id "$L2"
  ask cancel 0000000000000000
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  one not set: said, nothing changed" "$STATE/job.json" '.id == $id and .state == "failed" and (.detail | startswith("Nothing with that id is set for 3 AM on homelab now"))' --arg id "$ASK"
  ask cancel "not-an-id"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "  an odd id: ignored" sh -c "test \"\$(jq -r .detail '$STATE/job.json')\" != '' && test \"\$(jq -r .id '$STATE/job.json')\" != '$ASK'"

  # 3 AM: the first one due starts, once the watcher answered; checked again as an ask is.
  laterseed() { jq -n --arg id "$1" --arg k "$2" --arg to "$3" --argjson at "$4" '[{id: $id, k: $k, to: $to, at: $at}]' > "$STATE/later.json"; }
  plainans() { printf '{"ok":true,"stored":true,"latest":{"headscale":"0.29.6"},"helper":{"version":"%s","sha256":"x"}%s}' "$HV" "${1:-}" > "$T/resp.json"; }
  RJ=4a7e000000000001
  ot_env
  NOW=$(date +%s)
  laterseed "$RJ" reboot - $((NOW - 60))
  plainans
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "a reboot set for 3 AM, due: started apart from the report, as its own job" grep -q -- "--unit pingaling-helper-reboot-$RJ .* $T/bin/pingaling-helper reboot --job $RJ\$" "$T/log/systemd-run.argv"
  jqt "  job.json: running, taken (ok), with its 3 AM (later), so the watcher can take it up again" "$STATE/job.json" '.id == $id and .kind == "reboot" and .state == "running" and .ok == true and .later == ($at | tonumber)' --arg id "$RJ" --arg at "$((NOW - 60))"
  check "  (later.json empty)" test "$(jq length "$STATE/later.json")" = 0
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "  the next report carries its kind, to and later" "$(lastpost)" '.job.id == $id and .job.kind == "reboot" and .job.to == "-" and .job.later == ($at | tonumber)' --arg id "$RJ" --arg at "$((NOW - 60))"
  check "  (started once)" test "$(started)" = 1
  # Several set for the same 3 AM: the reboot last, whatever order they were set in.
  ot_env
  SJ=4a7e000000000004
  jq -n --arg r "$RJ" --arg s "$SJ" --argjson at "$((NOW - 60))" '[{id: $r, k: "reboot", to: "-", at: $at}, {id: $s, k: "security", to: "4", at: $at}]' > "$STATE/later.json"
  plainans
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "a reboot and security fixes set for the same 3 AM (the reboot set first): the fixes start first" grep -q -- "--unit pingaling-helper-security-$SJ .* $T/bin/pingaling-helper security-updates --job $SJ\$" "$T/log/systemd-run.argv"
  check "  (the reboot waits its turn, still set)" sh -c "test $(started) = 1 && test \"\$(jq -c '[.[].id]' '$STATE/later.json')\" = '[\"$RJ\"]'"
  ot_env
  laterseed "$RJ" reboot - $((NOW - 60))
  plainans ",\"drop\":[\"$RJ\"]"
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "the watcher's drop (an outage open as it came due): never started, taken off" sh -c "test $(started) = 0 && test \$(jq length '$STATE/later.json') = 0"
  ot_env
  laterseed "$RJ" reboot - $((NOW + 600))
  plainans
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "not due yet: kept, nothing started" sh -c "test $(started) = 0 && test \$(jq length '$STATE/later.json') = 1"
  ot_env
  laterseed "$RJ" reboot - $((NOW - 60))
  jq -n --argjson at "$NOW" '{id: "7777777777777777", to: "0.29.6", state: "running", step: "backup", at: $at}' > "$STATE/job.json"
  plainans
  EXTRA="PATH=$JPATH $OTX" run_helper report
  check "a job running now: it waits its turn" sh -c "test $(started) = 0 && test \$(jq length '$STATE/later.json') = 1"
  ot_env
  laterseed "$RJ" reboot - $((NOW - 4 * 3600))
  plainans
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "more than 3 hours late (the server was off): missed, said, nothing started" "$STATE/job.json" '.id == $id and .state == "failed" and .step == "later" and .later == ($at | tonumber) and (.detail | startswith("Not run: it couldn'"'"'t start within 3 hours of 3 AM"))' --arg id "$RJ" --arg at "$((NOW - 4 * 3600))"
  check "  (nothing started, taken off)" sh -c "test $(started) = 0 && test \$(jq length '$STATE/later.json') = 0"
  ot_env
  laterseed "$RJ" reboot - $((NOW - 60))
  jq -n --argjson now "$NOW" '{reboots: [$now - 50000, $now - 30000, $now - 10000]}' > "$STATE/acts.json"
  plainans
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "its limits, looked at then: 3 reboots today already, refused in their words" "$STATE/job.json" '.id == $id and .state == "failed" and .step == "start" and .later != null and (.detail | test("3 times"))' --arg id "$RJ"
  check "  (nothing started)" test "$(started)" = 0
  rm -f "$STATE/acts.json"
  ot_env
  touch "$SYSD/.dockerenv"
  laterseed "$RJ" reboot - $((NOW - 60))
  plainans
  EXTRA="PATH=$JPATH $OTX" run_helper report
  jqt "a system One-tap leaves alone (in a container): refused, nothing started" "$STATE/job.json" '.id == $id and .state == "failed" and .later != null' --arg id "$RJ"
  check "  (nothing started)" test "$(started)" = 0

  # At 3 AM the security fixes waiting then go in, however many (the evening's count was 3; 4 wait now).
  ot_env
  jq -n --argjson at "$(date +%s)" --argjson l "$((NOW - 60))" '{id: "4a7e000000000002", to: "3", state: "running", step: "start", at: $at, kind: "security", ok: true, later: $l}' > "$STATE/job.json"
  EXTRA="PATH=$JPATH $OTX STUB_APT_AFTER=$AFTER STUB_REBOOT_AFTER=$SYSD" run_helper security-updates --job 4a7e000000000002
  jqt "a security run set for 3 AM: installs the 4 waiting, not refused for the 3 seen" "$STATE/job.json" '.state == "done" and .later == ($l | tonumber) and (.detail | startswith("Installed 4 security fixes"))' --arg l "$((NOW - 60))"
  check "  (every word to the watcher carries later)" sh -c "for f in \$(ls '$T/log' | grep -E '^post\\.[0-9]+\\.json\$'); do jq -e 'select(.job) | .job.later != null' \"$T/log/\$f\" >/dev/null || exit 1; done"
  ot_env
  act_seed 4a7e000000000003 security 3
  EXTRA="PATH=$JPATH $OTX" run_helper security-updates --job 4a7e000000000003
  jqt "  (one asked now still says the count changed)" "$STATE/job.json" '.state == "failed" and (.detail | test("not the 3 you saw"))'
  # --print reads later.json, changes nothing.
  ot_env
  laterseed "$RJ" reboot - $((NOW + 600))
  cp "$STATE/later.json" "$T/later.before"
  EXTRA="PATH=$JPATH $OTX" run_helper --print
  check "--print lists the ones set and changes nothing" sh -c "jq -e '.onetap.later | length == 1' '$T/out' >/dev/null && cmp -s '$T/later.before' '$STATE/later.json'"
fi

# ---------------------------------------------------------------- calls (1.3.8)
section "calls-1 home relays (1.3.8): each device's changes counted a day, the ones that flip a lot sent"
# cstore <jq filter>: the fixture node store, changed by the filter, as $T/store.json.
cstore() { jq "$1" "$FIX/nodestore.json" > "$T/store.json"; }
# Every online device but this server (node 1) on region 999 (this server's own) or 870, with a STUN reading of both.
CBASE='with_entries(if .value.IsOnline == true then .value.Hostinfo = ((.value.Hostinfo // {}) | .NetInfo = ((.NetInfo // {}) + {PreferredDERP: 999, DERPLatency: {"999-v4": 0.021, "870-v4": 0.022}})) else . end)
  | .["1"].Hostinfo.NetInfo.DERPLatency = {"999-v4": 0.0004, "870-v4": 0.0021, "9-v4": 0.031}'
CCONF='derp:\n  server:\n    enabled: true\n    region_id: 999\n    stun_listen_addr: "0.0.0.0:3478"\n    ipv4: 203.0.113.10\n  urls:\n    - https://controlplane.tailscale.com/derpmap/default\n  auto_update_enabled: true\n  update_frequency: 3h\n'
new_env
printf "$CCONF" >> "$SYSD/etc/headscale/config.yaml"
NOW=$(date +%s)
cstore "$CBASE"
STORE=$T/store.json run_helper report
jqt "the first reading: each online device's home relay kept, no change yet" "$STATE/derp.json" '.d["2"] == 999 and .d["7"] == 999 and (.c == {}) and (.d | has("10") | not)'
jqt "  the relay settings read from headscale's config: its own region, the refresh every 3 hours, its ipv4" "$STATE/derp.json" '.cfg.own == 999 and .cfg.au == 180 and .cfg.v4 == "203.0.113.10"'
jqt "  sent: its own region and the refresh, no device flips" "$(lastpost)" '.health.derp.own == 999 and .health.derp.au == 180 and (.health.derp | has("flap") | not)'
jqt "  a public region 2 ms from this server (870): the same metro as its own relay" "$(lastpost)" '.health.derp.near == [{r: 870, ms: 2}]'
# Five changes already today for node 2, the last reading a minute ago on 12.
jq --argjson now "$NOW" '.at = ($now - 60) | .d["2"] = 870 | .c = {"2": [[($now - 7200), 999, 870], [($now - 6000), 870, 999], [($now - 5000), 999, 870], [($now - 4000), 870, 999], [($now - 3000), 999, 870]], "7": [[($now - 90000), 999, 870]]}' \
  "$STATE/derp.json" > "$T/d.json" && mv "$T/d.json" "$STATE/derp.json"
STORE=$T/store.json run_helper report
jqt "a sixth change in a day (870 back to 999): node 2 sent with its count and its two regions" "$(lastpost)" '.health.derp.flap == [{id: "2", n: 6, r: [870, 999]}]'
jqt "  a change over a day old dropped" "$STATE/derp.json" '(.c | has("7") | not) and (.c["2"] | length) == 6'
jq --argjson now "$NOW" '.at = ($now - 900) | .d["2"] = 870' "$STATE/derp.json" > "$T/d.json" && mv "$T/d.json" "$STATE/derp.json"
STORE=$T/store.json run_helper report
jqt "a change across a gap over 10 minutes (the helper stopped): not counted" "$STATE/derp.json" '(.c["2"] | length) == 6'
jq '.d["3"] = 870' "$STATE/derp.json" > "$T/d.json" && mv "$T/d.json" "$STATE/derp.json"
cstore "$CBASE"' | .["3"].IsOnline = false'
STORE=$T/store.json run_helper report
jqt "a device offline now: no change counted, its relay not kept" "$STATE/derp.json" '(.c | has("3") | not) and (.d | has("3") | not)'
cp "$STATE/derp.json" "$T/derp.before"
STORE=$T/store.json run_helper --print
check "--print changes nothing (derp.json as it was)" cmp -s "$STATE/derp.json" "$T/derp.before"
jqt "  and shows the same" "$T/out" '.health.derp.own == 999'

section "calls-2 the relay map's lint (1.3.8): no refresh, no own relay, no Tailscale here"
new_env
printf 'derp:\n  server:\n    enabled: false\n  urls: []\n  auto_update_enabled: true\n' >> "$SYSD/etc/headscale/config.yaml"
cstore "$CBASE"
STORE=$T/store.json run_helper report
jqt "no relay of its own and no public map: no derp part at all" "$(lastpost)" '.health | has("derp") | not'
new_env
printf 'derp:\n  server:\n    enabled: true\n  urls:\n    - https://controlplane.tailscale.com/derpmap/default\n  auto_update_enabled: false\n' >> "$SYSD/etc/headscale/config.yaml"
cstore "$CBASE"
STORE=$T/store.json run_helper report
jqt "the refresh off: no au; region_id unset: headscale's 999" "$(lastpost)" '.health.derp.own == 999 and (.health.derp | has("au") | not)'
new_env
printf 'derp:\n  server:\n    enabled: true\n    region_id: "abc"\n  urls:\n    - https://example.net/derp.json\n  auto_update_enabled: true\n  update_frequency: bogus\n' >> "$SYSD/etc/headscale/config.yaml"
cstore "$CBASE"
STORE=$T/store.json run_helper report
jqt "a region that isn't a number: no own; a frequency it can't read: au 0" "$(lastpost)" '(.health.derp | has("own") | not) and .health.derp.au == 0 and (.health.derp | has("near") | not)'
new_env
printf "$CCONF" >> "$SYSD/etc/headscale/config.yaml"
cstore "$CBASE"
EXTRA="STUB_TS_SELFKEY=" STORE=$T/store.json run_helper report
jqt "no Tailscale node of this server's own: no near, no adv" "$(lastpost)" '.health.derp.own == 999 and (.health.derp | has("near") | not) and (.health.derp | has("adv") | not)'

section "calls-3 the server's own relay (1.3.8): its advertised address and STUN from outside"
new_env
printf "$CCONF" >> "$SYSD/etc/headscale/config.yaml"
cstore "$CBASE"
STORE=$T/store.json run_helper report
jqt "derp.server.ipv4 is this server's own endpoint now: ok" "$(lastpost)" '.health.derp.adv == {v4: "ok"}'
jqt "  devices outside got STUN answers from it: ok" "$(lastpost)" '.health.derp.stun == "ok"'
cstore "$CBASE"' | .["1"].Endpoints = ["198.51.100.99:41641", "10.0.0.5:41641"]'
STORE=$T/store.json run_helper report
jqt "this server moved (its endpoint is another address now): old" "$(lastpost)" '.health.derp.adv == {v4: "old"}'
new_env
printf "$CCONF" | sed 's/    ipv4: 203.0.113.10/    ipv6: 2001:db8:aaaa:1::10/' >> "$SYSD/etc/headscale/config.yaml"
cstore "$CBASE"
STORE=$T/store.json run_helper report
jqt "derp.server.ipv6 in this server's own /64: ok" "$(lastpost)" '.health.derp.adv == {v6: "ok"}'
new_env
printf "$CCONF" >> "$SYSD/etc/headscale/config.yaml"
# No device has a reading of this server's region: STUN to it never answered from outside.
cstore "$CBASE"' | with_entries(if .key != "1" and .value.IsOnline == true then .value.Hostinfo.NetInfo.DERPLatency = {"870-v4": 0.022} else . end)'
STORE=$T/store.json run_helper report
jqt "none answered yet, looked under 6 hours: nothing said" "$(lastpost)" '.health.derp | has("stun") | not'
jq --argjson now "$NOW" '.st.since = ($now - 30000)' "$STATE/derp.json" > "$T/d.json" && mv "$T/d.json" "$STATE/derp.json"
STORE=$T/store.json run_helper report
jqt "6 hours of devices with STUN to other relays and none to it: no" "$(lastpost)" '.health.derp.stun == "no"'
cstore "$CBASE"' | with_entries(if .key != "1" and .value.IsOnline == true then .value.Hostinfo.NetInfo.DERPLatency = {} else . end)'
jq --argjson now "$NOW" '.st.cap = ($now - 30000)' "$STATE/derp.json" > "$T/d.json" && mv "$T/d.json" "$STATE/derp.json"
STORE=$T/store.json run_helper report
jqt "no device with STUN to any relay for 6 hours (UDP blocked where they are): nothing said" "$(lastpost)" '.health.derp | has("stun") | not'

section "calls-4 exit nodes that update themselves (1.3.8): Hostinfo.AllowsUpdate"
new_env
cstore '.["7"].Hostinfo.AllowsUpdate = true | .["2"].Hostinfo.AllowsUpdate = true'
STORE=$T/store.json run_helper report
jqt "an exit node whose own Tailscale updates itself: au" "$(lastpost)" '(.nodes[] | select(.id == "7") | .au) == true and (.nodes[] | select(.id == "12") | has("au") | not)'
jqt "  never a device that isn't an exit node" "$(lastpost)" '(.nodes[] | select(.id == "2") | has("au") | not)'

section "calls-5 certificate renewals (1.3.8): Caddy's failures, with the reason"
new_env
NOW=$(date +%s)
{
  printf '{"level":"info","ts":%s.1,"logger":"tls.obtain","msg":"certificate obtained successfully","identifier":"hs.example.net"}\n' $((NOW - 90 * 86400 + 600))
  printf '{"level":"error","ts":%s.2,"logger":"tls.renew","msg":"could not get certificate from issuer","identifier":"hs.example.net","issuer":"acme-v02.api.letsencrypt.org-directory","error":"HTTP 400 urn:ietf:params:acme:error:dns - DNS problem: NXDOMAIN looking up A for hs.example.net"}\n' $((NOW - 5 * 86400))
  printf '{"level":"error","ts":%s.3,"logger":"tls.renew","msg":"will retry","error":"[hs.example.net] Renew: [hs.example.net] solving challenges: hs.example.net: ... Timeout during connect (likely firewall problem) http://hs.example.net/.well-known/acme-challenge/abc","attempt":3}\n' $((NOW - 3600))
  printf '{"level":"error","ts":%s.4,"logger":"tls.obtain","msg":"could not get certificate from issuer","identifier":"wiki.example.net","error":"HTTP 429 urn:ietf:params:acme:error:rateLimited - too many certificates already issued"}\n' $((NOW - 7200))
  printf '{"level":"info","ts":%s.5,"logger":"tls.obtain","msg":"certificate obtained successfully","identifier":"wiki.example.net"}\n' $((NOW - 600))
  printf '{"level":"warn","ts":%s.6,"logger":"tls","msg":"stapling OCSP","error":"no OCSP stapling for [hs.example.net]: no OCSP server specified in certificate","identifiers":["hs.example.net"]}\n' $((NOW - 300))
  printf '{"level":"info","ts":%s.7,"logger":"http.log.access","msg":"handled request"}\n' $((NOW - 200))
  printf 'not json at all\n'
} > "$T/caddy.log"
EXTRA="STUB_JOURNAL_U=$T/caddy.log STUB_JOURNAL_UNIT=caddy" run_helper report
jqt "a name whose last word is a failure: sent with when it started, the last one and why (the challenge on port 80)" "$(lastpost)" \
  '.health.acme == [{h: "hs.example.net", since: ($now - 5 * 86400), at: ($now - 3600), why: "port80"}]' --argjson now "$NOW"
jqt "  a name renewed after its failure (wiki): fine, not sent; an OCSP warning isn't a renewal" "$STATE/acme.json" '.h["wiki.example.net"] == {s: ($now - 600)} and (.h | length) == 2' --argjson now "$NOW"
check "  Caddy's own journal asked, from a week back the first time" grep -q -- '-u caddy -q --no-pager -o cat --since @' "$T/log/journalctl.argv"
cp "$STATE/acme.json" "$T/acme.before"
printf '{"level":"info","ts":%s.1,"logger":"tls.renew","msg":"certificate renewed successfully","identifier":"hs.example.net"}\n' "$NOW" > "$T/caddy2.log"
EXTRA="STUB_JOURNAL_U=$T/caddy2.log STUB_JOURNAL_UNIT=caddy" run_helper report
check "within the hour: Caddy's log not read again" cmp -s "$STATE/acme.json" "$T/acme.before"
jq '.at -= 4000' "$STATE/acme.json" > "$T/a.json" && mv "$T/a.json" "$STATE/acme.json"
EXTRA="STUB_JOURNAL_U=$T/caddy2.log STUB_JOURNAL_UNIT=caddy" run_helper report
jqt "an hour on, renewed: nothing sent" "$(lastpost)" '.health | has("acme") | not'
jqt "  its success kept" "$STATE/acme.json" '.h["hs.example.net"] == {s: $now}' --argjson now "$NOW"
new_env
printf '{"level":"error","ts":%s.2,"logger":"tls.obtain","msg":"could not get certificate from issuer","identifier":"hs.example.net","error":"HTTP 429 urn:ietf:params:acme:error:rateLimited - too many failed authorizations recently"}\n' $((NOW - 60)) > "$T/caddy3.log"
EXTRA="STUB_DOCKER_VERSION=29.0.0 STUB_DOCKER_PS=web-proxy|caddy:2.10;wiki|ghcr.io/example/wiki:2 STUB_CTR_LOGS=$T/caddy3.log" run_helper report
jqt "Caddy in a container (no journal of its own): its log read, a rate limit" "$(lastpost)" '.health.acme[0].why == "rate" and .health.acme[0].h == "hs.example.net"'
check "  through docker logs, its last lines" grep -q 'logs --tail 5000 -- web-proxy' "$T/log/docker.argv"
new_env
run_helper report
jqt "no Caddy: nothing" "$(lastpost)" '.health | has("acme") | not'

section "soon (1.3.23): the watcher asks for the next report in a few seconds, while a One-tap ask waits"
# soon_env <more of the answer>: a systemd install (its unit; systemd-run on JPATH) and the watcher's answer.
soon_env() {
  new_env
  mkdir -p "$T/units"; : > "$T/units/pingaling-helper.service"
  printf '{"ok":true,"stored":true,"latest":{"headscale":"0.29.6"},"helper":{"version":"%s","sha256":"x"}%s}' "$HV" "$1" > "$T/resp.json"
}
soonrun() { printf -- '--quiet --collect --unit=pingaling-helper-soon --on-active=%s --timer-property=AccuracySec=1s --timer-property=RemainAfterElapse=no systemctl start --no-block pingaling-helper.service' "$1"; }
nosoon() { ! grep -q 'pingaling-helper-soon' "$T/log/systemd-run.argv" 2>/dev/null; }
soon_env ',"soon":5'
EXTRA="PATH=$JPATH" run_helper report
check "soon: 5: the next report in 5 s, on its one named timer" sh -c "test $RC = 0 && grep -qxF -- '$(soonrun 5)' '$T/log/systemd-run.argv'"
check "  (once)" test "$(grep -c 'pingaling-helper-soon' "$T/log/systemd-run.argv")" = 1
soon_env ',"soon":30'
EXTRA="PATH=$JPATH" run_helper report
check "  soon: 30 (the most): in 30 s" grep -qxF -- "$(soonrun 30)" "$T/log/systemd-run.argv"
soon_env ''
EXTRA="PATH=$JPATH" run_helper report
check "no soon in the answer: the next minute, as before" sh -c "test $RC = 0 && test \$(ls '$T/log'/post.*.json | wc -l) = 1" && check "  (no timer)" nosoon
for x in 2 31 0 -5 5.5 '"5"' '"soon"' true null '[5]'; do
  soon_env ",\"soon\":$x"
  EXTRA="PATH=$JPATH" run_helper report
  check "soon: $x (not a whole number from 3 to 30): passed over" sh -c "test $RC = 0" && check "  (no timer)" nosoon
done
soon_env ',"soon":5'
EXTRA="PATH=$JPATH STUB_SOON_ACTIVE=1" run_helper report
check "its timer still waiting: never a second one" nosoon
soon_env ',"soon":5'
jq -n --argjson at "$(date +%s)" '{id: "j-soon-1", to: "0.29.6", state: "running", step: "backup", at: $at}' > "$STATE/job.json"
EXTRA="PATH=$JPATH" run_helper report
check "a job running here: no soon timer" nosoon
jq -n --argjson at "$(( $(date +%s) - 7200 ))" '{id: "j-soon-1", to: "0.29.6", state: "running", step: "backup", at: $at}' > "$STATE/job.json"
EXTRA="PATH=$JPATH" run_helper report
check "  (one that said running 2 hours ago and no more: the timer as usual)" grep -qxF -- "$(soonrun 5)" "$T/log/systemd-run.argv"
soon_env ',"soon":5,"job":{"id":"j-soon-2","kind":"made-up"}'
EXTRA="PATH=$JPATH" run_helper report
check "an answer that carries a job: no soon timer (the job says how it goes)" nosoon
soon_env ',"soon":5'
EXTRA="PATH=$JPATH" run_helper report
rm -f "$T/units/pingaling-helper.service" "$T/log/systemd-run.argv"
EXTRA="PATH=$JPATH" run_helper report
check "without its systemd unit (cron runs it): nothing" nosoon

# ------------------------------------------------- the helper's own warnings (1.3.23; counted in the report, 1.3.25)
section "the helper's own warnings: the every-minute awk word gone (1.3.23), and counted in the report (1.3.25)"
# gawk reads a -v value as a string, so a backslash before a character with no escape (\.) gets its word on stderr,
# every minute on a real server (wk_ifs's private-address pattern). mawk and busybox awk don't say it; this stand-in
# does, as gawk would, then runs this machine's awk.
GAWKISH=$ROOTTMP/gawkish
mkdir -p "$GAWKISH"
cat > "$GAWKISH/awk" <<'EOF'
#!/bin/sh
p=''
for a in "$@"; do
  if [ "$p" = -v ] && printf '%s' "$a" | grep -q '\\[^\\nt"/abfrv0-7]'; then
    echo "awk: cmd. line:1: warning: escape sequence \`\\.' treated as plain \`.'" >&2
  fi
  p=$a
done
exec /usr/bin/awk "$@"
EOF
chmod 755 "$GAWKISH/awk"
check "the gawk stand-in says it for a -v value like 10\\. (and not for \\t)" sh -c "'$GAWKISH/awk' -v p='10\\.' 'BEGIN { }' 2>&1 | grep -q 'treated as plain' &&
  test -z \"\$('$GAWKISH/awk' -v p='a\\tb' 'BEGIN { }' 2>&1)\""
new_env
EXTRA="PATH=$GAWKISH:$LNP $LNX" run_helper report
P=$(lastpost)
check "a report reading this server's LAN under gawk: no escape-sequence word any more" sh -c "test -s '$P' && ! grep -q 'treated as plain' '$T/err'"
jqt "  the LAN read all the same (its private addresses matched without a backslash)" "$P" '.gadgets.n == 5'
jqt "  no warnings in the report" "$P" 'has("warnings") or (.health | has("warn")) | not'
check "  (and none kept: no warn.json)" test ! -e "$STATE/warn.json"
check "  the pattern has no backslash and no {n} (older mawk builds may read a brace as itself)" sh -c "grep -q '^WK_PRIV=' '$HELPER' && ! grep '^WK_PRIV=' '$HELPER' | grep -qE '[\\\\{]'"

NOISY=$ROOTTMP/noisy
mkdir -p "$NOISY"
cat > "$NOISY/awk" <<'EOF'
#!/bin/sh
echo "awk: /etc/made-up/relay.conf: odd value at 192.0.2.7 for relay.example.net" >&2
echo "pingaling-helper: a word of its own" >&2
exec /usr/bin/awk "$@"
EOF
chmod 755 "$NOISY/awk"
# newest: the last post by its number (several in one second tie under ls -t).
newest() { printf '%s/post.%s.json' "$T/log" "$(ls "$T/log" | sed -n 's/^post[.]\([0-9]*\)[.]json$/\1/p' | sort -n | tail -n 1)"; }
# 1.3.25: a command's warning while the report is made still goes to stderr (the journal) as it is, and the report's
# health.warn counts them (a day's worth, kept by the hour in warn.json): never their words.
new_env
EXTRA="PATH=$NOISY:$TPATH" run_helper report
P=$(newest)
N=$(grep -c '^awk: /etc/made-up/relay.conf: ' "$T/err")
check "warnings on stderr while the report is made (some there: $N)" test "${N:-0}" -ge 1
jqt "  the report counts them in health.warn: n, at, and no j outside systemd" "$P" \
  '(.health.warn | keys) == ["at", "n"] and .health.warn.n >= 1 and (.health.warn.at | type) == "number" and (has("warnings") | not)'
check "  (counted no more than were said, and not its own words)" sh -c "test \$(jq '.health.warn.n' '$P') -le $N"
check "  (none of their words, paths or addresses in the report)" sh -c "! grep -qE 'relay[.]conf|192[.]0[.]2[.]7|odd value|a word of its own' '$P'"
check "  every line still said on stderr, as it was (the journal)" grep -qxF "awk: /etc/made-up/relay.conf: odd value at 192.0.2.7 for relay.example.net" "$T/err"
check "  the helper's own words said as before, one for each" test "$(grep -c '^pingaling-helper: a word of its own$' "$T/err")" = "$N"
check "  (the report still went: one post)" test "$(posts)" = 1
WN=$(jq '.health.warn.n' "$P")
jqt "  kept by the hour in warn.json: this hour's count" "$STATE/warn.json" \
  "(.h | length) == 1 and .h[0][1] == $WN and .h[0][0] == ($(date +%s) / 3600 | floor) and (.at | type) == \"number\""
check "  (warn.json is root's alone, as the state folder is)" sh -c "test -z \"\$(find '$STATE/warn.json' -perm -004)\""
EXTRA="PATH=$NOISY:$TPATH INVOCATION_ID=0123456789abcdef0123456789abcdef" run_helper report
P=$(newest)
jqt "a second run under systemd: the day's count grows, and j says the journal has them" "$P" ".health.warn.n > $WN and .health.warn.j == true"
jqt "  (still one hour kept, its count the sum)" "$STATE/warn.json" "(.h | length) == 1 and .h[0][1] == $(jq '.health.warn.n' "$P")"
WN=$(jq '.health.warn.n' "$P")
jq -c . "$STATE/warn.json" > "$ROOTTMP/warn.before"
EXTRA="INVOCATION_ID=0123456789abcdef0123456789abcdef" run_helper report
P=$(newest)
jqt "a quiet run in the same day: the day's count still sent, its time the newest warning's" "$P" \
  ".health.warn.n == $WN and .health.warn.at == $(jq '.at' "$ROOTTMP/warn.before")"
check "  (warn.json not written again: it didn't change)" sh -c "test \"\$(jq -c . '$STATE/warn.json')\" = \"\$(cat '$ROOTTMP/warn.before')\""
H=$(( $(date +%s) / 3600 ))
printf '{"h":[[%d,4],[%d,2]],"at":%d}\n' $((H - 24)) $((H - 30)) $((H * 3600 - 86400)) > "$STATE/warn.json"
run_helper report
P=$(newest)
jqt "a day after the last one: none in the report" "$P" '.health | has("warn") | not'
check "  and warn.json gone" test ! -e "$STATE/warn.json"
printf 'not json' > "$STATE/warn.json"
EXTRA="PATH=$NOISY:$TPATH" run_helper report
P=$(newest)
jqt "warn.json that isn't JSON any more: started over, this run's count sent" "$P" ".health.warn.n >= 1"
jqt "  (and written whole again)" "$STATE/warn.json" '(.h | length) == 1'
printf '{"h":[[%d,999998]],"at":%d}\n' "$H" "$(date +%s)" > "$STATE/warn.json"
EXTRA="PATH=$NOISY:$TPATH" run_helper report
jqt "  a count kept within the watcher's bounds (999999 at most)" "$(newest)" '.health.warn.n == 999999'
new_env
run_helper report
jqt "a run with no warning, and none earlier: no health.warn, and no warn.json" "$(newest)" '.health | has("warn") | not'
check "  (no warn.json)" test ! -e "$STATE/warn.json"
check "  (and the run's stderr still empty: nothing held back)" test ! -s "$T/err"
EXTRA="PATH=$NOISY:$TPATH" run_helper --print
check "--print: no warning count kept (only a report run counts)" sh -c "test $RC = 0 && test ! -e '$STATE/warn.json'"
check "the stderr copy's file lives in the run's own folder (W), never a fixed path" sh -c "grep -q '2>\"\\\$W/warn.log\"' '$HELPER'"

section "exits- (1.3.8): an exit node on this server, its way out read through its own network, never a third party"
new_env
NOW=$(date +%s)
XK=nodekey:a777777777777777777777777777777777777777777777777777777777777777
printf 'wg0\tPRIVKEYPRIVKEYPRIVKEYPRIVKEYPRIVKEYPRIVKEY=\tPUBKEYPUBKEYPUBKEYPUBKEYPUBKEYPUBKEYPUBKEY=\t51820\toff\nwg0\tPEERPEERPEERPEERPEERPEERPEERPEERPEERPEERPEE=\t(none)\t198.51.100.40:51820\t0.0.0.0/0\t@-30@\t4096\t8192\t25\n' > "$T/exw-wg.tsv"
sed 's/@-30@/@-400@/' "$T/exw-wg.tsv" > "$T/exw-wg-stale.tsv"
printf '{"h":"0123456789abcdef","org":"Fiber ISP","asn":64500,"city":"Quillport","rc":"QP","cc":"US","lat":40.1,"lon":-75.2,"t":"home","ip":"198.51.100.77","x":"made up"}' > "$T/wayout.json"
printf '{"h":"fedcba9876543210","org":"Metro ISP","asn":64501,"city":"Tidemoor","rc":"TM","cc":"US","t":"home"}' > "$T/wayout2.json"
EXW="STUB_DOCKER_PS=ts-office|tailscale/tailscale:latest;photos|immich-app/immich-server STUB_CTR_TSKEY=ts-office=$XK; STUB_WG=$T/exw-wg.tsv STUB_WAYOUT=$T/wayout.json STUB_NS_NODNS=1 PINGALING_HELPER_GETENT=$STUBS/dns/getent"
seed_last '{at: $now, code: 200, okAt: $now}'
EXTRA="$EXW" run_helper report
P=$(lastpost)
jqt "an approved exit in a tailscale container here: its way out in health.ex, by its node id" "$P" \
  '.health.ex == {"7": {o: true, h: "0123456789abcdef", k: 1, org: "Fiber ISP", asn: 64500, city: "Quillport", rc: "QP", cc: "US",
    lat: 40.1, lon: -75.2, t: "home", at: .health.ex["7"].at}} and (.health.ex["7"].at | type) == "number"'
check "  asked of this helper's own watcher, for that node, from inside the container's network" sh -c "
  grep -qx '$WATCHER/helper/wayout?x=7' '$T/log/wayout.urls' && grep -q '^-t 4242 -n curl ' '$T/log/nsenter.argv'"
check "  the token on stdin, never on the command line" sh -c "! grep -q '$TOKEN' '$T/log/curl.argv' && ! grep -q '$TOKEN' '$T/log/nsenter.argv'"
check "  its own Tailscale asked for its node key, the other container left alone" sh -c "
  grep -q '^exec ts-office tailscale ' '$T/log/docker.argv' && ! grep -q '^exec photos' '$T/log/docker.argv'"
check "  its tunnel's handshake read inside its network" grep -qx -- '-t 4242 -n wg show all dump' "$T/log/nsenter.argv"
check "  no address and no stray field kept or sent" sh -c "! grep -q '198.51.100.77' '$P' && ! grep -q '198.51.100.77' '$STATE/exits.json' && ! grep -q 'made up' '$STATE/exits.json'"
check "  never a third-party address echo" sh -c "! grep -Eqi 'ipify|ifconfig|icanhazip|ipinfo|checkip' '$T/log/curl.argv'"
N=$(wc -l < "$T/log/wayout.urls" | tr -d ' ')
printf '{"on":true}' > "$STATE/docker.json"
EXTRA="$EXW" run_helper report
jqt "  its container's name (c) only with container health on (1.3's opt-in)" "$(lastpost)" '.health.ex["7"].c == "ts-office"'
check "the next minute: not asked again (every 5 minutes at most)" test "$(wc -l < "$T/log/wayout.urls" | tr -d ' ')" = "$N"
jqt "  the last look still in the report" "$(lastpost)" '.health.ex["7"].h == "0123456789abcdef"'
D0=$(grep -c '^exec ts-office tailscale ' "$T/log/docker.argv")
jq --argjson now "$NOW" '.at = $now - 301 | .x["7"].r = $now - 100' "$STATE/exits.json" > "$T/x.json" && mv "$T/x.json" "$STATE/exits.json"
EXTRA="$EXW" run_helper report
check "5 minutes on, handshake fresh, read 100 s ago: looked, not read again" test "$(wc -l < "$T/log/wayout.urls" | tr -d ' ')" = "$N"
check "  its node key kept for the hour (no new tailscale status)" test "$(grep -c '^exec ts-office tailscale ' "$T/log/docker.argv")" = "$D0"
jq --argjson now "$NOW" '.at = $now - 301 | .x["7"].r = $now - 901' "$STATE/exits.json" > "$T/x.json" && mv "$T/x.json" "$STATE/exits.json"
EXTRA="$EXW" run_helper report
jqt "15 minutes on: read again; the same way out twice is settled (k 2)" "$(lastpost)" '.health.ex["7"].k == 2'
jqt "  (kept as the settled one)" "$STATE/exits.json" '.x["7"].hc == "0123456789abcdef"'
jq --argjson now "$NOW" '.at = $now - 301 | .x["7"].r = $now - 100' "$STATE/exits.json" > "$T/x.json" && mv "$T/x.json" "$STATE/exits.json"
N=$(wc -l < "$T/log/wayout.urls" | tr -d ' ')
EXTRA="$EXW STUB_WG=$T/exw-wg-stale.tsv" run_helper report
check "a handshake over 3 minutes old: read at the next look, not 15 minutes on" test "$(wc -l < "$T/log/wayout.urls" | tr -d ' ')" = "$((N + 1))"

# The way out changes: new once, then settled, and the change goes in the timeline by the exit's name.
for i in 1 2; do
  jq --argjson now "$NOW" '.at = $now - 301 | .x["7"].r = $now - 901' "$STATE/exits.json" > "$T/x.json" && mv "$T/x.json" "$STATE/exits.json"
  EXTRA="$EXW STUB_WAYOUT=$T/wayout2.json" run_helper report
  [ "$i" = 2 ] || jqt "a new way out: k 1 at first" "$(lastpost)" '.health.ex["7"] | .k == 1 and .h == "fedcba9876543210" and .city == "Tidemoor"'
done
jqt "  then settled, and in the timeline: wayout, exit-box" "$STATE/tl.json" 'any(.ev[]; .[1] == "wayout" and .[2] == "exit-box")'

# No answer through the tunnel: once is nothing, twice in a row is no internet behind it, since the first.
jq --argjson now "$NOW" '.at = $now - 301 | .x["7"].r = $now - 901' "$STATE/exits.json" > "$T/x.json" && mv "$T/x.json" "$STATE/exits.json"
EXTRA="$EXW STUB_WAYOUT_CODE=000 STUB_WG=$T/exw-wg-stale.tsv" run_helper report
jqt "one read with no answer: still online (o true), one failure counted" "$(lastpost)" '.health.ex["7"].o == true'
F1=$(jq '.x["7"].f' "$STATE/exits.json")
jqt "  (its time kept)" "$STATE/exits.json" '.x["7"].n == 1 and (.x["7"].f | type) == "number"'
jq --argjson now "$NOW" '.at = $now - 301 | .x["7"].r = $now - 60' "$STATE/exits.json" > "$T/x.json" && mv "$T/x.json" "$STATE/exits.json"
EXTRA="$EXW STUB_WAYOUT_CODE=000 STUB_WG=$T/exw-wg-stale.tsv" run_helper report
jqt "a second in a row (read again at once after a failure): no internet behind it, since the first; its handshake's age; the last way out" "$(lastpost)" \
  '.health.ex["7"] | .o == false and .since == $f1 and .hs >= 400 and .h == "fedcba9876543210" and (has("at") | not)' --argjson f1 "$F1"
jq --argjson now "$NOW" '.at = $now - 301' "$STATE/exits.json" > "$T/x.json" && mv "$T/x.json" "$STATE/exits.json"
EXTRA="$EXW STUB_WAYOUT=$T/wayout2.json" run_helper report
jqt "an answer again: online, the failures gone" "$(lastpost)" '.health.ex["7"] | .o == true and (has("since") | not) and (has("hs") | not)'

# This server's own reports not reaching the watcher: a failed read says nothing about the exit, so none is made.
jq --argjson now "$NOW" '.at = $now - 301 | .x["7"].r = $now - 901' "$STATE/exits.json" > "$T/x.json" && mv "$T/x.json" "$STATE/exits.json"
seed_last '{at: $now, code: 500, okAt: ($now - 3600)}'
N=$(wc -l < "$T/log/wayout.urls" | tr -d ' ')
EXTRA="$EXW STUB_WAYOUT_CODE=000" run_helper report
check "the watcher not reached for an hour: no read through the exit, no failure counted" sh -c "
  test \"\$(wc -l < '$T/log/wayout.urls' | tr -d ' ')\" = '$N' && test \"\$(jq '.x[\"7\"].n // 0' '$STATE/exits.json')\" = 0"
# A look that can't run any more (no docker or podman command here now): the last look's word only while it's under 30
# minutes old, so an old "no internet" never keeps a60 open or Restart offered.
jq --argjson now "$(date +%s)" '.at = $now - 1700 | .x["7"].o = false | .x["7"].since = $now - 3000' "$STATE/exits.json" > "$T/x.json" && mv "$T/x.json" "$STATE/exits.json"
seed_last '{at: $now, code: 200, okAt: $now}'
EXTRA="$EXW PINGALING_HELPER_CLIS=none" run_helper report
jqt "no look possible (no docker): the last look's word while it's under 30 minutes old" "$(lastpost)" '.health.ex["7"].o == false'
jq --argjson now "$(date +%s)" '.at = $now - 1900' "$STATE/exits.json" > "$T/x.json" && mv "$T/x.json" "$STATE/exits.json"
EXTRA="$EXW PINGALING_HELPER_CLIS=none" run_helper report
jqt "  over 30 minutes old: no ex at all" "$(lastpost)" '.health | has("ex") | not'

new_env
seed_last '{at: $now, code: 200, okAt: $now}'
EXTRA="STUB_DOCKER_PS=ts-lan|tailscale/tailscale:stable STUB_CTR_TSKEY=ts-lan=nodekey:a111111111111111111111111111111111111111111111111111111111111111; STUB_WAYOUT=$T/wayout.json" run_helper report
jqt "a tailscale container that isn't an approved exit node: no ex" "$(lastpost)" '.health | has("ex") | not'
check "  (and nothing asked through it)" test ! -e "$T/log/wayout.urls"
new_env
seed_last '{at: $now, code: 200, okAt: $now}'
EXTRA="STUB_DOCKER_PS=ts-office|tailscale/tailscale:latest STUB_CTR_TSKEY=ts-office=$XK; STUB_WAYOUT=$T/wayout.json" run_helper --print
check "--print: shows the last look, asks nothing of the container or the watcher" sh -c "test $RC = 0 &&
  test ! -e '$T/log/wayout.urls' && ! grep -q 'tailscale' '$T/log/docker.argv' 2>/dev/null && test ! -e '$STATE/exits.json'"
new_env 0.0.0.0:9090 wireguard
seed_last '{at: $now, code: 200, okAt: $now}'
EXTRA="STUB_DOCKER_PS=ts-office|tailscale/tailscale:latest STUB_CTR_TSKEY=ts-office=$XK; STUB_WG=$FIX/wg-dump.tsv STUB_WAYOUT=$T/wayout.json" run_helper report
check "a WireGuard server: no exit look (no headscale exits there)" sh -c "test ! -e '$T/log/wayout.urls' && ! jq -e '.health.ex' '$(lastpost)' >/dev/null"

section "exits- (1.3.8): this server's CPU now, and the busy note"
new_env
seedcpu '{at: ($now - 60), t: 100000, i: 90000}'
cpuline 110000 99000
run_helper report
jqt "the CPU's share this report, as ld.p (a quiet 10%)" "$(lastpost)" '.health.ld == {p: 10}'
check "  (no busy run kept)" test ! -e "$STATE/ld.json"
seedcpu '{at: ($now - 60), t: 100000, i: 90000}'
cpuline 110000 91000
run_helper report
jqt "busy (90%): ld.p, no note yet" "$(lastpost)" '.health.ld == {p: 90}'
jqt "  the busy run's start kept" "$STATE/ld.json" '.r >= $now - 5' --argjson now "$NOW"
jq -n --argjson now "$(date +%s)" '{r: ($now - 1000)}' > "$STATE/ld.json"
seedcpu '{at: ($now - 60), t: 100000, i: 90000}'
cpuline 110000 91000
run_helper report
jqt "busy 15 minutes and more: the note's start (ld.b)" "$(lastpost)" '.health.ld.p == 90 and .health.ld.b == ($now - 1000)' --argjson now "$(jq '.r + 1000' "$STATE/ld.json")"
seedcpu '{at: ($now - 60), t: 100000, i: 90000}'
cpuline 110000 98000
run_helper report
jqt "quiet again: no note, the run gone" "$(lastpost)" '.health.ld == {p: 20}'
check "  (ld.json gone)" test ! -e "$STATE/ld.json"

section "exits- (1.3.8): another nightly backup this server runs"
new_env
mkdir -p "$SYSD/etc/systemd/system" "$SYSD/etc/cron.d"
printf '[Timer]\nOnCalendar=daily\nUnit=restic-backup.service\n' > "$SYSD/etc/systemd/system/restic-nightly-backup.timer"
printf '[Timer]\nOnCalendar=daily\n' > "$SYSD/etc/systemd/system/pingaling-helper-backup.timer"
printf '# m h dom mon dow user command\n0 2 * * * root /usr/local/bin/db-backup.sh --all\n#0 3 * * * root /usr/local/bin/old-backup.sh\n' > "$SYSD/etc/cron.d/nightly-dump"
printf '0 4 * * * root /usr/local/bin/pingaling-helper backup\n' > "$SYSD/etc/cron.d/pingaling-backup"
printf '30 1 * * * root /usr/local/bin/nightly-backup.sh --to=/mnt/backups/family-photos >> /var/log/backup.log 2>&1\n' > "$SYSD/etc/cron.d/photos"
CT=$(( $(date +%s) - 7200 ))
printf 'cron|%s.000000 homelab CRON[4242]: (root) CMD (/usr/local/bin/db-backup.sh --all)\n' "$CT" > "$T/tlj.txt"
EXTRA="STUB_EXIT_MONO=restic-backup.service=3600000000 STUB_TL_JOURNAL=$T/tlj.txt" run_helper report
jqt "a backup timer and a backup cron job: named, their last runs, how the timer's went; never this helper's own" "$(lastpost)" \
  '.health.ob == [{n: "db-backup.sh", w: "cron", at: $ct}, {n: "restic-nightly-backup", w: "timer", at: ($boot + 3600), ok: true}, {n: "nightly-backup.sh", w: "cron"}]' --argjson ct "$CT" --argjson boot "$BOOT"
check "  a cron job's name: its script's own name only, never an option's path, a folder above it or its log file" sh -c "! grep -q -e family-photos -e backup.log '$(lastpost)'"
check "  (its service's Result asked)" grep -qx 'show -p Result --value -- restic-backup.service' "$T/log/systemctl.argv"
S0=$(wc -l < "$T/log/systemctl.argv" | tr -d ' ')
EXTRA="STUB_EXIT_MONO=restic-backup.service=3600000000 STUB_RS_RESULT=exit-code" run_helper report
check "read hourly: not asked again the next minute" sh -c "! tail -n +$((S0 + 1)) '$T/log/systemctl.argv' | grep -q ExecMainExit"
jq '.at -= 3600' "$STATE/ob.json" > "$T/x.json" && mv "$T/x.json" "$STATE/ob.json"
EXTRA="STUB_EXIT_MONO=restic-backup.service=3600000000 STUB_RS_RESULT=exit-code" run_helper report
jqt "an hour on: read again; a failed run says ok false" "$(lastpost)" 'any(.health.ob[]; .n == "restic-nightly-backup" and .ok == false)'
new_env
run_helper report
jqt "no other backup: no ob" "$(lastpost)" '.health | has("ob") | not'

section "exits- (1.3.8): what changed on this server, one timeline"
new_env
run_helper report
jqt "the first list is learned quietly: no timeline yet" "$(lastpost)" '.health | has("tl") | not'
jqt "  (the devices kept by id: name, exit)" "$STATE/tl.json" '.nd["7"] == ["exit-box", true] and .nd["2"] == ["alice-phone", false]'
jq '[.[] | select(.id != 20) | if .id == 2 then .given_name = "pocket-phone" elif .id == 7 then .approved_routes = ["192.168.1.0/24"] elif .id == 15 then .approved_routes = ["0.0.0.0/0", "::/0"] else . end]
  + [{id: 40, name: "new-tablet", given_name: "new-tablet", online: true, approved_routes: [], available_routes: []}]' "$FIX/list.json" > "$T/list2.json"
LIST=$T/list2.json run_helper report
jqt "a device joined, one left, one renamed, one no longer an exit, one approved as one: in tl.json" "$STATE/tl.json" '
  [.ev[] | .[1:]] | (. | length) == 5 and any(.[]; . == ["join", "new-tablet"]) and any(.[]; . == ["leave", "lan-only"])
  and any(.[]; . == ["rename", "pocket-phone", "alice-phone"]) and any(.[]; . == ["exit-off", "exit-box"]) and any(.[]; . == ["exit-ok", "v6-only"])'
LIST=$T/list2.json run_helper report
jqt "  and in the next report's health.tl, oldest first" "$(lastpost)" '(.health.tl | length) == 5 and (.health.tl | map(.[0]) | . == sort)'
LIST=$T/list2.json run_helper report
jqt "  the same list again: nothing new" "$(lastpost)" '(.health.tl | length) == 5'
EMPTY=$T/empty.json; printf '[]' > "$EMPTY"
LIST=$EMPTY run_helper report
jqt "an empty list changes nothing (no 9 leaves)" "$STATE/tl.json" '[.ev[] | select(.[1] == "leave")] | length == 1'

new_env
printf '{"on":true}' > "$STATE/docker.json"
run_helper report
T0=$(( $(date +%s) - 3000 ))
{
  printf 'headscale|%s.100000 homelab systemd[1]: Stopping headscale.service - headscale...\n' "$T0"
  printf 'headscale|%s.200000 homelab systemd[1]: Stopped headscale.service - headscale.\n' "$T0"
  printf 'headscale|%s.300000 homelab systemd[1]: Started headscale.service - headscale.\n' "$((T0 + 20))"
  printf 'caddy|%s.000000 homelab systemd[1]: Reloaded caddy.service - Caddy.\n' "$((T0 + 600))"
  printf 'tailscaled|%s.000000 homelab systemd[1]: Stopped tailscaled.service - Tailscale node agent.\n' "$((T0 + 900))"
  printf 'hs|%s.000000 homelab headscale[77]: INF Fetching DERPMap updates\n' "$((T0 + 1200))"
  printf 'hs|%s.000000 homelab headscale[77]: INF Fetching DERPMap updates\n' "$((T0 + 1260))"
} > "$T/tlj.txt"
printf '%s die photos\n%s start photos\n%s die backups-db\n' "$((T0 + 100))" "$((T0 + 105))" "$((T0 + 1500))" > "$T/dke.txt"
jq '.at -= 3600' "$STATE/tl.json" > "$T/x.json" && mv "$T/x.json" "$STATE/tl.json"
SINCE=$(jq '.at' "$STATE/tl.json")
printf '{"on":true,"rc":{}}' > "$STATE/docker.json"
EXTRA="STUB_TL_JOURNAL=$T/tlj.txt STUB_DOCKER_EVENTS=$T/dke.txt" run_helper report
jqt "systemd's and Docker's own lines: a stop and a start within 2 minutes are one restart" "$(lastpost)" \
  '.health.tl == [[$t0, "svc", "headscale", "restarted"], [($t0 + 100), "ctr", "photos", "restarted"], [($t0 + 600), "svc", "caddy", "reloaded"],
    [($t0 + 900), "svc", "tailscaled", "stopped"], [($t0 + 1200), "derp"], [($t0 + 1500), "ctr", "backups-db", "stopped"]]' --argjson t0 "$T0"
check "  journald asked from where the last read stopped" grep -q -- "--since @$SINCE " "$T/log/journalctl.argv"
check "  Docker's events asked for containers only, with container health on" grep -q "^events --since $SINCE " "$T/log/docker.argv"
# (Its own journald reads: not the SSH sign-ins', which name ssh.service too.)
tlj() { grep 'UNIT=' "$T/log/journalctl.argv" | grep -vc '_COMM=sshd'; }
J0=$(tlj)
printf '{"on":true,"rc":{}}' > "$STATE/docker.json"
EXTRA="STUB_TL_JOURNAL=$T/tlj.txt STUB_DOCKER_EVENTS=$T/dke.txt" run_helper report
check "  every 15 minutes, not every minute" test "$(tlj)" = "$J0"
jqt "  (the same events, not twice)" "$(lastpost)" '(.health.tl | length) == 6'

new_env
RB=$(( $(date +%s) - 600 ))
printf 'cpu  1 2 3 4\nbtime %s\nprocesses 99\n' "$RB" > "$SYSD/proc/stat"
run_helper report
jqt "a run with no container health: no Docker events asked" "$(lastpost)" '.health | has("tl") | not'
check "  (none)" sh -c "! grep -q '^events' '$T/log/docker.argv' 2>/dev/null"
jq '.v = "1.3.24" | .b = 1000' "$STATE/tl.json" > "$T/x.json" && mv "$T/x.json" "$STATE/tl.json"
jq -n --argjson now "$(date +%s)" '{id: "job-1", to: "", state: "done", step: "done", at: ($now - 30), kind: "restart-caddy"}' > "$STATE/job.json"
run_helper report
run_helper report
jqt "this helper updated, this server started, a One-tap done here: in the timeline" "$(lastpost)" '
  (.health.tl | map(.[1:])) as $e | any($e[]; . == ["helper", "1.3.25"]) and any($e[]; . == ["job", "restart-caddy", "done"])
  and any(.health.tl[]; .[1] == "boot" and .[0] == $boot)' --argjson boot "$RB"
now=$(date +%s)
jq --argjson now "$now" '.ev = ([range(0; 45) | [($now - 3000 + .), "derp"]] + [[($now - 200000), "boot"]])' "$STATE/tl.json" > "$T/x.json" && mv "$T/x.json" "$STATE/tl.json"
jq -n --argjson now "$now" '{id: "job-2", to: "", state: "failed", step: "x", at: ($now - 10), kind: "reboot"}' > "$STATE/job.json"
run_helper report
run_helper report
jqt "two days and 40 events at most: the oldest dropped" "$(lastpost)" '(.health.tl | length) == 40 and (all(.health.tl[]; .[1] != "boot")) and .health.tl[-1][1:] == ["job", "reboot", "failed"]'

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" = 0 ]
