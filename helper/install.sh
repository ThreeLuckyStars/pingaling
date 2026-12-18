#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
# pingaling ⚡ by ThreeLuckyStars.com
#
# Installs the Pingaling helper on the server headscale runs on, or updates
# it: a new command from pingaling (Settings > headscale) installs over the old
# helper. Your watcher serves this script with its own address and a
# one-time code filled in:
#   curl -fsSL <your watcher>/helper/<code> | sudo sh
#
# What it does:
#  1. checks it runs as root on Linux with curl;
#  2. enrolls with the watcher at once (the code and this server's hostname,
#     sent on stdin, never on a command line); that uses the code up, so any
#     later failure asks for a new command;
#  3. installs jq and bash if they're missing, and sqlite3 for the nightly
#     backup (the rest works without it);
#  4. finds headscale (its systemd unit, or its Docker container) and reads
#     metrics_listen_addr and listen_addr from its config;
#  5. checks headscale's node store answers on that debug listener;
#  6. fetches the helper script with the token from step 2 and checks its
#     SHA-256 against the one the watcher announced, and its signature
#     by pingaling's release key where this server has OpenSSL 3.0 or later
#     and the watcher has one (else it says so: the helper is then trusted as
#     the watcher served it, trust on first install); only then writes
#       /usr/local/bin/pingaling-helper
#       /etc/pingaling-helper/config and /etc/pingaling-helper/token
#       /var/lib/pingaling-helper/
#       pingaling-helper.service and .timer (or /etc/cron.d/pingaling-helper)
#       pingaling-helper-backup.service and .timer, the nightly backup
#       (or /etc/cron.d/pingaling-helper-backup)
#     and sends the first report.
#  7. (1.3, Smart One-tap) with `--trust p256:<key> --name <device>` after
#     the script (the app adds them: `| sudo sh -s -- --trust ...`), lets that
#     iPhone, iPad or Mac ask for Update Tailscale, Security updates and Reboot:
#     its public key goes in /etc/pingaling-helper/trusted (root's, 0600, five
#     at most). The key comes in this command's own text, never from the
#     watcher. Without it, nothing is trusted, and a key trusted before stays.
#     The helper's own id (/etc/pingaling-helper/id) is made here once.
# It talks to nothing but your watcher, and to your package manager if jq,
# bash or sqlite3 has to be installed. Remove it all with:
# sudo pingaling-helper uninstall (the backups stay).
#
# On a plain WireGuard server (helper 1.2.0; the watcher fills in which kind
# of network it watches) steps 4 and 5 find WireGuard instead: the wg command
# with an interface up on this server, or a running container whose image is
# named for WireGuard (wg-easy and the like) that has one. No sqlite3 and no
# nightly backup there: those are headscale's.
#
# On a Tailscale or NetBird network (helper 1.3.12, the watcher fills in
# `plain`) it goes on any always-on Linux machine of yours on that network (an
# exit node, a NAS, a Pi): steps 4 and 5 find nothing, since nothing of
# headscale's or WireGuard's is read there. The enroll also sends the machine's
# tailnet address (`tailscale ip -4`, else `netbird status`), so the watcher
# names it as your device list does. No sqlite3, no nightly backup, unless
# (helper 1.3.13) NetBird's own server runs there (a container of its
# management image, netbirdio/netbird-server or netbirdio/management, or a
# systemd service of it): then sqlite3 and the nightly backup of NetBird's
# store and config, as headscale's server gets.
set -u

WATCHER='@@WATCHER@@'
CODE='@@CODE@@'
# The network this watcher watches: headscale, wireguard (a plain WireGuard server), or plain (1.3.12: a Tailscale or
# NetBird network, where the helper watches the machine it runs on).
NET='@@KIND@@'
case "$NET" in wireguard | plain) ;; *) NET=headscale ;; esac

# Tests only: a folder that stands in for / (unset in real use).
R=${PINGALING_HELPER_ROOT:-}

TMP=''
STORE_OK=0
KIND='' CONTAINER='' METRICS='' LISTEN='' HSCONF=''
TOKEN='' EPSALT='' SHA='' NETNAME='' VERSION='' HOST='' TSIP=''
PG=0 SQLITE_MISSING=0 NB=0 NB_COMPOSE=0
TRUST='' TRUST_NAME=''
SIG_SAID=''

# pingaling's release keys: the public halves, each the 32 raw bytes in base64, space-separated.
# The same list as the helper's RELEASE_KEYS and watcher/release-config.json's keys; the watcher's build refuses an
# installer whose list differs.
RELEASE_KEYS="LPN+M3jT6+xglSrhuGx1IamfUcrup5XYIDzDy4nKil0="

