FROM mcr.microsoft.com/devcontainers/typescript-node:22-trixie

# Install basic development tools
RUN apt update && apt install -y less man-db sudo

# jq: .devcontainer/post-create.sh and the hooks in .claude/hooks/ use it.
# bats and shellcheck: for shell tests and shell script checks.
# iproute2: `ss` for the privacy socket check and the soak (e2e/privacy-sockets.ts).
# Without --no-install-recommends, bats pulls in systemd and dbus.
RUN apt-get install -y --no-install-recommends jq bats shellcheck iproute2

# Ensure default `node` user has access to `sudo`
ARG USERNAME=node
RUN echo $USERNAME ALL=\(root\) NOPASSWD:ALL > /etc/sudoers.d/$USERNAME \
    && chmod 0440 /etc/sudoers.d/$USERNAME

# Set `DEVCONTAINER` environment variable to help with orientation
ENV DEVCONTAINER=true

# Playwright's full Chromium build (not the headless shell) and its system
# libraries, for the E2E tests (B-006).
# Warning: keep PLAYWRIGHT_VERSION identical to @playwright/test in
# package.json. A mismatch makes Playwright look for a browser build that
# the image does not have.
ARG PLAYWRIGHT_VERSION=1.65.1
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN npx -y playwright@${PLAYWRIGHT_VERSION} install --with-deps --no-shell chromium \
    && chmod -R a+rX /ms-playwright \
    && rm -rf /root/.npm

USER node
# Make the volume mount point here. A new volume then gets the node owner.
# If a mount point does not exist, Docker makes it as root.
RUN mkdir -p ~/.claude
# Install the Claude Code CLI for the node user. It goes in ~/.local, not
# in ~/.claude, so the ~/.claude volume does not hide it. Install the
# latest version: the CLI updates itself, so a pinned version would not stay.
RUN curl -fsSL https://claude.ai/install.sh | bash
USER root
