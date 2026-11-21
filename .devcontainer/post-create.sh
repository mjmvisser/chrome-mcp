#!/bin/sh
set -eu

# The mount point of node_modules is in the workspace bind mount, so Docker
# makes it as root. The Dockerfile makes ~/.claude as node. The chown also
# corrects volumes from an older image.
sudo chown node:node /home/node/.claude node_modules

# Claude Code reads bypassPermissions only from user or managed settings,
# not from .claude/settings.json. Add it to the user settings on the
# ~/.claude volume. Keep the other user settings. If the file is not valid
# JSON, do not change it, and continue with the dependency install.
settings="$CLAUDE_CONFIG_DIR/settings.json"
[ -s "$settings" ] || echo '{}' > "$settings"
if jq '.permissions.defaultMode = "bypassPermissions" | .skipDangerousModePermissionPrompt = true' \
  "$settings" > "$settings.tmp"; then
  mv "$settings.tmp" "$settings"
else
  rm -f "$settings.tmp"
  echo "post-create: $settings is not valid JSON. Bypass mode is not set." >&2
fi

# Install dependencies from the lock file.
npm ci
