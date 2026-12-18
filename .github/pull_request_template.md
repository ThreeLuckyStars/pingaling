## What this changes

<!-- One or two sentences: what, and why. Link the issue if there is one. -->

## How it was tested

<!-- Which suites you ran, and anything you checked by hand (a distro, a real server, Docker). -->

- [ ] `node watcher/scripts/build.mjs && node watcher/test/harness.mjs`
- [ ] `node --test watcher/node/test/*.test.mjs`
- [ ] `cd relay && node --test test/*.test.mjs`
- [ ] `bash helper/test/run.sh`

## Checklist

- [ ] No npm packages added
- [ ] `watcher/dist/` not committed (releases rebuild and sign it)
- [ ] Examples and tests use the demo world (`homelab`, `macbook-pro`, documentation IP ranges), never a real network

## Contribution grant (required)

<!-- A pull request is merged only with this box checked. See CONTRIBUTING.md. -->

- [ ] I wrote this contribution (or have the right to submit it), I license it under this project's license (AGPL-3.0), and I also grant Three Lucky Stars the right to use, change and distribute it under the MIT License.
