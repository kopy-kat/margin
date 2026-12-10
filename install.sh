#!/bin/sh
set -eu
if [ $# -ne 1 ]; then
  echo "usage: ./install.sh <extension-id>   (from chrome://extensions after Load unpacked → extension/)"
  exit 1
fi
cd "$(dirname "$0")"
DIR=$(pwd)
NODE=$(command -v node)
npm install --silent

printf '#!/bin/sh\nexec "%s" "%s/margin.mjs" "$@"\n' "$NODE" "$DIR" > run-host.sh
chmod +x run-host.sh

HOSTS="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
mkdir -p "$HOSTS"
cat > "$HOSTS/dev.margin.host.json" <<JSON
{
  "name": "dev.margin.host",
  "description": "margin notes",
  "path": "$DIR/run-host.sh",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$1/"]
}
JSON

claude mcp remove --scope user margin >/dev/null 2>&1 || true
claude mcp add --scope user margin -- "$NODE" "$DIR/margin.mjs" mcp

cat <<MSG

Installed. Two manual steps:
1. chrome://extensions → margin → Details → turn on "Allow access to file URLs".
2. For push delivery, start Claude with: --dangerously-load-development-channels server:margin
Shortcut: Alt+Shift+C (change at chrome://extensions/shortcuts).
MSG
