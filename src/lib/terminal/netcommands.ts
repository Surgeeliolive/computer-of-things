// Network commands for the simulated lab: ping, nmap, curl, wget, nc, host, nslookup, ifconfig, ip.
import { sha256 } from '../python/hash'
import { absPath, errMessage } from './commands'
import type { NetworkSpec } from '../../types/content'
import type { CmdContext, CommandFn, Line } from './context'
import { httpRequest, isUp, latencyMs, resolveTarget, runNmap, type HttpResult, type Resolved } from './network'

function resolve(ctx: CmdContext, target: string): Resolved | null {
  return resolveTarget(ctx.net, ctx.session.hostname, target)
}

/** Deterministic jitter so repeated pings look natural but tests stay stable. */
function jitter(seed: string, i: number): number {
  const b = sha256(new TextEncoder().encode(`${seed}:${i}`))
  return (b[0] / 255 - 0.5) * 2
}

function fmtMs(t: number): string {
  if (t < 1) return t.toFixed(3)
  if (t < 10) return t.toFixed(2)
  if (t < 100) return t.toFixed(1)
  return t.toFixed(0)
}

/* ------------------------------------------------------------------ */
/* ping                                                                */
/* ------------------------------------------------------------------ */

const ping: CommandFn = (ctx) => {
  let count = 4
  let target: string | undefined
  for (let i = 0; i < ctx.args.length; i++) {
    const a = ctx.args[i]
    if (a === '-c') count = Number(ctx.args[++i])
    else if (/^-c\d+$/.test(a)) count = Number(a.slice(2))
    else if (a === '-i' || a === '-W' || a === '-w' || a === '-s' || a === '-t') i++
    else if (a === '-4' || a === '-n' || a === '-q') continue
    else if (a.startsWith('-')) {
      ctx.err(`ping: invalid option -- '${a.slice(1, 2)}'\n`)
      return 2
    } else target = a
  }
  if (!target) {
    ctx.err('ping: usage error: Destination address required\n')
    return 1
  }
  if (!Number.isInteger(count) || count < 1) {
    ctx.err(`ping: invalid argument: '${count}'\n`)
    return 1
  }
  count = Math.min(count, 20)
  const r = resolve(ctx, target)
  if (!r) {
    ctx.err(`ping: ${target}: Name or service not known\n`)
    return 2
  }
  ctx.out(`PING ${target} (${r.ip}) 56(84) bytes of data.\n`)
  const from = r.hostname && target !== r.ip ? `${r.hostname} (${r.ip})` : r.ip
  const times: number[] = []
  if (isUp(r)) {
    const base = latencyMs(r)
    // Every system starts with its own value, and each router on the way takes one off.
    const net24 = (ip: string) => ip.split('.').slice(0, 3).join('.')
    const os = r.host?.os ?? ''
    const start = /windows/i.test(os) ? 128 : /cisco|router|switch/i.test(os) ? 255 : 64
    const ttl = start - (r.self || net24(r.ip) === net24(ctx.session.ip) ? 0 : 1 + (r.host?.hops?.length ?? 0))
    for (let i = 1; i <= count; i++) {
      const t = Math.max(0.02, base + jitter(r.ip, i) * Math.max(0.01, base * 0.08))
      times.push(t)
      ctx.out(`64 bytes from ${from}: icmp_seq=${i} ttl=${ttl} time=${fmtMs(t)} ms\n`, i === 1 ? 250 : 600)
    }
  } else {
    for (let i = 1; i <= count; i++) ctx.out(`From ${ctx.session.ip} icmp_seq=${i} Destination Host Unreachable\n`, i % 3 === 1 ? 900 : 50)
  }
  const elapsed = (count - 1) * 1000 + Math.round(3 + Math.abs(jitter(r.ip, 99)) * 40)
  ctx.out(`\n--- ${target} ping statistics ---\n`, 100)
  if (!times.length) {
    ctx.out(`${count} packets transmitted, 0 received, +${count} errors, 100% packet loss, time ${elapsed}ms\n\n`)
    return 1
  }
  const min = Math.min(...times)
  const max = Math.max(...times)
  const avg = times.reduce((a, b) => a + b, 0) / times.length
  const mdev = Math.sqrt(times.reduce((a, b) => a + (b - avg) ** 2, 0) / times.length)
  ctx.out(`${count} packets transmitted, ${count} received, 0% packet loss, time ${elapsed}ms\nrtt min/avg/max/mdev = ${min.toFixed(3)}/${avg.toFixed(3)}/${max.toFixed(3)}/${mdev.toFixed(3)} ms\n`)
  return 0
}

