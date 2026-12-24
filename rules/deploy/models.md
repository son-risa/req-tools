# How new versions reach the servers

| Model | Example | Where the key is | What GitHub holds |
|---|---|---|---|
| Push: CI delivers the new version | rust-idp: CI deploys to Cloud Run | No key: the cloud trusts GitHub's identity for that repo (Workload Identity Federation) | Only the trust settings |
| Pull: the server fetches the new version | amate: the server fetches a deploy branch | On the server (a read-only deploy key) | Nothing secret |

1. Choose one of the two. Neither keeps a secret in GitHub.
2. Protect the branch the servers take from with the same required checks as main. A version that did not pass the checks then never reaches the servers.
3. With pull, keep on the server: installing the parts, the start and sign-in checks before and after the switch, and the automatic roll back on failure. With push, write where these run (the CI job or the cloud) in the system's operations document.
4. A server that pulls needs no inbound access from GitHub; a push needs the cloud to trust GitHub. Write which in the system's operations document.

## CI

1. A public repo runs CI on GitHub for free; prefer public repos for code you check often.
2. A repo on a self-hosted server or a plain ssh repo has no hosted CI: run the checks on a machine you own, and record the results where the merge decision can see them.
