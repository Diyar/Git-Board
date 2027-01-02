<div align="center">

<img src="assets/icon.svg" width="88" alt="">

# Git Board

**See and manage the branches of all your git repos in one window.**

[![Build](https://github.com/Diyar/Git-Board/actions/workflows/release.yml/badge.svg)](https://github.com/Diyar/Git-Board/actions/workflows/release.yml)
[![Release](https://img.shields.io/github/v/release/Diyar/Git-Board)](https://github.com/Diyar/Git-Board/releases/latest)

[Download](#download) · [Features](#features) · [How a merge sequence works](#how-a-merge-sequence-works) · [Development](#development)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/board-dark.png">
  <img src="docs/board.png" alt="Three repos side by side: a diff ready to commit, a branch graph, and a merge sequence that expects a conflict in one file">
</picture>

When a product lives in several repos, keeping their branches in step takes a lot of windows and a lot of typing. Git Board puts the repos side by side. You see what is ahead, behind or about to conflict, and act on one repo or on all of them at once.

- **All repos at once.** Fetch, pull, push, commit, switch or branch in every ticked repo with one click.
- **Merges you repeat, saved.** A merge sequence brings `develop` into each feature branch, in order, without switching to them.
- **Conflicts before they happen.** Git Board tries the merges in the background and names the files that would conflict.
- **Careful by design.** It never force pushes or hard resets, keeps what you discard until you delete it, and most actions can be undone.
- **Yours alone.** No account and no server. Apart from your remotes, and AI or pull requests if you turn them on, it only contacts GitHub, to look for a new version. It uses the git and the credentials you already have.

**Today** gathers what needs you from every workspace:

<img src="docs/today.png" width="760" alt="The Today view, listing merges, commits to pull or push, and uncommitted files for each repo">

## Download

Get the file for your system from the [latest release](https://github.com/Diyar/Git-Board/releases/latest). You also need [git](https://git-scm.com/downloads) 2.38 or newer.

| System | File |
|---|---|
| Windows | `win-x64.exe`, or `win-arm64.exe` for ARM computers |
| macOS | `mac-arm64.dmg` for Apple silicon, `mac-x64.dmg` for Intel |
| Linux | `.AppImage` for any distribution, `.deb` for Debian and Ubuntu |

The installers are not signed with a paid certificate, so your system warns the first time:

- **Windows:** choose More info, then Run anyway.
- **macOS:** try to open the app once, then choose Open Anyway under System Settings, Privacy & Security.
- **Linux:** make the AppImage executable with `chmod +x`.

**Updates:** on Windows and Linux, Git Board downloads new versions by itself and installs them when you restart it. The `.deb` asks for your password first. On macOS a message tells you about a new version, and you download it yourself. Turn this off under Settings, About. Version 0.1.0 can't update itself yet, so install the next version by hand once.

Git Board is built and used on Windows. The macOS and Linux versions are newer and less tested.

## Features

- **Workspace:** a group of repos shown side by side. A repo can be in several.
- **Clone repos:** under Add repos. Paste one or many addresses and choose a folder. Shows how far each is, with a Stop button, and brings in submodules. To set up a new computer or a colleague, Copy repo addresses in the `⋯` menu beside the workspace gives you the list. Sign-in details are left out of it.
- **Workspace from a file:** Save workspace file, in the `⋯` menu beside the workspace, keeps the addresses of its repos with their merge sequences and protected branches. A colleague, or you on a new computer, opens it under Add repos: it clones what isn't there yet and sets everything up. Only open files from people you trust, and check the addresses it lists.
- **Selected repos:** the top row of buttons acts on every ticked repo and reports each result. Repos an action doesn't fit are skipped.
- **Update everything:** in every ticked repo, fetches, pulls every branch that is only behind and runs a merge sequence. A repo that stops at a conflict doesn't hold up the others. One summary at the end, with one button to push what was merged.
- **Commit in several repos:** Commit in the top row makes one commit per ticked repo, with the same message. Write with AI can suggest one from the changes in all of them.
- **Pull requests in several repos:** under More in the top row. Pushes each branch if needed, then opens one page per repo with both branches filled in. On GitHub and GitLab also a shared title and description, with links to the pull requests in the other repos.
- **Switch every repo to one branch:** Switch branch in the top row also lists branches that are only on the remote, such as one a colleague just pushed. New branch can start from those too.
- **More in every ticked repo:** merge one branch into another, delete a branch, clean up finished branches, stash everything and restore it, or undo the last action.
- **Compare in every ticked repo:** under More, Compare branches. Says per repo whether one branch is fully in another, and makes one list of release notes from all of them.
- **Find commits:** in every branch of every repo of the workspace, by message, author or changed code. Choosing one opens it in History.
- **New repo:** under Add repos. Makes an empty one, or turns a folder you already have into one.
- **Tags:** under Branches, and on a commit in History. Tag in the top row gives every ticked repo the same tag. A tag can only be pushed once its commit is on the remote, and a tag that is already there is never replaced.
- **Merge sequence:** saved merge steps, run in order with one button. Pushing is separate. Save several per repo, such as a daily update and a release: with two or more, the Merge tab lists them with what each would merge now, and remembers the one you choose.
- **New commits:** click a branch's `↓` count to see only the commits its remote copy has and it doesn't, with a Pull button. Your current branch isn't affected.
- **Local and remote in History:** Fetch brings in the new commits of every branch without changing yours. History then shows all local branches together with their remote copies, or one branch if you pick it. A commit on one side only says so: `↓ Remote only` is not pulled yet, `↑ Local only` is not pushed yet. The tabs above the list show one side alone. Commits without a mark are on both.
- **Branch graph:** History draws a line per branch, with curves where branches split and merge, and names the branches at their latest commit. The ring is where you are; a hollow dot is a merge. Untick Graph to hide it. It steps aside while you search or look at one side only.
- **Pull all branches:** fetches, then updates every branch that is only behind its remote copy, without switching. Branches with commits on both sides are skipped and named.
- **Undo:** appears after a commit, pull, merge, brought commit or deleted branch, and puts the branches back. An undone commit's changes stay in your files. Works several times in a row, also after a restart, until the result is pushed, the branches move some other way, or two weeks have passed. Uncommitted work is never overwritten.
- **Revert a commit:** open a commit in History to take its changes back with a new commit, also after it was pushed. If later commits changed the same lines, the files are named and you choose whether to resolve it.
- **Recover earlier work:** in a repo's `⋯` menu, and for one branch under Where it was before. Lists where branches were in the past weeks, also deleted ones, from git's own notes. You get something back by making a branch there.
- **Find in History:** by words or commit id, and with Filter by author, days, file or changed text.
- **Compare branches:** in History and in a branch's `⋯` menu. Shows the commits one branch has and another doesn't, and the files that merging would change or that would conflict.
- **Create pull request:** in a branch's `⋯` menu. Pushes the branch if needed, then opens the page of Azure DevOps, GitHub, GitLab or Bitbucket with both branches filled in.
- **Pull requests:** off until you turn it on under Settings, Fetching. Shows the open pull requests of your branches with their checks and reviews, beside each branch and under Today. Also lists the ones that wait for your review, and notifies you when checks fail, a review comes in or someone asks for yours. Check out, under Today and in Search, gets the branch of one you were asked to review and switches to it. From a fork this works on GitHub and GitLab, in a branch such as `pr-12`. Works with GitHub, GitLab, Azure DevOps and Bitbucket, using the sign-in git already has for the repo. Git Board never changes a pull request.
- **Commit part of a file:** open an edited file under Changes and tick the parts or single lines to commit. The rest stays uncommitted. Files that are new, renamed or not UTF-8 text are only committed whole. Write with AI still looks at the whole file.
- **Look before you push:** every push first shows its commits and files, and warns about conflict markers, files over 50 MB and what looks like passwords or keys, in any of the commits going out. It compares with the last fetch. Settings, General can limit it to problems only. The check can miss things.
- **Remembered conflict fixes:** a conflict you resolved before is filled in the same way next time and stays marked as a conflict until you have checked it. Start over brings the conflict back and forgets the fix. This uses git's own `rerere`, which keeps its notes in the repo's `.git/rr-cache`; once that folder exists, git also uses it on the command line. Set `rerere.enabled` to `false` in a repo to turn it off.
- **Keep one version:** beside a file with a conflict. Settles the whole file with one of its two versions, as for a lock file or a picture.
- **File history:** in a repo's `⋯` menu, and above the diff of a file. Follows the file through renames.
- **Who changed each line:** in a repo's `⋯` menu, and above the diff of a file.
- **Diffs:** coloured by language, in one column or side by side. Pictures are shown before and after. Hide spaces leaves out changes in spaces, and More lines shows more around each change.
- **Rebase, cherry-pick and revert:** when one stops at a conflict, also one you started elsewhere, resolve it under Changes, then continue or stop it there.
- **Worktrees:** in a repo's `⋯` menu. Open a second branch in a folder of its own, beside the first, and show it on the board. One with uncommitted changes is never removed.
- **Submodules:** in the `⋯` menu of a repo that has them. Shows which are missing or at another commit, and updates them.
- **Repo settings:** in a repo's `⋯` menu. The name and email for commits in this repo, its remotes and their addresses, and protected branches.
- **Co-authors and template:** in the `⋯` menu beside Commit. Adds people who committed here before, or the repo's own `commit.template`.
- **Picks up where you left off:** unfinished commit messages, ticked files, collapsed and unticked repos, and the place of the window are still there after a restart.
- **Clear sign-in errors:** when a remote refuses, Git Board says what to do. Git's own words are in the activity list.
- **Reorder workspaces:** in the `⋯` menu beside the workspace.
- **Stop:** ends a fetch, pull or push that takes too long.
- **Release notes:** in Compare branches. A list of the commits to edit and copy, which AI can rewrite for users.
- **Search:** `Ctrl+K` (`⌘K` on a Mac) finds branches, repos and actions by a few letters. Settings, Shortcuts lists the other keys.
- **Beside the clock:** closing the window keeps Git Board running, so it can notify you. Quit from the icon's right-click menu. Turn this off, or start Git Board when you sign in (Windows and macOS), under Settings, General.
- **Fix last commit:** under Changes. Changes its message or adds files, only while no other branch or remote has it.
- **Stash some files:** under Changes, Stash sets aside only the ticked files, or everything when all are ticked.
- **Discard changes:** beside a changed file, or for every ticked file in the `⋯` menu beside Commit. What you discard moves to Stashes, marked as discarded, until you delete it there.
- **Restore one file of a stash:** open the stash under Stashes. The stash itself is kept.
- **Git hooks:** when a check of the repo refuses a commit or push, its whole output stays open to read and copy. Stop ends a commit whose checks take too long.
- **Ignore a file:** beside a new file under Changes. Adds it, its folder or its file type to `.gitignore`.
- **Rename a branch, or start one from any commit:** in a branch's `⋯` menu, and on a commit in History. Merge sequences follow the new name; the copy on the remote keeps the old one.
- **Delete a branch:** in its `⋯` menu. Tick the box to delete its copy on the remote too. That is not offered for protected branches or the remote's default branch, and is refused when the copy has commits that are in no other branch or has changed since the last fetch.
- **Clean up:** under Branches. Lists local branches whose commits are all in another branch, that were squashed or rebased into a protected branch or one of your merge sequences, or whose remote copy was deleted, and deletes the ones you tick.
- **Open a commit on its website:** on a commit in History, for GitHub, GitLab, Azure DevOps and Bitbucket.
- **Open in editor or terminal:** Open beside a changed file, and in a repo's `⋯` menu. VS Code, Grok Build (formerly Cursor) or any program you choose, under Settings, Editor.
- **Notifications:** new commits found by automatic fetching, and newly expected conflicts, while another window is in front. Covers the open workspace, or every repo while Today is open. Turn off under Settings, Fetching.
- **My work:** under Today. Your own commits in every repo by day, ready to copy as text. Found by the email address git uses in each repo.
- **Today:** what needs you across all workspaces: merges, conflicts, branches to pull or push, uncommitted files and old stashes.
- **Skip a step:** the switch beside each step on the Merge tab turns it off or on without editing the sequence. It stays that way until you change it.
- **Expected conflicts:** the Merge tab plays the sequence through in a scratch folder and names the files that would conflict before you run it.
- **Where is this commit:** open a commit in History to see which branches have it, and bring it to one that doesn't. Bring several, above the list, does this for many commits at once, all of them or none. If it would conflict, nothing changes until you choose to resolve it.
- **Protected branches:** merging into or pushing one asks first. Set them under a repo's `⋯` menu, Repo settings.

## How a merge sequence works

1. It fetches, then fast-forwards the branches involved if they are only behind their remote copy. If one has diverged it stops.
2. A branch you are not on is merged in the background (`git merge-tree`, `commit-tree`, `update-ref`). Your files and current branch are not touched. Git hooks such as `post-merge` do not run for these merges.
3. The branch you are on is merged with a normal `git merge`.
4. A conflict is found before the branch changes. You choose to resolve it in your editor or stop. Unfinished sequences survive a restart.

## AI (optional)

Off until you choose a provider under Settings, AI: Claude, OpenAI, Google Gemini, or any server that speaks the OpenAI format.

- **Write with AI** suggests a commit message for the ticked files, in the style of the project's recent commits.
- **Fix with AI** suggests a result for each conflict in a file. Only the conflict blocks can change; you review and edit them before anything is written, and the merge is only committed when you continue it.
- **Write with AI** in Release notes sends the commit messages of the comparison, not the code.
- Data is sent only when you click one of these. Files that usually hold secrets (`src/main/ai/privacy.ts`) are never sent, and values that look like passwords are masked.
- Keys are encrypted by the operating system (on Linux this needs a keyring) in `ai-keys.json` beside the settings, and are never part of an export.

## What it never does

Force push, hard reset, throw away changes without keeping them in a stash, start a rebase, delete a remote branch unless you tick that when deleting its local one, replace a tag on the remote, or delete a branch whose commits are in no other branch. Clean up makes one exception, for a branch whose changes are all in another branch as different commits, as after a squash merge.

## Settings

Stored in `settings.json`, in `%APPDATA%\Git Board` on Windows, `~/Library/Application Support/Git Board` on macOS and `~/.config/Git Board` on Linux. The Settings button covers appearance (theme, accent colour, text size, spacing), running in the background, updates, the look before a push, automatic fetching and notifications, the editor, and export and import. Git uses its own credential manager; no git passwords are stored.

## Development

`board.cmd` (Windows) and `board.sh` (macOS, Linux, Git Bash) do everything from one place. Double-click `board.cmd`, or start either without a command, to choose an action from a list:

    .\board setup        install the packages, once
    .\board run          open Git Board
    .\board help         all commands

On macOS and Linux, type `./board.sh` instead of `.\board`. The npm commands behind it work too:

| Command | What it does |
|---|---|
| `npm run dev` | For changing the app: own settings (`Git Board Dev`), developer tools open, compiles and reloads when the code changes |
| `npm run prod` | Your normal board. `npm start` does the same |
| `npm run build` | Quit Git Board first. Windows only. Makes `dist/win-unpacked`, a folder with `Git Board.exe` that runs without Node. Copy the whole folder to use it elsewhere. Same settings as `prod` |
| `npm run dist` | Makes the installers for the system you are on, in `dist` |
| `npm run demo` | Opens the app on invented repos. With `-- --shots docs` it saves the pictures of this page |
| `npm run try-update` | Installs an old test version beside your own, lets it update itself, and removes it again |
| `npm test` | Checks the types and tests the git engine |
| `npm run compile` | Only checks the types and compiles to `out`. The commands above do this first |
| `npm run shortcut` | Windows only. Puts a shortcut on the desktop: to the built app, or to `prod` when nothing was built yet |

Needs Node 22.18 or newer and git 2.38 or newer. After changing the code, run `npm run build` again if the desktop shortcut starts the built app.

To release, work on `dev` with everything committed:

1. `.\board notes` drafts `docs/releases/v<version>.md` from the commits. Rewrite it for users and delete the DRAFT line.
2. `.\board publish` checks everything, asks you to type the version, runs the tests, sets the version, and pushes `dev`, `main` and the tag. `.\board check` only does the checks.

To try an installer without releasing, choose one system under `publish` or `installers`, or type `.\board installers windows`. Your own system is built on your computer. The others are built by GitHub, from a branch such as `try/mac` that is replaced each time; download the result from the run's page. A real release is always made for every system, because installed copies on all of them look for it.

Both take the next small version (0.2.0 to 0.2.1); add `big` for 0.3.0. Don't run `npm version` yourself: the next number comes from what is published. GitHub then tests, builds and publishes it for every system, and installed copies on Windows and Linux update themselves to it. The `latest*.yml` files of a release tell them what to download, so leave those in place.

### Tests

`npm test` runs the git engine against temporary repos. It does not touch your own repos or git settings.

### Code

TypeScript in strict mode, compiled by `tsc` to `out`.

- `src/shared/types.ts`: the data and actions that both sides use. Add a new action here first
- `src/main/git`: the git engine (`run`, `read`, `actions`, `sequence`, `undo`, `compare` and others)
- `src/main/ai`: providers, commit messages, conflict fixes and key storage
- `src/main/api.ts`: every action the window can ask for
- `src/renderer`: the window, one module per panel

## License

[MIT](LICENSE)
