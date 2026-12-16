# Contributing to AgyPrism

Issues and pull requests are welcome in English or Chinese.

- **Branches**:
  - `dev` is the default integration branch. Branch off `dev` (e.g. `feat/*`, `fix/*`, `docs/*`) and open PRs targeting `dev` (squash-merged; CI checks run automatically).
  - `master` is the release branch and only accepts merge PRs from `dev`. Merging `dev` into `master` automatically builds and publishes the 3 platform zips (`darwin-universal`, `windows-universal`, `linux-universal`) + `SHA256SUMS` as a GitHub Release `vX.Y.Z`.
  - No direct or force pushes to `dev` or `master`.
- **Commits & PR titles**: Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat|fix|perf|refactor|docs|test|build|chore(scope): summary`).
- **Zero-config local toolchain** (Python 3.10+ stdlib only, Go, optional Node.js):

```bash
python dev.py doctor            # Inspect local toolchain
python dev.py check --changed   # Static hygiene, JSON/JS/Python syntax, ruleset sync
python dev.py test              # Go vet, Go tests, Node behavioral tests
python dev.py ci                # Full local CI (includes cross-OS go vet)
python dev.py package --no-sign # Rehearse 3-platform zip packaging locally
```

- Enable opt-in local Git hooks with `git config core.hooksPath .githooks`.
- Release preparation (maintainers): bump `var Version` in `assets.go` on `dev`, verify `python dev.py check --version` prints `VERSION_OK`, then open a merge PR `dev` -> `master`.
- Security vulnerabilities must be reported privately via [SECURITY.md](SECURITY.md).
- By submitting a pull request you agree to license your contribution under the [MIT License](LICENSE).
