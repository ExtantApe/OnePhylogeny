import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DEFAULT_RULES, parseCuration, type Profile, type SequenceRecord } from '@extantape/onephylogeny-core'
import { profilePaths } from '@extantape/onephylogeny-engine'
import { App } from '../src/App'
import { createPreviewPlatform } from '../src/platform-preview'

const profile: Profile = {
  schemaVersion: 1,
  id: 'example',
  title: 'Example taxon',
  selection: { id: 'example', title: 'Example', taxa: [{ source: 'ncbi-taxonomy', id: '1' }], marker: { kind: 'gene', gene: 'x', synonyms: [], products: [] }, outgroups: [], exclude: [], filters: {} },
  panel: { id: 'example-panel', version: '0.1.0', groups: [{ id: 'north', label: 'North' }, { id: 'south', label: 'South' }], notCovered: [], validatedScope: [], rules: DEFAULT_RULES },
}
const paths = profilePaths(profile.id)
const records: SequenceRecord[] = ['N1', 'S1'].map((accession) => ({
  id: accession, accession, version: `${accession}.1`, publications: [],
  sequenceLength: 300, sequenceSha256: 'example', provenanceClass: 'wild-documented',
}))
const bothGroups = { 'N1.1': { group: 'north' }, 'S1.1': { group: 'south' } }

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const openRecords = async () => {
  const platform = createPreviewPlatform()
  await platform.store.write(paths.profile, JSON.stringify(profile))
  await platform.store.write(paths.latest, 'example-run')
  await platform.store.write(`${paths.run('example-run')}/snapshot.json`, JSON.stringify({ records }))
  await platform.store.write(`${paths.run('example-run')}/outcomes.json`, '[]')
  let runBatch = () => {}
  render(<><button onClick={() => runBatch()}>Run test batch</button><App platform={platform} /></>)
  fireEvent.click(await screen.findByRole('button', { name: profile.id }))
  fireEvent.click(await screen.findByRole('tab', { name: 'Records' }))
  await screen.findByRole('combobox', { name: 'Group of N1.1' })
  // Dispatch from one React event so controlled selects cannot flush between changes.
  const batch = (changes: () => void) => act(async () => {
    runBatch = changes
    fireEvent.click(screen.getByRole('button', { name: 'Run test batch' }))
  })
  return { batch, store: platform.store, saved: async () => parseCuration(await platform.store.read(paths.curation)) }
}

const group = (id: string) => screen.getByRole<HTMLSelectElement>('combobox', { name: `Group of ${id}` })
const selectGroup = (id: string, value: string) => fireEvent.change(group(id), { target: { value } })
const assignGroups = () => {
  selectGroup('N1.1', 'north')
  selectGroup('S1.1', 'south')
}

it('keeps group changes to two records made in the same batch', async () => {
  const { batch, saved } = await openRecords()
  await batch(assignGroups)
  await waitFor(async () => expect((await saved()).records).toEqual(bothGroups))
  expect(group('N1.1').value).toBe('north')
  expect(group('S1.1').value).toBe('south')
})

it('keeps a group and a note set on the same record in the same batch', async () => {
  const { batch, saved } = await openRecords()
  const row = within(screen.getByRole('rowheader', { name: 'N1.1' }).closest('tr')!)
  const note = 'Chimera noted in the paper'
  fireEvent.click(row.getByRole('button', { name: 'Leave out' }))
  const reason = row.getByRole('textbox', { name: 'Reason for leaving out N1.1' })
  fireEvent.change(reason, { target: { value: note } })
  const form = reason.closest('form')!

  await batch(() => {
    selectGroup('N1.1', 'north')
    fireEvent.submit(form)
  })
  await waitFor(async () => expect((await saved()).records['N1.1']).toEqual({
    group: 'north', exclude: true, note,
  }))
  expect(group('N1.1').value).toBe('north')
  expect(row.getByText(`Left out: ${note}`)).toBeTruthy()
})

it('writes changes in order even when the first write is slow', async () => {
  const { batch, store, saved } = await openRecords()
  const write = store.write.bind(store)
  const completed: ReturnType<typeof parseCuration>[] = []
  let started = 0
  let releaseFirst!: () => void
  const firstWrite = new Promise<void>((resolve) => { releaseFirst = resolve })
  vi.spyOn(store, 'write').mockImplementation(async (path, data) => {
    if (path !== paths.curation) return write(path, data)
    if (++started === 1) await firstWrite
    await write(path, data)
    completed.push(parseCuration(data))
  })

  try {
    await batch(assignGroups)
    await waitFor(() => expect(started).toBeGreaterThan(0))
    expect(started).toBe(1)
    expect(completed).toEqual([])
  } finally {
    releaseFirst()
  }

  await waitFor(() => expect(completed.map((curation) => curation.records)).toEqual([
    { 'N1.1': { group: 'north' } },
    bothGroups,
  ]))
  expect((await saved()).records).toEqual(bothGroups)
  expect(group('N1.1').value).toBe('north')
  expect(group('S1.1').value).toBe('south')
})
