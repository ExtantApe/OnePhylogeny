import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { mrcaText, parseTips } from '../src/mrca'

const repo = fileURLToPath(new URL('../../../', import.meta.url))
const cli = `${repo}packages/cli/dist/index.js`
const run = (...a: string[]) => {
  try {
    return { code: 0, stdout: execFileSync('node', [cli, ...a], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }), stderr: '' }
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string }
    return { code: err.status, stdout: err.stdout, stderr: err.stderr }
  }
}
const dir = mkdtempSync(join(tmpdir(), 'mrca-'))
const file = (name: string, text: string) => {
  const path = join(dir, name)
  writeFileSync(path, text)
  return path
}
const tree = file('t.nwk', "(((Alpha:1,Gamma:2)90:3,Epsilon:4):5,Eta:9);\n")
const polytomy = file('p.nwk', '((Alpha,Gamma,Epsilon)x:1,Eta:1);\n')

describe('parseTips', () => {
  it('splits and trims, and refuses an empty piece', () => {
    expect(parseTips('Alpha, Gamma ,Epsilon')).toEqual(['Alpha', 'Gamma', 'Epsilon'])
    expect(() => parseTips('Alpha,,Gamma')).toThrow(/none empty/)
  })
})

describe('mrcaText', () => {
  it('says unlabelled node, leaves out support when there is none, and says unknown for a missing length', () => {
    const text = mrcaText({ status: 'found', node: { id: 1, isTip: false }, tips: ['A', 'B'], cladeSize: 2, pathLengths: [{ tip: 'A', length: null }, { tip: 'B', length: 0.1 + 0.2 }] })
    expect(text).toBe('Most recent common ancestor: unlabelled node\nClade size: 2 tips\nPath length to A: unknown (a branch length is missing)\nPath length to B: 0.3\n')
  })
})

describe('mrca on the command line', () => {
  it('lists the command in help', () => {
    expect(existsSync(cli), 'build the CLI first: pnpm build').toBe(true)
    expect(run('help').stdout).toContain('mrca --tree FILE --tips A,B[,C] [--unrooted] [--json]')
  })

  it('prints one short line per fact', () => {
    const r = run('mrca', '--tree', tree, '--tips', 'Alpha,Gamma')
    expect(r.code).toBe(0)
    expect(r.stdout).toBe('Most recent common ancestor: unlabelled node\nSupport: 90\nClade size: 2 tips\nPath length to Alpha: 1\nPath length to Gamma: 2\n')
  })

  it('flags a polytomy', () => {
    const r = run('mrca', '--tree', polytomy, '--tips', 'Alpha,Gamma')
    expect(r.stdout).toContain('Most recent common ancestor: x\n')
    expect(r.stdout).toContain('more than two branches')
    expect(r.stdout).toContain('Path length to Alpha: unknown')
  })

  it('prints the report as JSON', () => {
    const r = run('mrca', '--tree', tree, '--tips', 'Alpha,Epsilon', '--json')
    expect(r.code).toBe(0)
    expect(JSON.parse(r.stdout)).toMatchObject({ status: 'found', cladeSize: 3, pathLengths: [{ tip: 'Alpha', length: 4 }, { tip: 'Epsilon', length: 4 }] })
  })

  it('exits 1 and says why for an unrooted tree, a missing tip and one tip', () => {
    const unrooted = run('mrca', '--tree', tree, '--tips', 'Alpha,Gamma', '--unrooted')
    expect(unrooted.code).toBe(1)
    expect(unrooted.stdout).toContain('No answer (unrooted)')
    const missing = run('mrca', '--tree', tree, '--tips', 'Alpha,Nope')
    expect(missing.code).toBe(1)
    expect(missing.stdout).toContain('No answer (missing-tip): Not a tip of this tree: Nope.')
    expect(JSON.parse(run('mrca', '--tree', tree, '--tips', 'Alpha', '--json').stdout)).toMatchObject({ status: 'indeterminate', reason: 'too-few-tips' })
    expect(run('mrca', '--tree', tree, '--tips', 'Alpha', '--json').code).toBe(1)
  })

  it('exits 1 with a clear message for a missing file, a bad tree and missing options', () => {
    const none = run('mrca', '--tree', join(dir, 'absent.nwk'), '--tips', 'A,B')
    expect(none.code).toBe(1)
    expect(none.stderr).toContain("Can't read the tree file")
    const bad = run('mrca', '--tree', file('bad.nwk', '((A,B);'), '--tips', 'A,B')
    expect(bad.code).toBe(1)
    expect(bad.stderr).toMatch(/Invalid Newick at position 6/)
    expect(run('mrca', '--tips', 'A,B').stderr).toContain('--tree is required')
    expect(run('mrca', '--tree', tree).stderr).toContain('--tips is required')
    expect(run('mrca', '--tree', tree, '--tips', 'A,,B').stderr).toContain('none empty')
  })
})
