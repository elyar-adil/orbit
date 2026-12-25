#!/usr/bin/env bash
# Invoked as root *inside* fresh namespaces, before any archive execution.
set -euo pipefail
[[ "$(id -u)" == 0 && "$#" == 3 ]]
stage="$1"; native_rel="$2"; host_netns="$3"
[[ -d "$stage/in" && -d "$stage/work" ]]
ip link set dev lo up
# Outer namespace checks; inner non-root harness repeats them before launch.
python3 - <<'PY'
import json,subprocess
def run(*args):
    return json.loads(subprocess.check_output(['ip','-j',*args]))
links=run('link','show')
assert len(links)==1 and links[0]['ifname']=='lo' and 'UP' in links[0]['flags']
for family in ('-4','-6'):
    routes=run(family,'route','show','table','all')
    assert all(r.get('dev')=='lo' and r.get('dst')!='default' and 'gateway' not in r for r in routes)
PY
netns="$(readlink /proc/self/ns/net)"
[[ "$netns" =~ ^net:\[[0-9]+\]$ && "$netns" != "$host_netns" ]]
# Ubuntu 24.04 usrmerge; no host HOME, /run, credentials, git checkout or
# system /etc is mounted. Minimal synthetic identity and resolver files.
for dir in bin sbin lib lib64; do [[ "$(readlink -f "/$dir")" == "/usr/$dir" ]]; done
mkdir -p "$stage/in/etc"
printf 'proof:x:65534:65534:Proof:/work/home:/usr/bin/bash\n' > "$stage/in/etc/passwd"
printf 'proof:x:65534:\n' > "$stage/in/etc/group"
printf 'hosts: files\npasswd: files\ngroup: files\n' > "$stage/in/etc/nsswitch.conf"
printf '127.0.0.1 localhost\n::1 localhost\n' > "$stage/in/etc/hosts"
: > "$stage/in/etc/resolv.conf"
chmod -R a+rX "$stage/in/etc"
# No user namespace creation by the payload, no retained caps, no setuid gains,
# own PID/IPC/UTS, no host filesystem other than read-only system binaries.
# share-net is ONLY the already isolated, proved network namespace.
exec bwrap --unshare-all --share-net --unshare-user --disable-userns --uid 65534 --gid 65534 \
  --cap-drop ALL --die-with-parent --new-session --clearenv \
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/sbin /sbin \
  --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
  --ro-bind "$stage/in" /inputs --ro-bind "$stage/in/etc" /etc \
  --bind "$stage/work" /work --proc /proc --dev /dev --perms 1777 --tmpfs /tmp \
  --dir /home --dir /run --chdir /work \
  --setenv PATH /usr/bin:/usr/sbin:/bin --setenv HOME /work/home \
  --setenv XDG_CONFIG_HOME /work/config --setenv XDG_DATA_HOME /work/data \
  --setenv XDG_CACHE_HOME /work/cache --setenv XDG_STATE_HOME /work/state \
  --setenv XDG_RUNTIME_DIR /work/runtime --setenv USER proof --setenv LOGNAME proof \
  --setenv TMPDIR /tmp --setenv LC_ALL C.UTF-8 --setenv EXPECTED_NET_NS "$netns" \
  /usr/bin/setpriv --no-new-privs /inputs/node /inputs/native-proof.cjs "/inputs/native/$native_rel"
