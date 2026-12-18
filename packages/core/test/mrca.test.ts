import { describe, expect, it } from 'vitest'
import { mrcaOnTree, parseNewick, NEWICK_MAX_CHARS } from '../src/index.js'

describe('parseNewick', () => {
  it('reads a tree in parse order, with lengths, tip labels and a numeric internal label as support', () => {
    const t = parseNewick('((Alpha beta:1,Gamma delta:2.5)95:0.5,Epsilon:3)Root;'.replace(/Alpha beta|Gamma delta/g, (m) => `'${m}'`))
    expect(t.root).toBe(0)
    expect(t.nodes.map((n) => n.id)).toEqual([0, 1, 2, 3, 4])
    expect(t.nodes[0]).toEqual({ id: 0, label: 'Root', parent: null, children: [1, 4] })
    expect(t.nodes[1]).toEqual({ id: 1, support: 95, length: 0.5, parent: 0, children: [2, 3] })
    expect(t.nodes[2]).toEqual({ id: 2, label: 'Alpha beta', length: 1, parent: 1, children: [] })
    expect(t.nodes[3]!.length).toBe(2.5)
    expect(JSON.parse(JSON.stringify(t))).toEqual(t)
  })

  it('keeps a non-numeric internal label, and never turns a tip label into support', () => {
    const t = parseNewick('((1:1,2:1)clade:1,3:1);')
    expect(t.nodes[1]!.label).toBe('clade')
    expect(t.nodes[1]!.support).toBeUndefined()
    expect(t.nodes.filter((n) => !n.children.length).map((n) => n.label)).toEqual(['1', '2', '3'])
  })

  it('handles quotes with the doubled-quote escape, comments, whitespace and scientific notation', () => {
    const t = parseNewick(" [a comment]\n( 'it''s (odd); [not a comment]' : 1e-3 [x] ,\tB:2.5E+2 )\n;\n")
    expect(t.nodes[1]!.label).toBe("it's (odd); [not a comment]")
    expect(t.nodes[1]!.length).toBe(0.001)
    expect(t.nodes[2]!.length).toBe(250)
  })

  it('handles polytomies, unnamed tips and missing lengths', () => {
    const t = parseNewick('(A,B,C,);')
    expect(t.nodes[0]!.children).toEqual([1, 2, 3, 4])
    expect(t.nodes[4]).toEqual({ id: 4, parent: 0, children: [] })
    expect(t.nodes[1]!.length).toBeUndefined()
    expect(parseNewick('A;').nodes).toEqual([{ id: 0, label: 'A', parent: null, children: [] }])
  })

  it('refuses malformed text and says where', () => {
    expect(() => parseNewick('((A,B);')).toThrow(/position 6 .*unbalanced parentheses.*never closed/)
    expect(() => parseNewick('(A,B));')).toThrow(/position 5 .*unbalanced/)
    expect(() => parseNewick('(A,B)')).toThrow(/position 5 .*missing ";"/)
    expect(() => parseNewick('(A,B);(C,D);')).toThrow(/position 6 .*after the closing ";"/)
    expect(() => parseNewick('(A,B); junk')).toThrow(/position 7 .*after the closing/)
    expect(() => parseNewick('(A:x,B);')).toThrow(/position 3 .*branch length/)
    expect(() => parseNewick('(A:1e999,B);')).toThrow(/not a finite number/)
    expect(() => parseNewick("('A,B);")).toThrow(/quoted label is never closed/)
    expect(() => parseNewick('(A [oops,B);')).toThrow(/comment is never closed/)
    expect(() => parseNewick('(A B,C);')).toThrow(/unexpected "B"/)
    expect(() => parseNewick('A,B;')).toThrow(/outside any parentheses/)
    expect(() => parseNewick('')).toThrow(/missing ";"/)
    expect(() => parseNewick('(A,\nB\n;')).toThrow(/line 3, column 1/)
  })

  it('refuses text over the size limit, and reads a very deep tree without recursion', () => {
    expect(() => parseNewick('A'.repeat(NEWICK_MAX_CHARS + 1))).toThrow(/too long/)
    const depth = 90_000
    const t = parseNewick(`${'('.repeat(depth)}A${')'.repeat(depth)};`)
    expect(t.nodes).toHaveLength(depth + 1)
    expect(() => parseNewick(`${'('.repeat(100_001)}A${')'.repeat(100_001)};`)).toThrow(/deeper than 100000/)
  })
})

