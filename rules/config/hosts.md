# Where a git repo lives

| Host | CI | Who can read | Backups |
|---|---|---|---|
| GitHub, public | Runs free | Anyone | GitHub |
| GitHub, private | Paid beyond the free minutes | Invited people | GitHub |
| A self-hosted server (Gitea, GitLab and so on) | You run the machines that run it | You decide | You |
| A plain repo on your own machine, reached over ssh | None; run checks on the machine | People who can log in to that machine | You |

1. The rule of `contents.md` holds on every host: values outside, procedures public where possible.
2. What the host changes is where CI runs, who can read, and who keeps the backups.
3. Customers' matters may sit better on a host you run yourself (a self-hosted server or a plain repo over ssh), so that no copy sits with a git service, than in a private GitHub repo. Decide per case, and write the reason.
