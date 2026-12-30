# WSL setup and recovery

Use a Linux checkout and the repository toolchain for development. Add Chromium for browser checks. Real window capture also needs a window manager. See the [operator handbook](operator-handbook.md) for QA commands.

## Required state

Keep the checkout, `node_modules`, temporary files and Playwright browsers on the WSL Linux filesystem. Avoid Windows mounts such as `/mnt/c`. Preserve uncommitted changes before moving a checkout. Install dependencies again on Linux. Do not copy `node_modules` from Windows.

Use a Linux shell without Windows Node paths or Windows profile variables. Set `TMPDIR`, `TMP` and `TEMP` to `/tmp`. A dedicated WSL distribution can disable Windows interop in `/etc/wsl.conf`.

## Install

On an Ubuntu distribution, install the base tools. Use a shell with `nvm` available. Run the remaining commands from the repository root.

```bash
sudo apt-get update
sudo apt-get install -y build-essential curl git python3 python3-pip
export TMPDIR=/tmp TMP=/tmp TEMP=/tmp
nvm install
nvm use
node -p "process.platform + ' ' + process.arch"
```

The locked environment uses `linux x64`. [`.nvmrc`](../../.nvmrc) selects Node. [package.json](../../package.json) declares the npm version. Both must match [toolchain.lock.json](../../tooling/configs/ci/toolchain.lock.json).

Install the dedicated npm toolchain before the root dependencies. The normalization step checks the lock, applies the npm adapter and checks the installed packages. Use the system npm for the first command. If the process stops before completion, repeat all steps with the system npm.

```bash
npm ci --ignore-scripts --prefix tooling/configs/ci/npm
node tooling/ci/npm-runtime.mjs tooling/configs/ci/npm tooling/configs/ci/toolchain.lock.json
export PATH="$PWD/tooling/configs/ci/npm/node_modules/.bin:$PATH"
hash -r
which python3 node npm npx
node tooling/ci/npm-runtime.mjs tooling/configs/ci/npm tooling/configs/ci/toolchain.lock.json --check-environment
node tooling/ci/runtime-parity.mjs
```

Check the Linux paths and versions in the parity report. The `node` command must resolve to the active runtime. Both `npm` and `npx` must resolve to the same npm package. In a new shell, select the same Node runtime and restore the checkout's npm path before use.

Install root dependencies from the existing lockfile.

```bash
npm ci --ignore-scripts
npm run dependencies:normalize
npm rebuild canvas
node node_modules/@ast-grep/cli/postinstall.js
npm run prepare
```

The [bootstrap code](../../tooling/ci/local-project-bootstrap.mjs) checks the modified Mediabunny files and native tools. The root manifest permits the install script for the locked canvas version. Keep other dependency scripts disabled. Do not regenerate `package-lock.json` during setup.

[Repository npm policy](../../.npmrc) sets a minimum release age. For a documented urgent security fix inside that window, restrict the exclusion to one package and one install command. Substitute the exact package and version. Keep exclusions out of `.npmrc`.

```bash
npm install '<package>@<exact-version>' --min-release-age-exclude='<package>'
```

## Repository agent setup

Git excludes the local instructions and skills. Set up each new clone or authorized worktree before an agent starts work there.

1. [Install dependencies](#install) in the new checkout.
2. Run `npm run agents:install` from its root. The [installer](../../tooling/agent-tooling/install.mjs) reads the [archive](../agent-tooling/agent-tooling.zip) from this revision.
3. Read `AGENTS.md`. Check that `DESIGN.md`, `.agents/README.md` and the skills under `.agents/skills/` are present.

You can repeat the command when the files match. If local files differ, the installer reports the conflicts before it writes any files. Preserve local changes and compare the copies. Do not force replacement during setup.

Maintainers use `npm run agents:pack` to update the archive after intentional changes to the kit. Keep the local files out of Git.

## Browser smoke prerequisites

```bash
sudo apt-get install -y xvfb
npm run qa:e2e:install
npm run qa:e2e:install:deps
```

The browser scripts use `.playwright-browsers/`. Xvfb provides a virtual display when WSL has none. For tools that start Chromium directly, set `export PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"`.

## Native window recording acceptance

The [recording discard scenario](../../tooling/test/e2e/extension-critical/extension-critical-recording-discard.spec.ts) checks real X11 windows. Xvfb alone provides no window manager. The [native probe](../../tooling/test/e2e/support/recording-native-probe.ts) uses `xwininfo` to check window titles before selection. Camera cases use a separate browser profile with test devices.

For a virtual display without a window manager, install `twm` and `x11-utils`. Build the harness once for unchanged inputs. Use this command for the window capture check.

```bash
sudo apt-get install -y twm x11-utils
npm run qa:e2e:build
PLAYWRIGHT_BROWSERS_PATH=.playwright-browsers SNIPTALE_EXTENSION_BUILD_DIR=.tmp/e2e-builds/test PLAYWRIGHT_HEADLESS=0 xvfb-run -a sh -c '
  config=$(mktemp) || exit 1
  printf "%s\n" "RandomPlacement" "NoGrabServer" "NoTitle" "TitleFont \"fixed\"" "MenuFont \"fixed\"" "IconFont \"fixed\"" "ResizeFont \"fixed\"" "IconManagerFont \"fixed\"" > "$config"
  LC_ALL=C twm -f "$config" &
  wm_pid=$!
  trap "kill $wm_pid 2>/dev/null || true
        unlink \"$config\"" EXIT
  npm exec playwright test -- tooling/test/e2e/extension-critical/extension-critical-recording-discard.spec.ts --workers=1
'
```

## Resource overrides

Check `nproc`, `lscpu` and `free -h` before using [resource flags](operator-handbook.md#commands). Set overrides only for measured contention. Scheduling policy limits the effective values.

## Recovery

| Symptom | Action |
| --- | --- |
| Windows npm or incompatible versions | Fix the shell search path. Repeat the runtime setup and dependency installation. |
| Commands work only in an interactive shell | Compare the login shell with `bash -lc 'which node npm npx'`. Check the actual executables and npm package root. |
| Mixed or incomplete Mediabunny files | Repeat the clean root installation and normalization before rebuilding native tools. |
| Temporary file errors | Check access to `/tmp` and the three temporary directory variables. |
| Chromium cannot start | Check `.playwright-browsers/` and display access. Repeat `npm run qa:e2e:install:deps` if libraries are missing. Use a terminal that permits browser processes and CDP sockets. |
| A registry audit cannot connect | Inspect the audit log and `npm ping`. Record the missing check separately from product results. |
