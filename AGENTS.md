# Guide for agents

This repository builds relocatable libraries for self-contained Emacs builds. The
[README](README.md) explains it to users, and [docs/design.md](docs/design.md)
explains why it works the way it does.

| Path               | Content                                                               |
| ------------------ | --------------------------------------------------------------------- |
| `recipes/<name>/`  | One package: its recipe, and its patches                              |
| `config.ts`        | The deployment targets, and the name of the repository                |
| `src/build/`       | Everything that can change the result of a build                      |
| `src/build/macos/` | The part of that which only works on macOS                            |
| `src/manifest.ts`  | The format of `manifest.json`                                         |
| `src/resolve.ts`   | Decides if a package is published, reused, or built                   |
| `src/set.ts`       | The rules for packages that work together                             |
| `src/assemble.ts`  | Merges the platforms into complete releases                           |
| `src/publish.ts`   | Publishes them                                                        |
| `test/`            | Unit tests. `test/consumer` uses the archives without this repository |
| `docs/`            | [Design](docs/design.md), [releases](docs/releasing.md)               |

## Tasks

- `mise run setup` installs the tools, and a Git hook that runs the linters, format
  checks, and type checks before every commit.
- `mise run check` runs all linters, format checks, type checks, and unit tests. Run
  it before you finish.
- `mise run format` formats all files.
- `mise run build` and `mise run test` make and test the archives for this Mac. Run them
  after a change in `recipes/` or `src/build/`. A second build must report `reused` for
  every package.
- `mise tasks` lists the others.

## Rules

- A change of what a recipe declares needs a higher `revision` if that version is
  published. The build stops without it.
- Code that can change the result of a build belongs in `src/build/`, because the key of
  a build covers that directory. Other code does not belong there, because every change
  builds all unpublished packages again.
- Do not edit a manifest or an archive after the build. Dependents record their digests.
- Never let a check pass by adding a symbol to the list in `availability.ts` without
  looking up since when macOS has it.
- `test/consumer/test.sh` must not need Bun, or anything else that a user of the archives
  does not have.
- Merging publishes nothing. Only a person starts a release.
- Pull requests from forks run CI. Never use `pull_request_target`, and never put an
  untrusted value into a script with `${{ }}`.
- Write simple English with complete sentences. Update the document that describes a
  behavior together with the behavior.
