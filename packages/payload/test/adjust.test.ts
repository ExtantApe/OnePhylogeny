import { mongooseAdapter } from '@payloadcms/db-mongodb'
import { MongoMemoryReplSet } from 'mongodb-memory-server'
import { buildConfig, createLocalReq, getPayload, type Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adjustResult, onePhylogeny } from '../src/index.js'

/** K892 item 2: a reviewer verifies or adjusts a released result, with a server-written audit entry. */
let payload: Payload
let mongo: MongoMemoryReplSet
type U = { id: string; role: string; site?: string; owns?: string[] }
const user = (u: U) => ({ ...u, collection: 'users' }) as never
const admin = user({ id: 'a1', role: 'admin' })
const reviewerA = user({ id: 'g1', role: 'genealogist', site: 'A' })
const reviewerB = user({ id: 'g2', role: 'genealogist', site: 'B' })
const keeperReviewer = user({ id: 'g3', role: 'genealogist', site: 'A' })
const memberA = user({ id: 'm1', role: 'member', site: 'A' })
const me = (req: { user?: unknown }) => req.user as U | null
let panel: any
let animal: string
let ownedAnimal: string
let ownsCalls: unknown[] = []
let hostHookThrows = false
let ruleAnswer: ((u: U | null) => unknown) | null = null
let ownsAnswer: (u: U | null, subject: unknown) => unknown = () => false

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } })
  payload = await getPayload({ config: await buildConfig({
    secret: 'test-secret-not-for-production', telemetry: false, typescript: { autoGenerate: false },
    db: mongooseAdapter({ url: mongo.getUri('adjust'), ensureIndexes: true }),
    collections: [{ slug: 'users', auth: true, fields: [{ name: 'role', type: 'text' }, { name: 'site', type: 'text' }] }, { slug: 'animals', fields: [{ name: 'name', type: 'text' }] }],
    plugins: [
      onePhylogeny({
        relations: { subject: 'animals' },
        manageAccess: (({ req }: any) => me(req)?.role === 'admin') as never,
        reviewAccess: (({ req }: any) => (ruleAnswer ? ruleAnswer(me(req)) : me(req)?.role === 'admin' ? true : me(req)?.role === 'genealogist' ? { site: { equals: me(req)!.site } } : false)) as never,
        readReleasedAccess: (({ req }: any) => (me(req) ? { site: { equals: me(req)!.site } } : false)) as never,
        tenantField: 'site',
        adjust: { ownsSubject: ({ req, subject }: any) => { ownsCalls.push(subject); return ownsAnswer(me(req), subject) } },
      }),
      (config) => ({ ...config, collections: config.collections!.map((c) => (c.slug === 'assignments' ? { ...c, fields: [...c.fields, { name: 'site', type: 'text' }], hooks: { ...c.hooks, afterChange: [...(c.hooks?.afterChange ?? []), ({ doc }: any) => { if (hostHookThrows) throw new Error('host hook failed'); return doc }] } } : c)) }),
    ],
  }) })
  animal = String((await payload.create({ collection: 'animals', data: { name: 'Made-up' } })).id)
  ownedAnimal = String((await payload.create({ collection: 'animals', data: { name: 'Owned' } })).id)
  const p = await payload.create({ collection: 'panels' as never, data: { key: 'p', version: '1', marker: 'cytb', checksum: 'sha256:1', validatedScope: ['a vs b'], groups: [{ groupId: 'a', label: 'A' }] } as never })
  panel = await payload.update({ collection: 'panels' as never, id: (p as any).id, data: { status: 'active' } as never, user: admin })
}, 120000)
afterAll(async () => { await payload?.destroy(); await mongo?.stop() })

const resultFor = () => ({ schemaVersion: 2, query: 'q', run: 'r', overlap: 500, caveats: [], pairs: [], candidatesNotEvaluated: [], novelty: { flagged: false, reasons: [], neitherSideSites: 0 }, outOfValidatedScope: [], panel: { id: 'p', version: '1', checksum: 'sha256:1' },
  findings: [{ group: 'a', status: 'consistent', reasonCode: 'within-spread', reason: 'Close', overlap: 500, informativeSites: 3, windows: [], evidence: ['x'] }] })
