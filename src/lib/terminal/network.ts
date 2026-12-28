// Simulated network: name resolution, nmap scans and HTTP responses, all driven by a room's NetworkSpec.
import type { HostSpec, HttpResponseSpec, NetworkSpec } from '../../types/content'
import { sha256 } from '../python/hash'

export interface Resolved {
  ip: string
  hostname?: string
  host?: HostSpec
  self?: boolean
  gateway?: boolean
}

export const WELL_KNOWN_PORTS: Record<number, string> = {
  21: 'ftp',
  22: 'ssh',
  23: 'telnet',
  25: 'smtp',
  53: 'domain',
  80: 'http',
  110: 'pop3',
  111: 'rpcbind',
  135: 'msrpc',
  139: 'netbios-ssn',
  143: 'imap',
  443: 'https',
  445: 'microsoft-ds',
  993: 'imaps',
  995: 'pop3s',
  1433: 'ms-sql-s',
  3306: 'mysql',
  3389: 'ms-wbt-server',
  5432: 'postgresql',
  5900: 'vnc',
  6379: 'redis',
  8080: 'http-proxy',
  8443: 'https-alt',
}

export function isIPv4(s: string): boolean {
  const parts = s.split('.')
  return parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255)
}

/** Resolves a hostname or IP against the lab network. `null` means the name does not resolve. */
export function resolveTarget(net: NetworkSpec, selfHostname: string, target: string): Resolved | null {
  const t = target.toLowerCase()
  if (t === 'localhost' || t === '127.0.0.1') return { ip: '127.0.0.1', hostname: 'localhost', self: true, host: net.self }
  if (t === selfHostname.toLowerCase() || t === net.localIp) return { ip: net.localIp, hostname: selfHostname, self: true, host: net.self }
  if (t === net.gateway || t === '_gateway') return { ip: net.gateway, hostname: '_gateway', gateway: true }
  const host = net.hosts.find((h) => h.ip === t || h.hostname.toLowerCase() === t)
  if (host) return { ip: host.ip, hostname: host.hostname, host }
  if (isIPv4(t)) return { ip: t }
  let name = t.replace(/\.$/, '')
  for (let hop = 0; hop < 8; hop++) {
    const zone = net.dns?.[name]
    if (zone?.A?.length) return { ip: zone.A[0], hostname: t, host: net.hosts.find((h) => h.ip === zone.A[0]) }
    if (!zone?.CNAME?.length) return null
    name = zone.CNAME[0].replace(/\.$/, '').toLowerCase()
  }
  return null
}

/** Everything DNS knows about a name: the lab's records, plus an address for each lab machine. */
export function dnsRecords(net: NetworkSpec, selfHostname: string, name: string): Record<string, string[]> {
  const n = name.toLowerCase().replace(/\.$/, '')
  const own = net.dns?.[n]
  if (own) return own
  const reverse = /^(\d+)\.(\d+)\.(\d+)\.(\d+)\.in-addr\.arpa$/.exec(n)
  if (reverse) {
    const ip = reverse.slice(1).reverse().join('.')
    const named = Object.entries(net.dns ?? {}).find(([, z]) => z.A?.includes(ip))?.[0] ?? net.hosts.find((h) => h.ip === ip)?.hostname ?? (ip === net.localIp ? selfHostname : ip === net.gateway ? '_gateway' : undefined)
    return named ? { PTR: [`${named}.`] } : {}
  }
  const host = net.hosts.find((h) => h.hostname.toLowerCase() === n)
  const ip = host?.ip ?? (n === selfHostname.toLowerCase() ? net.localIp : undefined)
  return ip ? { A: [ip] } : {}
}

export function isUp(r: Resolved): boolean {
  return !!(r.self || r.gateway || r.host)
}

export function latencyMs(r: Resolved): number {
  if (r.self) return 0.04
  if (r.gateway) return 0.5
  return r.host?.latencyMs ?? 1
}

