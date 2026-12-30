FROM node:24.21.0-bookworm-slim@sha256:d6aa754f16b3197301076f047b5def2f02ea1dbbc2ca920407d46d7ec7f87b20

ENV DEBIAN_FRONTEND=noninteractive \
    PLAYWRIGHT_BROWSERS_PATH=/opt/playwright \
    PATH=/opt/codeql:/usr/local/bin:/usr/local/sbin:/usr/sbin:/usr/bin:/sbin:/bin \
    XDG_CACHE_HOME=/workspace/.tmp/ci-cache \
    npm_config_cache=/workspace/.tmp/npm-cache

ADD --checksum=sha256:0d5f444f594e48c1e16a41d8fc628a09b24c658916a1274025c2330f2a802bed https://snapshot.debian.org/archive/debian/20261008T000000Z/pool/main/c/ca-certificates/ca-certificates_20230311%2Bdeb12u1_all.deb /tmp/ca-certificates.deb

RUN rm -f /etc/apt/sources.list.d/debian.sources \
    && dpkg-deb --extract /tmp/ca-certificates.deb /tmp/ca-bootstrap \
    && mkdir -p /etc/ssl/certs \
    && find /tmp/ca-bootstrap/usr/share/ca-certificates/mozilla -type f -name '*.crt' -exec cat {} + \
      > /etc/ssl/certs/ca-certificates.crt \
    && printf '%s\n' \
      'deb https://snapshot.debian.org/archive/debian/20261008T000000Z bookworm main' \
      'deb https://snapshot.debian.org/archive/debian/20261008T000000Z bookworm-updates main' \
      'deb https://snapshot.debian.org/archive/debian-security/20261008T000000Z bookworm-security main' \
      > /etc/apt/sources.list \
    && printf '%s\n' \
      'Acquire::Check-Valid-Until "false";' \
      'Acquire::Check-Date "false";' \
      > /etc/apt/apt.conf.d/99sniptale-snapshot \
    && test -s /etc/ssl/certs/ca-certificates.crt \
    && apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl fonts-dejavu-core git jq procps python3 tar unzip \
    && rm -rf /tmp/ca-certificates.deb /tmp/ca-bootstrap \
    && rm -rf /var/lib/apt/lists/*

COPY tooling/configs/ci/npm/package.json tooling/configs/ci/npm/package-lock.json /opt/sniptale-npm/
COPY tooling/ci/npm-adapter/verify.mjs tooling/ci/npm-adapter/inputs.json tooling/ci/npm-adapter/consumers.patch tooling/ci/npm-adapter/init-template.cjs.txt /opt/sniptale-ci/npm-adapter/
COPY tooling/configs/ci/toolchain.lock.json tooling/ci/runtime-parity.mjs tooling/ci/npm-runtime.mjs /opt/sniptale-ci/
RUN node /opt/sniptale-ci/npm-runtime.mjs /opt/sniptale-npm /opt/sniptale-ci/toolchain.lock.json --check-inputs \
    && npm ci --ignore-scripts --prefix /opt/sniptale-npm \
    && node /opt/sniptale-ci/npm-runtime.mjs /opt/sniptale-npm /opt/sniptale-ci/toolchain.lock.json \
    && ln -sf /opt/sniptale-npm/node_modules/.bin/npm /usr/local/bin/npm \
    && ln -sf /opt/sniptale-npm/node_modules/.bin/npx /usr/local/bin/npx \
    && node /opt/sniptale-ci/npm-runtime.mjs /opt/sniptale-npm /opt/sniptale-ci/toolchain.lock.json --check-environment \
    && node /opt/sniptale-ci/runtime-parity.mjs /opt/sniptale-ci/toolchain.lock.json > /tmp/runtime-parity.json \
    && test -s /tmp/runtime-parity.json \
    && rm -f /tmp/runtime-parity.json

COPY tooling/configs/ci/toolchain.lock.json /tmp/toolchain.lock.json
COPY tooling/configs/ci/playwright /tmp/playwright-package
COPY tooling/test/mutation/package.json tooling/test/mutation/package-lock.json /tmp/mutation-package/
COPY tooling/ci/install-toolchain.mjs /tmp/install-toolchain.mjs
COPY tooling/ci/Dockerfile /tmp/Sniptale.Dockerfile
RUN node /tmp/install-toolchain.mjs /tmp/toolchain.lock.json \
    && rm -rf /tmp/install-toolchain.mjs /tmp/toolchain.lock.json /tmp/playwright-package /tmp/mutation-package /tmp/Sniptale.Dockerfile \
    && mkdir -p /workspace /opt/playwright \
    && chown -R node:node /workspace /opt/playwright

USER node
WORKDIR /workspace
CMD ["bash"]