/* ------------------------------------------------------------------ */
/* nmap                                                                */
/* ------------------------------------------------------------------ */

const nmap: CommandFn = (ctx) => {
  const { output, seconds } = runNmap(ctx.net, ctx.session.hostname, ctx.args, ctx.session.uid === 0)
  const [first, ...rest] = output.split('\n')
  if (!rest.length || seconds === 0) {
    ctx.out(output)
    return /QUITTING|unrecognized|illegal|Error/i.test(output) ? 1 : 0
  }
  ctx.out(first + '\n')
  ctx.out(rest.join('\n'), Math.min(2600, 500 + seconds * 120))
  return 0
}

/* ------------------------------------------------------------------ */
/* HTTP clients                                                        */
/* ------------------------------------------------------------------ */

interface ParsedUrl {
  scheme: string
  host: string
  port: number
  path: string
}

export function parseUrl(raw: string): ParsedUrl | { error: string } {
  const m = /^(?:([a-zA-Z][\w+.-]*):\/\/)?([^/:?#]+)(?::(\d+))?([^#]*)/.exec(raw)
  if (!m) return { error: 'URL rejected: Malformed input to a URL function' }
  const scheme = (m[1] ?? 'http').toLowerCase()
  if (scheme !== 'http' && scheme !== 'https') return { error: `Protocol "${scheme}" not supported` }
  const port = m[3] ? Number(m[3]) : scheme === 'https' ? 443 : 80
  return { scheme, host: m[2], port, path: m[4] || '/' }
}

type FetchOutcome =
  | { ok: true; url: ParsedUrl; resolved: Resolved; response: Extract<HttpResult, { kind: 'response' }>; redirects: number }
  | { ok: false; code: number; message: string }

interface Sent {
  method: string
  headers?: [string, string][]
  body?: string
  follow?: boolean
  /** Cookies set by redirects are sent along on the next hop. */
  cookies?: Map<string, string>
}

function fetchFrom(net: NetworkSpec, self: string, raw: string, sent: Sent): FetchOutcome {
  let current = raw
  let method = sent.method
  for (let redirects = 0; redirects <= 10; redirects++) {
    const url = parseUrl(current)
    if ('error' in url) return { ok: false, code: url.error.startsWith('Protocol') ? 1 : 3, message: url.error }
    const r = resolveTarget(net, self, url.host)
    if (!r) return { ok: false, code: 6, message: `Could not resolve host: ${url.host}` }
    if (!isUp(r)) return { ok: false, code: 7, message: `Failed to connect to ${url.host} port ${url.port} after 3071 ms: No route to host` }
    const headers = [...(sent.headers ?? [])]
    if (!headers.some(([k]) => k.toLowerCase() === 'host')) headers.unshift(['Host', url.host + (url.port === (url.scheme === 'https' ? 443 : 80) ? '' : `:${url.port}`)])
    if (sent.cookies?.size) headers.push(['Cookie', [...sent.cookies].map(([k, v]) => `${k}=${v}`).join('; ')])
    const result = httpRequest(r, url.port, url.path, method)
    if (result.kind === 'refused') return { ok: false, code: 7, message: `Failed to connect to ${url.host} port ${url.port} after 0 ms: Couldn't connect to server` }
    if (result.kind === 'not-http') return { ok: false, code: 1, message: 'Received HTTP/0.9 when not allowed' }
    if (url.scheme === 'https' && !/https|ssl|tls/i.test(r.host?.ports.find((p) => p.port === url.port)?.service ?? '') && !r.host?.http?.[String(url.port)]?.['/']?.headers?.['Strict-Transport-Security'] && url.port !== 443) {
      return { ok: false, code: 35, message: 'OpenSSL/3.0.13: error:0A00010B:SSL routines::wrong version number' }
    }
    for (const [k, v] of result.headers) {
      const c = k.toLowerCase() === 'set-cookie' ? /^([^=;]+)=([^;]*)/.exec(v) : null
      if (c && sent.cookies) sent.cookies.set(c[1], c[2])
    }
    const location = result.headers.find(([k]) => k.toLowerCase() === 'location')?.[1]
    if (sent.follow && location && [301, 302, 303, 307, 308].includes(result.status)) {
      current = /^https?:\/\//i.test(location) ? location : `${url.scheme}://${url.host}:${url.port}${location.startsWith('/') ? location : url.path.replace(/[^/]*$/, '') + location}`
      if (result.status < 307 && method !== 'HEAD') method = 'GET'
      continue
    }
    return { ok: true, url, resolved: r, response: result, redirects }
  }
  return { ok: false, code: 47, message: 'Maximum (10) redirects followed' }
}

function fetchUrl(ctx: CmdContext, raw: string, method: string, follow: boolean, more: Partial<Sent> = {}): FetchOutcome {
  return fetchFrom(ctx.net, ctx.session.hostname, raw, { method, follow, ...more })
}

/** A TCP connection as a conversation. Web servers answer when the request is complete. */
export function openLine(net: NetworkSpec, self: string, target: string, port: number): Line | { error: string } {
  const r = resolveTarget(net, self, target)
  if (!r) return { error: 'Name or service not known' }
  if (!isUp(r)) return { error: 'No route to host' }
  const svc = r.host?.ports.find((p) => p.port === port && p.proto === 'tcp')
  if (!r.host || !svc) return { error: 'Connection refused' }
  if (r.host.http?.[String(port)]) {
    let sofar = ''
    return {
      banner: '',
      send: (text) => {
        sofar += text.replace(/\r\n/g, '\n')
        const end = sofar.indexOf('\n\n')
        if (end < 0) return ''
        const [first, ...rows] = sofar.slice(0, end).split('\n')
        const headers = rows.map((h): [string, string] => [h.slice(0, h.indexOf(':')), h.slice(h.indexOf(':') + 1).trim()])
        const length = Number(headers.find(([k]) => k.toLowerCase() === 'content-length')?.[1] ?? 0)
        const body = sofar.slice(end + 2).replace(/\n$/, '')
        if (body.length < length) return ''
        sofar = ''
        const m = /^([A-Z]+) (\S+) HTTP\/1\.[01]$/.exec(first)
        const bad = !m ? 'Bad Request' : /1\.1$/.test(first) && !headers.some(([k]) => k.toLowerCase() === 'host') ? 'Bad Request' : null
        if (!m || bad) return 'HTTP/1.1 400 Bad Request\nContent-Type: text/plain\nConnection: close\n\n400 Bad Request\n'
        const a = httpRequest(r, port, m[2], m[1])
        return a.kind !== 'response' ? null : `HTTP/1.1 ${a.status} ${a.statusText}\n${a.headers.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${m[1] === 'HEAD' ? '' : a.body}`
      },
    }
  }
  if (svc.service === 'ssh') return { banner: `SSH-2.0-${(svc.version ?? 'OpenSSH').replace(/^OpenSSH ([^ ]+) ?(\S*).*$/, 'OpenSSH_$1 $2').trim()}\n`, send: () => null }
  return { banner: '', send: () => null }
}

const curl: CommandFn = (ctx) => {
  let include = false
  let head = false
  let silent = false
  let showErrors = false
  let verbose = false
  let follow = false
  let output: string | null = null
  let method: string | null = null
  let url: string | undefined
  let data: string | null = null
  let asQuery = false
  let json = false
  let format = ''
  let jar: string | null = null
  const headers: [string, string][] = []
  const parts: { name: string; value: string; file?: string }[] = []
  const cookies = new Map<string, string>()
  const vfs = ctx.session.vfs
  const addData = (v: string, encode = false, raw = false) => {
    if (!raw && v.startsWith('@')) v = vfs.readFile(absPath(ctx, v.slice(1))).replace(/\n/g, '')
    if (encode) {
      const eq = v.indexOf('=')
      v = eq >= 0 ? `${v.slice(0, eq)}${eq > 0 ? '=' : ''}${encodeURIComponent(v.slice(eq + 1))}` : encodeURIComponent(v)
    }
    data = data === null ? v : `${data}&${v}`
  }
  const addHeader = (h: string) => {
    const colon = h.indexOf(':')
    if (colon > 0) headers.push([h.slice(0, colon).trim(), h.slice(colon + 1).trim()])
  }
  const addCookies = (v: string) => {
    if (!v.includes('=')) {
      try {
        for (const row of vfs.readFile(absPath(ctx, v)).split('\n')) {
          const f = row.split('\t')
          if (f.length >= 7) cookies.set(f[5], f[6])
        }
      } catch {
        /* curl starts with an empty jar when the file isn't there */
      }
      return
    }
    for (const p of v.split(';')) if (p.includes('=')) cookies.set(p.slice(0, p.indexOf('=')).trim(), p.slice(p.indexOf('=') + 1).trim())
  }
  const addPart = (v: string) => {
    const eq = v.indexOf('=')
    const value = v.slice(eq + 1)
    if (value[0] !== '@') {
      parts.push({ name: v.slice(0, eq), value })
      return
    }
    const [path, ...opts] = value.slice(1).split(';')
    const name = opts.find((o) => o.startsWith('filename='))?.slice(9) ?? path.split('/').pop() ?? path
    parts.push({ name: v.slice(0, eq), value: vfs.readFile(absPath(ctx, path)), file: `${name}\n${opts.find((o) => o.startsWith('type='))?.slice(5) ?? (/\.(png|jpe?g|gif)$/.exec(name) ? `image/${/\.(\w+)$/.exec(name)?.[1].replace('jpg', 'jpeg')}` : 'application/octet-stream')}` })
  }
  const login = (v: string) => headers.push(['Authorization', `Basic ${btoa(v)}`])
  const args = ctx.args
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a.startsWith('--')) {
      const name = a.split('=')[0]
      const val = () => (a.includes('=') ? a.slice(a.indexOf('=') + 1) : args[++i])
      if (name === '--include') include = true
      else if (name === '--head') head = true
      else if (name === '--silent') silent = true
      else if (name === '--show-error') showErrors = true
      else if (name === '--verbose') verbose = true
      else if (name === '--location') follow = true
      else if (name === '--insecure') continue
      else if (name === '--output') output = val() ?? null
      else if (name === '--request') method = (val() ?? 'GET').toUpperCase()
      else if (name === '--data' || name === '--data-binary' || name === '--data-ascii') addData(val() ?? '')
      else if (name === '--data-raw') addData(val() ?? '', false, true)
      else if (name === '--data-urlencode') addData(val() ?? '', true)
      else if (name === '--json') {
        json = true
        addData(val() ?? '')
      } else if (name === '--get') asQuery = true
      else if (name === '--header') addHeader(val() ?? '')
      else if (name === '--user-agent') headers.push(['User-Agent', val() ?? ''])
      else if (name === '--referer') headers.push(['Referer', val() ?? ''])
      else if (name === '--cookie') addCookies(val() ?? '')
      else if (name === '--cookie-jar') jar = val() ?? null
      else if (name === '--user') login(val() ?? '')
      else if (name === '--form') addPart(val() ?? '')
      else if (name === '--write-out') format = val() ?? ''
      else if (['--compressed', '--http1.1', '--http2', '--fail', '--path-as-is', '--globoff'].includes(name)) continue
      else if (['--max-time', '--connect-timeout', '--proxy', '--resolve', '--cacert', '--retry'].includes(name)) val()
      else if (name === '--help') {
        ctx.out('Usage: curl [options...] <url>\n -d, --data <data>        HTTP POST data\n -i, --include            Include response headers in output\n -I, --head               Show document info only\n -L, --location           Follow redirects\n -o, --output <file>      Write to file instead of stdout\n -s, --silent             Silent mode\n -v, --verbose            Make the operation more talkative\n -X, --request <method>   Specify request method to use\n')
        return 0
      } else {
        ctx.err(`curl: option ${name}: is unknown\ncurl: try 'curl --help' or 'curl --manual' for more information\n`)
        return 2
      }
      continue
    }
    if (a.startsWith('-') && a.length > 1) {
      for (let j = 1; j < a.length; j++) {
        const c = a[j]
        const takeValue = () => {
          const v = j + 1 < a.length ? a.slice(j + 1) : args[++i]
          j = a.length
          return v
        }
        if (c === 'i') include = true
        else if (c === 'I') head = true
        else if (c === 's') silent = true
        else if (c === 'S') showErrors = true
        else if (c === 'v') verbose = true
        else if (c === 'L') follow = true
        else if (c === 'k') continue
        else if (c === 'o') output = takeValue() ?? null
        else if (c === 'O') output = '__remote_name__'
        else if (c === 'X') method = (takeValue() ?? 'GET').toUpperCase()
        else if (c === 'd') addData(takeValue() ?? '')
        else if (c === 'H') addHeader(takeValue() ?? '')
        else if (c === 'A') headers.push(['User-Agent', takeValue() ?? ''])
        else if (c === 'e') headers.push(['Referer', takeValue() ?? ''])
        else if (c === 'b') addCookies(takeValue() ?? '')
        else if (c === 'c') jar = takeValue() ?? null
        else if (c === 'u') login(takeValue() ?? '')
        else if (c === 'F') addPart(takeValue() ?? '')
        else if (c === 'w') format = takeValue() ?? ''
        else if (c === 'G') asQuery = true
        else if (c === 'f' || c === 'g' || c === 'N') continue
        else if (c === 'm' || c === 'x') takeValue()
        else {
          ctx.err(`curl: option -${c}: is unknown\ncurl: try 'curl --help' or 'curl --manual' for more information\n`)
          return 2
        }
      }
      continue
    }
    url = a
  }
  if (!url) {
    ctx.err("curl: try 'curl --help' or 'curl --manual' for more information\n")
    return 2
  }
  if (asQuery && data !== null) {
    url += (url.includes('?') ? '&' : '?') + data
    data = null
  }
  const has = (name: string) => headers.some(([k]) => k.toLowerCase() === name)
  let body: string = data ?? ''
  if (parts.length) {
    const edge = '------------------------d74496d66958873e'
    body = parts.map((p) => `--${edge}\r\nContent-Disposition: form-data; name="${p.name}"${p.file ? `; filename="${p.file.split('\n')[0]}"\r\nContent-Type: ${p.file.split('\n')[1]}` : ''}\r\n\r\n${p.value}\r\n`).join('') + `--${edge}--\r\n`
    headers.push(['Content-Type', `multipart/form-data; boundary=${edge}`])
  } else if (data !== null && !has('content-type')) headers.push(['Content-Type', json ? 'application/json' : 'application/x-www-form-urlencoded'])
  if (json && !has('accept')) headers.push(['Accept', 'application/json'])
  if (!has('user-agent')) headers.unshift(['User-Agent', 'curl/8.5.0'])
  if (!has('accept')) headers.push(['Accept', '*/*'])
  if (body) headers.push(['Content-Length', String(new TextEncoder().encode(body).length)])
  const verb = method ?? (head ? 'HEAD' : body || data !== null ? 'POST' : 'GET')
  const shownCookies = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ')
  const result = fetchUrl(ctx, url, verb, follow, { headers, body, cookies })
  if (!result.ok) {
    if (!silent || showErrors) ctx.err(`curl: (${result.code}) ${result.message}\n`)
    return result.code
  }
  const { response, url: final, resolved } = result
  const delay = Math.min(900, 120 + latencyMs(resolved) * 4)
  if (verbose) {
    const lines = [
      `*   Trying ${resolved.ip}:${final.port}...`,
      `* Connected to ${final.host} (${resolved.ip}) port ${final.port}`,
      `> ${verb} ${final.path} HTTP/1.1`,
      `> Host: ${final.host}${final.port === 80 ? '' : `:${final.port}`}`,
      ...headers.map(([k, v]) => `> ${k}: ${v}`),
      ...(shownCookies ? [`> Cookie: ${shownCookies}`] : []),
      '>',
      `< HTTP/1.1 ${response.status} ${response.statusText}`,
      ...response.headers.map(([k, v]) => `< ${k}: ${v}`),
      '<',
    ]
    ctx.err(lines.join('\n') + '\n')
  }
  const headerText = `HTTP/1.1 ${response.status} ${response.statusText}\n${response.headers.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n`
  const answer = verb === 'HEAD' ? '' : response.body
  if (jar) {
    vfs.writeFile(absPath(ctx, jar), `# Netscape HTTP Cookie File\n\n${[...cookies].map(([k, v]) => `${final.host}\tFALSE\t/\tFALSE\t0\t${k}\t${v}\n`).join('')}`)
  }
  const report = format.replace(/\\n/g, '\n').replace(/%\{(\w+)\}/g, (_, k: string) => ({ http_code: String(response.status), response_code: String(response.status), size_download: String(answer.length), url_effective: url ?? '', time_total: (delay / 1000).toFixed(6), content_type: response.headers.find(([h]) => h === 'Content-Type')?.[1] ?? '' })[k] ?? '')
  if (output === '/dev/null' || output === '-') {
    ctx.out((output === '-' ? answer : '') + report, delay)
    return 0
  }
  if (output) {
    const name = output === '__remote_name__' ? final.path.split('/').filter(Boolean).pop() || 'index.html' : output
    try {
      ctx.session.vfs.writeFile(absPath(ctx, name), (include ? headerText : '') + answer)
    } catch (e) {
      ctx.err(`curl: (23) Failure writing output to destination: ${errMessage(e)}\n`)
      return 23
    }
    if (!silent) {
      const size = new TextEncoder().encode(answer).length
      ctx.err(
        '  % Total    % Received % Xferd  Average Speed   Time    Time     Time  Current\n' +
          '                                 Dload  Upload   Total   Spent    Left  Speed\n' +
          `100${String(size).padStart(6)}  100${String(size).padStart(6)}    0     0  ${String(size * 40).padStart(5)}      0 --:--:-- --:--:-- --:--:-- ${String(size * 40).padStart(5)}\n`,
      )
    }
    if (report) ctx.out(report)
    if (verbose) ctx.err(`* Connection #0 to host ${final.host} left intact\n`)
    return 0
  }
  ctx.out((include || head ? headerText : '') + answer + report, delay)
  if (verbose) ctx.err(`* Connection #0 to host ${final.host} left intact\n`)
  return 0
}