describe('mrcaOnTree', () => {
  const tree = '(((Alpha beta:1,Gamma delta:2)90:3,Epsilon zeta:4)Inner:5,Eta theta:9)Top;'.replace(/(Alpha beta|Gamma delta|Epsilon zeta|Eta theta)/g, "'$1'")

  it('finds the ancestor, its support, clade size and path lengths', () => {
    const r = mrcaOnTree(tree, ['Alpha beta', 'Gamma delta'], { rooted: true })
    expect(r).toEqual({
      status: 'found',
      node: { id: 2, support: 90, isTip: false },
      tips: ['Alpha beta', 'Gamma delta'],
      cladeSize: 2,
      pathLengths: [{ tip: 'Alpha beta', length: 1 }, { tip: 'Gamma delta', length: 2 }],
    })
  })

  it('finds a shared ancestor higher up, with a label, and counts every tip under it', () => {
    const r = mrcaOnTree(tree, ['Alpha beta', 'Epsilon zeta'], { rooted: true })
    expect(r).toMatchObject({ status: 'found', node: { label: 'Inner', isTip: false }, cladeSize: 3 })
    expect((r as { pathLengths: unknown }).pathLengths).toEqual([{ tip: 'Alpha beta', length: 4 }, { tip: 'Epsilon zeta', length: 4 }])
    expect(mrcaOnTree(tree, ['Alpha beta', 'Eta theta'], { rooted: true })).toMatchObject({ node: { id: 0, label: 'Top' }, cladeSize: 4 })
  })

  it('takes tips in any order, ignores a repeated request, and works for three tips', () => {
    const a = mrcaOnTree(tree, ['Gamma delta', 'Alpha beta', 'Gamma delta'], { rooted: true })
    expect(a).toMatchObject({ status: 'found', node: { id: 2 }, tips: ['Gamma delta', 'Alpha beta'] })
    expect(mrcaOnTree(tree, ['Alpha beta', 'Gamma delta', 'Epsilon zeta'], { rooted: true })).toMatchObject({ node: { label: 'Inner' } })
  })

  it('flags a polytomy as soft', () => {
    const r = mrcaOnTree('((A:1,B:1,C:1)x:1,D:1);', ['A', 'B'], { rooted: true })
    expect(r).toMatchObject({ status: 'found', node: { label: 'x' }, cladeSize: 3, polytomy: true })
    expect(mrcaOnTree('((A:1,B:1):1,D:1);', ['A', 'B'], { rooted: true })).not.toHaveProperty('polytomy')
  })

  it('gives null for a path with any missing length, and sums only the lengths it has otherwise', () => {
    const r = mrcaOnTree('((A:1,B)x:1,C:1);', ['A', 'B'], { rooted: true })
    expect((r as { pathLengths: unknown }).pathLengths).toEqual([{ tip: 'A', length: 1 }, { tip: 'B', length: null }])
    const none = mrcaOnTree('((A,B),C);', ['A', 'B'], { rooted: true })
    expect((none as { pathLengths: unknown }).pathLengths).toEqual([{ tip: 'A', length: null }, { tip: 'B', length: null }])
    // The MRCA's own length is not part of any path.
    expect((mrcaOnTree('((A:1,B:1):7,C:1);', ['A', 'B'], { rooted: true }) as { pathLengths: unknown }).pathLengths).toEqual([{ tip: 'A', length: 1 }, { tip: 'B', length: 1 }])
  })

  it('reports an unrooted tree instead of guessing', () => {
    expect(mrcaOnTree(tree, ['Alpha beta', 'Gamma delta'], { rooted: false })).toMatchObject({ status: 'indeterminate', reason: 'unrooted' })
  })

  it('reports missing tips, by name, and does not treat an internal label as a tip', () => {
    expect(mrcaOnTree(tree, ['Alpha beta', 'Nope', 'Inner'], { rooted: true })).toMatchObject({ status: 'indeterminate', reason: 'missing-tip', tips: ['Nope', 'Inner'] })
    expect(mrcaOnTree(tree, ['alpha beta', 'Gamma delta'], { rooted: true })).toMatchObject({ reason: 'missing-tip', tips: ['alpha beta'] })
  })

  it('reports a label on more than one tip', () => {
    expect(mrcaOnTree('((A:1,B:1):1,(A:1,C:1):1);', ['A', 'C'], { rooted: true })).toMatchObject({ status: 'indeterminate', reason: 'duplicate-tip-label', tips: ['A'] })
    expect(mrcaOnTree('((A:1,B:1):1,(A:1,C:1):1);', ['B', 'C'], { rooted: true })).toMatchObject({ status: 'found' })
  })

  it('reports fewer than two distinct tips', () => {
    expect(mrcaOnTree(tree, ['Alpha beta'], { rooted: true })).toMatchObject({ reason: 'too-few-tips' })
    expect(mrcaOnTree(tree, ['Alpha beta', 'Alpha beta'], { rooted: true })).toMatchObject({ reason: 'too-few-tips' })
    expect(mrcaOnTree(tree, [], { rooted: true })).toMatchObject({ reason: 'too-few-tips' })
  })

  it('throws the parser error for a malformed tree', () => {
    expect(() => mrcaOnTree('((A,B);', ['A', 'B'], { rooted: true })).toThrow(/Invalid Newick at position/)
  })
})
