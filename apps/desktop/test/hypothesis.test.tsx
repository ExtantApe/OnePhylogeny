import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_RULES, parseFasta, type Profile } from '@extantape/onephylogeny-core'
import { buildPanelFromRun, fetchAndAnchor, runSample, type EngineContext } from '@extantape/onephylogeny-engine'
import { claimFromForm, emptyClaimForm, HypothesisTab } from '../src/HypothesisTab'
import type { Platform } from '../src/platform'
import { createPreviewPlatform, PREVIEW_SAMPLE } from '../src/platform-preview'

// The browser preview's platform: an in-memory store and made-up NCBI answers. No Tauri call is made and no real file is
// touched. Every write after the workspace is built is recorded, because this view must never write.
const ID = 'example'
const profile = {
  schemaVersion: 1, id: ID, title: 'Example taxon, gene x',
  selection: { id: ID, title: 'Example', taxa: [{ source: 'ncbi-taxonomy', id: '1' }], marker: { kind: 'gene', gene: 'x', synonyms: [], products: [] }, outgroups: [{ accession: 'OUT91.1', rationale: 'Already chosen' }], exclude: [], filters: { minLength: 300, maxAmbiguous: 10 } },
  reference: { accession: 'REF1.1' },
  panel: { id: 'example-panel', version: '0.1.0', groups: [{ id: 'north', label: 'North' }, { id: 'south', label: 'South' }], notCovered: [], validatedScope: [], rules: DEFAULT_RULES },
} as unknown as Profile
const curation = () => {
  const records: Record<string, { group: string; site: string; provenanceClass: 'wild-documented' }> = {}
  for (let i = 0; i < 12; i++) records[`N${i}.1`] = { group: 'north', site: `n${i % 4}`, provenanceClass: 'wild-documented' }
  for (let i = 0; i < 9; i++) records[`S${i}.1`] = { group: 'south', site: `s${i % 3}`, provenanceClass: 'wild-documented' }
  return { schemaVersion: 1 as const, records }
}

let platform: Platform
let ctx: EngineContext
const writes: string[] = []
const errors: string[] = []
const attempt = async (_label: string, work: () => Promise<void>) => { try { await work() } catch (e) { errors.push(e instanceof Error ? e.message : String(e)) } }
const show = () => render(<HypothesisTab profile={profile} platform={platform} context={() => ctx} attempt={attempt} busy={false} />)
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
// A field's hint is part of its name, so a label is matched by how it starts.
const field = (label: string) => screen.getByLabelText(new RegExp(`^${label}`))
const pick = (label: string, value: string) => fireEvent.change(field(label), { target: { value } })

beforeAll(async () => {
  platform = createPreviewPlatform()
  const store = platform.store
  const write = store.write
  store.write = async (p, t) => { writes.push(p); return write(p, t) }
  ctx = { store, ncbi: { fetch: platform.fetch, tool: 'test' } }
  await fetchAndAnchor(ctx, profile)
  await buildPanelFromRun(ctx, profile, curation())
  for (const e of parseFasta(PREVIEW_SAMPLE)) await runSample(ctx, profile, e.sequence, e.id)
}, 60_000)
afterEach(() => { cleanup(); errors.length = 0 })

/** Fills the form for "a sample belongs to a group", stating the test first. */
const stateSampleClaim = async (sample: string, group: string) => {
  show()
  await screen.findByRole('option', { name: '0.1.0' })
  pick('Sample name', sample)
  pick('Group', group)
  const before = writes.length
  fireEvent.click(button('State the test'))
  await screen.findByRole('region', { name: 'Stated test' })
  expect(writes.length).toBe(before)
}