const wget: CommandFn = (ctx) => {
  let quiet = false
  let outputFile: string | null = null
  let url: string | undefined
  for (let i = 0; i < ctx.args.length; i++) {
    const a = ctx.args[i]
    if (a === '-q' || a === '--quiet') quiet = true
    else if (a === '-O') outputFile = ctx.args[++i] ?? null
    else if (a.startsWith('-O') && a.length > 2) outputFile = a.slice(2)
    else if (a === '-qO-' || a === '-qO') {
      quiet = true
      outputFile = a === '-qO-' ? '-' : (ctx.args[++i] ?? null)
    } else if (a.startsWith('-')) continue
    else url = a
  }
  if (!url) {
    ctx.err("wget: missing URL\nUsage: wget [OPTION]... [URL]...\n\nTry `wget --help' for more options.\n")
    return 1
  }
  const parsed = parseUrl(url)
  const shownUrl = 'error' in parsed ? url : `${parsed.scheme}://${parsed.host}${parsed.port === (parsed.scheme === 'https' ? 443 : 80) ? '' : `:${parsed.port}`}${parsed.path}`
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19)
  const log: string[] = [`--${now}--  ${shownUrl}`]
  const result = fetchUrl(ctx, url, 'GET', true)
  if (!result.ok) {
    if (result.code === 6) log.push(`Resolving ${'error' in parsed ? url : parsed.host} (${'error' in parsed ? url : parsed.host})... failed: Name or service not known.`, `wget: unable to resolve host address ‘${'error' in parsed ? url : parsed.host}’`)
    else log.push(`Connecting to ${'error' in parsed ? url : `${parsed.host}:${parsed.port}`}... failed: ${result.message.replace(/^.*: /, '')}.`)
    if (!quiet) ctx.err(log.join('\n') + '\n')
    return 4
  }
  const { response, url: final, resolved } = result
  const size = new TextEncoder().encode(response.body).length
  const type = response.headers.find(([k]) => k === 'Content-Type')?.[1].split(';')[0] ?? 'text/html'
  log.push(`Connecting to ${final.host}:${final.port}... connected.`, `HTTP request sent, awaiting response... ${response.status} ${response.statusText}`)
  if (response.status >= 400) {
    log.push(`${now} ERROR ${response.status}: ${response.statusText}.`)
    if (!quiet) ctx.err(log.join('\n') + '\n\n', 200)
    return 8
  }
  const name = outputFile ?? (final.path.split('/').filter(Boolean).pop() || 'index.html')
  if (name === '-') {
    if (!quiet) ctx.err(log.join('\n') + '\n')
    ctx.out(response.body, Math.min(900, 120 + latencyMs(resolved) * 4))
    return 0
  }
  try {
    ctx.session.vfs.writeFile(absPath(ctx, name), response.body)
  } catch (e) {
    ctx.err(`${name}: ${errMessage(e)}\n`)
    return 3
  }
  log.push(`Length: ${size} [${type}]`, `Saving to: ‘${name}’`, '', `${name.padEnd(20).slice(0, 20)}100%[===================>]${String(size).padStart(8)}  --.-KB/s    in 0s`, '', `${now} (${(size / 50).toFixed(2)} MB/s) - ‘${name}’ saved [${size}/${size}]`, '')
  if (!quiet) ctx.err(log.join('\n') + '\n', 300)
  return 0
}

