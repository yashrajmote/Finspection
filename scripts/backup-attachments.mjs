// Downloads Storage objects (bucket "attachments") that are not yet listed in the index file.
// Usage: node scripts/backup-attachments.mjs <index-file> <output-dir>
// Env: SUPABASE_URL, SUPABASE_SECRET_KEY
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const [indexFile, outDir] = process.argv.slice(2)
const base = process.env.SUPABASE_URL
const key = process.env.SUPABASE_SECRET_KEY
if (!indexFile || !outDir || !base || !key) {
  console.error('Missing arguments or env')
  process.exit(1)
}
// New sb_secret_ keys go in `apikey` only; old JWT-style service_role keys also need Authorization.
const headers = { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}) }
const BUCKET = 'attachments'
const known = new Set(existsSync(indexFile) ? readFileSync(indexFile, 'utf8').split('\n').filter(Boolean) : [])

async function list(prefix) {
  const files = []
  for (let offset = 0; ; offset += 1000) {
    const res = await fetch(`${base}/storage/v1/object/list/${BUCKET}`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }),
    })
    if (!res.ok) throw new Error(`list ${prefix}: ${res.status} ${await res.text()}`)
    const page = await res.json()
    for (const item of page) {
      const path = prefix ? `${prefix}/${item.name}` : item.name
      if (item.id === null) files.push(...(await list(path))) // folder
      else files.push(path)
    }
    if (page.length < 1000) break
  }
  return files
}

const all = await list('')
const fresh = all.filter((p) => !known.has(p))
console.log(`${all.length} objects, ${fresh.length} new`)
for (const path of fresh) {
  if (path.includes('..')) continue
  const res = await fetch(`${base}/storage/v1/object/${BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`, { headers })
  if (!res.ok) throw new Error(`download ${path}: ${res.status}`)
  const target = join(outDir, path)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, Buffer.from(await res.arrayBuffer()))
  appendFileSync(indexFile, path + '\n')
}
