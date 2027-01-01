# Releases

This document is for maintainers of this repository. [Packaging](packaging.md) explains how to change a
package.

**Merging publishes nothing.** Only a person who starts the release workflow with the option
`publish` does.

## Set up the repository

This repository has these settings. Keep them, and set them in a fork before its first release. The
workflows do not check them, and some mistakes only show after something is public.

1. **Enable immutable releases** in the settings of the repository. GitHub locks a release
   when it is published, so a release from before this setting stays changeable. The workflow
   can only see this after it published the first package, and then it stops.
2. **Create the environment `release`**, and limit it to selected branches, with only the
   branch `main`. Add yourself as a required reviewer if you want to confirm each run. If the
   environment does not exist, GitHub creates it without any limit when the workflow runs.
3. **Protect `main` with a rule:**
   - Require a pull request.
   - Require the check `ci`. It is the only one that always runs and keeps its name.
   - Require branches to be up to date before merging. Otherwise two updates that were each
     tested alone can reach `main` without a test of both together.
4. **Allow only squash merging**, with the title of the pull request as the message.

The workflows need no secrets.

## Try a release

Every run of CI builds the packages, tests them, and prints what a release would do. The step
"Print what a release would do" in the job `assemble` has the output. It makes the same
checks as a real release, with three differences:

- It reports that the commit is not the newest one of `main`, or that a build has uncommitted
  changes, and continues. For a pull request the first is always so.
- It counts packages as published that the same run would publish earlier.
- It does not look for drafts, because the token of that step could not see them. If a failed
  run left a tag at this commit, it says that a real release needs the complete draft of that
  run, and continues.

`mise run publish` does the same for a local `dist`, and publishes nothing. Only the release
workflow passes the option `--write`, which is refused outside of GitHub Actions.

To run the release workflow itself without publishing, start it without the option:

```bash
gh workflow run release.yml
```

## Publish

```bash
gh workflow run release.yml --field publish=true
```

This builds or reuses all packages, tests them, and publishes each one that has no release
yet, dependencies first. The workflow asks GitHub not to mark a release as the latest one. GitHub
still shows the label "Latest" on one of them. It means nothing here, because the releases belong
to different packages.

Do not merge anything until the workflow is done. It publishes only the newest commit of
`main`, so that nothing becomes public that was already replaced.

For each package, the workflow creates a draft, uploads the files, compares them with what
GitHub received, and publishes the draft. It also creates an attestation for the new archives.
Anyone can check that an archive came from this repository:

```bash
gh attestation verify zlib-1.4-r1-macos-arm64.tar.xz --repo jimeh/emacs-build-deps
```

## Change a published package

A release never changes. Raise `revision` in the recipe to publish the same version again,
and set it back to 1 for a new version. [Packaging](packaging.md#when-a-package-needs-a-new-revision)
says when dependents need a new revision too.

If a release is broken, publish a new revision, and say in the notes of the old release what is
wrong with it. The notes stay editable. Do not delete it, because someone may have pinned it.

## Repair a failed release

The workflow repeats some requests by itself. If GitHub answers with a status of 500 or
higher, or if the connection drops, it waits a few seconds and tries again, a few times at
most. When it publishes, it first looks at what GitHub has by then, because a request that
failed may still have done its work. It does not repeat a request after any other error.

If the run stopped, fix the cause, and run the failed jobs again:

```bash
gh run rerun <run-id> --failed
```

This is the same as "Re-run failed jobs" on the page of the run. It uses the same files, skips
what is published, and publishes the draft that the failed run left if it is complete. This also
works if GitHub already created the tag for that draft.

If a draft is not complete, the workflow does not change it, and makes a new one. So a failed run
can leave drafts that nobody needs. Only delete them after the release is published, on the page
of the releases, where they have the label "Draft". Do not use `gh release delete <tag>` for this.
It can delete the published release, because that has the same tag.

You can also start the whole workflow again. If a failed run left a tag, this only works for the
same commit and with the same archives, so prefer to run only the failed jobs. The files of a run
are kept for 7 days.

Some failures need a person:

| Message                                    | What to do                                                                                      |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Is published, but not immutable            | See below                                                                                       |
| Is published from another recipe           | Raise the `revision` of the package                                                             |
| Has a tag, but no published release        | See below                                                                                       |
| Is from a commit, but main is at another   | Start the workflow again on the newest commit                                                   |
| Is already published, but with other files | An earlier run published another build. Start the whole workflow again, not only the failed job |
| The platforms do not agree                 | A release was published during the build. Start the workflow again                              |

### A tag without a published release

The workflow continues by itself if the tag is at the commit of the release, and if there is a
complete draft for that commit. It stops with this message if one of them is not so:

- If a publish request failed in an earlier run, run the failed jobs of that run again, as
  described above. This only works while its commit is still the newest one of `main`.
- Otherwise raise the `revision`, and delete the draft of the old tag if there is one. GitHub
  does not allow the tag of a deleted immutable release again.

### A release that is not immutable

This happens if the setting was off. It stops every later run, because the files of that release
can still change.

1. Delete the release and its tag. This is only safe because the release was never immutable:
   `gh release delete <tag> --cleanup-tag`.
2. Enable immutable releases.
3. Start the workflow again.