/* ------------------------------------------------------------------ */
/* nc / host / nslookup                                                */
/* ------------------------------------------------------------------ */

const nc: CommandFn = (ctx) => {
  const flags = ctx.args.filter((a) => /^-[a-z]+$/i.test(a)).join('')
  const words: string[] = []
  for (let i = 0; i < ctx.args.length; i++) {
    const a = ctx.args[i]
    if (/^-(\w*p|[wqi])$/.test(a)) i++
    else if (!a.startsWith('-')) words.push(a)
  }
  if (flags.includes('l')) {
    ctx.err("(simulator) listening for connections isn't simulated.\n")
    return 1
  }
  const [host, portSpec] = words
  if (!host || !portSpec) {
    ctx.err('usage: nc [-46CDdFhklNnrStUuvZz] [-I length] [-i interval] [-M ttl]\n\t  [-m minttl] [-O length] [-P proxy_username] [-p source_port]\n\t  [-q seconds] [-s sourceaddr] [-T keyword] [-V rtable] [-W recvlimit]\n\t  [-w timeout] [-X proxy_protocol] [-x proxy_address[:port]]\n\t  [destination] [port]\n')
    return 1
  }
  const r = resolve(ctx, host)
  if (!r) {
    ctx.err(`nc: getaddrinfo for host "${host}" port ${portSpec}: Name or service not known\n`)
    return 1
  }
  const range = /^(\d+)(?:-(\d+))?$/.exec(portSpec)
  if (!range) {
    ctx.err(`nc: port range not valid\n`)
    return 1
  }
  const lo = Number(range[1])
  const hi = Number(range[2] ?? range[1])
  const label = r.ip === host ? host : `${host} (${r.ip})`
  let anyOpen = false
  for (let port = lo; port <= Math.min(hi, lo + 2000); port++) {
    const svc = r.host?.ports.find((p) => p.port === port && p.proto === 'tcp')
    if (!svc) {
      if (flags.includes('v') && (lo === hi || hi - lo < 30)) ctx.err(`nc: connect to ${label} port ${port} (tcp) failed: ${isUp(r) ? 'Connection refused' : 'No route to host'}\n`)
      continue
    }
    anyOpen = true
    if (flags.includes('v')) ctx.err(`Connection to ${label} ${port} port [tcp/${svc.service}] succeeded!\n`)
    if (flags.includes('z')) continue
    const line = openLine(ctx.net, ctx.session.hostname, host, port)
    if ('error' in line) return 1
    if (ctx.interactive && ctx.stdin === null) {
      ctx.shell.connect(line)
      return 0
    }
    ctx.out(line.banner, 200)
    const input = ctx.stdin ?? ''
    for (const l of input.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
      const answer = line.send(l)
      if (answer === null) break
      ctx.out(answer)
    }
    return 0
  }
  return anyOpen ? 0 : 1
}