describe('claimFromForm', () => {
  const form = (patch: object) => ({ ...emptyClaimForm(), ...patch })
  it('names what is missing, and builds only a complete claim', () => {
    expect(claimFromForm(form({}), 'p')).toEqual({ missing: 'Enter the sample name.' })
    expect(claimFromForm(form({ sample: 's' }), 'p')).toEqual({ missing: 'Pick a group.' })
    expect(claimFromForm(form({ sample: ' s ', group: 'a', version: '2' }), 'p')).toEqual({ claim: { kind: 'sample-in-group', sample: 's', group: 'a', panel: { id: 'p', version: '2' } } })
    expect(claimFromForm(form({ kind: 'groups-distinct', group: 'a', groupB: 'a' }), 'p')).toEqual({ missing: 'Pick two different groups.' })
    expect(claimFromForm(form({ kind: 'groups-distinct', group: 'a', groupB: 'b', window: ' w ' }), 'p')).toEqual({ claim: { kind: 'groups-distinct', a: 'a', b: 'b', window: 'w' } })
    expect(claimFromForm(form({ kind: 'panel-changed-call', sample: 'r', from: '1', to: '1' }), 'p')).toEqual({ missing: 'Pick two different versions.' })
    expect(claimFromForm(form({ kind: 'panel-changed-call', sample: 'r', from: '1', to: '2', group: 'a' }), 'p')).toEqual({ claim: { kind: 'panel-changed-call', sample: 'r', from: { id: 'p', version: '1' }, to: { id: 'p', version: '2' }, group: 'a' } })
    expect(claimFromForm(form({ kind: 'possibly-novel', sample: 'x' }), 'p')).toEqual({ claim: { kind: 'possibly-novel', sample: 'x' } })
  })
})