const make = async (site = 'A', subject = animal) => payload.create({ collection: 'assignments' as never, data: { subject, panel: panel.id, summary: 'Consistent with A', result: resultFor(), site } as never }) as unknown as Promise<any>
const released = async (site = 'A', subject = animal) => {
  const r = await make(site, subject)
  return payload.update({ collection: 'assignments' as never, id: r.id, data: { reviewStatus: 'approved' } as never, user: admin }) as unknown as Promise<any>
}
const doc = async (id: string) => (await payload.findByID({ collection: 'assignments' as never, id })) as any
const logOf = async (id: string) => (await payload.find({ collection: 'assignment-reviews' as never, where: { assignment: { equals: id } } as never, sort: 'createdAt', limit: 50, pagination: false })).docs as any[]
const run = async (u: unknown, input: Record<string, unknown>) => adjustResult(payload, { ...input, req: await createLocalReq({ user: u as never }, payload) } as never)
const noOne = async (input: Record<string, unknown>) => adjustResult(payload, { ...input, req: await createLocalReq({}, payload) } as never)

describe('a permitted reviewer adjusts a released result', () => {
  it('changes the summary, keeps the computed result, and writes who, when and why', async () => {
    const r = await released()
    const out = await run(reviewerA, { id: r.id, action: 'adjust', summary: 'Consistent with A, closer to the east group', note: 'Checked the trace by hand.' })
    expect(out.summary).toBe('Consistent with A, closer to the east group')
    const after = await doc(r.id)
    expect(after.summary).toBe('Consistent with A, closer to the east group')
    expect(after.result).toEqual(r.result)
    expect(after.reviewStatus).toBe('approved')
    const log = await logOf(r.id)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ action: 'adjusted', by: 'g1', note: 'Checked the trace by hand.', previousSummary: 'Consistent with A', summary: 'Consistent with A, closer to the east group' })
    expect(Number.isNaN(Date.parse(log[0].at))).toBe(false)
  })
  it('verifies without changing anything but the log', async () => {
    const r = await released()
    await run(reviewerA, { id: r.id, action: 'verify', note: 'Looks right.' })
    const after = await doc(r.id)
    expect(after.summary).toBe('Consistent with A')
    const log = await logOf(r.id)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ action: 'verified', by: 'g1', note: 'Looks right.' })
  })
  it('keeps every entry, oldest first, and two at once never lose one', async () => {
    const r = await released()
    await run(reviewerA, { id: r.id, action: 'verify', note: 'one' })
    await run(reviewerA, { id: r.id, action: 'adjust', summary: 'New text', note: 'two' })
    await run(reviewerA, { id: r.id, action: 'verify', note: 'three' })
    const log = await logOf(r.id)
    expect(log.map((e) => e.note)).toEqual(['one', 'two', 'three'])
    expect(log.map((e) => e.previousSummary)).toEqual(['Consistent with A', 'Consistent with A', 'New text'])
  })
  it('a maintainer may adjust too', async () => {
    const r = await released('B')
    await run(admin, { id: r.id, action: 'verify', note: 'ok' })
    expect((await logOf(r.id))[0].by).toBe('a1')
  })
})

