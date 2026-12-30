# S3 transfer test

Use this optional lab to check a folder transfer between two extension profiles. It runs SeaweedFS locally with path addressing. You need no AWS account. The result applies only to the selected image, builds and scenario.

## Requirements

- Install the [project toolchain and Playwright Chromium](wsl-setup.md).
- Provide Docker Engine with Compose at `/var/run/docker.sock`.
- Install OpenSSL and curl with AWS SigV4 support.
- Use only the temporary credentials and synthetic data from the lab.

[Compose](../../tooling/test/e2e/providers/s3/compose.yaml) fixes the image by digest. Docker can download it at first use. The service uses a private bucket and a temporary HTTPS port on `127.0.0.1`.

## Run one scenario

```sh
npm run qa:e2e:s3:lab
```

The [runner](../../tooling/test/e2e/providers/s3/run.mjs) builds the security and release extensions in sequence. Before the browser test, it checks signed access and refusal of anonymous and incorrectly signed writes. Use the next command only if both builds match the current inputs.

```sh
npm run qa:e2e:s3:lab -- run --skip-build --grep 'S3 delivers a multipart audio file in its folder to a second profile'
```

The [Library scenario](../../tooling/test/e2e/providers/s3/library.spec.ts) checks these results.

1. The release profile creates a workspace with Unicode, spaces, `+` and `%` in the prefix.
2. It uploads a synthetic audio file in three parts. An independent client checks the byte count and SHA-256.
3. The security profile refuses a redirect. A second search finds the workspace.
4. Library shows the folder and audio file before any request for the original.
5. The folder download fetches the original once. The ZIP entry matches the filename, byte count and SHA-256.

The test proxy restricts requests to the bucket and prefix. It preserves the signed host, path, query and headers. The browser accepts the temporary certificate only for this check. Production requests still require HTTPS validation.

## Inspect a run

Read `status` and `stage` in `.tmp/s3-provider-runs/<run>/summary.json`. If the scenario started, inspect `browser/` for screenshots and `provider-proof.json`. Use the browser stage and `failedAtLine` when available. The runner suppresses raw browser output because form actions can contain credentials. Keep browser profiles and secrets out of reports.

## Control the local server

```sh
npm run qa:e2e:s3:lab -- up
npm run qa:e2e:s3:lab -- stop
```

Only a successful `up` keeps the service active. Read the address from `.tmp/s3-lab/active.json`. Each start creates a one-day certificate and can change the port. A normal run attempts cleanup even after failure or interruption. If cleanup fails, check the service and repeat `stop`.

The runner retains the volume and `.tmp/s3-lab/.secrets/`. Keep private directories at `0700` and secret files at `0600`. If the volume exists, restore its original configuration before another start. The runner refuses missing or unsafe credentials. Check for an active command before you remove a stale `runner.lock`.

## Scope of the evidence

Use the [WebDAV procedure](webdav-e2e.md) for Nextcloud. Record the provider, image, profile, builds and observed result for each run.

An Amazon S3 test requires separate authorization, a test bucket, a transfer budget and an agreed cleanup scope. Limit credentials to listing, reading and writing under the test prefix and managing test uploads. Keep production credentials and files outside the lab.