NAV='Settings › headscale'
ON='the server headscale runs on'
if [ "$NET" = wireguard ]; then NAV='Settings › WireGuard'; ON='your WireGuard server'; fi
if [ "$NET" = plain ]; then NAV='Upkeep'; ON='an always-on machine on your tailnet'; fi
WG_UP=0

say() { printf '%s\n' "$*"; }
# The last line of a good install, for the person who ran it.
thanks() { say "Thanks for running pingaling ⚡ ThreeLuckyStars.com"; }
die() { printf '%s\n' "$*" >&2; exit 1; }
# After enrolling the code is used up, so every way out from there says so.
late() { printf '%s\n' "$*" "This install code is used up now: run a new command from pingaling ($NAV)." >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }
cleanup() { if [ -n "$TMP" ]; then rm -rf "$TMP"; fi; }

sha256() {
  if have sha256sum; then sha256sum; else shasum -a 256; fi | cut -c1-64
}

# matches <value> <ERE>: the whole value, one line: grep reads line by line, so a value from the watcher with a
# newline in it could pass on one good line. The helper refuses them the same way.
NL='
'
matches() { case "$1" in *"$NL"*) return 1 ;; esac; printf '%s' "$1" | grep -Eq "$2"; }

# A value written so sh reads it back exactly: in single quotes.
shq() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }

# A listen address as this server reaches it: 0.0.0.0, :: or nothing -> 127.0.0.1.
local_addr() {
  la_port=${1##*:}
  la_host=${1%:*}
  case "$la_host" in
    '' | 0.0.0.0 | '[::]' | '::') la_host=127.0.0.1 ;;
  esac
  if [ "$1" = "$la_port" ]; then printf '%s' "$1"; else printf '%s:%s' "$la_host" "$la_port"; fi
}

# A string as it goes inside JSON quotes (for the enroll body, before jq is here).
json_str() { printf '%s' "$1" | tr -d '\000-\037' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }

# ------------------------------------------------------------- 1. the basics

# pkg_install <command> [<its package outside Debian and Ubuntu>]
pkg_install() {
  have "$1" && return 0
  say "Installing $1..."
  pi_pkg=${2:-$1}
  if have apt-get; then
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$1" >/dev/null 2>&1 ||
      { apt-get update -qq >/dev/null 2>&1 && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$1" >/dev/null 2>&1; }
  elif have dnf; then dnf install -y -q "$pi_pkg" >/dev/null 2>&1
  elif have yum; then yum install -y -q "$pi_pkg" >/dev/null 2>&1
  elif have apk; then apk add --no-cache -q "$pi_pkg" >/dev/null 2>&1
  elif have pacman; then pacman -S --noconfirm --needed "$pi_pkg" >/dev/null 2>&1
  fi
  have "$1"
}

basics() {
  case "$CODE" in *@*) die "This script needs the code your watcher fills in. Copy the install command from pingaling ($NAV)." ;; esac
  matches "$CODE" '^[0-9A-Za-z]{8}$' || die "This install code isn't valid. Copy the install command from pingaling ($NAV) again."
  case "$WATCHER" in https://?*) ;; *) die "This script needs your watcher's address. Copy the install command from pingaling ($NAV)." ;; esac
  WATCHER=${WATCHER%/}

  [ "$(id -u)" = 0 ] || die "Run it as root: put sudo before sh in the command."
  [ "$(uname -s)" = Linux ] || die "The helper runs on Linux, on $ON."
  have curl || die "Install curl, then run this again."
}

# ------------------------------------------- 7. the device to trust (1.3)

# --trust p256:<44 characters> --name <iPhone|iPad|Mac...>, as the app writes
# them; checked before anything else, so a mangled copy uses no code up.
trust_args() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --trust) [ $# -ge 2 ] || die "The --trust part of this command is cut short. Copy the command from pingaling again."; TRUST=$2; shift 2 ;;
      --name) [ $# -ge 2 ] || die "The --name part of this command is cut short. Copy the command from pingaling again."; TRUST_NAME=$2; shift 2 ;;
      *) die "This command has something extra at its end ($1). Copy it from pingaling again." ;;
    esac
  done
  if [ -n "$TRUST" ] || [ -n "$TRUST_NAME" ]; then
    case "$TRUST" in p256:A[g-z0-9+/]*) ;; *) die "The device key in this command isn't right. Copy the command from pingaling again." ;; esac
    matches "${TRUST#p256:}" '^[A-Za-z0-9+/]{44}$' || die "The device key in this command isn't right. Copy the command from pingaling again."
    case "$TRUST_NAME" in '' | *[!A-Za-z0-9-]*) die "The device name in this command isn't right. Copy the command from pingaling again." ;; esac
    [ "${#TRUST_NAME}" -le 24 ] || die "The device name in this command isn't right. Copy the command from pingaling again."
  fi
}