describe('everyone else is refused, and nothing is written', () => {
  const untouched = async (id: string) => { const d = await doc(id); expect(await logOf(id)).toHaveLength(0); expect(d.summary).toBe('Consistent with A') }
  it('a reviewer of another site, a member and a signed-out caller', async () => {
    const r = await released('A')
    await expect(run(reviewerB, { id: r.id, action: 'verify', note: 'x' })).rejects.toThrow()
    await expect(run(memberA, { id: r.id, action: 'adjust', summary: 'Hacked', note: 'x' })).rejects.toThrow()
    await expect(noOne({ id: r.id, action: 'verify', note: 'x' })).rejects.toThrow()
    await untouched(r.id)
  })
  it('a member who can read the released result still cannot verify it', async () => {
    const r = await released('A')
    await expect(run(memberA, { id: r.id, action: 'verify', note: 'x' })).rejects.toThrow(/can't review/i)
    await untouched(r.id)
  })
  it('a pending, rejected or withdrawn result', async () => {
    const pending = await make()
    await expect(run(reviewerA, { id: pending.id, action: 'verify', note: 'x' })).rejects.toThrow(/released/i)
    const rejected = await make()
    await payload.update({ collection: 'assignments' as never, id: rejected.id, data: { reviewStatus: 'rejected' } as never, user: admin })
    await expect(run(admin, { id: rejected.id, action: 'adjust', summary: 'Z', note: 'x' })).rejects.toThrow(/released/i)
    await untouched(pending.id)
  })
  it('a note is required, and an adjustment needs the new summary', async () => {
    const r = await released()
    await expect(run(reviewerA, { id: r.id, action: 'verify', note: '   ' })).rejects.toThrow(/note/i)
    await expect(run(reviewerA, { id: r.id, action: 'verify' })).rejects.toThrow(/note/i)
    await expect(run(reviewerA, { id: r.id, action: 'adjust', note: 'why' })).rejects.toThrow(/summary/i)
    await expect(run(reviewerA, { id: r.id, action: 'adjust', summary: '  ', note: 'why' })).rejects.toThrow(/summary/i)
    await expect(run(reviewerA, { id: r.id, action: 'verify', summary: 'sneaky', note: 'why' })).rejects.toThrow(/summary/i)
    await expect(run(reviewerA, { id: r.id, action: 'adjust', summary: 'x'.repeat(501), note: 'why' })).rejects.toThrow()
    await expect(run(reviewerA, { id: r.id, action: 'verify', note: 'n'.repeat(1001) })).rejects.toThrow()
    await expect(run(reviewerA, { id: r.id, action: 'delete' as never, note: 'why' })).rejects.toThrow(/action/i)
    await untouched(r.id)
  })
  it('an ordinary update cannot change the summary, and nobody can write the log, whoever sends it', async () => {
    const r = await released()
    for (const u of [reviewerA, admin]) {
      await expect(payload.update({ collection: 'assignments' as never, id: r.id, data: { summary: 'Rewritten' } as never, user: u as never, overrideAccess: false })).rejects.toThrow()
      await expect(payload.create({ collection: 'assignment-reviews' as never, data: { assignment: r.id, action: 'verified', by: 'forged', at: new Date().toISOString(), note: 'forged' } as never, user: u as never, overrideAccess: false })).rejects.toThrow()
    }
    await untouched(r.id)
  })
  it('a log entry cannot be removed or edited later', async () => {
    const r = await released()
    await run(reviewerA, { id: r.id, action: 'verify', note: 'keep me' })
    const [entry] = await logOf(r.id)
    await expect(payload.update({ collection: 'assignment-reviews' as never, id: entry.id, data: { note: 'changed' } as never, user: admin, overrideAccess: false })).rejects.toThrow()
    await expect(payload.delete({ collection: 'assignment-reviews' as never, id: entry.id, user: admin, overrideAccess: false })).rejects.toThrow()
    expect((await logOf(r.id))[0].note).toBe('keep me')
  })
})

describe('no reviewer adjusts their own animal\'s result', () => {
  it('is refused when the host says the reviewer owns the subject, even for a maintainer', async () => {
    const r = await released('A', ownedAnimal)
    ownsAnswer = (u, subject) => u?.id === 'g3' && String(subject) === ownedAnimal || u?.id === 'a1' && String(subject) === ownedAnimal
    await expect(run(keeperReviewer, { id: r.id, action: 'verify', note: 'mine' })).rejects.toThrow(/own/i)
    await expect(run(admin, { id: r.id, action: 'adjust', summary: 'Mine', note: 'mine' })).rejects.toThrow(/own/i)
    expect(await logOf(r.id)).toHaveLength(0)
    await run(reviewerA, { id: r.id, action: 'verify', note: 'someone else' })
    expect(await logOf(r.id)).toHaveLength(1)
    ownsAnswer = () => false
  })
  it('is asked with the result\'s own subject, and anything but a plain false refuses', async () => {
    const r = await released()
    for (const bad of [true, undefined, null, 'false', 0, 'no']) {
      ownsAnswer = () => bad
      await expect(run(reviewerA, { id: r.id, action: 'verify', note: 'x' })).rejects.toThrow()
    }
    ownsAnswer = () => { throw new Error('lookup down') }
    await expect(run(reviewerA, { id: r.id, action: 'verify', note: 'x' })).rejects.toThrow()
    ownsAnswer = () => Promise.reject(new Error('lookup down'))
    await expect(run(reviewerA, { id: r.id, action: 'verify', note: 'x' })).rejects.toThrow()
    ownsAnswer = () => false
    expect(ownsCalls.at(-1)).toBe(animal)
    expect(await logOf(r.id)).toHaveLength(0)
  })
  it('refuses a result that names no subject, since ownership can\'t be checked', async () => {
    const r = await payload.create({ collection: 'assignments' as never, data: { panel: panel.id, summary: 'Consistent with A', result: resultFor(), site: 'A' } as never }) as any
    await payload.update({ collection: 'assignments' as never, id: r.id, data: { reviewStatus: 'approved' } as never, user: admin })
    ownsAnswer = () => false
    await expect(run(reviewerA, { id: r.id, action: 'verify', note: 'x' })).rejects.toThrow(/subject/i)
  })
})

describe('who can read the log', () => {
  it('maintainers can; a reviewer limited to a site and a member cannot', async () => {
    const r = await released()
    await run(reviewerA, { id: r.id, action: 'verify', note: 'x' })
    const read = (u: unknown) => payload.find({ collection: 'assignment-reviews' as never, user: u as never, overrideAccess: false })
    expect((await read(admin)).docs).not.toHaveLength(0)
    await expect(read(reviewerA)).rejects.toThrow()
    await expect(read(memberA)).rejects.toThrow()
  })
})

describe('two reviewers at once', () => {
  it('never lose a change: every success has its entry, and each entry names the summary it replaced', async () => {
    for (let round = 0; round < 5; round++) {
      const r = await released()
      const settled = await Promise.allSettled([run(reviewerA, { id: r.id, action: 'adjust', summary: 'First', note: 'a' }), run(reviewerA, { id: r.id, action: 'adjust', summary: 'Second', note: 'b' }), run(reviewerA, { id: r.id, action: 'verify', note: 'v' })])
      const ok = settled.filter((x) => x.status === 'fulfilled').length
      for (const x of settled) if (x.status === 'rejected') { expect(String((x.reason as Error).message)).toMatch(/changed while|retry/i); expect((x.reason as { status?: number }).status).toBe(409) }
      const log = await logOf(r.id)
      expect(log).toHaveLength(ok)
      expect(ok).toBeGreaterThanOrEqual(1)
      let expected = 'Consistent with A'
      for (const e of log) { expect(e.previousSummary).toBe(expected); expected = e.summary }
      expect((await doc(r.id)).summary).toBe(expected)
    }
  })
})

describe('what the host\'s rules may answer', () => {
  it('only true or a real query lets a reviewer through, for verify and for adjust', async () => {
    const r = await released()
    for (const loose of [0, '', {}, [], 1, 'yes', undefined, null, false, NaN, { and: [] }, { or: [] }, { and: [{}] }]) {
      ruleAnswer = () => loose
      await expect(run(reviewerA, { id: r.id, action: 'verify', note: 'x' })).rejects.toThrow()
      await expect(run(reviewerA, { id: r.id, action: 'adjust', summary: 'Changed', note: 'x' })).rejects.toThrow()
    }
    ruleAnswer = null
    expect(await logOf(r.id)).toHaveLength(0)
    expect((await doc(r.id)).summary).toBe('Consistent with A')
  })
  it('does not ask who owns the animal of someone who may not review at all', async () => {
    const r = await released()
    ownsCalls = []
    await expect(run(memberA, { id: r.id, action: 'verify', note: 'x' })).rejects.toThrow(/can't review/i)
    expect(ownsCalls).toHaveLength(0)
  })
  it('refuses to start with an ownsSubject that is not a function', async () => {
    for (const bad of [undefined, 'no', false, {}]) {
      await expect(buildConfig({ secret: 's', telemetry: false, typescript: { autoGenerate: false }, db: mongooseAdapter({ url: mongo.getUri('adjust-bad') }), collections: [{ slug: 'users', auth: true, fields: [] }], plugins: [onePhylogeny({ adjust: { ownsSubject: bad as never } })] })).rejects.toThrow(/ownsSubject/)
    }
  })
})

describe('later problems', () => {
  it('a host hook\'s error text never reaches the endpoint caller, and is not a 400', async () => {
    const r = await released()
    const e = (payload.config.endpoints as { path: string; handler: (r: unknown) => Promise<Response> }[]).find((x) => x.path === '/onephylogeny/adjust')!
    hostHookThrows = true
    try {
      const res = await e.handler({ ...(await createLocalReq({ user: reviewerA as never }, payload)), json: async () => ({ id: r.id, action: 'adjust', summary: 'Y', note: 'n' }) })
      expect(res.status).toBe(500)
      expect(JSON.stringify(await res.json())).not.toMatch(/host hook failed/)
    } finally { hostHookThrows = false }
    expect((await doc(r.id)).summary).toBe('Consistent with A')
  })
  it('keeps working after a log entry was deleted by trusted server code', async () => {
    const r = await released()
    await run(reviewerA, { id: r.id, action: 'verify', note: 'one' })
    await run(reviewerA, { id: r.id, action: 'verify', note: 'two' })
    const [first] = await logOf(r.id)
    await payload.delete({ collection: 'assignment-reviews' as never, id: first.id })
    await run(reviewerA, { id: r.id, action: 'verify', note: 'three' })
    expect((await logOf(r.id)).map((x) => x.note)).toEqual(['two', 'three'])
  })
})

describe('transactions', () => {
  it('refuses when the database gives no transaction, writing nothing', async () => {
    const r = await released()
    const req = await createLocalReq({ user: reviewerA as never }, payload)
    const real = (await import('payload')).initTransaction
    void real
    const orig = (payload.db as any).beginTransaction
    ;(payload.db as any).beginTransaction = async () => null
    try { await expect(adjustResult(payload, { id: r.id, action: 'adjust', summary: 'X', note: 'n', req } as never)).rejects.toThrow(/transaction/i) } finally { (payload.db as any).beginTransaction = orig }
    expect(await logOf(r.id)).toHaveLength(0)
    expect((await doc(r.id)).summary).toBe('Consistent with A')
  })
  it('leaves nothing behind when the host\'s afterChange hook throws, even inside the caller\'s own transaction', async () => {
    const r = await released()
    const req = await createLocalReq({ user: reviewerA as never }, payload)
    const { initTransaction, commitTransaction } = await import('payload')
    await initTransaction(req)
    hostHookThrows = true
    try { await expect(adjustResult(payload, { id: r.id, action: 'adjust', summary: 'caller-tx', note: 'n', req } as never)).rejects.toThrow() } finally { hostHookThrows = false }
    try { await commitTransaction(req) } catch { /* already aborted */ }
    expect((await doc(r.id)).summary).toBe('Consistent with A')
    expect(await logOf(r.id)).toHaveLength(0)
  })
})

describe('the endpoint and the switch', () => {
  const endpoint = () => (payload.config.endpoints as { path: string; method: string; handler: (r: unknown) => Promise<Response> }[]).find((e) => e.path === '/onephylogeny/adjust')
  it('is a POST that runs as the caller and reports refusals as errors, not 200', async () => {
    const e = endpoint()!
    expect(e.method).toBe('post')
    const r = await released()
    const call = async (u: unknown, body: unknown) => e.handler({ ...(await createLocalReq({ user: u as never }, payload)), json: async () => body })
    const ok = await call(reviewerA, { id: r.id, action: 'verify', note: 'via endpoint' })
    expect(ok.status).toBe(200)
    const nope = await call(reviewerB, { id: r.id, action: 'verify', note: 'x' })
    expect(nope.status).toBeGreaterThanOrEqual(400)
    const bad = await call(reviewerA, 'not an object')
    expect(bad.status).toBe(400)
    expect(await logOf(r.id)).toHaveLength(1)
  })
  it('does not exist, and nothing can be adjusted, unless the host turns it on', async () => {
    const off = await buildConfig({ secret: 's', telemetry: false, typescript: { autoGenerate: false }, db: mongooseAdapter({ url: mongo.getUri('adjust-off') }), collections: [{ slug: 'users', auth: true, fields: [] }], plugins: [onePhylogeny({})] })
    expect((off.endpoints as { path: string }[]).some((e) => e.path === '/onephylogeny/adjust')).toBe(false)
    expect(off.collections.some((c) => c.slug === 'assignment-reviews')).toBe(false)
  })
})
