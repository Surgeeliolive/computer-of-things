// Writes THIRD-PARTY-NOTICES.txt: the licenses of everything that ends up inside the Windows app.
// Run it after changing packages: node scripts/third-party-notices.mjs
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const TARGET = 'x86_64-pc-windows-msvc'
const cargo = (...args) => execFileSync('cargo', [...args, '--locked', '--offline'], { cwd: 'src-tauri', encoding: 'utf8', maxBuffer: 1 << 28 })
const texts = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && /^(licen[sc]e|copying|notice|copyright|unlicense|ofl)/i.test(f.name) && !/\.(rs|js|ts|json)$/i.test(f.name))
    .map((f) => readFileSync(join(dir, f.name), 'utf8').replace(/\r/g, '').trim())
    .filter(Boolean)

const packages = []
const inApp = new Set(cargo('tree', '--target', TARGET, '-e', 'normal', '--prefix', 'none', '--format', '{p}').split('\n').map((l) => l.trim().split(' ').slice(0, 2).join(' ')))
for (const p of JSON.parse(cargo('metadata', '--format-version', '1', '--filter-platform', TARGET)).packages) {
  if (!p.source || !inApp.has(`${p.name} v${p.version}`)) continue
  packages.push({ name: p.name, version: p.version, license: p.license ?? 'see text', url: p.repository ?? '', texts: texts(dirname(p.manifest_path)) })
}
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages
for (const [path, info] of Object.entries(lock)) {
  if (!path || info.dev || info.optional || !existsSync(path)) continue
  const pkg = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'))
  const url = typeof pkg.repository === 'string' ? pkg.repository : (pkg.repository?.url ?? '')
  packages.push({ name: pkg.name, version: pkg.version, license: pkg.license ?? 'see text', url: url.replace(/^git\+/, ''), texts: texts(path) })
}
packages.sort((a, b) => a.name.localeCompare(b.name, 'en') || a.version.localeCompare(b.version, 'en'))

const seen = new Map()
for (const p of packages) for (const t of p.texts) seen.set(t, [...(seen.get(t) ?? []), `${p.name} ${p.version}`])
const line = '='.repeat(78)
const out = [
  'Computer of Things contains the open source packages below. Thank you to everyone who makes them.',
  'Computer of Things itself is under the GNU General Public License, version 3 (see LICENSE).',
  '',
  ...packages.map((p) => `${p.name} ${p.version} | ${p.license}${p.url ? ` | ${p.url}` : ''}`),
  ...[...seen].flatMap(([text, users]) => ['', line, `For: ${users.join(', ')}`, line, '', text]),
]
writeFileSync('THIRD-PARTY-NOTICES.txt', out.join('\n') + '\n')
console.log(`${packages.length} packages, ${seen.size} different license texts`)
const count = {}
for (const p of packages) count[p.license] = (count[p.license] ?? 0) + 1
console.log(count)
console.log('without a license file:', packages.filter((p) => !p.texts.length).map((p) => `${p.name} (${p.license})`).join(', ') || 'none')