function serverHeader(host: HostSpec, port: number): string {
  const version = host.ports.find((p) => p.port === port)?.version ?? ''
  const apache = /^Apache httpd ([\d.]+)(?: \(\((.+?)\)\))?/.exec(version)
  if (apache) return `Apache/${apache[1]}${apache[2] ? ` (${apache[2]})` : ''}`
  const nginx = /^nginx ([\d.]+)/.exec(version)
  if (nginx) return `nginx/${nginx[1]}`
  return version.split(' ')[0] || 'httpd'
}

const STATUS_TEXT: Record<number, string> = {
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No Content',
  301: 'Moved Permanently',
  302: 'Found',
  304: 'Not Modified',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  303: 'See Other',
  307: 'Temporary Redirect',
  308: 'Permanent Redirect',
  206: 'Partial Content',
  409: 'Conflict',
  410: 'Gone',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  418: "I'm a teapot",
  422: 'Unprocessable Content',
  429: 'Too Many Requests',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  500: 'Internal Server Error',
}

export type HttpResult =
  | { kind: 'response'; status: number; statusText: string; headers: [string, string][]; body: string }
  | { kind: 'refused' }
  | { kind: 'not-http'; banner: string }

function httpDate(d = new Date()): string {
  return d.toUTCString()
}

export function httpRequest(r: Resolved, port: number, rawPath: string, method = 'GET'): HttpResult {
  const host = r.host
  if (!host || !host.ports.some((p) => p.port === port && p.proto === 'tcp')) return { kind: 'refused' }
  const site = host.http?.[String(port)]
  if (!site) {
    const svc = host.ports.find((p) => p.port === port)
    const banner = svc?.service === 'ssh' ? `SSH-2.0-${(svc.version ?? 'OpenSSH').replace(/^OpenSSH ([^ ]+).*$/, 'OpenSSH_$1')}` : ''
    return { kind: 'not-http', banner }
  }
  const path = rawPath.split('?')[0].split('#')[0] || '/'
  const server = serverHeader(host, port)
  // A page may exist for one exact query string, such as /books?page=2.
  const spec: HttpResponseSpec | undefined = site[rawPath.split('#')[0]] ?? site[path]
  const headers: [string, string][] = [
    ['Date', httpDate()],
    ['Server', server],
  ]
  if (!spec) {
    const body =
      `<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML 2.0//EN">\n<html><head>\n<title>404 Not Found</title>\n</head><body>\n<h1>Not Found</h1>\n` +
      `<p>The requested URL was not found on this server.</p>\n<hr>\n<address>${server} Server at ${r.ip} Port ${port}</address>\n</body></html>\n`
    headers.push(['Content-Length', String(new TextEncoder().encode(body).length)], ['Content-Type', 'text/html; charset=iso-8859-1'])
    return { kind: 'response', status: 404, statusText: STATUS_TEXT[404], headers, body }
  }
  if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') {
    const body = `<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML 2.0//EN">\n<html><head>\n<title>405 Method Not Allowed</title>\n</head><body>\n<h1>Method Not Allowed</h1>\n<p>The requested method ${method} is not allowed for this URL.</p>\n</body></html>\n`
    headers.push(['Content-Type', 'text/html; charset=iso-8859-1'])
    return { kind: 'response', status: 405, statusText: STATUS_TEXT[405], headers, body }
  }
  const status = spec.status ?? 200
  for (const [k, v] of Object.entries(spec.headers ?? {})) headers.push([k, v])
  headers.push(['Content-Length', String(new TextEncoder().encode(spec.body).length)])
  headers.push(['Content-Type', spec.contentType ?? 'text/html; charset=UTF-8'])
  return { kind: 'response', status, statusText: STATUS_TEXT[status] ?? 'Unknown', headers, body: spec.body }
}

/* ------------------------------------------------------------------ */
/* Fingerprints                                                        */
/* ------------------------------------------------------------------ */

function bytesOf(seed: string): Uint8Array {
  return sha256(new TextEncoder().encode(seed))
}

export function sshFingerprint(ip: string): string {
  const bytes = bytesOf(`ed25519:${ip}`)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return `SHA256:${btoa(bin).replace(/=+$/, '')}`
}

