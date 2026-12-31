# Choosing between merge sequences

**Why:** a repo can hold several merge sequences, for example a daily update and a release. Adding a second one was hidden in the editor, the dropdown showed only names, and the choice was lost on restart.

**What the user sees** on the Merge tab:

    Merge sequence                    + New   Edit
     (•) Daily update    12 commits to merge
     ( ) Release         conflict expected in 2 files
     ( ) Hotfix          Up to date
     develop → feature-a → feature-b
     [ Run sequence ]

- The list is visible once a repo has two or more sequences. With only one, its name stands beside the heading and there is no list. Choosing a row shows its steps, and Run sequence runs it.
- Each row says what would happen now, from the previews and forecasts that are already loaded.
- + New opens the editor with a new sequence. Nothing is kept if it is cancelled.
- Each repo remembers its choice after a restart. If the chosen sequence is deleted, the first one is used.
- While a merge is stopped at a conflict or running, the choice is locked.

**Not included:** suggesting sequences, or changing the windows that run one in several repos.

## Approaches

1. **Visible list on the Merge tab (chosen).** Compare and choose in one place. Takes a line per sequence.
2. Keep the dropdown and only add a New button. Smaller, but sequences still can't be compared.
3. A separate window for choosing. Room for detail, but one more step before every run.

## Builder's calls

- The choice is stored in the repo's settings as the sequence's id, so renaming or reordering keeps it.
- Opening a sequence from Today also chooses it, as before.
- During a stopped merge, the marked row is the sequence being run, or none if it is no longer saved.
