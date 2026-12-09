import { APIError, commitTransaction, initTransaction, isolateObjectProperty, killTransaction, type Access, type CollectionConfig, type Endpoint, type Payload, type PayloadRequest } from 'payload'

/** Who owns an animal is the host's to say. Anything but a plain `false` refuses. */
export type AdjustOptions = {
  /** Slug of the log collection. Default `assignment-reviews`. */
  slug?: string
  /** True when the signed-in reviewer owns (keeps) this subject. They may not review their own animal's result. */
  ownsSubject: (args: { req: PayloadRequest; subject: string; doc: Record<string, unknown> }) => boolean | Promise<boolean>
}

export type AdjustInput = { id: string | number; action: 'verify' | 'adjust'; note?: string; summary?: string; req: PayloadRequest }

export const ADJUST_CUSTOM_KEY = 'onePhylogenyAdjust'
/** Set on the request for the plugin's own write of a new summary, so the result hook lets that one field change. */
export const ADJUST_CONTEXT = 'onePhylogenyAdjusting'
export const NOTE_MAX = 1000
export const SUMMARY_MAX = 500

type Settings = { assignments: string; reviews: string; ownsSubject: AdjustOptions['ownsSubject']; review: Access }

class Refusal extends APIError {}
const fail = (message: string, status = 400): never => { throw new Refusal(message, status, undefined, true) }
const idOf = (v: unknown) => (v && typeof v === 'object' ? String((v as { id: unknown }).id) : v == null ? undefined : String(v))

/** The append-only log. Only `adjustResult` writes to it, and managers or full-access reviewers read it. */
export const reviewLogCollection = (slug: string, assignments: string, group: string, manage: Access, review: Access): CollectionConfig => ({
  slug,
  labels: { singular: 'Result review entry', plural: 'Result review log' },
  admin: { group, defaultColumns: ['assignment', 'action', 'by', 'at'] },
  access: {
    read: async (args) => (await manage(args)) === true || (await review(args)) === true,
    create: () => false, update: () => false, delete: () => false,
  },
  fields: [
    { name: 'assignment', type: 'relationship', relationTo: assignments, required: true, index: true },
    { name: 'slot', type: 'text', required: true, unique: true, admin: { readOnly: true, description: 'Numbers the entries of one result, so two at once can\'t both be saved.' } },
    { name: 'action', type: 'select', required: true, options: ['verified', 'adjusted'] },
    { name: 'by', type: 'text', required: true },
    { name: 'at', type: 'date', required: true },
    { name: 'note', type: 'text', required: true, maxLength: NOTE_MAX },
    { name: 'previousSummary', type: 'text' },
    { name: 'summary', type: 'text' },
  ],
})

export const adjustSettings = (assignments: string, options: AdjustOptions, review: Access): Settings & { slug: string } => {
  if (typeof options?.ownsSubject !== 'function') throw new Error('onePhylogeny adjust: ownsSubject must be a function that says whether the signed-in reviewer owns the subject.')
  return ({ assignments, reviews: options.slug ?? 'assignment-reviews', slug: options.slug ?? 'assignment-reviews', ownsSubject: options.ownsSubject, review })
}

/** `{}`, `{ and: [] }`, `{ or: [{}] }` and the like match everything, so they are not a rule. */
const emptyQuery = (q: unknown): boolean => {
  if (q === null || typeof q !== 'object' || Array.isArray(q)) return true
  const keys = Object.keys(q)
  if (!keys.length) return true
  return keys.every((k) => {
    const list = (q as Record<string, unknown>)[k]
    return (k === 'and' || k === 'or') && Array.isArray(list) && (list.length === 0 || list.some(emptyQuery))
  })
}
const CLASH = /duplicate|unique|E11000|23505|write conflict|retry your operation|TransientTransactionError|could not serialize|40001/i

/**
 * A permitted reviewer verifies a released result, or replaces its summary, and says why. Runs as the caller: they must be
 * able to read and update the result, and may not own its subject. The computed result is never touched. Each call adds one
 * entry to the log, in the same transaction as the change, so there is never a change without its entry.
 */
