# Architecture decision records

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-toolchain.md) | Same toolchain and release process as the sister tools | Accepted |
| [0002](0002-typescript-engine.md) | TypeScript engine, native tools as separate programs | Accepted (owner 2026-11-03) |
| [0003](0003-new-repo-no-data.md) | New public repo; adapters, not data | Accepted (owner 2026-11-03) |
| [0004](0004-license.md) | PolyForm Noncommercial 1.0.0 | Superseded by [0014](0014-agpl.md) (2026-12-14) |
| [0005](0005-independent-tools.md) | Tools run independently; bridges are optional | Accepted (owner 2026-11-03) |
| [0006](0006-panel-dataset.md) | A panel is a dataset that proves itself: examples, a file manifest and `verify` | Built (roadmap stage 2) |
| [0007](0007-strict-group-audit.md) | The group audit uses only records that cover a window whole | Accepted (owner 2026-11-10) |
| [0008](0008-ecoregion-map.md) | The region map shades whole RESOLVE ecoregions | Accepted (owner 2026-11-10) |
| [0009](0009-mitogenome-panels.md) | Mitogenome panels are gene windows on one reference | Proposed (maintainers, 2026-11-10) |
| [0010](0010-low-pass-reads.md) | Low-pass reads give a mitogenome first; nuclear data only as likelihoods | Proposed (maintainers, 2026-11-11) |
| [0011](0011-where-reads-are-mapped.md) | Where low-pass reads are mapped | Decided by the owner 2026-11-11: the lab maps, our batch job priced as the fallback (about $0.40 a sample, an estimate) |
| [0012](0012-nuclear-likelihoods.md) | Nuclear relatedness and structure from low-pass genotype likelihoods | Proposed (maintainers, 2026-11-11), design only |
| [0013](0013-hypothesis-chat.md) | Hypothesis chat is a deterministic core with an optional language layer | Core accepted (maintainers, 2026-11-11); language layer undecided |
| [0014](0014-agpl.md) | AGPL 3.0 only | Accepted (owner 2026-12-14, relayed) |