# The helper's id, once; and the device's key added to the trusted ones
# (named again if it's there; the oldest goes past five).
write_trust() {
  wt_d="$R/etc/pingaling-helper"
  if ! matches "$(cat "$wt_d/id" 2>/dev/null)" '^[0-9a-f]{16}$'; then
    od -A n -N 8 -t x1 /dev/urandom 2>/dev/null | tr -d ' \n' > "$wt_d/id.tmp" && printf '\n' >> "$wt_d/id.tmp" &&
      chmod 0644 "$wt_d/id.tmp" && mv "$wt_d/id.tmp" "$wt_d/id"
  fi
  [ -n "$TRUST" ] || return 0
  { grep -E '^p256:A[g-z0-9+/][A-Za-z0-9+/]{42} [A-Za-z0-9-]{1,24}$' "$wt_d/trusted" 2>/dev/null | awk -v k="$TRUST" '$1 != k' | tail -n 4
    printf '%s %s\n' "$TRUST" "$TRUST_NAME"; } > "$wt_d/trusted.tmp" &&
    chmod 0600 "$wt_d/trusted.tmp" && mv "$wt_d/trusted.tmp" "$wt_d/trusted" ||
    late "Couldn't write /etc/pingaling-helper/trusted."
}

# ---------------------------------------------------- 3. jq, bash, sha256

tools() {
  pkg_install jq || late "Couldn't install jq here; install it yourself."
  pkg_install bash || late "Couldn't install bash here; install it yourself."
  have sha256sum || have shasum || late "This server has neither sha256sum nor shasum; install coreutils."
  # For the nightly backup of headscale (sqlite3's online .backup). Without it the rest works.
  if [ "$NET" = headscale ]; then pkg_install sqlite3 sqlite || SQLITE_MISSING=1; fi
  # On a tailnet (1.3.13): the same for NetBird's own server, when it runs here.
  if [ "$NET" = plain ]; then
    find_netbird
    if [ "$NB" = 1 ]; then pkg_install sqlite3 sqlite || SQLITE_MISSING=1; fi
  fi
}

# ---------------------------------------------------------- 4. NetBird (1.3.13)

# NetBird's own management server on this machine: a running container of its image (netbirdio/netbird-server, the
# combined server, or netbirdio/management; Docker Hub's or ghcr.io's), else a systemd service of it. NB_COMPOSE: the
# container came from docker compose (what `pingaling-helper update netbird` updates).
find_netbird() {
  NB=0 NB_COMPOSE=0
  for fn_cli in docker podman; do
    have "$fn_cli" || continue
    fn_c=$("$fn_cli" ps --format '{{.Names}} {{.Image}}' 2>/dev/null |
      awk '{ i = $2; sub(/@.*/, "", i); n = split(i, p, "/"); r = p[n]; sub(/:.*/, "", r)
             if (p[n - 1] == "netbirdio" && (r == "netbird-server" || r == "management")) { print $1; exit } }')
    if [ -n "$fn_c" ]; then
      NB=1
      if [ "$fn_cli" = docker ] && [ -n "$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$fn_c" 2>/dev/null | sed 's/<no value>//')" ]; then NB_COMPOSE=1; fi
      return 0
    fi
  done
  if have systemctl; then
    for fn_u in netbird-server netbird-management netbird-mgmt; do
      if systemctl is-active --quiet "$fn_u" 2>/dev/null; then NB=1; return 0; fi
    done
  fi
  return 0
}

# ---------------------------------------------------------- 4. headscale

find_headscale() {
  if have systemctl && systemctl is-active --quiet headscale 2>/dev/null; then
    if have dpkg && dpkg -s headscale >/dev/null 2>&1; then KIND=deb; else KIND=binary; fi
    return 0
  fi
  if have docker; then
    CONTAINER=$(docker ps --format '{{.Names}} {{.Image}}' 2>/dev/null |
      awk '$2 ~ /(juanfont|headscale)\/headscale/ { print $1; exit }')
    if [ -n "$CONTAINER" ]; then
      if [ -n "$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$CONTAINER" 2>/dev/null)" ]; then
        KIND=compose
      else
        KIND=docker
      fi
      return 0
    fi
  fi
  late "headscale isn't running here. Run this on the server headscale runs on."
}

