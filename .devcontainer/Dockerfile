FROM mcr.microsoft.com/devcontainers/typescript-node:22-trixie

# Install basic development tools
RUN apt update && apt install -y less man-db sudo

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