export async function adjustResult(payload: Payload, input: AdjustInput): Promise<Record<string, unknown>> {
  const settings = payload.config.custom?.[ADJUST_CUSTOM_KEY] as Settings | undefined
  if (!settings) return fail('Adjusting results is not turned on.')
  const { req } = input
  if (!req.user) return fail('Sign in to review a result.', 401)
  if (input.action !== 'verify' && input.action !== 'adjust') return fail('The action must be verify or adjust.')
  const note = typeof input.note === 'string' ? input.note.trim() : ''
  if (!note) return fail('A note saying why is required.')
  if (note.length > NOTE_MAX) return fail(`The note can be at most ${NOTE_MAX} characters.`)
  const summary = typeof input.summary === 'string' ? input.summary.trim() : ''
  if (input.action === 'adjust' && !summary) return fail('An adjustment needs the new summary.')
  if (input.action === 'verify' && input.summary !== undefined) return fail('Verifying changes no summary. Adjust to change it.')
  if (summary.length > SUMMARY_MAX) return fail(`The summary can be at most ${SUMMARY_MAX} characters.`)

  const own = await initTransaction(req)
  try {
    // A change and its entry must stand or fall together, so a database with no transactions can't be used for this.
    if (!(await req.transactionID)) return fail('Reviewing results needs a database with transactions, and this one gave none.', 500)
    const doc = await payload.findByID({ collection: settings.assignments as never, id: input.id, depth: 0, req, overrideAccess: false }) as unknown as Record<string, unknown>
    if (doc.reviewStatus !== 'approved') return fail('Only a released result can be verified or adjusted.')

    // The host's review rule decides who may change a result. Only true or a non-empty query lets anyone through.
    const rule = await settings.review({ req, id: input.id } as never) as unknown
    const isQuery = rule !== null && typeof rule === 'object' && !Array.isArray(rule) && Object.getPrototypeOf(rule) === Object.prototype && !emptyQuery(rule)
    if (rule !== true && !isQuery) return fail("You can't review this result.", 403)
    if (rule !== true) {
      const allowed = await payload.count({ collection: settings.assignments as never, where: { and: [{ id: { equals: input.id } }, rule as never] } as never, req, overrideAccess: true })
      if (!allowed.totalDocs) return fail("You can't review this result.", 403)
    }

    const subject = idOf(doc.subject)
    if (!subject) return fail("This result names no subject, so who owns it can't be checked.")
    let owns: unknown
    try { owns = await settings.ownsSubject({ req, subject, doc }) } catch { owns = undefined }
    if (owns !== false) return fail("You can't review the result for an animal you own, or for one whose owner can't be confirmed.", 403)

    // Each entry takes the next numbered slot for this result, and a slot can be taken once (unique index). Two reviewers
    // racing for the same slot can't both win: the loser is rolled back and told to retry. Verify takes a slot too, so it
    // can't certify a summary that an adjust has just replaced.
    const slots = await payload.find({ collection: settings.reviews as never, where: { assignment: { equals: input.id } } as never, select: { slot: true } as never, depth: 0, pagination: false, req, overrideAccess: true })
    const next = Math.max(0, ...(slots.docs as { slot?: string }[]).map((d) => Number(String(d.slot).split(':').pop()) || 0)) + 1
    const previous = String(doc.summary ?? '')
    try {
      await payload.create({
        collection: settings.reviews as never,
        data: { assignment: input.id, slot: `${String(input.id)}:${next}`, action: input.action === 'adjust' ? 'adjusted' : 'verified', by: String(req.user.id), at: new Date().toISOString(), note, previousSummary: previous, summary: input.action === 'adjust' ? summary : previous } as never,
        req, overrideAccess: true, depth: 0,
      })
    } catch (error) {
      if (CLASH.test(String((error as Error)?.message) + JSON.stringify((error as { cause?: unknown })?.cause ?? ''))) return fail('This result changed while you were reviewing it. Open it again and retry.', 409)
      throw error
    }
    let result: Record<string, unknown> = doc
    if (input.action === 'adjust') {
      const scoped = isolateObjectProperty(req, ['context']) as PayloadRequest
      scoped.context = { ...req.context, [ADJUST_CONTEXT]: String(input.id) }
      const done = await payload.update({
        collection: settings.assignments as never,
        where: { and: [{ id: { equals: input.id } }, { summary: { equals: doc.summary } }] } as never,
        data: { summary } as never,
        req: scoped, overrideAccess: false, depth: 0,
      })
      if (done.errors?.length) { if (CLASH.test(String((done.errors[0] as { message?: string }).message))) return fail('This result changed while you were reviewing it. Open it again and retry.', 409); throw new APIError('The change could not be saved.', 500) }
      if (!done.docs.length) return fail('This result changed while you were reviewing it. Open it again and retry.', 409)
      result = done.docs[0] as unknown as Record<string, unknown>
    }
    if (own) await commitTransaction(req)
    return result
  } catch (error) {
    // Payload's own operations abort the transaction on an error, and so does this, whoever opened it.
    if (await req.transactionID) await killTransaction(req)
    // A write conflict between two reviewers is the same answer on every database: retry.
    if (!(error instanceof Refusal) && CLASH.test(String((error as Error)?.message))) return fail('This result changed while you were reviewing it. Open it again and retry.', 409)
    throw error
  }
}

export const adjustEndpoint = (): Endpoint => ({
  path: '/onephylogeny/adjust',
  method: 'post',
  handler: async (req) => {
    let body: unknown
    try { body = await req.json?.() } catch { body = undefined }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return Response.json({ error: 'Send an object with id, action and note.' }, { status: 400 })
    const { id, action, note, summary } = body as Record<string, unknown>
    if (typeof id !== 'string' && typeof id !== 'number') return Response.json({ error: 'An id is required.' }, { status: 400 })
    try {
      const doc = await adjustResult(req.payload, { id, action: action as never, note: note as never, summary: summary as never, req })
      return Response.json({ doc: { id: doc.id, summary: doc.summary } })
    } catch (error) {
      const status = (error as { status?: number }).status ?? 500
      // Only the plugin's own refusals are worded here. A host rule's text never reaches the caller.
      const text = error instanceof Refusal && status < 500 ? error.message : status === 401 ? 'Sign in to review a result.' : status === 403 || status === 404 ? "You can't review this result." : 'The result could not be reviewed.'
      return Response.json({ error: text }, { status: status >= 400 ? status : 500 })
    }
  },
})