describe('the Test a claim view', () => {
  it('states the test first, and will not run until it has been stated', async () => {
    show()
    await screen.findByRole('option', { name: '0.1.0' })
    expect(button('State the test').disabled).toBe(true)
    expect(button('Run the test').disabled).toBe(true)
    expect(screen.getByText('Enter the sample name.')).toBeTruthy()
    pick('Sample name', 'north-sample')
    pick('Group', 'south')
    expect(button('State the test').disabled).toBe(false)
    expect(button('Run the test').disabled).toBe(true)
    expect(screen.getByText('None yet. Verdicts aren\'t saved. Closing the app clears this list.')).toBeTruthy()
  })

  it('shows a false claim as refuted, with the finding and the run it rests on, and writes nothing', async () => {
    await stateSampleClaim('north-sample', 'south')
    pick('Panel version', '0.1.0')
    fireEvent.click(button('State the test'))
    const stated = await screen.findByRole('region', { name: 'Stated test' })
    expect(within(stated).getByText(/What each verdict will mean/)).toBeTruthy()
    expect(within(stated).getByRole('table', { name: 'What the test will read' })).toBeTruthy()
    expect(screen.getByRole('status').textContent).toMatch(/Read it, then run it/)
    const before = writes.length
    fireEvent.click(button('Run the test'))
    const verdict = await screen.findByRole('article')
    expect(within(verdict).getByRole('heading', { level: 4 }).textContent).toMatch(/refuted/)
    expect(within(verdict).getByRole('heading', { level: 4 }).textContent).not.toMatch(/not refuted/)
    const cites = within(verdict).getByRole('table', { name: /What this verdict rests on/ })
    // Every citation names its artifact, where inside it, and the run that made it for a result.
    expect(within(cites).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['What it shows', 'Artifact', 'Where in it', 'Run'])
    expect(cites.textContent).toMatch(/findings\.\d/)
    expect(cites.textContent).toMatch(/\d{4}-\d\d-\d\dT[\d-]+Z-sample/)
    expect(verdict.textContent).toMatch(/exploratory/i)
    // The stated test is gone once it has run, and the status says what happened.
    expect(screen.queryByRole('region', { name: 'Stated test' })).toBeNull()
    expect(screen.getByRole('status').textContent).toMatch(/^Verdict: refuted/)
    expect(writes.length).toBe(before)
    expect(errors).toEqual([])
  })

  it('says a true claim is not refuted, and never calls it confirmed', async () => {
    await stateSampleClaim('north-sample', 'north')
    pick('Panel version', '0.1.0')
    fireEvent.click(button('State the test'))
    await screen.findByRole('region', { name: 'Stated test' })
    fireEvent.click(button('Run the test'))
    const verdict = await screen.findByRole('article')
    expect(within(verdict).getByRole('heading', { level: 4 }).textContent).toMatch(/not refuted/)
    expect(document.body.textContent).toMatch(/Not refuted isn't confirmed/)
    expect(document.body.textContent).not.toMatch(/\bconfirmed (the|that|your)/i)
  })

  it('gives the reason and nothing to run for a claim that can\'t be tested', async () => {
    await stateSampleClaim('no-such-sample', 'north')
    const stated = screen.getByRole('region', { name: 'Stated test' })
    expect(within(stated).getByRole('note').textContent).toMatch(/can't be tested with the saved data: .+Nothing will be run/)
    expect(button('Run the test').disabled).toBe(true)
    expect(screen.getByRole('status').textContent).toMatch(/can't be tested/)
  })

  it('reports a tool or data problem when a panel file changes after the test was stated', async () => {
    await stateSampleClaim('north-sample', 'south')
    pick('Panel version', '0.1.0')
    fireEvent.click(button('State the test'))
    await screen.findByRole('region', { name: 'Stated test' })
    const file = `profiles/${ID}/panels/example-panel-0.1.0/panel.fasta`
    const original = await platform.store.read(file)
    try {
      await platform.store.write(file, `${original}\n>extra\nACGT\n`)
      fireEvent.click(button('Run the test'))
      const verdict = await screen.findByRole('article')
      expect(within(verdict).getByRole('heading', { level: 4 }).textContent).toMatch(/tool or data problem/)
    } finally {
      await platform.store.write(file, original)
    }
  })

  it('clears an older stated test when the claim changes, and keeps listed verdicts until cleared', async () => {
    await stateSampleClaim('north-sample', 'north')
    pick('Panel version', '0.1.0')
    fireEvent.click(button('State the test'))
    await screen.findByRole('region', { name: 'Stated test' })
    fireEvent.click(button('Run the test'))
    await screen.findByRole('article')
    pick('Group', 'south')
    pick('Panel version', '0.1.0')
    fireEvent.click(button('State the test'))
    await screen.findByRole('region', { name: 'Stated test' })
    pick('Group', 'north')
    expect(screen.queryByRole('region', { name: 'Stated test' })).toBeNull()
    expect(button('Run the test').disabled).toBe(true)
    expect(screen.getAllByRole('article').length).toBe(1)
    fireEvent.click(button('Clear the list'))
    expect(screen.queryByRole('article')).toBeNull()
  })

  it('offers each claim kind with its own fields, with every field labelled', async () => {
    show()
    await screen.findByRole('option', { name: '0.1.0' })
    pick('Claim', 'groups-distinct')
    for (const l of ['First group', 'Second group', 'Window', 'Panel version']) expect(field(l)).toBeTruthy()
    expect(screen.queryByLabelText(/^Sample name/)).toBeNull()
    pick('Claim', 'panel-changed-call')
    for (const l of ['Record name', 'Older version', 'Newer version', 'Group']) expect(field(l)).toBeTruthy()
    pick('Claim', 'possibly-novel')
    expect(field('Sample name')).toBeTruthy()
    expect(errors).toEqual([])
  })

  it('states a distinct-groups test and runs it, without writing', async () => {
    show()
    await screen.findByRole('option', { name: '0.1.0' })
    pick('Claim', 'groups-distinct')
    pick('First group', 'north')
    pick('Second group', 'south')
    pick('Panel version', '0.1.0')
    const before = writes.length
    fireEvent.click(button('State the test'))
    await screen.findByRole('region', { name: 'Stated test' })
    fireEvent.click(button('Run the test'))
    const verdict = await screen.findByRole('article')
    expect(within(verdict).getByRole('heading', { level: 4 }).textContent).toMatch(/(not )?refuted|untestable with this data/)
    expect(writes.length).toBe(before)
    expect(errors).toEqual([])
  })

  it('asks for panel settings first when the profile has none', () => {
    const { panel: _panel, ...bare } = profile
    render(<HypothesisTab profile={bare as Profile} platform={platform} context={() => ctx} attempt={attempt} busy={false} />)
    expect(screen.getByText('Add groups in the Panel tab and build a panel first.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'State the test' })).toBeNull()
  })

  it('disables its buttons while the app is busy', async () => {
    render(<HypothesisTab profile={profile} platform={platform} context={() => ctx} attempt={attempt} busy={true} />)
    await waitFor(() => expect(button('State the test').disabled).toBe(true))
  })
})

describe('the preview store\'s folder listing', () => {
  it('lists only folders, sorted, and none for a missing one', async () => {
    const folders = await platform.store.folders!(`profiles/${ID}/panels`)
    expect(folders).toEqual(['example-panel-0.1.0'])
    expect(await platform.store.folders!(`profiles/${ID}/profile.json`)).toEqual([])
    expect(await platform.store.folders!('nothing/here')).toEqual([])
  })
})