# ---------------------------------------------------------- 4. WireGuard

# WireGuard on this server (wg, with an interface up), else in a running
# container whose image is named for it and that has an interface up. With
# wg here and no interface up right now, the helper is installed anyway and
# says so until one is.
find_wireguard() {
  KIND=wireguard
  if have wg && [ -n "$(wg show interfaces 2>/dev/null)" ]; then WG_UP=1; return 0; fi
  if have docker; then
    for fw_c in $(docker ps --format '{{.Names}} {{.Image}}' 2>/dev/null | awk 'tolower($2) ~ /wireguard|wg-easy|wg_easy|wgeasy/ { print $1 }'); do
      if [ -n "$(docker exec "$fw_c" wg show interfaces 2>/dev/null < /dev/null)" ]; then CONTAINER=$fw_c; WG_UP=1; return 0; fi
    done
  fi
  have wg && return 0
  late "WireGuard isn't here: no wg command, and no container with one. Run this on your WireGuard server."
}

# ------------------------------------------------------ 4. its config

# The value of a top-level key in a YAML file, without quotes or a comment.
yaml_get() {
  sed -n "s/^$1:[[:space:]]*//p" | head -n 1 |
    sed -e 's/[[:space:]]#.*$//' -e 's/[[:space:]]*$//' -e 's/^["'\'']//' -e 's/["'\'']$//'
}

config_text() {
  if [ "$KIND" = deb ] || [ "$KIND" = binary ]; then
    HSCONF="$R/etc/headscale/config.yaml"
    if [ ! -r "$HSCONF" ]; then
      # A binary install may name its config on the command line (-c / --config).
      ct_path=$(systemctl show -p ExecStart headscale 2>/dev/null | tr ' ;' '\n\n' |
        awk 'prev == "-c" || prev == "--config" { print; exit } /^--config=/ { sub(/^--config=/, ""); print; exit } { prev = $0 }')
      [ -z "$ct_path" ] || HSCONF="$R$ct_path"
    fi
    cat "$HSCONF" 2>/dev/null
    return 0
  fi
  # Docker: the host side of the container's mount of /etc/headscale.
  docker inspect -f '{{range .Mounts}}{{.Source}}|{{.Destination}}{{"\n"}}{{end}}' "$CONTAINER" 2>/dev/null > "$TMP/mounts"
  while IFS='|' read -r ct_src ct_dst; do
    case "$ct_dst" in
      /etc/headscale | /etc/headscale/) HSCONF="$ct_src/config.yaml" ;;
      /etc/headscale/config.yaml) HSCONF="$ct_src" ;;
      *) continue ;;
    esac
    if [ -r "$HSCONF" ]; then cat "$HSCONF"; return 0; fi
  done < "$TMP/mounts"
  docker exec "$CONTAINER" cat /etc/headscale/config.yaml 2>/dev/null
  return 0
}

read_config() {
  config_text > "$TMP/hsconfig" || true
  METRICS=$(yaml_get metrics_listen_addr < "$TMP/hsconfig")
  LISTEN=$(yaml_get listen_addr < "$TMP/hsconfig")
  METRICS=$(local_addr "${METRICS:-127.0.0.1:9090}")
  LISTEN=$(local_addr "${LISTEN:-127.0.0.1:8080}")
  # Postgres has its own backup tools: the nightly backup skips it.
  if grep -Eq "^[[:space:]]+type:[[:space:]]*[\"']?postgres|^db_type:[[:space:]]*[\"']?postgres" "$TMP/hsconfig"; then PG=1; fi
}

# ------------------------------------------------------ 5. the node store

# The node store answers with a JSON object. Read whole (-s): with nothing on
# its input (curl failed, the listener off), jq 1.6 (Debian 12, Ubuntu 22.04)
# answers -e with 0, and the install said the map would work when it couldn't.
check_store() {
  cs_url="http://$METRICS/debug/nodestore"
  if { [ "$KIND" = docker ] || [ "$KIND" = compose ]; } && have nsenter; then
    cs_pid=$(docker inspect -f '{{.State.Pid}}' "$CONTAINER" 2>/dev/null)
    if matches "$cs_pid" '^[1-9][0-9]*$' &&
       nsenter -t "$cs_pid" -n curl -sf -m 5 -H 'Accept: application/json' "$cs_url" 2>/dev/null | jq -se '.[0] | type == "object"' >/dev/null 2>&1; then
      STORE_OK=1
      return 0
    fi
  fi
  if curl -sf -m 5 -H 'Accept: application/json' "$cs_url" 2>/dev/null | jq -se '.[0] | type == "object"' >/dev/null 2>&1; then
    STORE_OK=1
  fi
}

