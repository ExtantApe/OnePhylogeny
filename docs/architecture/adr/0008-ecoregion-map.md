# 0008: The region map shades whole RESOLVE ecoregions

**Status.** Accepted by the owner, 2026-11-10 (relayed verbatim: "Ecoregions (Recommended)", which read: "Shade public RESOLVE Ecoregions 2017 outlines (CC BY 4.0, about 850 worldwide), with each group tagged by ecoregion ID. Generalized and citable; about 10-20 MB, loaded only when a map shows.").

**Context.** Panels hold region names and never geometry (P9, P30), so a region map needs shapes from somewhere, without bringing back the sites the panel was built to hide.

**Decision.**

- Each panel group may carry `ecoregions`: the RESOLVE Ecoregions 2017 IDs (`ECO_ID`) its region covers. The panel's curators choose them, and they're sealed into the panel with everything else.
- `RegionMap` in the React package shades those ecoregions in the group's colour, with neighbouring ecoregions in gray for context.
- `scripts/ecoregions.mjs` builds the outlines from the official release, simplified to about 8 MB. Hosts serve the file only where a map shows.
- The credit line (Dinerstein et al. 2017; RESOLVE Ecoregions 2017, CC BY 4.0) is always drawn with the map.

**Consequences.**

- A map is never finer than the ecoregions tagged, and those are whole ecoregions, often larger than any sampled area. Tagging is a curation decision that needs review, like a group's region name.
- The outlines aren't shipped in the npm packages, to keep them small.
- The Mac app carries them inside the app bundle (2026-11-10): its release workflow builds them with `scripts/ecoregions.mjs`, and the app reads them from its resources only when a panel with tags is shown. That leaves people nothing to fetch, build or point at, and nothing is downloaded on their machine. Each `.dmg` is about 8 MB bigger for it. A local build without the file still runs and says the map can't be drawn.
- The redfoot panel 0.7.1 has no tags yet. A proposal is in the data repo for review.

## Addendum, 2026-11-30: a paler tone for thin evidence

**Status.** Decided by the owner, 2026-11-30 (relayed): some ecoregions in a group have thin sampling evidence and are shaded lighter than the rest of that group's zones.

**Decision.**

- A group may carry `paleEcoregions`, a subset of its `ecoregions`. `validatePanel` refuses any other ID (`bad-pale-ecoregion`). The curators choose them, and they're sealed with the panel. A panel without them has the same checksum and the same map as before.
- `RegionMap` mixes the group's colour 60% toward white and draws a near-black dashed outline. A legend line, the map's accessible name, each zone's title and the table say these zones have less evidence.
- A shared ecoregion is pale only when every group that tags it marks it pale. Otherwise it takes the colour of the first group with the usual evidence there, and the title and table still name the group whose evidence is thin.
- The mark changes how a zone is drawn and described. It never changes how a sample is compared.

**Contrast.** Computed for the seven group colours and the overflow gray, the pale and full fills differ by only 1.6:1 to 3.1:1, and a pale fill on a white or light context background by as little as 1.03:1. The dashes and the words therefore carry the difference. The near-black outline is at least 9.4:1 against every pale fill, 17.4:1 against white and 13.1:1 against the light context fill. In dark themes the pale fills are at least 6.9:1 against the background and context fills, so the zone's edge comes from the fill.
