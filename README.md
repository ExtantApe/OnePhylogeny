# OnePhylogeny

<picture><source media="(prefers-color-scheme: dark)" srcset="brand/oneorigin/marks/onephylogeny-dark.svg"><img src="brand/oneorigin/marks/onephylogeny-light.svg" alt="" width="96" height="96"></picture>

A source-available, species-agnostic framework for acquiring sequence evidence, building reference panels and testing samples against them, with provenance and honest uncertainty. For developers, labs, researchers and keepers.

> **Status: early alpha.** The packages are on npm as `0.1.0-alpha.14` versions, and the Mac app is on GitHub Releases. About 700 automated tests pass: 385 in core, 80 each in the engine and the Payload plugin, and the rest across the command line, NCBI acquisition, React views, bridges and the Mac app's interface. The Payload plugin's Postgres tests run only when a database is given, so CI skips them. Results haven't been forensically validated, the rule values aren't calibrated on real data, and the Mac app isn't notarized. See [limitations](docs/architecture/limitations.md) and [the roadmap](docs/architecture/roadmap.md).

OnePhylogeny is part of the [OneOrigin suite](docs/oneorigin/README.md): four independent tools, with no subscriptions, that work alone or together.

| Tool | Question it answers |
| --- | --- |
| [OneTaxonomy](https://github.com/ExtantApe/OneTaxonomy) | What do sources claim, and how do we browse those classifications and trees? |
| [OneLineage](https://github.com/ExtantApe/OneLineage) | Not built yet: the tree of life |
| **OnePhylogeny** | Given DNA, what does the evidence support, and where does this sample fit? |
| [OnePedigree](https://github.com/ExtantApe/OnePedigree) | How is this individual related to known relatives? |

## Principles

- **Species agnostic.** No taxon, gene, region or threshold is hardcoded. A test fails if package source names a taxon.
- **Everything is programmatic and saved.** Profiles describe a run; runs are immutable records of what actually happened.
- **Evidence is traceable.** Every record keeps its accession version, hash, publication and provenance class.
- **Honest results.** Results are candidate sets, including `not_evaluable`; no shared sites never means excluded.
- **Your sources, your choice.** OnePhylogeny ships adapters for the sources you pick, and no data or panels of its own.

The full rules are in [scientific invariants](docs/architecture/scientific-invariants.md).

## Packages

| Package | What it does |
| --- | --- |
| [`@extantape/onephylogeny-core`](packages/core) | Records, GenBank and FASTA parsing, pure TypeScript reference anchoring, gates, haplotypes, panels, sample evaluation, hold-out validation. No dependencies |
| [`@extantape/onephylogeny-acquire`](packages/acquire) | NCBI searches and downloads with safe retries; outgroup suggestions outward through the taxonomy; SRA, BioSample and NCBI Datasets listings, and GBIF, iDigBio and BOLD counts, never coordinates |
| [`@extantape/onephylogeny-engine`](packages/engine) | Runs from profiles: fetch, anchor, gate, build panels, test samples, build trees, with immutable records and logs |
| [`@extantape/onephylogeny-cli`](packages/cli) | The `onephylogeny` command |
| [`@extantape/onephylogeny-react`](packages/react) | Sample results and reasons, coverage, validation, logs, trees and a compact lineage card |
| [`@extantape/onephylogeny-onetaxonomy`](packages/onetaxonomy) | Optional: exports trees as OneTaxonomy phylogenies |
| [`@extantape/onephylogeny-onepedigree`](packages/onepedigree) | Optional: checks results against OnePedigree maternal lines |
| [`@extantape/payload-plugin-onephylogeny`](packages/payload) | Payload: immutable panels and reviewed, released results |
| [`apps/desktop`](apps/desktop) | OnePhylogeny for Mac (Tauri 2) |

The Mac app is built from `apps/desktop` and isn't on npm.

## Install

You need Node 22 or later. To use the command line, install it globally:

```bash
npm install -g @extantape/onephylogeny-cli
```

To work from a clone of this repository, use pnpm (see [Develop](#develop)). The Mac and Windows apps are under [Install the app](#install-the-app).

## Use it

```bash
onephylogeny outgroups --workspace DIR --profile ID   # suggest outgroups outward from the ingroup
onephylogeny fetch     --workspace DIR --profile ID   # download, anchor, gate; write the sheet and log
onephylogeny panel     --workspace DIR --profile ID   # build and validate a panel
onephylogeny test      --workspace DIR --profile ID --fasta sample.fasta
onephylogeny tree      --workspace DIR --profile ID   # needs IQ-TREE
onephylogeny trace     --workspace DIR --profile ID --type T --key K   # everything that produced an artifact
onephylogeny sources   --taxon NAME_OR_TAXID   # what SRA, NCBI Datasets, GBIF, iDigBio and BOLD list; counts only, never coordinates
```

These commands each read a profile and a workspace folder. For a first run on example data, offline, follow the [tutorial](docs/tutorial.md). From a clone, the tutorial runs the built command as `node packages/cli/dist/index.js`.

A profile is plain JSON and holds every choice: taxa, marker, reference, filters, outgroups, groups and rules. `onephylogeny help` lists all 23 commands, including curation sheets, hypothesis checks, panel comparison and verification, reports, Sanger reads, SNP comparisons and the most recent common ancestor of tips on one tree.

`sources` needs the network and no profile. It lists and counts, and downloads nothing: SRA runs, genome assemblies, and how many GBIF, iDigBio and BOLD records there are by country. These say what exists, not where any animal came from. A service that doesn't answer is named and the command exits 1, so a missing count never reads as zero. The Mac app shows the same under Public data in the Study tab, when you press its button.

## Install the app

### Mac

Download the latest `.dmg` from this repository's [Releases](https://github.com/ExtantApe/OnePhylogeny/releases) page (tags `desktop-v*`) and drag OnePhylogeny to Applications. The app isn't notarized, so macOS blocks the first launch. Use either way past the warning:

- **System Settings:** try to open the app once, then go to System Settings > Privacy & Security, scroll down, click **Open Anyway**, and click **Open** when the warning comes back. Apple says to do this only for an app you trust.
- **Terminal:** `xattr -dr com.apple.quarantine "/Applications/OnePhylogeny.app"`

### Windows

Download the latest `x64-setup.exe` from the same [Releases](https://github.com/ExtantApe/OnePhylogeny/releases) page and run it. It installs for your account only and doesn't need administrator rights. The installer isn't signed yet, so Windows SmartScreen may say it protected your PC: click **More info**, then **Run anyway**. Do this only for an installer you downloaded from that page. Uninstall it from Settings > Apps. The Windows app doesn't look for IQ-TREE yet, so tree building needs the Mac app or the command line for now.

It can't update itself yet: download the newest `.dmg` or installer to update.

## Develop

From a clone of this repository (Node 22 or later, pnpm):

```bash
pnpm install
pnpm build
pnpm --filter onephylogeny-desktop app:dev   # the Mac app
pnpm --filter @extantape/onephylogeny-playground build   # every view on invented data: open apps/playground/dist/index.html
pnpm --filter onephylogeny-desktop dev       # browser preview with made-up data
```

## Test it

```bash
pnpm build && pnpm typecheck && pnpm test
```

A pass is every step exiting 0 with no failing test. This is the order CI runs them in, because packages test against each other's built output. CI also runs a leak check, `bash scripts/leak-check.sh`, and `node --test scripts/oneorigin.test.mjs`.

## Documentation

- [Tutorial](docs/tutorial.md): build a panel, test samples and read a report on example data, offline, then the [concept pages](docs/concepts/README.md)
- [Architecture](docs/architecture/architecture.md), [data schema](docs/architecture/data-schema.md), [technical decisions](docs/architecture/adr/README.md), [owner decisions](docs/architecture/decisions.md)
- [The OneOrigin suite](docs/oneorigin/README.md) and its [guidelines](docs/oneorigin/guidelines.md)
- [Analysis protocol](docs/architecture/analysis-protocol.md): what results can claim, and the rules fixed before testing
- [Roadmap](docs/architecture/roadmap.md), [phase plan](docs/architecture/phase-plan.md), [limitations](docs/architecture/limitations.md)

Changes are listed in the [changelog](CHANGELOG.md).

## Citing

If OnePhylogeny helps your research, cite it from `CITATION.cff`. GitHub's **Cite this repository** button reads the same file. There's no DOI yet.

## Contributing

Work on a branch and open a pull request. CI must pass before it can merge. The project that owns this repo reviews and merges every pull request. Code from outside contributors comes by pull request too. Update this README in the same pull request when a change makes it wrong. Studio standards are at [github.com/ExtantApe/standards](https://github.com/ExtantApe/standards).

## License

AGPL 3.0 only (AGPL-3.0-only). Copyright (C) 2026 EXTANT APE. See [LICENSE](LICENSE) and [NOTICE](NOTICE). This is an open source license. Data you import keeps its own license. This software is research tooling and is not forensically validated.

### What this means for you

A plain summary, not the license itself. The LICENSE file is what counts.

- **Researchers, keepers, students and hobbyists:** use it for anything, free. Changes you keep to yourself stay yours.
- **If you share or sell a copy, changed or not:** give everyone who gets it the full source code under AGPL 3.0, and keep the copyright and license notices.
- **If you run a changed copy that people use over a network,** such as a website, a Payload site or an app that talks to your server: offer those people the source of your changed version under AGPL 3.0. Running it unchanged needs nothing extra.
- **If you build it into a larger program and share or host that:** the larger program generally has to be AGPL 3.0 too.
- **Businesses:** you can use it on these terms, commercial use included. To keep your changes private, ask EXTANT APE about a separate license.
- **Earlier releases:** versions published under PolyForm Noncommercial 1.0.0 stay under it, and the first commit stays under Apache-2.0.
