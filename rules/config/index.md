# Configuration management rules: index

Read this folder only when you create, rename or archive a repo, change who can see a repo, add a value that must not be public (a key, an address, an ID), or take changes in from an upstream project. Work on a system's requirements does not need it.

Open only the one file you need:

| File | Read it when |
|---|---|
| `contents.md` | You decide what goes in a repo, and whether it is public |
| `hosts.md` | You choose where a git repo lives (GitHub public or private, a self-hosted server, a plain repo over ssh) |
| `upstream.md` | Your repo carries changes on top of an upstream project, and you take in its new commits |

Where a system's requirements, promises and documents go is decided in `../../placement.md`; these files do not repeat it.

Rule 0. Before you make a private place for anything, check whether the values can be moved out instead. First look at how another system you already run solves the same thing.

Why rule 0: we once planned a private copy of a public repo to hide its operations. A look at a second system showed that its deploy keeps no key in GitHub at all, and the first system's server already pulled its code with a key kept on the server. What needed hiding was a handful of values, not the repo. Finding this took a step-by-step comparison of something we already had.