# ----------------------------------------------------------- 2. enroll

# This machine's tailnet IPv4 (1.3.12, plain): Tailscale's own word, else NetBird's ("NetBird IP: 100.x.y.z/16"), or
# nothing. Only read, and only an address goes on.
tailnet_ip() {
  ti=''
  if have tailscale; then ti=$(tailscale ip -4 2>/dev/null < /dev/null | sed -n '1p'); fi
  if ! matches "$ti" '^[0-9]{1,3}(\.[0-9]{1,3}){3}$' && have netbird; then
    ti=$(netbird status 2>/dev/null < /dev/null | sed -n 's/^[[:space:]]*NetBird IP:[[:space:]]*\([0-9.]*\).*$/\1/p' | sed -n '1p')
  fi
  if matches "$ti" '^[0-9]{1,3}(\.[0-9]{1,3}){3}$'; then printf '%s' "$ti"; fi
}

# First, before anything is installed or probed: the code and this server's
# hostname (and on a tailnet its address there, 1.3.12), on stdin. jq may not be here yet, so the answer is read later.
enroll() {
  HOST=$(uname -n 2>/dev/null)
  en_ip=''
  if [ "$NET" = plain ]; then TSIP=$(tailnet_ip); fi
  if [ -n "$TSIP" ]; then en_ip=$(printf ',"ip":"%s"' "$TSIP"); fi
  en_code=$(printf '{"code":"%s","hostname":"%s"%s}' "$CODE" "$(json_str "$HOST")" "$en_ip" |
    curl -sS -m 30 -o "$TMP/enroll.json" -w '%{http_code}' -H 'content-type: application/json' \
      --data-binary @- "$WATCHER/helper/enroll" 2>/dev/null)
  case "$en_code" in
    200) ;;
    404) die "This install code has expired or was already used. Run a new command from pingaling ($NAV)." ;;
    000 | '') die "Couldn't reach your watcher at $WATCHER. Check this server can reach it, then run the same command again." ;;
    *) die "Your watcher answered $en_code. Try the same command again in a minute." ;;
  esac
}

# The enroll answer, once jq is here.
read_enroll() {
  TOKEN=$(jq -r '.token // "" | strings' "$TMP/enroll.json" 2>/dev/null)
  EPSALT=$(jq -r '.epSalt // "" | strings' "$TMP/enroll.json" 2>/dev/null)
  SHA=$(jq -r '.sha256 // "" | strings' "$TMP/enroll.json" 2>/dev/null)
  NETNAME=$(jq -r '.name // "" | strings' "$TMP/enroll.json" 2>/dev/null)
  VERSION=$(jq -r '.version // "" | strings' "$TMP/enroll.json" 2>/dev/null)
  en_watcher=$(jq -r '.watcher // "" | strings' "$TMP/enroll.json" 2>/dev/null)
  matches "$TOKEN" '^[0-9a-f]{64}$' && matches "$EPSALT" '^[0-9a-f]{32}$' && matches "$SHA" '^[0-9a-f]{64}$' ||
    late "Your watcher's answer wasn't what this installer expects; update your watcher."
  if matches "$en_watcher" '^https://[^/[:space:]]+$'; then WATCHER=$en_watcher; fi
  matches "$VERSION" '^[0-9]+\.[0-9]+\.[0-9]+$' || VERSION=''
}

# ------------------------------------------------------- 6. the script

# The helper script, fetched with the token (on stdin, never on the command
# line) and checked against the SHA-256 the watcher announced, before
# anything is written.
fetch_script() {
  fs_code=$(printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" |
    curl -sS -K - -m 30 -o "$TMP/pingaling-helper" -w '%{http_code}' "$WATCHER/helper/script" 2>/dev/null)
  [ "$fs_code" = 200 ] || late "Your watcher didn't hand over the helper script (it answered ${fs_code:-nothing}). Nothing was installed."
  [ "$(sha256 < "$TMP/pingaling-helper")" = "$SHA" ] ||
    late "The helper script didn't match the one your watcher announced. Nothing was installed."
  bash -n "$TMP/pingaling-helper" 2>/dev/null ||
    late "The helper script your watcher served doesn't parse. Nothing was installed."
  sig_check
  # The version shown at the end is the checked script's own.
  fs_ver=$(sed -n 's/^HELPER_VERSION="\([0-9][0-9.]*\)"$/\1/p' "$TMP/pingaling-helper" | head -n 1)
  if matches "$fs_ver" '^[0-9]+\.[0-9]+\.[0-9]+$'; then VERSION=$fs_ver; fi
}

