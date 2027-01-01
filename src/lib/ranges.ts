/** "101-105, 201, 202" → ["101","102",...,"201","202"] */
export function expandRange(input: string): string[] {
  const out: string[] = []
  for (const part of input.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean)) {
    const m = part.match(/^(\D*)(\d+)\s*[-–]\s*\D*(\d+)$/)
    if (m) {
      const [, prefix, a, b] = m
      const start = Number(a), end = Number(b)
      if (end >= start && end - start <= 500) {
        for (let n = start; n <= end; n++) out.push(prefix + String(n).padStart(a.length, '0'))
        continue
      }
    }
    out.push(part)
  }
  return [...new Set(out)]
}
