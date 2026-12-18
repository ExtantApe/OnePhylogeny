import { getDescendants, getLineage, indexClassification, type Classification, type Id, type LengthUnit, type Phylogeny, type Support, type TaxonConcept } from '@extantape/onetaxonomy-core'
import { parseNewick } from '@extantape/onetaxonomy-import'
import { mrcaOnTree, parseNewick as readNewick, type MrcaReport } from '@extantape/onephylogeny-core'

export type TreeExportOptions = {
  id: Id
  title: string
  version: string
  sources: Id[]
  citation?: string
  /** Whether an outgroup rooted this tree. A tree's nesting alone doesn't make its root known. */
  rooted: boolean
  lengthUnit?: LengthUnit
  sampling?: Phylogeny['sampling']
  /** Names of paired support values, in label order, such as ['SH-aLRT', 'UFBoot']. */
  supportMethods?: string[]
  /** Explicit tip to concept mapping. Unmapped tips stay unmapped: names are never matched by guesswork. */
  conceptsForTip?: (tip: string) => Id[] | undefined
}

type NodeWithSupport = Phylogeny['nodes'][number] & { additionalSupport?: Support[] }

/**
 * Turns a tree into a OneTaxonomy hypothesis, which brings its monophyly checks and views. All support values are
 * kept; the first is the primary one, so viewers that read a single value still show something true.
 */
export function treeToPhylogeny(newick: string, options: TreeExportOptions): Phylogeny {
  const methods = options.supportMethods ?? []
  const phylogeny = parseNewick(newick, {
    id: options.id, title: options.title, version: options.version, sources: options.sources, rooted: options.rooted, internalLabels: 'label',
    ...(options.citation ? { citation: options.citation } : {}),
    ...(options.lengthUnit ? { lengthUnit: options.lengthUnit } : {}),
    ...(options.sampling ? { sampling: options.sampling } : {}),
    ...(options.conceptsForTip ? { mapLabel: (label: string, isTip: boolean) => (isTip ? options.conceptsForTip!(label) : undefined) } : {}),
  })
  const parents = new Set(phylogeny.edges.map((e) => e.parent))
  for (const raw of phylogeny.nodes) {
    const node = raw as NodeWithSupport
    if (!node.label || !parents.has(node.id)) continue
    const parts = node.label.split('/').map((v) => v.trim())
    if (!parts.every((v) => v !== '' && Number.isFinite(Number(v)))) continue
    if (methods.length && parts.length !== methods.length) continue
    const values = parts.map((v, i): Support => ({ value: Number(v), ...(methods[i] ? { method: methods[i] } : {}) }))
    node.support = values[0]!
    if (values.length > 1) node.additionalSupport = values.slice(1)
    delete node.label
  }
  return phylogeny
}

/** What the classification says about two concepts. Never a tree answer. */
export type ClassificationAnswer = {
  id: Id
  version: string
  /** The lowest concept that is, or sits above, both given concepts. Null when no answer can be given: see `reason`. */
  lowestShared: Id | null
  /** That concept's rank as its source states it. Absent when `lowestShared` is null or no rank is stated (see `reason`). */
  rank?: string
  reason?: 'unknown-concept' | 'no-shared-root' | 'rank-not-stated'
  /** For 'unknown-concept': the ids the classification doesn't hold. */
  unknown?: Id[]
}

/** Where the group's tips and the tree's clade part ways. */
export type TreeDifference = {
  differs: boolean
  /** Mapped to the classification's shared group, but not under the tree's MRCA. */
  onlyInClassification: string[]
  /** Under the tree's MRCA, but not mapped to the shared group. These may just be unmapped, not outside the group. */
  onlyInTree: string[]
  note: string
}

export type RelatedOnTree = {
  classification: ClassificationAnswer
  tree: MrcaReport
  /** Null when either side gave no answer, or the group has no mapped tips, so the two can't be compared. */
  differ: TreeDifference | null
}