# The helper's signature by pingaling's release key, checked as the helper checks a newer one of itself (OpenSSL
# 3.0 or later, pkeyutl -rawin, over "pingaling-signed-v1:helper-script", a newline, then the script's bytes). One that
# doesn't check out: nothing installed. None to check (OpenSSL older than 3.0, or a watcher with no signature for it,
# as an unsigned build has none): said plainly, and the helper installed as the watcher served it, its SHA-256 the
# watcher's own word (trust on first install). SIG_SAID: the line said at the end.
sig_check() {
  sc_bad="The helper script's signature didn't check out against pingaling's release key. Nothing was installed."
  if ! { have openssl && openssl version 2>/dev/null | grep -Eq '^OpenSSL ([3-9]|[1-9][0-9]+)\.'; }; then
    SIG_SAID="The helper's signature wasn't checked (no OpenSSL 3.0 or later here), so it's trusted as your watcher served it."
    return 0
  fi
  sc_code=$(printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" |
    curl -sS -K - -m 30 -o "$TMP/pingaling-helper.sig" -w '%{http_code}' "$WATCHER/helper/script.sig" 2>/dev/null)
  if [ "$sc_code" != 200 ]; then
    SIG_SAID="The helper's signature wasn't checked (your watcher has no signature for it), so it's trusted as your watcher served it."
    return 0
  fi
  sc_sig=$(tr -d ' \t\r\n' < "$TMP/pingaling-helper.sig" 2>/dev/null) || sc_sig=''
  matches "$sc_sig" '^[A-Za-z0-9+/]{86}==$' || late "$sc_bad"
  printf '%s' "$sc_sig" | openssl base64 -d -A > "$TMP/sig.bin" 2>/dev/null || late "$sc_bad"
  [ "$(wc -c < "$TMP/sig.bin" | tr -d ' ')" = 64 ] || late "$sc_bad"
  { printf 'pingaling-signed-v1:helper-script\n'; cat "$TMP/pingaling-helper"; } > "$TMP/sig.msg"
  for sc_k in $RELEASE_KEYS; do
    matches "$sc_k" '^[A-Za-z0-9+/]{43}=$' || continue
    printf '%s\n' '-----BEGIN PUBLIC KEY-----' "MCowBQYDK2VwAyEA$sc_k" '-----END PUBLIC KEY-----' > "$TMP/sig.pub"
    if openssl pkeyutl -verify -pubin -inkey "$TMP/sig.pub" -rawin -in "$TMP/sig.msg" -sigfile "$TMP/sig.bin" >/dev/null 2>&1; then
      SIG_SAID="The helper is signed by pingaling's release key: checked."
      return 0
    fi
  done
  late "$sc_bad"
}

write_files() {
  umask 077
  mkdir -p "$R/etc/pingaling-helper" "$R/var/lib/pingaling-helper" "$R/usr/local/bin" || late "Couldn't create the helper's folders."
  chmod 0755 "$R/etc/pingaling-helper"
  chmod 0700 "$R/var/lib/pingaling-helper"
  {
    echo "# The Pingaling helper's settings, written by its installer."
    echo "WATCHER=$(shq "$WATCHER")"
    echo "NAME=$(shq "$NETNAME")"
    echo "EPSALT=$(shq "$EPSALT")"
    echo "METRICS=$(shq "$METRICS")"
    echo "LISTEN=$(shq "$LISTEN")"
    echo "KIND=$(shq "$KIND")"
    echo "CONTAINER=$(shq "$CONTAINER")"
  } > "$R/etc/pingaling-helper/config" || late "Couldn't write /etc/pingaling-helper/config."
  chmod 0644 "$R/etc/pingaling-helper/config"
  printf '%s\n' "$TOKEN" > "$R/etc/pingaling-helper/token" || late "Couldn't write /etc/pingaling-helper/token."
  chmod 0600 "$R/etc/pingaling-helper/token"
  # A rename, so a copy that is running keeps reading the file it opened.
  cp "$TMP/pingaling-helper" "$R/usr/local/bin/.pingaling-helper.new" &&
    chmod 0755 "$R/usr/local/bin/.pingaling-helper.new" &&
    mv -f "$R/usr/local/bin/.pingaling-helper.new" "$R/usr/local/bin/pingaling-helper" ||
    late "Couldn't write /usr/local/bin/pingaling-helper."
}

