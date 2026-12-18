# Contributing

Thanks for looking. pingaling is a small project with one maintainer, so here's how to help in a way that lands.

## Issues

Issues are open and welcome:

- **Something's wrong:** what you expected, what happened, and the versions (the watcher's is on its page and in
  the app; the helper's is `pingaling-helper version`).
- **The helper on your distro:** your distro and version, how headscale (or your VPN) is installed, and the output
  of `sudo pingaling-helper --print` with anything private cut out.
- **An idea:** what you're trying to do, and what you do today instead.

Security problems go to [SECURITY.md](SECURITY.md)'s address, never to a public issue.

## Pull requests

Pull requests are welcome too. Small, focused fixes with a test have the best chance: a check that misreads a
distro, a wrong number in an alert, a crash. For anything bigger, open an issue first so we can agree on the shape
before you spend the time.

The maintainers may close any pull request, or take its idea and write their own version of it. Either way, thanks:
a good report or a clear patch is how most fixes start.

### The contribution grant

A pull request is merged only with this box checked in its description (the pull request template has it):

```text
- [x] I wrote this contribution (or have the right to submit it), I license it under this project's license (AGPL-3.0), and I also grant Three Lucky Stars the right to use, change and distribute it under the MIT License.
```

Your contribution joins the project under its license, the AGPL, like everything else here; the MIT grant to
Three Lucky Stars comes on top of that. A check on every pull request looks for the checked box. Pull requests from
the project's own members skip it.

## Before you send one

- Node.js 24 and `wrangler` (see [docs/build-and-run.md](docs/build-and-run.md)). No npm packages, and none to
  add: the watcher, the relay and the helper have zero dependencies on purpose.
- Run the tests for what you touched:

  ```sh
  node watcher/scripts/build.mjs && node watcher/test/harness.mjs
  node --test watcher/node/test/*.test.mjs
  (cd relay && node --test test/*.test.mjs)
  bash helper/test/run.sh
  ```

- Don't commit `watcher/dist/`. Releases rebuild and sign it.
- Keep the house style: plain words in comments and messages, comments that say why rather than what, and US
  English. Examples and test data use the demo world (a server called `homelab`, devices like `macbook-pro` and
  `nas-garage`, documentation IP ranges), never a real network.
- The helper runs as root on other people's servers. Changes there get the closest read: quote every variable,
  check every input from the watcher, and keep it working on bash 3.2.