/* ------------------------------------------------------------------ */
/* ifconfig / ip                                                       */
/* ------------------------------------------------------------------ */

function mac(ip: string): string {
  const b = sha256(new TextEncoder().encode(`mac:${ip}`))
  return ['00', '16', '3e', ...Array.from(b.slice(0, 3), (x) => x.toString(16).padStart(2, '0'))].join(':')
}

function linkLocal(ip: string): string {
  const [, , , a, b, c] = mac(ip).split(':')
  return `fe80::216:3eff:fe${a}:${b}${c}`
}

function subnet(ip: string) {
  const parts = ip.split('.')
  return { network: `${parts.slice(0, 3).join('.')}.0`, broadcast: `${parts.slice(0, 3).join('.')}.255` }
}

const ifconfig: CommandFn = (ctx) => {
  const ip = ctx.session.ip
  const { broadcast } = subnet(ip)
  ctx.out(
    [
      'eth0: flags=4163<UP,BROADCAST,RUNNING,MULTICAST>  mtu 1500',
      `        inet ${ip}  netmask 255.255.255.0  broadcast ${broadcast}`,
      `        inet6 ${linkLocal(ip)}  prefixlen 64  scopeid 0x20<link>`,
      `        ether ${mac(ip)}  txqueuelen 1000  (Ethernet)`,
      '        RX packets 18234  bytes 21456789 (21.4 MB)',
      '        RX errors 0  dropped 0  overruns 0  frame 0',
      '        TX packets 9921  bytes 1123456 (1.1 MB)',
      '        TX errors 0  dropped 0 overruns 0  carrier 0  collisions 0',
      '',
      'lo: flags=73<UP,LOOPBACK,RUNNING>  mtu 65536',
      '        inet 127.0.0.1  netmask 255.0.0.0',
      '        inet6 ::1  prefixlen 128  scopeid 0x10<host>',
      '        loop  txqueuelen 1000  (Local Loopback)',
      '        RX packets 312  bytes 27840 (27.8 KB)',
      '        RX errors 0  dropped 0  overruns 0  frame 0',
      '        TX packets 312  bytes 27840 (27.8 KB)',
      '        TX errors 0  dropped 0 overruns 0  carrier 0  collisions 0',
      '',
      '',
    ].join('\n'),
  )
  return 0
}