function colonHex(seed: string): string {
  return Array.from(bytesOf(seed).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join(':')
}

/* ------------------------------------------------------------------ */
/* nmap                                                                */
/* ------------------------------------------------------------------ */

export interface NmapResult {
  output: string
  /** How long the scan "took" (shown in the summary line). */
  seconds: number
}

interface NmapOptions {
  version: boolean
  scripts: boolean
  pingOnly: boolean
  noPing: boolean
  ports: Set<number> | 'top1000' | 'top100' | 'all'
  udp: boolean
}

function parsePorts(spec: string): Set<number> | 'all' | null {
  if (spec === '-' || spec === '1-65535') return 'all'
  const out = new Set<number>()
  for (const raw of spec.split(',')) {
    const part = raw.replace(/^[TU]:/, '')
    const range = /^(\d*)-(\d*)$/.exec(part)
    if (range) {
      const lo = range[1] ? Number(range[1]) : 1
      const hi = range[2] ? Number(range[2]) : 65535
      if (lo > hi || hi > 65535) return null
      if (hi - lo > 5000) {
        for (let p = lo; p <= hi; p += 1) out.add(p)
      } else for (let p = lo; p <= hi; p++) out.add(p)
    } else if (/^\d+$/.test(part) && Number(part) <= 65535 && Number(part) > 0) out.add(Number(part))
    else return null
  }
  return out
}

function expandTargets(spec: string): string[] | null {
  const cidr = /^(\d+\.\d+\.\d+\.\d+)\/(\d+)$/.exec(spec)
  if (cidr) {
    const bits = Number(cidr[2])
    if (!isIPv4(cidr[1]) || bits < 16 || bits > 32) return null
    const base = cidr[1].split('.').map(Number).reduce((acc, n) => acc * 256 + n, 0)
    const size = 2 ** (32 - bits)
    const start = Math.floor(base / size) * size
    return Array.from({ length: size }, (_, i) => {
      const n = start + i
      return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.')
    })
  }
  const range = /^(\d+\.\d+\.\d+\.)(\d+)-(\d+)$/.exec(spec)
  if (range) {
    const lo = Number(range[2])
    const hi = Number(range[3])
    if (lo > hi || hi > 255) return null
    return Array.from({ length: hi - lo + 1 }, (_, i) => `${range[1]}${lo + i}`)
  }
  return [spec]
}

function pad(s: string, n: number): string {
  return s.length >= n ? s : s + ' '.repeat(n - s.length)
}

function nowStamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} UTC`
}

const NMAP_USAGE = `Nmap 7.94SVN ( https://nmap.org )
Usage: nmap [Scan Type(s)] [Options] {target specification}
TARGET SPECIFICATION:
  Can pass hostnames, IP addresses, networks, etc.
  Ex: scanme.nmap.org, 192.168.0.1/24, 10.0.0.1-254
HOST DISCOVERY:
  -sn: Ping Scan - disable port scan
  -Pn: Treat all hosts as online -- skip host discovery
PORT SPECIFICATION:
  -p <port ranges>: Only scan specified ports (Ex: -p22; -p1-65535; -p-)
  -F: Fast mode - Scan fewer ports than the default scan
SERVICE/VERSION DETECTION:
  -sV: Probe open ports to determine service/version info
SCRIPT SCAN:
  -sC: equivalent to --script=default
MISC:
  -A: Enable OS detection, version detection, script scanning, and traceroute
EXAMPLES:
  nmap -v -A scanme.nmap.org
  nmap -sn 192.168.0.0/24
SEE THE MAN PAGE (man nmap) FOR MORE OPTIONS AND EXAMPLES
`

/** Runs a simulated nmap command line (argv without "nmap"). `isRoot` gates privileged scan types. */
export function runNmap(net: NetworkSpec, selfHostname: string, args: string[], isRoot = false): NmapResult {
  if (!args.length) return { output: NMAP_USAGE, seconds: 0 }
  const opts: NmapOptions = { version: false, scripts: false, pingOnly: false, noPing: false, ports: 'top1000', udp: false }
  const targets: string[] = []
  let needsRoot = ''
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '-sV') opts.version = true
    else if (a === '-sC' || a === '--script=default') opts.scripts = true
    else if (a === '-A') {
      opts.version = true
      opts.scripts = true
      needsRoot ||= 'os'
    } else if (a === '-O') needsRoot ||= 'os'
    else if (a === '-sS' || a === '-sU') {
      needsRoot ||= 'scan'
      if (a === '-sU') opts.udp = true
    } else if (a === '-sT') {
      /* connect scan: the default for unprivileged users */
    } else if (a === '-sn') opts.pingOnly = true
    else if (a === '-Pn') opts.noPing = true
    else if (a === '-F') opts.ports = 'top100'
    else if (a === '-p-') opts.ports = 'all'
    else if (a.startsWith('-p')) {
      const spec = a.length > 2 ? a.slice(2) : args[++i]
      const parsed = spec ? parsePorts(spec) : null
      if (!parsed) return { output: `Error #485: Your port specifications are illegal.  Example of proper form: "-100,200-1024,T:3000-4000,U:60000-"\nQUITTING!\n`, seconds: 0 }
      opts.ports = parsed
    } else if (/^-T[0-5]$/.test(a) || a === '-v' || a === '-vv' || a === '-n' || a === '--open' || a === '--reason') {
      /* accepted, no visible effect in the simulation */
    } else if (a === '-oN' || a === '-oX' || a === '-oG' || a === '--top-ports' || a === '--min-rate') i++
    else if (a.startsWith('-')) return { output: `nmap: unrecognized option '${a}'\nSee the output of nmap -h for a summary of options.\n`, seconds: 0 }
    else targets.push(a)
  }
  if (needsRoot && !isRoot) {
    return {
      output:
        needsRoot === 'os'
          ? 'TCP/IP fingerprinting (for OS scan) requires root privileges.\nQUITTING!\n'
          : 'You requested a scan type which requires root privileges.\nQUITTING!\n',
      seconds: 0,
    }
  }
  const lines: string[] = [`Starting Nmap 7.94SVN ( https://nmap.org ) at ${nowStamp()}`]
  const ips: { r: Resolved; label: string }[] = []
  let failed = 0
  for (const t of targets) {
    const expanded = expandTargets(t)
    if (!expanded) {
      lines.push(`Illegal netmask in "${t}". Assuming /32 (one host)`)
      continue
    }
    for (const ip of expanded) {
      const r = resolveTarget(net, selfHostname, ip)
      if (!r) {
        lines.push(`Failed to resolve "${ip}".`)
        failed++
        continue
      }
      ips.push({ r, label: r.hostname ? `${r.hostname} (${r.ip})` : r.ip })
    }
  }
  if (!ips.length) {
    lines.push('WARNING: No targets were specified, so 0 hosts scanned.')
    lines.push('Nmap done: 0 IP addresses (0 hosts up) scanned in 0.04 seconds')
    return { output: lines.join('\n') + '\n', seconds: failed ? 0.1 : 0.04 }
  }

  let up = 0
  let seconds = 0.05
  for (const { r, label } of ips) {
    const alive = isUp(r)
    if (!alive && !opts.noPing) {
      if (ips.length === 1) {
        lines.push('Note: Host seems down. If it is really up, but blocking our ping probes, try -Pn')
        seconds += 3
      } else seconds += 0.01
      continue
    }
    if (alive) up++
    seconds += opts.pingOnly ? 0.01 : 0.35
    lines.push(`Nmap scan report for ${label}`)
    if (alive) lines.push(`Host is up (${(latencyMs(r) / 1000).toPrecision(2)}s latency).`)
    else lines.push('Host is up, received user-set.')
    if (opts.pingOnly) continue

    const scanned =
      opts.ports === 'all'
        ? 65535
        : opts.ports === 'top1000'
          ? 1000
          : opts.ports === 'top100'
            ? 100
            : opts.ports.size
    const inScope = (port: number) =>
      opts.ports === 'all' || (opts.ports instanceof Set ? opts.ports.has(port) : port <= (opts.ports === 'top100' ? 1024 : 10000))
    const open = (r.host?.ports ?? []).filter((p) => p.proto === (opts.udp ? 'udp' : 'tcp') && inScope(p.port)).sort((a, b) => a.port - b.port)
    const proto = opts.udp ? 'udp' : 'tcp'
    const closedReason = !alive || r.gateway ? 'filtered' : 'closed'
    const reason = closedReason === 'filtered' ? 'no-response' : 'conn-refused'
    const explicit = opts.ports instanceof Set && opts.ports.size <= 25 ? [...opts.ports].sort((a, b) => a - b) : null
    const rows = explicit
      ? explicit.map((port) => {
          const svc = open.find((p) => p.port === port)
          return { port, state: svc ? 'open' : closedReason, service: svc?.service ?? WELL_KNOWN_PORTS[port] ?? 'unknown', version: svc?.version ?? '' }
        })
      : open.map((p) => ({ port: p.port, state: 'open', service: p.service, version: p.version ?? '' }))
    if (!rows.length) {
      lines.push(`All ${scanned} scanned ports on ${label} are in ignored states.`)
      lines.push(`Not shown: ${scanned} ${closedReason} ${proto} ports (${reason})`)
      continue
    }
    if (!explicit && scanned > rows.length) lines.push(`Not shown: ${scanned - rows.length} ${closedReason} ${proto} ports (${reason})`)
    const portW = Math.max(4, ...rows.map((x) => `${x.port}/${proto}`.length)) + 1
    const stateW = Math.max(5, ...rows.map((x) => x.state.length)) + 1
    const svcW = Math.max(7, ...rows.map((x) => x.service.length)) + 1
    lines.push(pad('PORT', portW) + pad('STATE', stateW) + (opts.version ? pad('SERVICE', svcW) + 'VERSION' : 'SERVICE'))
    for (const row of rows) {
      const version = opts.version && row.state === 'open' ? row.version : ''
      lines.push((pad(`${row.port}/${proto}`, portW) + pad(row.state, stateW) + (opts.version ? pad(row.service, svcW) + version : row.service)).trimEnd())
      if (opts.scripts && row.state === 'open' && r.host) lines.push(...scriptOutput(r, row.port, row.service))
    }
    if (opts.version && open.some((p) => /linux/i.test(p.version ?? ''))) lines.push('Service Info: OS: Linux; CPE: cpe:/o:linux:linux_kernel')
    if (opts.version) seconds += 6
    if (opts.scripts) seconds += 2
  }
  lines.push('')
  if (opts.version && !opts.pingOnly && up) {
    lines.push('Service detection performed. Please report any incorrect results at https://nmap.org/submit/ .')
  }
  const total = ips.length
  lines.push(`Nmap done: ${total} IP address${total === 1 ? '' : 'es'} (${up} host${up === 1 ? '' : 's'} up) scanned in ${seconds.toFixed(2)} seconds`)
  return { output: lines.join('\n') + '\n', seconds }
}

function scriptOutput(r: Resolved, port: number, service: string): string[] {
  const host = r.host as HostSpec
  if (service === 'ssh') {
    return ['| ssh-hostkey: ', `|   256 ${colonHex(`ecdsa:${r.ip}`)} (ECDSA)`, `|_  256 ${colonHex(`ed25519:${r.ip}`)} (ED25519)`]
  }
  if (service === 'http' || service === 'https' || service === 'http-proxy') {
    const out: string[] = []
    const site = host.http?.[String(port)] ?? {}
    const robots = site['/robots.txt']?.body ?? ''
    const disallowed = [...robots.matchAll(/^\s*Disallow:\s*(\S+)/gim)].map((m) => m[1])
    if (disallowed.length) {
      out.push(`| http-robots.txt: ${disallowed.length} disallowed entr${disallowed.length === 1 ? 'y' : 'ies'} `)
      out.push(`|_${disallowed.join(' ')}`)
    }
    out.push(`|_http-server-header: ${serverHeader(host, port)}`)
    const title = /<title>([^<]*)<\/title>/i.exec(site['/']?.body ?? '')?.[1]
    out.push(`|_http-title: ${title ?? "Site doesn't have a title (text/html)."}`)
    return out
  }
  return []
}