export type RelateOptions = {
  /** Whether the tree is rooted. An unrooted tree has no ancestor, and the tree answer says so. */
  rooted: boolean
  a: { concept: Id; tips: string[] }
  b: { concept: Id; tips: string[] }
  /** The classification's concepts, for ranks. Without them, or without a stated rank, `rank` is left out. */
  concepts?: readonly TaxonConcept[]
  /**
   * Tip labels for other concepts (siblings, or concepts under the shared group), so the group's tips are all
   * counted when comparing. Tips for `a` and `b` are included already. Tips are only ever linked by what you give here.
   */
  tipsByConcept?: Record<Id, string[]>
}

/**
 * Puts two answers side by side: where a classification places the lowest shared concept of `a` and `b`, and where
 * the most recent common ancestor of their tips falls on one tree. They are never merged, ranked or reconciled:
 * a classification records stated placements, a tree records one hypothesis of common ancestry, and they may differ.
 * Reported rather than guessed: an unknown concept, no shared root, and a shared concept without a stated rank.
 * A malformed tree throws the error from `parseNewick`.
 *
 * `differ` compares the tips mapped to the shared concept (and the concepts under it) with the tips under the tree's
 * ancestor. It can only see the mapping you give, so tips left out show up as `onlyInTree`.
 */
export function relateOnTree(classification: Classification, newick: string, options: RelateOptions): RelatedOnTree {
  const base = { id: classification.id, version: classification.version }
  const tree = mrcaOnTree(newick, [...options.a.tips, ...options.b.tips], { rooted: options.rooted })
  const index = indexClassification(classification)

  const answer = ((): ClassificationAnswer => {
    const known = (id: Id) => index.parent.has(id)
    const unknown = [options.a.concept, options.b.concept].filter((id, k, all) => !known(id) && all.indexOf(id) === k)
    if (unknown.length) return { ...base, lowestShared: null, reason: 'unknown-concept', unknown }
    const la = getLineage(index, options.a.concept)
    const lb = getLineage(index, options.b.concept)
    let shared: Id | null = null
    for (let k = 0; k < Math.min(la.length, lb.length) && la[k] === lb[k]; k++) shared = la[k]!
    if (shared === null) return { ...base, lowestShared: null, reason: 'no-shared-root' }
    const rank = options.concepts?.find((c) => c.id === shared)?.rank
    return { ...base, lowestShared: shared, ...(rank ? { rank } : { reason: 'rank-not-stated' as const }) }
  })()

  return { classification: answer, tree, differ: compare(index, answer, tree, newick, options) }
}

function compare(index: ReturnType<typeof indexClassification>, answer: ClassificationAnswer, tree: MrcaReport, newick: string, options: RelateOptions): TreeDifference | null {
  if (answer.lowestShared === null || tree.status !== 'found') return null
  // A Map, so a concept id such as "__proto__" is only ever a key.
  const mapped = new Map<Id, string[]>(Object.entries(options.tipsByConcept ?? {}))
  for (const side of [options.a, options.b]) mapped.set(side.concept, [...new Set([...(mapped.get(side.concept) ?? []), ...side.tips])])
  const group = new Set<string>()
  for (const concept of [answer.lowestShared, ...getDescendants(index, answer.lowestShared).ids]) for (const t of mapped.get(concept) ?? []) group.add(t)
  if (!group.size) return null

  const parsed = readNewick(newick)
  const clade = new Set<string>()
  const walk = [tree.node.id]
  while (walk.length) {
    const node = parsed.nodes[walk.pop()!]!
    if (node.children.length) for (const c of node.children) walk.push(c)
    else if (node.label !== undefined) clade.add(node.label)
  }
  const onlyInClassification = [...group].filter((t) => !clade.has(t)).sort()
  const onlyInTree = [...clade].filter((t) => !group.has(t)).sort()
  const differs = onlyInClassification.length > 0 || onlyInTree.length > 0
  return {
    differs,
    onlyInClassification,
    onlyInTree,
    note: differs
      ? 'The classification group and the tree clade do not hold the same mapped tips. Both are reported as given: neither is corrected by the other.'
      : 'The classification group and the tree clade hold the same mapped tips.',
  }
}
