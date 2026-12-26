# npm 11 install-scripts decision

CI and local installs use npm `11.19.1` (`packageManager` in `package.json`).

npm 11.19.1 skips dependency install scripts that are not listed in `allowScripts`. This repo records an explicit deny for the only package in the lockfile with an install script:

- `unrs-resolver@1.12.2` postinstall (`node postinstall.js`) is **denied** (`allowScripts["unrs-resolver@1.12.2"] = false`).

The deny is safe here: `unrs-resolver` already publishes platform optional bindings, and `npm ci`, `npm run build`, and `npm test` pass without the postinstall. `.npmrc` sets `strict-allow-scripts=true`, so a future dependency with an unreviewed install script fails the install until it is explicitly allowed or denied.
