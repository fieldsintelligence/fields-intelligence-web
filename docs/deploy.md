# Deploy and rollback

Production deploys only from a stable semver tag `vX.Y.Z`. `.github/workflows/deploy-release.yml` runs a no-secrets verify job, then a deploy job that does not run `npm ci`. Pre-release tags such as `v1.0.0-rc.1` are rejected.

## Rollback

The rollback path is a manual redeploy of an older production tag:

1. Choose the last known-good tag, for example `v1.0.7`.
2. Run the **Deploy production release** workflow with `workflow_dispatch` on that tag ref, or push the same tag again if it is not already on the remote.
3. Confirm the production URL in the workflow log.

Do not roll back with `vercel rollback`, `vercel promote`, or `vercel alias`. Those commands are outside the deploy path.

## Secrets

`VERCEL_TOKEN`, `VERCEL_ORG_ID`, and `VERCEL_PROJECT_ID` are passed on the deploy step `env:` only. The Vercel CLI reads `VERCEL_TOKEN` from the environment. Do not pass `--token=` and do not put those values in a workflow-level `env:` block.

Pull request previews skip the deploy job for fork PRs and for Dependabot (`github.actor == 'dependabot[bot]'`). Do not add Vercel credentials as Dependabot secrets.
