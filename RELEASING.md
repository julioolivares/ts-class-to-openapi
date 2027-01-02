# How to publish a release

A guide for the maintainers of `ts-class-to-openapi`. The commands work in PowerShell and in Bash.

The examples publish version 2.2.0. Use your own version instead.

## The library that makes the changelog

`CHANGELOG.md` is written by [conventional-changelog](https://github.com/conventional-changelog/conventional-changelog). It reads the commits since the tag of the last version and adds a section with them at the top of the file. It needs two packages:

| Package                                      | What it does                                                                                                                                |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `conventional-changelog`                     | The command. It reads the commits and the tags of Git, and writes the file.                                                                 |
| `conventional-changelog-conventionalcommits` | The rules, called a preset. They follow [Conventional Commits](https://www.conventionalcommits.org), and decide how each commit is written. |

Both are development dependencies, so the people who install `ts-class-to-openapi` do not download them. They need Node.js 22 or later, like the build.

You do not have to run it. `npm version` runs the script `version` of `package.json` after it changes the version and before it creates the commit:

```json
"version": "conventional-changelog -n scripts/changelog.config.mjs && git add CHANGELOG.md"
```

- `-n scripts/changelog.config.mjs` chooses the configuration: the preset, with the sections of this project.
- `git add` includes the file in the commit of the version.

To see the result without writing the file:

```bash
pnpm conventional-changelog -n scripts/changelog.config.mjs -u --stdout
```

> Do not use the option `-r 0`. It writes the whole file again from the commits, so the notes written by hand are lost.

## Before the release: the commits

The changelog is made from the first line of each commit since the last version, so write it for the people who use the package. Make one commit for each change.

| Commit                                                              | In the changelog         | Version |
| ------------------------------------------------------------------- | ------------------------ | ------- |
| `feat!: ...`, with `BREAKING CHANGE: ...` at the end of the message | Breaking changes         | `major` |
| `feat: ...`                                                         | Features                 | `minor` |
| `fix: ...`                                                          | Bug Fixes                | `patch` |
| `perf: ...`                                                         | Performance Improvements | `patch` |
| `revert: ...`                                                       | Reverts                  | `patch` |
| `ref: ...` or `refactor: ...`                                       | Code Refactoring         | `patch` |
| `doc: ...` or `docs: ...`                                           | Documentation            | `patch` |
| `test: ...`                                                         | Tests                    | `patch` |
| `build: ...`                                                        | Build System             | `patch` |
| `ci: ...`                                                           | Continuous Integration   | `patch` |
| `chore: ...`                                                        | Miscellaneous Chores     | `patch` |
| `style: ...`                                                        | Styles                   | `patch` |
| Any other type, or none                                             | Not included             | —       |

To leave out a type, or to change the order of the sections, edit `SECTIONS` in `scripts/changelog.config.mjs`.

An example of a breaking change:

```
feat!: require Node.js 24

BREAKING CHANGE: Node.js 20 and 22 are not supported. Use version 2.x with them.
```

A change in the schemas of existing classes also affects the people who save them or generate code from them. The contract test fails until the change is declared in `test/api-contract/intended-changes.ts`. Say it in the commit too.

## Steps

### 1. Update `main`

```bash
git switch main
git pull
```

Check that the tests of the last commit passed in [GitHub Actions](https://github.com/julioolivares/ts-class-to-openapi/actions).

### 2. Check that everything is ready

```bash
pnpm release:check
```

It stops at the first problem, and says what it is. It does not change the version, and it does not publish or push anything.

| Check                | What it does                                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Git                  | Looks for the branch `main`, equal to the one in GitHub and without changes or new files.                            |
| npm account          | Looks for your session in npm. If there is none, use `npm login`.                                                    |
| Dependencies         | Installs the versions of `pnpm-lock.yaml`.                                                                           |
| Changelog            | Looks for something new since the last version.                                                                      |
| Build                | Checks the types, and builds `dist` from zero, because everything in that folder is published.                       |
| Files of the package | Looks for the files that the package needs, such as the license of TypeScript, and for others that it must not have. |
| Tests                | Runs all the tests on the built code, and checks that they cover enough of it.                                       |

At the end, it shows the notes of the new version and the command for the next step. The command depends on the commits: `major` with breaking changes, `minor` with features, and `patch` with anything else.

### 3. Create the version

Use the command of the step before, for example:

```bash
npm version minor
```

It changes the version in `package.json`, adds the new section to `CHANGELOG.md`, and creates the commit `2.2.0` and the tag `v2.2.0`. Nothing is published or pushed yet.

To write the notes by hand, as in 2.0.0 and 2.1.0, add the section at the top of `CHANGELOG.md` and commit it before step 1. The check finds it, and gives you a command with `--ignore-scripts`, which skips the automatic section.

### 4. Publish

```bash
pnpm publish
```

It builds the library, publishes it to npm, and pushes the commit and the tag to GitHub.

> Use `pnpm`, not `npm`. `npm publish` does not run the script `prepublish`, so it would publish the `dist` that you have, without building it.

> Do not use `--dry-run` to try it. It also runs `postpublish`, which pushes to GitHub. To see the files of the package, use `npm pack --dry-run`.

### 5. Check the published version

```bash
npm view ts-class-to-openapi version
npx ts-class-to-openapi@latest --version
```

### 6. Create the release in GitHub

1. Open [a new release](https://github.com/julioolivares/ts-class-to-openapi/releases/new) and choose the tag `v2.2.0`.
2. Use `2.2.0` as the title.
3. Paste the section of this version from `CHANGELOG.md`.
4. Select **Publish release**.

## If something goes wrong

**The version is wrong, and it is not published yet.** Delete the tag and the commit, which are only in your computer, and go back to step 2:

```bash
git tag -d v2.2.0
git reset --keep HEAD~1
```

**`pnpm publish` failed before publishing.** If you do not have to change any file, for example because you were not logged in, run it again without repeating step 3. If you have to, delete the tag and the commit as above, make the change, and start again.

**It is published in npm, but the push failed.** Do not publish again. Push the commit and the tag:

```bash
git pull --rebase=false
git push --follow-tags
```

**The published version has a bug.** A version of npm cannot be published twice. Fix it, publish a `patch`, and warn the people who install the wrong one:

```bash
npm deprecate ts-class-to-openapi@2.2.0 "It has a bug. Use 2.2.1"
```

## Can a merge to `main` publish the release?

Yes, with a workflow of GitHub Actions. **It is not set up yet**: today, a merge to `main` only runs the tests and the build, and the release is made with the steps above.

### How it would work

The workflow would run after each merge to `main`:

1. Run the tests in every version of Node.js.
2. Look for the tag of the version in `package.json`. If it exists, stop: the merge has no new version.
3. Build the library and publish it to npm.
4. Create the tag and the release in GitHub, with the section of `CHANGELOG.md` as its notes.

A merge would publish only when it changes the version, so you still decide when to make a release. Steps 3 to 6 would become a pull request with the new version:

```bash
git switch -c release-2.2.0
npm version minor --no-git-tag-version
git commit -a -m "2.2.0"
git push -u origin release-2.2.0
```

`--no-git-tag-version` changes the version and the changelog, but leaves the commit to you and the tag to the workflow.

### What it needs

- **Permission from npm.** Use [trusted publishing](https://docs.npmjs.com/trusted-publishers), which needs no token. In npmjs.com, open the package and go to **Settings > Trusted publishing**. Choose GitHub Actions, and write the user `julioolivares`, the repository `ts-class-to-openapi` and the file name of the workflow, without its folder. In **Allowed actions**, allow `npm publish`.
- **A first release soon.** npm removes the permission if nothing is published with it in 2 days.
- **npm 11.5.1 and Node.js 22.14, or later**, in a runner hosted by GitHub.
- **Permissions in the workflow:** `id-token: write` to publish to npm, and `contents: write` to create the tag and the release.
- **`npm publish --ignore-scripts`, after `pnpm build`.** Without that option, the script `postpublish` would also push to GitHub.
