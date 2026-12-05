import { useEffect, useId, useState, type ReactNode } from 'react'
import { HYPOTHESIS_VERDICTS, type HypothesisCitation, type HypothesisClaim, type HypothesisClaimKind, type PanelVersion, type Profile } from '@extantape/onephylogeny-core'
import { runHypothesis, testHypothesis, type EngineContext, type HypothesisOutcome, type HypothesisPlan } from '@extantape/onephylogeny-engine'
import type { Platform } from './platform'

/**
 * Hypothesis tests (roadmap stage 9, ADR 0013). A person picks one of four closed claims, reads the stated test, and only
 * then runs it. Everything here reads saved panels and results: nothing is built, fetched, written or sent, and no model
 * is called. The verdicts listed are this session's. They aren't saved anywhere, so closing the app clears them.
 */

const KINDS: { id: HypothesisClaimKind; label: string }[] = [
  { id: 'sample-in-group', label: 'A sample belongs to a group' },
  { id: 'groups-distinct', label: 'Two groups are distinct in a window' },
  { id: 'panel-changed-call', label: 'A newer panel version changed the call for a record' },
  { id: 'possibly-novel', label: 'A sample is possibly novel' },
]

export type ClaimForm = { kind: HypothesisClaimKind; sample: string; group: string; groupB: string; window: string; version: string; from: string; to: string }
export const emptyClaimForm = (): ClaimForm => ({ kind: 'sample-in-group', sample: '', group: '', groupB: '', window: 'whole', version: '', from: '', to: '' })

/** The form as one structured claim, or the reason it isn't complete yet. */
export function claimFromForm(form: ClaimForm, panelId: string | undefined): { claim: HypothesisClaim } | { missing: string } {
  const sample = form.sample.trim()
  const named = (v: string): PanelVersion | undefined => (v && panelId ? { id: panelId, version: v } : undefined)
  const panel = named(form.version)
  switch (form.kind) {
    case 'sample-in-group':
      if (!sample) return { missing: 'Enter the sample name.' }
      if (!form.group) return { missing: 'Pick a group.' }
      return { claim: { kind: 'sample-in-group', sample, group: form.group, ...(panel ? { panel } : {}) } }
    case 'groups-distinct':
      if (!form.group || !form.groupB) return { missing: 'Pick two groups.' }
      if (form.group === form.groupB) return { missing: 'Pick two different groups.' }
      if (!form.window.trim()) return { missing: 'Enter the window.' }
      return { claim: { kind: 'groups-distinct', a: form.group, b: form.groupB, window: form.window.trim(), ...(panel ? { panel } : {}) } }
    case 'panel-changed-call': {
      const from = named(form.from)
      const to = named(form.to)
      if (!sample) return { missing: 'Enter the record name.' }
      if (!from || !to) return { missing: 'Pick the two panel versions.' }
      if (form.from === form.to) return { missing: 'Pick two different versions.' }
      return { claim: { kind: 'panel-changed-call', sample, from, to, ...(form.group ? { group: form.group } : {}) } }
    }
    case 'possibly-novel':
      if (!sample) return { missing: 'Enter the sample name.' }
      return { claim: { kind: 'possibly-novel', sample, ...(panel ? { panel } : {}) } }
  }
}

const short = (hash: string) => hash.replace(/^(sha256:)?([0-9a-f]{12})[0-9a-f]{52}$/, (_, p = '', h) => `${p}${h}…`)

