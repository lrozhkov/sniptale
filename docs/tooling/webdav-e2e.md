# Optional WebDAV E2E

Use this lab to check extension sync with Nextcloud on Linux or WSL. The ordinary Playwright suite excludes provider tests. Checkpoint runs the applicable local checks without starting these services. Required CI does not run this lab.

## Run from a fresh checkout

Install Docker Engine with Compose, the [project dependencies and Chromium](wsl-setup.md). Allow space for the images and separate volumes for each checkout. From the repository root, run the complete test.

```sh
npm run qa:e2e:webdav:lab
```

The [runner](../../tooling/test/e2e/providers/nextcloud/run.mjs) builds the security and release extensions in sequence. [Compose](../../tooling/test/e2e/providers/nextcloud/compose.yaml) uses fixed image digests for Nextcloud, PostgreSQL and Redis. Only Nextcloud exposes a port on the host. It uses a temporary port on `127.0.0.1`.

The runner creates a test account and an app password. It checks database locking first and Redis locking second. For each profile, it checks the active configuration after restart. It runs the [provider tests](../../tooling/test/e2e/providers/playwright.config.ts) before the [lifecycle and handoff tests](../../tooling/test/e2e/providers/webdav-lifecycle.config.ts). Only the Redis profile enables outage tests against the identified Redis container.

## Selected runs

```sh
npm run qa:e2e:webdav:lab -- run --profile db
npm run qa:e2e:webdav:lab -- run --profile redis
npm run qa:e2e:webdav:lab -- run --profile all --grep '423|worker restart'
```

Use `--skip-build` only if both builds match the current inputs. With `--grep`, even an empty group can pass. Check the names and counts in each group log. The runner stops at the first failed group without a retry. The summary lists the groups that finished.

For a separate loopback lab, `npm run qa:e2e:webdav` runs only the provider configuration. Supply `SNIPTALE_WEBDAV_TEST_USERNAME` and `SNIPTALE_WEBDAV_TEST_SECRET_FILE`. Set `SNIPTALE_WEBDAV_TEST_URL` to an HTTP collection on loopback with a final slash. Omit credentials, query and fragment from the URL.

## Keep a lab available

```sh
npm run qa:e2e:webdav:lab -- up --profile db
npm run qa:e2e:webdav:lab -- up --profile redis
npm run qa:e2e:webdav:lab -- stop
```

Choose one profile per `up` command. Only a successful `up` keeps the services active. A normal run attempts to stop them after success, failure, Ctrl+C or SIGTERM. Check the exit status as well as the summary. Cleanup can fail after the runner writes the summary.

## Local state and artifacts

| Path | Contents |
| --- | --- |
| `.tmp/webdav-lab/.secrets/` | Private passwords and Redis configuration |
| `.tmp/webdav-lab/active.json` | Last endpoint, profile, Compose project and Redis container ID |
| `.tmp/webdav-provider-runs/<run>/` | `summary.json`, build logs, group logs and browser output |

Keep credentials, profiles, volumes and raw artifacts private. Share only sanitized summaries and logs under the artifact policy. The checkout path identifies the Compose project. After a forced stop, check for a live command before you remove a stale `.tmp/webdav-lab/runner.lock`.

The runner retains volumes and secrets. If installation or account secrets are missing for existing volumes, restore the original secrets. The runner can issue a missing app password from the account password. Remove only disposable volumes for this checkout, after shutdown and when you no longer need their data.

Limit conclusions to the selected builds, profiles and tests. The browser uses a test HTTPS proxy and Basic authentication with an app password. The lab gives no evidence for public TLS trust, OAuth, SSO or untested storage sizes.