SYSTEMD=0
# A nightly backup here: headscale's server, or (1.3.13) a tailnet machine NetBird's own server runs on.
backs_up() { [ "$NET" = headscale ] || { [ "$NET" = plain ] && [ "$NB" = 1 ]; }; }
write_timer() {
  if [ -d "$R/run/systemd/system" ] && have systemctl; then
    SYSTEMD=1
    mkdir -p "$R/etc/systemd/system"
    wt_what="this headscale's devices" wt_after=' headscale.service'
    if [ "$NET" = wireguard ]; then wt_what="this server's WireGuard peers" wt_after=''; fi
    if [ "$NET" = plain ]; then wt_what="this machine's health" wt_after=''; fi
    cat > "$R/etc/systemd/system/pingaling-helper.service" <<EOF
[Unit]
Description=Pingaling helper: report $wt_what to the watcher
After=network-online.target$wt_after
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/pingaling-helper report
StateDirectory=pingaling-helper
StateDirectoryMode=0700
# A run every minute would fill the journal with Started/Finished lines:
# keep warnings and worse, and log the helper's own complaints as errors.
SyslogLevel=err
LogLevelMax=notice
EOF
    cat > "$R/etc/systemd/system/pingaling-helper.timer" <<'EOF'
[Unit]
Description=Pingaling helper, every minute

[Timer]
OnBootSec=15s
OnUnitActiveSec=1min
AccuracySec=5s

[Install]
WantedBy=timers.target
EOF
    chmod 0644 "$R/etc/systemd/system/pingaling-helper.service" "$R/etc/systemd/system/pingaling-helper.timer"
    rm -f "$R/etc/cron.d/pingaling-helper" "$R/etc/cron.d/pingaling-helper-backup"
    if ! backs_up; then
      # No headscale to back up here; a backup timer left by an earlier headscale install goes.
      systemctl disable --now pingaling-helper-backup.timer >/dev/null 2>&1 || true
      rm -f "$R/etc/systemd/system/pingaling-helper-backup.service" "$R/etc/systemd/system/pingaling-helper-backup.timer"
      systemctl daemon-reload >/dev/null 2>&1 || true
      return 0
    fi
    # The nightly backup, at a quiet hour here (pingaling-helper backup): headscale's, or NetBird's server's (1.3.13).
    wt_bk=headscale wt_bkafter=headscale.service wt_on='this server'
    if [ "$NET" = plain ]; then wt_bk=NetBird wt_bkafter=docker.service wt_on='this machine'; fi
    cat > "$R/etc/systemd/system/pingaling-helper-backup.service" <<EOF
[Unit]
Description=Pingaling helper: back $wt_bk up (kept on $wt_on)
After=$wt_bkafter

[Service]
Type=oneshot
ExecStart=/usr/local/bin/pingaling-helper backup
Nice=10
IOSchedulingClass=idle
EOF
    cat > "$R/etc/systemd/system/pingaling-helper-backup.timer" <<EOF
[Unit]
Description=Pingaling helper's backup of $wt_bk, each night

[Timer]
OnCalendar=*-*-* 03:30:00
RandomizedDelaySec=45min
Persistent=true

[Install]
WantedBy=timers.target
EOF
    chmod 0644 "$R/etc/systemd/system/pingaling-helper-backup.service" "$R/etc/systemd/system/pingaling-helper-backup.timer"
    systemctl daemon-reload >/dev/null 2>&1 || true
  else
    mkdir -p "$R/etc/cron.d"
    cat > "$R/etc/cron.d/pingaling-helper" <<'EOF'
# Pingaling helper: report to the watcher, every minute.
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
* * * * * root /usr/local/bin/pingaling-helper report
EOF
    chmod 0644 "$R/etc/cron.d/pingaling-helper"
    if ! backs_up; then rm -f "$R/etc/cron.d/pingaling-helper-backup"; return 0; fi
    wt_bk=headscale wt_on='this server'
    if [ "$NET" = plain ]; then wt_bk=NetBird wt_on='this machine'; fi
    # Its own file, so a helper that stops reporting (its watcher gone) keeps backing up.
    cat > "$R/etc/cron.d/pingaling-helper-backup" <<EOF
# Pingaling helper: back $wt_bk up each night, kept on $wt_on.
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
37 3 * * * root /usr/local/bin/pingaling-helper backup
EOF
    chmod 0644 "$R/etc/cron.d/pingaling-helper" "$R/etc/cron.d/pingaling-helper-backup"
  fi
}

