# Get build number

A GitHub Action that finds the next build number for a major and minor version from the default remote's Git tags. It works on Linux, Windows, and macOS.

## Usage

The action uses the repository already checked out in the workspace. If your workflow does not check it out yet, add a checkout step before the action:

```yaml
steps:
  - uses: actions/checkout@v7
  - name: Get build number
    id: get_build_number
    uses: StuYarrow/get-build-number@main
    with:
      major: '1'
      minor: '2'
  - name: Build
    run: dotnet build -p:BuildNumber=${{ steps.get_build_number.outputs.build_number }}
```

Replace the example versions with your project's values, for example `${{ steps.get_major_version.outputs.info }}` and `${{ steps.get_minor_version.outputs.info }}`. Pin the action to a release tag or commit SHA instead of `main` for reproducible workflows.

| Input | Description |
| --- | --- |
| `major` | Required major version, containing decimal digits only. |
| `minor` | Required minor version, containing decimal digits only. |
| `tag-regex` | Optional JavaScript regular expression for matching tag names. |

| Output | Description |
| --- | --- |
| `build_number` | The highest matching build number plus one, or `0` if no tag matches. |

By default, the action considers lightweight and annotated tags whose names end in `vMAJOR.MINOR.BUILD`. For example, `v1.2.9` and `component/v1.2.10` match major `1` and minor `2`, producing build number `11`. Major and minor must match exactly, including any leading zeroes. Prerelease tags such as `v1.2.10-beta`, unprefixed versions, and versions embedded in other tag names do not match by default. A build number used only by a prerelease tag can therefore be reused.

### Custom tag matching

Set `tag-regex` to a JavaScript regular expression, without `/.../` delimiters, to match tag names rather than full `refs/tags/` references. The expression must define named captures `major`, `minor`, and `build`, and each capture must contain decimal digits whenever a tag matches. Invalid expressions, missing captures, and non-numeric captures fail the action.

The default expression is:

```regex
v(?<major>[0-9]+)\.(?<minor>[0-9]+)\.(?<build>[0-9]+)$
```

For example, to include tags such as `release/1.2.10-beta`:

```yaml
- uses: StuYarrow/get-build-number@main
  id: get_build_number
  with:
    major: '1'
    minor: '2'
    tag-regex: '^release/(?<major>[0-9]+)\.(?<minor>[0-9]+)\.(?<build>[0-9]+)(?:-beta)?$'
```

The action runs `git ls-remote` against the checked-out repository's default remote, so a shallow checkout is sufficient. Git must be on `PATH`, and the remote must be readable using the configured Git credentials. For private repositories, keep checkout's default persisted credentials and grant the workflow `contents: read` or greater. Invalid inputs and Git failures fail the step instead of returning `0`. Self-hosted runners need version 2.327.1 or later to run Node.js 24 actions.

## Development

Run `npm test` to exercise the action against temporary local Git remotes. No dependencies need to be installed.
