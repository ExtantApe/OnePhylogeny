import { describe, expect, it } from 'vitest'
import { indexPhylogeny, isMonophyletic, type Classification, type TaxonConcept } from '@extantape/onetaxonomy-core'
import { relateOnTree, treeToPhylogeny } from '../src/index.js'

const base = { id: 't', title: 'T', version: '1', sources: ['s'], rooted: true }
const newick = '((a:1,b:1)95.1/96:1,(c:1,d:1)80/70:1,out:2);'

describe('treeToPhylogeny', () => {
  const p = treeToPhylogeny(newick, { ...base, supportMethods: ['SH-aLRT', 'UFBoot'], lengthUnit: 'substitutions-per-site' })
  it('keeps every support value, with its method', () => {
    const n = p.nodes.find((x) => x.support?.value === 95.1) as (typeof p.nodes)[number] & { additionalSupport?: unknown }
    expect(n.support).toEqual({ value: 95.1, method: 'SH-aLRT' })
    expect(n.additionalSupport).toEqual([{ value: 96, method: 'UFBoot' }])
    expect(n.label).toBeUndefined()
  })
  it('works with OneTaxonomy monophyly checks', () => {
    const idOf = (l: string) => p.nodes.find((n) => n.label === l)!.id
    const index = indexPhylogeny(p)
    expect(isMonophyletic(index, [idOf('a'), idOf('b')]).status).toBe('monophyletic')
    expect(isMonophyletic(index, [idOf('a'), idOf('c')]).status).toBe('not-monophyletic')
  })
  it('never makes tip names into support, and maps concepts only explicitly', () => {
    const q = treeToPhylogeny('((1:1,2:1)90:1,c:1);', { ...base, conceptsForTip: (t) => (t === 'c' ? ['concept-c'] : undefined) })
    expect(q.nodes.filter((n) => n.label).map((n) => n.label).sort()).toEqual(['1', '2', 'c'])
    expect(q.nodes.find((n) => n.label === 'c')!.concepts).toEqual(['concept-c'])
    expect(q.nodes.find((n) => n.label === '1')!.concepts).toBeUndefined()
  })
  it('leaves labels alone when they do not match the named methods', () => {
    const q = treeToPhylogeny('((a:1,b:1)90/80/70:1,c:1);', { ...base, supportMethods: ['x', 'y'] })
    expect(q.nodes.some((n) => n.label === '90/80/70')).toBe(true)
  })
})

describe('relateOnTree', () => {
  const classification: Classification = {
    id: 'c', title: 'C', version: '2', sources: ['s'],
    placements: [
      { concept: 'order', parent: null },
      { concept: 'family-one', parent: 'order' },
      { concept: 'alpha', parent: 'family-one' },
      { concept: 'gamma', parent: 'family-one' },
      { concept: 'family-two', parent: 'order' },
      { concept: 'epsilon', parent: 'family-two' },
      { concept: 'other-root', parent: null },
    ],
  }
  const concepts = [{ id: 'family-one', acceptedName: 'n1', rank: 'family' }, { id: 'order', acceptedName: 'n2' }] as TaxonConcept[]
  const alpha = { concept: 'alpha', tips: ['Alpha beta'] }
  const gamma = { concept: 'gamma', tips: ['Gamma delta'] }

  it('agrees: the shared family and the tree clade hold the same tips', () => {
    const r = relateOnTree(classification, '((Alpha beta:1,Gamma delta:1)90:1,Epsilon zeta:2);'.replace(/(Alpha beta|Gamma delta|Epsilon zeta)/g, "'$1'"), { rooted: true, a: alpha, b: gamma, concepts })
    expect(r.classification).toEqual({ id: 'c', version: '2', lowestShared: 'family-one', rank: 'family' })
    expect(r.tree).toMatchObject({ status: 'found', cladeSize: 2 })
    expect(r.differ).toMatchObject({ differs: false, onlyInClassification: [], onlyInTree: [] })
  })

  it('disagrees, and reports both without merging them', () => {
    const nwk = "(('Alpha beta':1,'Epsilon zeta':1)80:1,('Gamma delta':1,Extra:1):1);"
    const r = relateOnTree(classification, nwk, { rooted: true, a: alpha, b: gamma, concepts, tipsByConcept: { epsilon: ['Epsilon zeta'], gamma: ['Extra'] } })
    expect(r.classification.lowestShared).toBe('family-one')
    expect(r.tree).toMatchObject({ status: 'found', node: { id: 0 }, cladeSize: 4 })
    expect(r.differ).toMatchObject({ differs: true, onlyInClassification: [], onlyInTree: ['Epsilon zeta'] })
    expect(r.differ!.note).toContain('do not hold the same mapped tips')
  })

  it('reports an unknown concept, no shared root and a missing rank, without guessing', () => {
    const nwk = "(('Alpha beta':1,'Gamma delta':1):1,'Epsilon zeta':1);"
    expect(relateOnTree(classification, nwk, { rooted: true, a: alpha, b: { concept: 'nope', tips: ['Gamma delta'] } }).classification).toEqual({ id: 'c', version: '2', lowestShared: null, reason: 'unknown-concept', unknown: ['nope'] })
    const split = relateOnTree(classification, nwk, { rooted: true, a: alpha, b: { concept: 'other-root', tips: ['Gamma delta'] } })
    expect(split.classification).toMatchObject({ lowestShared: null, reason: 'no-shared-root' })
    expect(split.differ).toBeNull()
    const noRank = relateOnTree(classification, nwk, { rooted: true, a: alpha, b: { concept: 'epsilon', tips: ['Epsilon zeta'] }, concepts })
    expect(noRank.classification).toEqual({ id: 'c', version: '2', lowestShared: 'order', reason: 'rank-not-stated' })
  })

  it('still answers for the classification when the tree can not answer, and can not compare', () => {
    const r = relateOnTree(classification, '((A:1,B:1):1,C:1);', { rooted: false, a: { concept: 'alpha', tips: ['A'] }, b: { concept: 'gamma', tips: ['B'] }, concepts })
    expect(r.classification.lowestShared).toBe('family-one')
    expect(r.tree).toMatchObject({ status: 'indeterminate', reason: 'unrooted' })
    expect(r.differ).toBeNull()
  })

  it('answers with the concept itself when one is the ancestor of the other', () => {
    const r = relateOnTree(classification, '((A:1,B:1):1,C:1);', { rooted: true, a: { concept: 'family-one', tips: ['A'] }, b: { concept: 'gamma', tips: ['B'] }, concepts })
    expect(r.classification).toMatchObject({ lowestShared: 'family-one', rank: 'family' })
  })
})