const ipCmd: CommandFn = (ctx) => {
  const ip = ctx.session.ip
  const { network, broadcast } = subnet(ip)
  const sub = ctx.args.filter((a) => !a.startsWith('-'))[0] ?? ''
  if (/^(a|addr|address)$/.test(sub)) {
    ctx.out(
      [
        '1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 qdisc noqueue state UNKNOWN group default qlen 1000',
        '    link/loopback 00:00:00:00:00:00 brd 00:00:00:00:00:00',
        '    inet 127.0.0.1/8 scope host lo',
        '       valid_lft forever preferred_lft forever',
        '    inet6 ::1/128 scope host noprefixroute',
        '       valid_lft forever preferred_lft forever',
        '2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc mq state UP group default qlen 1000',
        `    link/ether ${mac(ip)} brd ff:ff:ff:ff:ff:ff`,
        `    inet ${ip}/24 brd ${broadcast} scope global eth0`,
        '       valid_lft forever preferred_lft forever',
        `    inet6 ${linkLocal(ip)}/64 scope link`,
        '       valid_lft forever preferred_lft forever',
        '',
      ].join('\n'),
    )
    return 0
  }
  if (/^(r|ro|route)$/.test(sub)) {
    const gw = ctx.session.remote ? `${network.slice(0, -1)}1` : ctx.net.gateway
    ctx.out(`default via ${gw} dev eth0 proto static\n${network}/24 dev eth0 proto kernel scope link src ${ip}\n`)
    return 0
  }
  if (/^(n|neigh|neighbor|neighbour)$/.test(sub)) {
    const rows = [`${ctx.net.gateway} dev eth0 lladdr ${mac(ctx.net.gateway)} REACHABLE`]
    for (const h of ctx.net.hosts) if (h.ip !== ip) rows.push(`${h.ip} dev eth0 lladdr ${mac(h.ip)} STALE`)
    ctx.out(rows.join('\n') + '\n')
    return 0
  }
  if (/^(l|link)$/.test(sub)) {
    ctx.out(
      `1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 qdisc noqueue state UNKNOWN mode DEFAULT group default qlen 1000\n    link/loopback 00:00:00:00:00:00 brd 00:00:00:00:00:00\n2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc mq state UP mode DEFAULT group default qlen 1000\n    link/ether ${mac(ip)} brd ff:ff:ff:ff:ff:ff\n`,
    )
    return 0
  }
  ctx.err('Usage: ip [ OPTIONS ] OBJECT { COMMAND | help }\nwhere  OBJECT := { address | link | neighbour | route }\n')
  return sub ? 1 : 255
}

export const NET_COMMANDS: Record<string, CommandFn> = {
  ping,
  nmap,
  curl,
  wget,
  nc,
  netcat: nc,
  ifconfig,
  ip: ipCmd,
}

