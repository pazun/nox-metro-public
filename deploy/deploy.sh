#!/bin/sh
# Puts build/ on a server as a new release and switches to it. If the new release is not well, the old one comes back.
#   npm run release && sh deploy/deploy.sh <ssh host>            deploy
#   sh deploy/deploy.sh <ssh host> rollback                      go back to the release before
# Everything stays inside ~/nox-metro of the login user: node/, releases/, shared/ (database, env) and backups/.
set -eu
host=${1:?Name the SSH host}; action=${2:-deploy}; here=$(cd "$(dirname "$0")/.." && pwd)
node_version=${NODE_VERSION:-v22.24.0}; port=${NOX_PORT:-8790}
if [ "$action" = rollback ]; then
  ssh "$host" 'set -eu; cd ~/nox-metro; now=$(readlink current); old=$(ls -1d releases/* | sort | grep -vx "$now" | tail -1)
    [ -n "$old" ] || { echo "There is no other release."; exit 1; }
    ln -sfn "$old" current.new && mv -Tf current.new current && systemctl --user restart nox-metro && echo "Now running $old (was $now)"'
  exit
fi
[ -f "$here/build/server/index.js" ] || { echo "Run npm run release first."; exit 1; }
id=$(date -u +%Y%m%d-%H%M%S)
ssh "$host" "set -eu
  mkdir -p ~/nox-metro/releases ~/nox-metro/shared ~/nox-metro/backups ~/.config/systemd/user; chmod 700 ~/nox-metro/shared ~/nox-metro/backups; cd ~/nox-metro
  if [ ! -L current ] && (ss -Hltn 2>/dev/null | grep -q ':$port '); then echo 'Port $port is taken by something else.'; exit 1; fi
  [ \$(df -Pk . | awk 'NR==2{print \$4}') -gt 500000 ] || { echo 'Less than 500 MB of disk space is free.'; exit 1; }
  if ! [ -x node/bin/node ] || [ \"\$(node/bin/node -v)\" != $node_version ]; then
    case \$(uname -m) in x86_64) a=x64;; aarch64) a=arm64;; *) echo 'Unknown processor'; exit 1;; esac
    f=node-$node_version-linux-\$a.tar.xz; t=\$(mktemp -d); cd \$t
    curl -fsSO https://nodejs.org/dist/$node_version/\$f; curl -fsSO https://nodejs.org/dist/$node_version/SHASUMS256.txt
    grep \" \$f\\\$\" SHASUMS256.txt | sha256sum -c -; mkdir -p ~/nox-metro/node.new/bin; tar -xJf \$f --strip-components=2 -C ~/nox-metro/node.new/bin \${f%.tar.xz}/bin/node
    cd ~/nox-metro; rm -rf \$t node; mv node.new node
  fi
  mkdir releases/$id"
# macOS would add a hidden "._" file for each file with extended attributes.
COPYFILE_DISABLE=1 tar -C "$here/build" --exclude '._*' --exclude .DS_Store -czf - . | ssh "$host" "tar -C ~/nox-metro/releases/$id -xzf -"
scp -q "$here"/deploy/nox-metro.service "$here"/deploy/nox-metro-backup.service "$here"/deploy/nox-metro-backup.timer "$host:.config/systemd/user/"
ssh "$host" "set -eu; cd ~/nox-metro; old=\$(readlink current || true)
  # The database is copied before the new release may change it.
  if [ -n \"\$old\" ] && [ -f shared/nox-metro.sqlite ]; then (cd current && NOX_DB=~/nox-metro/shared/nox-metro.sqlite NOX_BACKUPS=~/nox-metro/backups ~/nox-metro/node/bin/node --disable-warning=ExperimentalWarning server/backup.js --keep 7); fi
  ln -sfn releases/$id current.new; mv -Tf current.new current
  systemctl --user daemon-reload; systemctl --user enable -q nox-metro nox-metro-backup.timer; systemctl --user restart nox-metro; systemctl --user start nox-metro-backup.timer
  n=0; until (cd current && ~/nox-metro/node/bin/node server/health.js http://127.0.0.1:$port) 2>/dev/null; do n=\$((n+1)); if [ \$n -ge 60 ]; then
      echo 'The new release is not well.'; journalctl --user -u nox-metro -n 20 --no-pager || true
      if [ -n \"\$old\" ]; then ln -sfn \"\$old\" current.new; mv -Tf current.new current; systemctl --user restart nox-metro; echo \"Went back to \$old.\"; else systemctl --user disable -q --now nox-metro nox-metro-backup.timer; rm -f current; fi; rm -rf releases/$id; exit 1; fi; sleep 2; done
  # Keep three releases to go back to.
  ls -1d releases/* | sort | head -n -3 | while read -r r; do [ \"\$r\" = \"\$(readlink current)\" ] || rm -rf \"\$r\"; done; echo \"Running releases/$id\""