first_report() {
  if [ -n "$R" ]; then
    PINGALING_HELPER_ETC="$R/etc/pingaling-helper" PINGALING_HELPER_STATE="$R/var/lib/pingaling-helper" \
      PINGALING_HELPER_BIN="$R/usr/local/bin/pingaling-helper" PINGALING_HELPER_SYS="$R" \
      "$R/usr/local/bin/pingaling-helper" report || true
  else
    unset PINGALING_HELPER_ETC PINGALING_HELPER_STATE PINGALING_HELPER_BIN PINGALING_HELPER_SYS
    /usr/local/bin/pingaling-helper report || true
  fi
  if [ "$SYSTEMD" = 1 ]; then
    systemctl enable --now pingaling-helper.timer >/dev/null 2>&1 ||
      die "Couldn't start pingaling-helper.timer; see: systemctl status pingaling-helper.timer"
    if backs_up; then
      systemctl enable --now pingaling-helper-backup.timer >/dev/null 2>&1 ||
        say "Couldn't start the nightly backup's timer; see: systemctl status pingaling-helper-backup.timer"
    fi
  fi
}

main() {
  trust_args "$@"
  basics
  TMP=$(mktemp -d) || die "Couldn't make a temporary folder."
  trap cleanup EXIT
  trap 'exit 1' INT TERM HUP
  enroll
  tools
  read_enroll
  if [ "$NET" = wireguard ]; then
    find_wireguard
  elif [ "$NET" = plain ]; then
    # Nothing to find: the helper watches this machine itself.
    KIND=plain
  else
    find_headscale
    read_config
    check_store
  fi
  fetch_script
  write_files
  write_trust
  write_timer
  first_report
  if [ -n "$SIG_SAID" ]; then say "$SIG_SAID"; fi
  say ""
  if [ "$NET" = plain ]; then
    # By the name the watcher matched it to in your device list, else its hostname.
    say "✓ pingaling helper${VERSION:+ $VERSION} is running on ${NETNAME:-$HOST}. Upkeep shows it within a minute."
    if [ "$NB" = 1 ]; then
      # NetBird's own server here (1.3.13): backed up each night, and its compose setup updated safely.
      if [ "$SQLITE_MISSING" = 1 ]; then
        say "  The nightly backup of NetBird's server needs sqlite3: install it, and it runs by itself."
      else
        say "  NetBird's server is backed up each night, on this machine only: /var/backups/pingaling-helper/nightly"
      fi
      if [ "$NB_COMPOSE" = 1 ]; then say "  Update NetBird safely any time:  sudo pingaling-helper update netbird"; fi
    fi
    if [ -n "$TRUST" ]; then say "  One-tap fixes from pingaling on this $TRUST_NAME are on: it asks with Face ID or its passcode."; fi
    say "  Remove it any time:  sudo pingaling-helper uninstall"
    thanks
    return 0
  fi
  say "✓ pingaling helper${VERSION:+ $VERSION} is running on $HOST."
  if [ "$NET" = wireguard ]; then
    if [ "$WG_UP" = 1 ]; then
      say "  Open pingaling: your WireGuard peers show in Devices within a minute${CONTAINER:+ (read in the container $CONTAINER)}."
    else
      say "  No WireGuard interface is up here right now: pingaling says so until one is."
    fi
    say "  Remove it any time:  sudo pingaling-helper uninstall"
    thanks
    return 0
  fi
  if [ "$STORE_OK" = 1 ]; then
    say "  Open pingaling: your devices show on the map once Device locations is on."
  fi
  if [ "$PG" = 1 ]; then
    say "  headscale uses PostgreSQL here: back it up with your own tools."
  elif [ "$SQLITE_MISSING" = 1 ]; then
    say "  The nightly backup needs sqlite3: install it, and it runs by itself."
  else
    say "  headscale is backed up each night, on this server only: /var/backups/pingaling-helper/nightly"
  fi
  say "  Update headscale safely any time:  sudo pingaling-helper update headscale"
  if [ -n "$TRUST" ]; then say "  One-tap updates and reboots from pingaling on this $TRUST_NAME are on: it asks with Face ID or its passcode."; fi
  say "  Remove it any time:  sudo pingaling-helper uninstall"
  if [ "$STORE_OK" != 1 ]; then
    say ""
    say "The map needs headscale's debug listener (metrics_listen_addr) on this server."
  fi
  thanks
}

# Nothing runs until the whole script has arrived, and nothing inside can
# read the rest of it from the pipe.
main "$@" < /dev/null