/** What a verdict or a stated test rests on, one row each: the artifact, where inside it, the run, and what it shows. */
function Citations({ items, caption }: { items: HypothesisCitation[]; caption: string }) {
  return (
    <div className="scroll">
      <table className="ophy-table hypothesis-citations">
        <caption>{caption}</caption>
        <thead><tr><th scope="col">What it shows</th><th scope="col">Artifact</th><th scope="col">Where in it</th><th scope="col">Run</th></tr></thead>
        <tbody>
          {items.map((c, i) => (
            <tr key={i}>
              <th scope="row">{c.rests}</th>
              <td>{c.artifact.type} <code title={c.artifact.key}>{short(c.artifact.key)}</code></td>
              <td>{c.path ?? 'The whole artifact'}</td>
              <td>{c.run ?? 'Not a run result'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Notes({ notes, label }: { notes: string[]; label: string }) {
  if (!notes.length) return null
  return <><h5>{label}</h5><ul>{notes.map((n, i) => <li key={i}>{n}</li>)}</ul></>
}

/** The stated test, before it runs. */
export function StatedTestView({ plan }: { plan: HypothesisPlan }) {
  const s = plan.stated
  return (
    <div role="region" aria-label="Stated test" className="hypothesis-plan">
      <p><strong>Claim:</strong> {s.claimText}.</p>
      {!s.testable
        ? <p className="error" role="note">This can't be tested with the saved data: {s.reason}. Nothing will be run.</p>
        : <>
          <p><strong>Method:</strong> {s.method!.function}{s.method!.calibrated === false ? ' (uncalibrated)' : ''}.</p>
          <p><strong>Rule:</strong> {s.method!.rule}.</p>
          <h5>What each verdict will mean</h5>
          <ul>{HYPOTHESIS_VERDICTS.filter((v) => s.outcomes?.[v]).map((v) => <li key={v}><strong>{v}:</strong> {s.outcomes![v]}.</li>)}</ul>
          <p className="muted">Not refuted never means confirmed.</p>
        </>}
      {s.uses.length > 0 && <Citations items={s.uses} caption={s.testable ? 'What the test will read' : 'What was looked at'} />}
      <Notes notes={plan.notes} label="Notes from loading" />
    </div>
  )
}

/** One verdict, with the test it ran, what it rests on and its limits. The verdict is written out, never shown by colour alone. */
export function VerdictView({ outcome }: { outcome: HypothesisOutcome }) {
  const heading = useId()
  return (
    <article className="hypothesis-verdict" aria-labelledby={heading}>
      <h4 id={heading}>{outcome.plan.claimText}: <span className="badge">{outcome.verdict}</span></h4>
      <p>{outcome.explanation}</p>
      {outcome.calibrated === false && <p className="muted">The rule behind this verdict is uncalibrated, so it is weak evidence.</p>}
      {outcome.citations.length > 0 && <Citations items={outcome.citations} caption={`What this verdict rests on: ${outcome.plan.claimText}`} />}
      {outcome.diagnostics && outcome.diagnostics.length > 0 && <><h5>Problems found</h5><ul>{outcome.diagnostics.map((d, i) => <li key={i}>{d.message}</li>)}</ul></>}
      <Notes notes={outcome.caveats} label="Caveats" />
      <Notes notes={outcome.notes} label="Notes from loading" />
    </article>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}

/**
 * Read-only: states a test, shows it, and runs it on request. Each verdict keeps the stated test it ran, so what's listed
 * is what was read.
 */
export function HypothesisTab({ profile, platform, context, attempt, busy }: { profile: Profile; platform: Platform; context: () => EngineContext; attempt: (l: string, w: () => Promise<void>) => Promise<void>; busy: boolean }) {
  const [form, setForm] = useState<ClaimForm>(emptyClaimForm)
  const [plan, setPlan] = useState<HypothesisPlan | null>(null)
  const [verdicts, setVerdicts] = useState<HypothesisOutcome[]>([])
  const [versions, setVersions] = useState<string[]>([])
  const [message, setMessage] = useState('')
  const panelId = profile.panel?.id
  const groups = profile.panel?.groups ?? []
  const windows = ['whole', ...(profile.panel?.windows ?? []).map((w) => w.id).filter((w) => w !== 'whole')]

  useEffect(() => {
    if (!panelId) return void setVersions([])
    void platform.list(`profiles/${profile.id}/panels`).catch(() => [] as string[]).then((names) => {
      const prefix = `${panelId}-`
      setVersions(names.filter((n) => n.startsWith(prefix)).map((n) => n.slice(prefix.length)))
    })
  }, [platform, profile.id, panelId, busy])

  const change = (patch: Partial<ClaimForm>) => {
    // What's on screen always matches the claim in the form, so an older stated test is cleared.
    setForm((f) => ({ ...f, ...patch }))
    setPlan(null)
    setMessage('')
  }
  const built = claimFromForm(form, panelId)

  const state = () => attempt('Stating the test', async () => {
    if (!('claim' in built)) return
    setPlan(null)
    const next = await testHypothesis(context(), profile, built.claim)
    setPlan(next)
    setMessage(next.stated.testable ? 'The test is stated below. Read it, then run it.' : 'This claim can\'t be tested with the saved data. The reason is below.')
  })
  const run = () => attempt('Running the test', async () => {
    if (!plan) return
    const outcome = await runHypothesis(context(), plan)
    setVerdicts((v) => [outcome, ...v])
    setPlan(null)
    setMessage(`Verdict: ${outcome.verdict}. It is listed below.`)
  })

  const versionOptions = (blank: string) => <>{blank && <option value="">{blank}</option>}{versions.map((v) => <option key={v} value={v}>{v}</option>)}</>
  const groupSelect = (value: string, onChange: (v: string) => void, blank: string) => <select value={value} onChange={(e) => onChange(e.target.value)}><option value="">{blank}</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}</select>

  return (
    <section className="pane form hypothesis" aria-label="Test a claim">
      <h3>Test a claim</h3>
      <p className="muted">Put one claim to the saved panels and results. The test is stated first, then run on request, and nothing is built, saved or sent. No language model is used. Results are exploratory, and a group claim means excluded within this panel only.</p>
      {!panelId
        ? <p className="muted">Add groups in the Panel tab and build a panel first.</p>
        : <>
          <Field label="Claim"><select value={form.kind} onChange={(e) => change({ kind: e.target.value as HypothesisClaimKind })}>{KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select></Field>
          <div className="row">
            {form.kind !== 'groups-distinct' && <Field label={form.kind === 'panel-changed-call' ? 'Record name' : 'Sample name'} hint="As it was named when tested"><input value={form.sample} onChange={(e) => change({ sample: e.target.value })} spellCheck={false} /></Field>}
            {form.kind === 'sample-in-group' && <Field label="Group">{groupSelect(form.group, (group) => change({ group }), 'Pick a group')}</Field>}
            {form.kind === 'groups-distinct' && <>
              <Field label="First group">{groupSelect(form.group, (group) => change({ group }), 'Pick a group')}</Field>
              <Field label="Second group">{groupSelect(form.groupB, (groupB) => change({ groupB }), 'Pick a group')}</Field>
              <Field label="Window" hint="A window id from the Panel tab"><input list="hypothesis-windows" value={form.window} onChange={(e) => change({ window: e.target.value })} spellCheck={false} /><datalist id="hypothesis-windows">{windows.map((w) => <option key={w} value={w} />)}</datalist></Field>
            </>}
            {form.kind === 'panel-changed-call' && <>
              <Field label="Older version"><select value={form.from} onChange={(e) => change({ from: e.target.value })}>{versionOptions('Pick a version')}</select></Field>
              <Field label="Newer version"><select value={form.to} onChange={(e) => change({ to: e.target.value })}>{versionOptions('Pick a version')}</select></Field>
              <Field label="Group" hint="Optional: only this group's call">{groupSelect(form.group, (group) => change({ group }), 'Any group')}</Field>
            </>}
            {form.kind !== 'panel-changed-call' && <Field label="Panel version" hint="If more than one could apply, name one. It is never picked for you."><select value={form.version} onChange={(e) => change({ version: e.target.value })}>{versionOptions('Not named')}</select></Field>}
          </div>
          <div className="actions">
            <button onClick={state} disabled={busy || !('claim' in built)}>State the test</button>
            <button className="primary" onClick={run} disabled={busy || !plan || !plan.stated.testable}>Run the test</button>
            {'missing' in built && <span className="muted">{built.missing}</span>}
          </div>
          <p role="status" className="muted">{message}</p>
          {plan && <StatedTestView plan={plan} />}
        </>}
      <h3>Verdicts this session</h3>
      {verdicts.length === 0
        ? <p className="muted">None yet. Verdicts aren't saved. Closing the app clears this list.</p>
        : <><div className="actions"><button onClick={() => setVerdicts([])}>Clear the list</button></div>{verdicts.map((v, i) => <VerdictView key={`${verdicts.length - i}`} outcome={v} />)}</>}
    </section>
  )
}
