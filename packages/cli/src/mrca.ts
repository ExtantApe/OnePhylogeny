import type { MrcaReport } from '@extantape/onephylogeny-core'

/** Splits `--tips A,B,C` into labels, trimming each. An empty piece (such as `A,,B`) is refused rather than skipped. */
export function parseTips(text: string): string[] {
  const tips = text.split(',').map((t) => t.trim())
  if (tips.some((t) => !t)) throw new Error('--tips is a comma-separated list of tip labels, with none empty: --tips A,B')
  return tips
}

const num = (v: number) => String(Number(v.toPrecision(12)))

/** A report as short plain lines, one fact each. An indeterminate report is one line saying why. */
export function mrcaText(report: MrcaReport): string {
  if (report.status === 'indeterminate') return `No answer (${report.reason}): ${report.message}\n`
  const lines = [
    `Most recent common ancestor: ${report.node.label !== undefined ? report.node.label : 'unlabelled node'}`,
    ...(report.node.support !== undefined ? [`Support: ${num(report.node.support)}`] : []),
    `Clade size: ${report.cladeSize} tips`,
    ...report.pathLengths.map((p) => `Path length to ${p.tip}: ${p.length === null ? 'unknown (a branch length is missing)' : num(p.length)}`),
    ...(report.polytomy ? ['This node splits into more than two branches, so how its lineages split is not resolved.'] : []),
  ]
  return `${lines.join('\n')}\n`
}
