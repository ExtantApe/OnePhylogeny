/**
 * A small, strict Newick reader. It returns plain JSON nodes and never guesses: anything it can't read is an error that
 * says where. It has no dependencies and no recursion, so a very deep tree can't overflow the stack.
 *
 * Read: nested parentheses, `,` lists with any number of children (polytomies), unnamed nodes, quoted labels
 * (`'...'`, with `''` for a quote), `[comments]` (ignored, outside quoted labels), whitespace between tokens, branch
 * lengths after `:` (including `1e-3`) and the closing `;`. An internal node whose label is a plain number is read as a
 * support value and has no label. Underscores are left as they are. Unquoted labels can't hold spaces.
 */

/** Most characters of text read. */
export const NEWICK_MAX_CHARS = 5_000_000
/** Deepest nesting read. */
export const NEWICK_MAX_DEPTH = 100_000

export type NewickNode = {
  /** Numbered from 0 in the order nodes start in the text, so a parent always has a lower id than its children. */
  id: number
  label?: string
  /** Length of the branch leading to this node, when the text gives one. */
  length?: number
  /** From an internal node's label, when that label is a plain number. */
  support?: number
  /** Null for the root. */
  parent: number | null
  /** Empty for a tip. */
  children: number[]
}

export type NewickTree = {
  /** The root's id: always 0. */
  root: number
  nodes: NewickNode[]
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/
const LENGTH = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y
const SPACE = /\s/

export function parseNewick(text: string): NewickTree {
  if (typeof text !== 'string') throw new Error('Newick text must be a string')
  if (text.length > NEWICK_MAX_CHARS) throw new Error(`Newick text is too long: ${text.length} characters, and the limit is ${NEWICK_MAX_CHARS}`)
  const src = text.replace(/^\uFEFF/, '')
  const n = src.length
  let i = 0

  const fail = (message: string, at = i): never => {
    let line = 1
    let col = 1
    for (let k = 0; k < at && k < n; k++) {
      if (src[k] === '\n') {
        line++
        col = 1
      } else col++
    }
    throw new Error(`Invalid Newick at position ${at} (line ${line}, column ${col}): ${message}`)
  }

  /** Skips whitespace and [comments]. */
  const skip = () => {
    for (;;) {
      while (i < n && SPACE.test(src[i]!)) i++
      if (src[i] !== '[') return
      const start = i
      const close = src.indexOf(']', i + 1)
      if (close < 0) fail('a "[" comment is never closed', start)
      i = close + 1
    }
  }

  const nodes: NewickNode[] = []
  const stack: number[] = []
  const make = (): NewickNode => {
    const parent = stack.length ? stack[stack.length - 1]! : null
    const node: NewickNode = { id: nodes.length, parent, children: [] }
    nodes.push(node)
    if (parent !== null) nodes[parent]!.children.push(node.id)
    return node
  }

  /** Reads an optional label and an optional `:length` for a node. */
  const tail = (node: NewickNode) => {
    skip()
    let label: string | undefined
    if (src[i] === "'") {
      const start = i
      i++
      let out = ''
      for (;;) {
        if (i >= n) fail('a quoted label is never closed', start)
        if (src[i] === "'") {
          if (src[i + 1] === "'") {
            out += "'"
            i += 2
            continue
          }
          i++
          break
        }
        out += src[i]
        i++
      }
      label = out
    } else {
      const start = i
      while (i < n && !'(),:;[]\''.includes(src[i]!) && !SPACE.test(src[i]!)) i++
      if (i > start) label = src.slice(start, i)
    }
    skip()
    if (src[i] === ':') {
      i++
      skip()
      LENGTH.lastIndex = i
      const m = LENGTH.exec(src)
      if (!m) fail('expected a branch length after ":"')
      const value = Number(m![0])
      if (!Number.isFinite(value)) fail(`branch length ${m![0]} is not a finite number`)
      node.length = value
      i += m![0].length
    }
    if (label !== undefined && label !== '') {
      if (node.children.length && NUMBER.test(label.trim())) node.support = Number(label)
      else node.label = label
    }
  }

  let expectNode = true
  for (;;) {
    skip()
    if (expectNode) {
      if (src[i] === '(') {
        const node = make()
        stack.push(node.id)
        if (stack.length > NEWICK_MAX_DEPTH) fail(`nesting is deeper than ${NEWICK_MAX_DEPTH} levels`)
        i++
        continue
      }
      tail(make())
      expectNode = false
      continue
    }
    if (i >= n) {
      if (stack.length) fail(`unbalanced parentheses: ${stack.length} "(" never closed, and the ";" is missing`)
      fail('missing ";" at the end of the tree')
    }
    const c = src[i]!
    if (c === ',') {
      if (!stack.length) fail('"," outside any parentheses')
      i++
      expectNode = true
    } else if (c === ')') {
      if (!stack.length) fail('unbalanced parentheses: ")" has no matching "("')
      const node = nodes[stack.pop()!]!
      i++
      tail(node)
    } else if (c === ';') {
      if (stack.length) fail(`unbalanced parentheses: ${stack.length} "(" never closed before ";"`)
      i++
      skip()
      if (i < n) fail('unexpected text after the closing ";" (only one tree is read)')
      return { root: 0, nodes }
    } else fail(`unexpected "${c}"`)
  }
}
