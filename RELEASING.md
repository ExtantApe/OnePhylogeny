# Releasing

Same process as every EXTANT APE package. Bump every `packages/*/package.json` to one version, commit as `Release x.y.z`, push the commit to `main`, then tag `vx.y.z` and push the tag. The build job checks that the tagged commit is on `main`, then tests, builds and packs every package. The publish job publishes the packed files straight to npm. No approval step follows, so tag only a release that is ready to be public. Confirm each package with `npm view <package-name>@x.y.z version`.

Every release note opens with a line saying whether it is a security release and what a host must do.

Running the workflow again skips each package whose version is already on npm and publishes the rest, so a rerun can finish a release that stopped partway. If npm can't say whether a version is there, the job fails.

Pushing the `vX.Y.Z` tag publishes, so a session pushes it only after checks and the security review pass. Push the release commit to `main` before the tag. Sessions never run `npm publish` by hand and never handle npm sign-in or tokens.

The owner publishes a new package's first version by hand (`npm publish --access public`), because npm can only trust a workflow for a package that exists. Then the owner sets up trusted publishing once for that package:

```bash
npm trust github <package-name> --repo ExtantApe/OnePhylogeny --file release.yml --allow-publish --allow-stage-publish --yes
```

A new package's trusted publisher is set with this command. It allows direct publishing and names no GitHub environment, matching the trust every existing package has had since 2026-11-28. The publish job must not run in an environment that the trust doesn't name, or npm refuses the upload with E404 (v0.1.0-alpha.11 hit E404 while its publish job ran in one, and was never published).

The first version, `0.1.0-alpha.0`, was published by hand on 2026-11-07. Each package trusts `release.yml` in this repo to publish, over OIDC with provenance and no stored token. Packages publish in dependency order: core, acquire, engine, cli, react, onetaxonomy, onepedigree, payload.

The Mac app is separate: tag `desktop-vx.y.z` after updating `apps/desktop/package.json`, `src-tauri/tauri.conf.json`, `Cargo.toml`, `Cargo.lock` and `CHANGELOG.md`.
