import { parseNewick } from './newick.js'

/** The node a found answer points to. `id` is the node's number from `parseNewick` on the same text. */
export type MrcaNode = { id: number; label?: string; support?: number; isTip: boolean }

export type MrcaFound = {
  status: 'found'
  node: MrcaNode
  /** The requested tips that were matched, each once, in the order asked. */
  tips: string[]
  /** How many tips (named or not) sit under the node. */
  cladeSize: number
  /** Per requested tip: the branch lengths added up from the node to that tip, or null when any length on the path is missing. */
  pathLengths: { tip: string; length: number | null }[]
  /** Present and true when the node has more than two children, so the order of its splits isn't resolved. */
  polytomy?: true
}

export type MrcaReason = 'unrooted' | 'missing-tip' | 'duplicate-tip-label' | 'too-few-tips'

export type MrcaIndeterminate = {
  status: 'indeterminate'
  reason: MrcaReason
  /** The tips the reason is about, for 'missing-tip' and 'duplicate-tip-label'. */
  tips?: string[]
  /** One plain sentence. */
  message: string
}

export type MrcaReport = MrcaFound | MrcaIndeterminate

/**
 * The most recent common ancestor of some tips on one tree, as the tree states it. Tips are matched by their exact
 * label, never by guesswork. An answer that can't be given is a reported reason, not a best guess:
 * - 'unrooted': `opts.rooted` is false, and an unrooted tree has no ancestor;
 * - 'too-few-tips': fewer than two different tips were asked for;
 * - 'missing-tip': some labels are not tips of this tree (internal node labels don't count);
 * - 'duplicate-tip-label': a label is on more than one tip, so it names no single tip.
 * A malformed tree throws the error from `parseNewick`.
 */
export function mrcaOnTree(newick: string, tips: string[], opts: { rooted: boolean }): MrcaReport {
  const tree = parseNewick(newick)
  const nodes = tree.nodes
  const asked = [...new Set(tips)]
  if (asked.length < 2) return { status: 'indeterminate', reason: 'too-few-tips', message: 'Give at least two different tips: one tip has no common ancestor with anything else.' }
  if (!opts.rooted) return { status: 'indeterminate', reason: 'unrooted', message: 'The tree is unrooted, and an unrooted tree has no ancestor. Root it first (with an outgroup, say) and say so.' }

  const byLabel = new Map<string, number[]>()
  for (const node of nodes) {
    if (node.children.length || node.label === undefined) continue
    const list = byLabel.get(node.label)
    if (list) list.push(node.id)
    else byLabel.set(node.label, [node.id])
  }
  const missing = asked.filter((t) => !byLabel.has(t))
  if (missing.length) return { status: 'indeterminate', reason: 'missing-tip', tips: missing, message: `Not a tip of this tree: ${missing.join(', ')}.` }
  const duplicated = asked.filter((t) => byLabel.get(t)!.length > 1)
  if (duplicated.length) return { status: 'indeterminate', reason: 'duplicate-tip-label', tips: duplicated, message: `On more than one tip, so it names no single tip: ${duplicated.join(', ')}.` }

  // Parents always have lower ids than their children, so one pass gives depths and one reverse pass gives tip counts.
  const depth = new Array<number>(nodes.length).fill(0)
  const tipCount = new Array<number>(nodes.length).fill(0)
  for (const node of nodes) if (node.parent !== null) depth[node.id] = depth[node.parent]! + 1
  for (let k = nodes.length - 1; k >= 0; k--) {
    const node = nodes[k]!
    if (!node.children.length) tipCount[k] = 1
    if (node.parent !== null) tipCount[node.parent] = tipCount[node.parent]! + tipCount[k]!
  }
  const ids = asked.map((t) => byLabel.get(t)![0]!)
  let mrca = ids[0]!
  for (const id of ids.slice(1)) {
    let a = mrca
    let b = id
    while (a !== b) {
      if (depth[a]! >= depth[b]!) a = nodes[a]!.parent!
      else b = nodes[b]!.parent!
    }
    mrca = a
  }

  const found = nodes[mrca]!
  const pathLengths = asked.map((tip, k) => {
    let sum = 0
    for (let at = ids[k]!; at !== mrca; at = nodes[at]!.parent!) {
      const length = nodes[at]!.length
      if (length === undefined) return { tip, length: null }
      sum += length
    }
    return { tip, length: sum }
  })
  return {
    status: 'found',
    node: { id: found.id, ...(found.label !== undefined ? { label: found.label } : {}), ...(found.support !== undefined ? { support: found.support } : {}), isTip: !found.children.length },
    tips: asked,
    cladeSize: tipCount[mrca]!,
    pathLengths,
    ...(found.children.length > 2 ? { polytomy: true as const } : {}),
  }
}
