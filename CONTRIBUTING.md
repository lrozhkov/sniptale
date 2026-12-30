# Contributing to Sniptale

Sniptale welcomes bug reports and focused proposals.

- For a bug, describe your environment, the steps, the expected result and the actual result.
- For a proposal, explain the user problem, the desired result and the constraints.
- Remove credentials, private recordings and personal data from logs and examples.
- Use the [private reporting procedure](.github/SECURITY.md) for a suspected vulnerability.

Sniptale does not currently accept external code contributions. Submit a patch or pull request only if the repository owner requested it. Unsolicited patches and pull requests may be closed without review. A report or proposal does not guarantee a response or a change.

## Maintainer workflow

`main` is the only long-lived branch.

1. Use a short-lived `feat/*`, `fix/*`, `refactor/*`, `chore/*` or `codex/*` branch.
2. Open a pull request with a Conventional Commit title.
3. Complete the required checks and reviews before a squash merge.
4. Remove the merged branch.

Create immutable `vX.Y.Z` release tags from `main`. See the [release procedure](docs/oss/release.md).

## Conduct

Follow the [Code of Conduct](CODE_OF_CONDUCT.md). Lev Rozhkov is responsible for enforcement.
