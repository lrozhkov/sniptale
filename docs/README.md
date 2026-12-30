# Sniptale documentation

## Build and operate

- [Set up WSL](tooling/wsl-setup.md) and check the local browser prerequisites.
- [Find a command](tooling/operator-handbook.md) or [start a development surface](tooling/dev-surfaces.md).
- [Choose a QA wrapper](tooling/wrapper-summary.md) and [interpret quality checks](tooling/code-quality.md).
- [Measure video preview](tooling/preview-performance.md) or [check web snapshots](tooling/web-snapshot-smoke.md).
- Run an optional provider lab for [S3](tooling/s3-e2e.md) or [WebDAV](tooling/webdav-e2e.md).
- [Check CI and delivery](tooling/ci-cd.md), [trace licenses and sources](oss/provenance.md) or [prepare a release](oss/release.md).

## Change the product

| Task | Start here |
| --- | --- |
| Find a file or choose its owner | [Repository overview](architecture/repository-overview.md) and [code organization](architecture/code-organization.md) |
| Select implementation and proof | [Implementation rules](engineering/implementation-rules.md) |
| Identify a runtime boundary | [Runtime contexts](architecture/runtime-contexts.md) |
| Check a platform exception | [Platform decisions](architecture/platform-patterns-and-tradeoffs.md) |
| Change an interaction or translate a screen | [Design principles](design.md) and [localization](architecture/i18n-architecture.md) |
| Parse a capture or apply a result | [Parser stages](architecture/parser-architecture.md) |
| Change a write, deletion, migration or recovery path | [Storage authority](architecture/storage-state-authority.md) |
| Open a saved guide, tour or HTML export | [Scenario viewing](architecture/scenario-library-viewing.md) |
| Change video editing, playback or agent access | [Video editor](architecture/video-editor-layering.md) |
| Import animation or transition assets | [Video effect bundles](architecture/video-effect-bundles.md) |
| Identify a build or check compatibility | [Versions and compatibility](architecture/versioning.md) |
| Connect the extension to Desktop | [Desktop protocol](architecture/native-app-integration.md) |

## Check access and data

- [Identify threats and trust boundaries](security/threat-model.md).
- [Check a permission, grant or refusal](security/manifest-permissions.md).
- [Trace data, credentials, retention and cleanup](security/data-handling.md).
- [Report a vulnerability privately](../.github/SECURITY.md).

## Generated facts and packages

- Check [project facts](engineering/project-facts.md) for versions, capabilities and release requirements. Check [technical debt](engineering/tech-debt-report.md) for registered exceptions.
- Compare a settings file with the [schema](specs/settings-transfer/v1.schema.json) and [example](specs/settings-transfer/v1.example.json). The importer also checks resource limits and prohibited data.
- Use the [editor skill](../apps/editor/skills/sniptale-editor/SKILL.md) for editor commands. For agent work, [install](tooling/wsl-setup.md#repository-agent-setup) the [repository agent kit](agent-tooling/agent-tooling.zip) in each new clone or worktree.

## Documentation policy

### Deterministically enforced

This file is the sole documentation index. The `docs-topology` check classifies tracked Markdown and checks coverage and local links. It rejects research, migration, and deprecated-document trees. It also rejects hard-wrapped prose and formatter admission.

### Review-only guidance

Code, machine-readable policy, and deterministic checks are the primary authority. Describe each decision or procedure once. Link to its owner. Keep historical reports in version control. Check exceptions and failure behavior against the implementation.
