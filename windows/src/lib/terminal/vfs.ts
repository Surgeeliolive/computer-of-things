// In-memory virtual filesystem built from a room's JSON (directories = objects, files = strings).
import type { DirJson } from '../../types/content'

export interface VDir {
  kind: 'dir'
  name: string
  children: Map<string, VNode>
  owner: string
  group: string
  mode: string
  mtime: number
}

export interface VFile {
  kind: 'file'
  name: string
  content: string
  /** Pretended size in bytes, until the file is changed. */
  size?: number
  owner: string
  group: string
  mode: string
  mtime: number
}

export type VNode = VDir | VFile

export type VfsErrorCode = 'ENOENT' | 'ENOTDIR' | 'EISDIR' | 'EACCES' | 'EEXIST' | 'ENOTEMPTY' | 'EINVAL' | 'EPERM'

const MESSAGES: Record<VfsErrorCode, string> = {
  ENOENT: 'No such file or directory',
  ENOTDIR: 'Not a directory',
  EISDIR: 'Is a directory',
  EACCES: 'Permission denied',
  EEXIST: 'File exists',
  ENOTEMPTY: 'Directory not empty',
  EINVAL: 'Invalid argument',
  EPERM: 'Operation not permitted',
}

export class VfsError extends Error {
  code: VfsErrorCode
  constructor(code: VfsErrorCode) {
    super(MESSAGES[code])
    this.code = code
  }
}

export interface VfsOptions {
  modes?: Record<string, string>
  /** Path to "user" or "user:group". */
  owners?: Record<string, string>
  sizes?: Record<string, number>
  ages?: Record<string, number>
  user: string
  home: string
  denied?: string[]
  /** Timestamp given to every file that ships with the lab (defaults to ~5 weeks ago). */
  epoch?: number
}

export class Vfs {
  root: VDir
  user: string
  home: string
  /** Permission bits taken away from new files and folders (umask). */
  mask = 0o022
  private denied: string[]
  private epoch: number
  private member?: { user: string; groups: string; passwd: string; names: Set<string> }

  constructor(json: DirJson, opts: VfsOptions) {
    this.user = opts.user
    this.home = opts.home
    this.epoch = opts.epoch ?? Math.floor((Date.now() - 37 * 86_400_000) / 60_000) * 60_000
    this.denied = (opts.denied ?? []).map((p) => p.replace(/\/+$/, '') || '/')
    this.root = this.build('', json, '')
    // Make sure the home directory always exists.
    this.mkdirp(this.home)
    for (const [path, owner] of Object.entries(opts.owners ?? {})) {
      const [user, group] = owner.split(':')
      for (const { node } of this.lookup(path) ? this.as('root', '/root').walk(path) : []) Object.assign(node, { owner: user, group: group ?? user })
    }
    for (const [path, mode] of Object.entries(opts.modes ?? {})) {
      const node = this.lookup(path)
      if (node) node.mode = mode
    }
    for (const [path, size] of Object.entries(opts.sizes ?? {})) {
      const node = this.lookup(path)
      if (node?.kind === 'file') node.size = size
    }
    for (const [path, days] of Object.entries(opts.ages ?? {})) {
      const node = this.lookup(path)
      if (node) node.mtime = Date.now() - days * 86_400_000
    }
  }

  /** The same files seen by another account. */
  as(user: string, home: string, denied: string[] = []): Vfs {
    const v = Object.create(this) as Vfs
    v.user = user
    v.home = home
    v.denied = user === 'root' ? [] : denied
    return v
  }

  /** Changes a file no matter who owns it (used by the lab's own programs). */
  force(abs: string, content: string, mode?: string | null, owner?: string | null) {
    const root = this.as('root', '/root')
    root.mkdirp(abs.slice(0, abs.lastIndexOf('/')) || '/')
    root.writeFile(abs, content)
    const node = this.lookup(abs)
    if (node && mode) node.mode = mode
    if (node && owner) Object.assign(node, { owner, group: owner })
  }

  private inGroup(name: string): boolean {
    if (name === this.user) return true
    const text = (path: string) => {
      const n = this.lookup(path)
      return n?.kind === 'file' ? n.content : ''
    }
    const [groups, passwd] = [text('/etc/group'), text('/etc/passwd')]
    let m = this.member
    if (m?.user !== this.user || m.groups !== groups || m.passwd !== passwd) {
      const gid = passwd.split('\n').find((l) => l.startsWith(`${this.user}:`))?.split(':')[3]
      const rows = groups.split('\n').map((l) => l.split(':'))
      const names = new Set(rows.filter((r) => r.length > 3 && (r[2] === gid || r[3].split(',').includes(this.user))).map((r) => r[0]))
      m = this.member = { user: this.user, groups, passwd, names }
    }
    return m.names.has(name)
  }

  /** What the permission bits allow this account to do: owner, then group, then everybody else. */
  may(node: VNode, what: 'r' | 'w' | 'x'): boolean {
    if (this.user === 'root') return what !== 'x' || node.kind === 'dir' || /[xst]/.test(node.mode)
    const from = node.owner === this.user ? 1 : this.inGroup(node.group) ? 4 : 7
    return !'-ST'.includes(node.mode[from + 'rwx'.indexOf(what)])
  }

  /** The first thing on the way to a path that the permission bits forbid. */
  private blocked(abs: string): 'above' | 'here' | null {
    if (this.user === 'root') return null
    let node: VNode = this.root
    for (const part of abs.split('/').filter(Boolean)) {
      if (node.kind !== 'dir') return null
      if (!this.may(node, 'x')) return 'above'
      const next: VNode | undefined = node.children.get(part)
      if (!next) return null
      node = next
    }
    return this.may(node, 'r') ? null : 'here'
  }

  /** Owner, group and mode of something new: the umask applies, and a set-group-ID folder passes its group on. */
  private fresh(parent: VDir, kind: 'dir' | 'file') {
    const inherits = 'sS'.includes(parent.mode[6])
    const bits = (kind === 'dir' ? 0o777 : 0o666) & ~this.mask
    return {
      owner: this.user,
      group: inherits ? parent.group : this.user,
      mode: (kind === 'dir' ? 'd' : '-') + modeString(kind === 'dir' && inherits ? bits | 0o2000 : bits),
      mtime: Date.now(),
    }
  }

  private ownerFor(path: string): string {
    if (path === this.home || path.startsWith(this.home + '/')) return this.user
    return /^\/home\/([^/]+)/.exec(path)?.[1] ?? 'root'
  }

  private build(name: string, json: DirJson, path: string): VDir {
    const deniedDir = this.denied.includes(path || '/')
    const dir: VDir = {
      kind: 'dir',
      name,
      children: new Map(),
      owner: deniedDir ? 'root' : this.ownerFor(path || '/'),
      group: deniedDir ? 'root' : this.ownerFor(path || '/'),
      mode: deniedDir ? 'drwx------' : 'drwxr-xr-x',
      mtime: this.epoch,
    }
    for (const [childName, value] of Object.entries(json)) {
      const childPath = `${path}/${childName}`
      if (typeof value === 'string') {
        const deniedFile = this.denied.includes(childPath)
        dir.children.set(childName, {
          kind: 'file',
          name: childName,
          content: value,
          owner: deniedFile ? 'root' : this.ownerFor(childPath),
          group: deniedFile ? 'root' : this.ownerFor(childPath),
          mode: deniedFile ? '-rw-r-----' : childName.endsWith('.py') || childName.endsWith('.sh') ? '-rwxr-xr-x' : '-rw-r--r--',
          mtime: this.epoch,
        })
      } else {
        dir.children.set(childName, this.build(childName, value, childPath))
      }
    }
    return dir
  }

  /** Resolves `~`, `.`, `..` and relative paths into a clean absolute path. */
  resolve(path: string, cwd: string): string {
    let p = path
    if (p === '~' || p.startsWith('~/')) p = this.home + p.slice(1)
    const base = p.startsWith('/') ? [] : cwd.split('/').filter(Boolean)
    for (const part of p.split('/')) {
      if (!part || part === '.') continue
      if (part === '..') base.pop()
      else base.push(part)
    }
    return '/' + base.join('/')
  }

  /** Pretty path for prompts: /home/student/notes → ~/notes */
  display(abs: string): string {
    if (abs === this.home) return '~'
    if (abs.startsWith(this.home + '/')) return '~' + abs.slice(this.home.length)
    return abs
  }

  isDenied(abs: string): boolean {
    return this.denied.some((d) => abs === d || abs.startsWith(d === '/' ? '/' : d + '/')) || this.blocked(abs) !== null
  }

  lookup(abs: string): VNode | null {
    if (abs === '/') return this.root
    let node: VNode = this.root
    for (const part of abs.split('/').filter(Boolean)) {
      if (node.kind !== 'dir') return null
      const next: VNode | undefined = node.children.get(part)
      if (!next) return null
      node = next
    }
    return node
  }

  /** True for paths strictly inside a denied directory (the denied entry itself stays visible). */
  private insideDenied(abs: string): boolean {
    return this.denied.some((d) => abs.startsWith(d === '/' ? '/' : d + '/') && abs !== d) || this.blocked(abs) === 'above'
  }

  /** Like lookup, but throws and enforces permissions. */
  stat(abs: string): VNode {
    if (this.insideDenied(abs)) throw new VfsError('EACCES')
    const node = this.lookup(abs)
    if (!node) throw new VfsError('ENOENT')
    return node
  }

  readFile(abs: string): string {
    const node = this.stat(abs)
    if (node.kind === 'dir') throw new VfsError('EISDIR')
    if (this.isDenied(abs)) throw new VfsError('EACCES')
    return node.content
  }

  listDir(abs: string): VNode[] {
    const node = this.stat(abs)
    if (node.kind !== 'dir') throw new VfsError('ENOTDIR')
    if (this.isDenied(abs)) throw new VfsError('EACCES')
    return [...node.children.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  private parentAndName(abs: string): { parent: VDir; name: string; parentPath: string } {
    if (abs === '/') throw new VfsError('EINVAL')
    const idx = abs.lastIndexOf('/')
    const parentPath = idx === 0 ? '/' : abs.slice(0, idx)
    const name = abs.slice(idx + 1)
    const parent = this.stat(parentPath)
    if (parent.kind !== 'dir') throw new VfsError('ENOTDIR')
    if (this.isDenied(parentPath)) throw new VfsError('EACCES')
    return { parent, name, parentPath }
  }

  private assertWritable(path: string) {
    if (!this.canWrite(path)) throw new VfsError('EACCES')
  }

  writeFile(abs: string, content: string, append = false): void {
    const { parent, name, parentPath } = this.parentAndName(abs)
    const existing = parent.children.get(name)
    if (existing?.kind === 'dir') throw new VfsError('EISDIR')
    if (!existing) this.assertWritable(parentPath)
    else if (!this.may(existing, 'w')) throw new VfsError('EACCES')
    if (existing) {
      existing.content = append ? existing.content + content : content
      delete existing.size
      existing.mtime = Date.now()
    } else {
      parent.children.set(name, { kind: 'file', name, content, ...this.fresh(parent, 'file') })
    }
    parent.mtime = Date.now()
  }

  mkdir(abs: string): void {
    const { parent, name, parentPath } = this.parentAndName(abs)
    this.assertWritable(parentPath)
    if (parent.children.has(name)) throw new VfsError('EEXIST')
    parent.children.set(name, { kind: 'dir', name, children: new Map(), ...this.fresh(parent, 'dir') })
    parent.mtime = Date.now()
  }

  /** Updates a node's timestamp (touch on an existing file). */
  touch(abs: string): void {
    const node = this.stat(abs)
    if (!this.may(node, 'w')) throw new VfsError('EACCES')
    node.mtime = Date.now()
  }

  /** Changes permission bits; only the owner (the learner, inside home or /tmp) may do it. */
  chmod(abs: string, mode: string): void {
    const node = this.stat(abs)
    if (node.owner !== this.user && this.user !== 'root') throw new VfsError('EPERM')
    node.mode = mode
  }

  /** Only root gives files away; an owner may hand a file to a group they belong to. */
  chown(node: VNode, owner: string, group: string): void {
    if (this.user !== 'root' && ((owner && owner !== node.owner) || node.owner !== this.user || (group && !this.inGroup(group)))) throw new VfsError('EPERM')
    if (owner) node.owner = owner
    if (group) node.group = group
  }

  /** Renames or moves an entry; owner, group and permissions stay as they are. */
  move(from: string, to: string): void {
    const a = this.parentAndName(from)
    const b = this.parentAndName(to)
    this.assertWritable(a.parentPath)
    this.assertWritable(b.parentPath)
    const node = a.parent.children.get(a.name)
    if (!node) throw new VfsError('ENOENT')
    const there = b.parent.children.get(b.name)
    if (there?.kind === 'dir') throw new VfsError(node.kind === 'dir' && !there.children.size ? 'EEXIST' : 'ENOTEMPTY')
    a.parent.children.delete(a.name)
    node.name = b.name
    b.parent.children.set(b.name, node)
    a.parent.mtime = b.parent.mtime = Date.now()
  }

  /** True when the learner may create or delete entries in this directory. */
  canWrite(dir: string): boolean {
    const node = this.lookup(dir)
    if (node && this.may(node, 'w')) return true
    return node?.owner !== this.user && [this.home, '/tmp'].some((d) => dir === d || dir.startsWith(d + '/'))
  }

  private mkdirp(abs: string): void {
    let node: VDir = this.root
    for (const part of abs.split('/').filter(Boolean)) {
      let next = node.children.get(part)
      if (!next) {
        next = { kind: 'dir', name: part, children: new Map(), owner: this.user, group: this.user, mode: 'drwxr-xr-x', mtime: this.epoch }
        node.children.set(part, next)
      }
      if (next.kind !== 'dir') return
      node = next
    }
  }

  remove(abs: string, recursive: boolean): void {
    const { parent, name, parentPath } = this.parentAndName(abs)
    this.assertWritable(parentPath)
    const node = parent.children.get(name)
    if (!node) throw new VfsError('ENOENT')
    if (node.kind === 'dir' && !recursive) throw new VfsError('EISDIR')
    parent.children.delete(name)
    parent.mtime = Date.now()
  }

  /** Every path under `abs` (depth-first), skipping denied subtrees. */
  walk(abs: string): { path: string; node: VNode }[] {
    const out: { path: string; node: VNode }[] = []
    const visit = (path: string, node: VNode) => {
      out.push({ path, node })
      if (node.kind === 'dir' && !this.isDenied(path)) {
        for (const child of [...node.children.values()].sort((a, b) => a.name.localeCompare(b.name))) {
          visit(path === '/' ? `/${child.name}` : `${path}/${child.name}`, child)
        }
      }
    }
    visit(abs, this.stat(abs))
    return out
  }
}

/** "-rwsr-xr-x" as a number: 0o4755. */
export function modeBits(mode: string): number {
  const bits = [1, 4, 7].reduce((n, i) => n * 8 + (mode[i] === 'r' ? 4 : 0) + (mode[i + 1] === 'w' ? 2 : 0) + (/[xst]/.test(mode[i + 2]) ? 1 : 0), 0)
  return bits + (/s/i.test(mode[3]) ? 0o4000 : 0) + (/s/i.test(mode[6]) ? 0o2000 : 0) + (/t/i.test(mode[9]) ? 0o1000 : 0)
}

/** 0o4755 as "rwsr-xr-x". */
export function modeString(bits: number): string {
  const out = [6, 3, 0].flatMap((shift) => ['r', 'w', 'x'].map((c, i) => ((bits >> shift) & (4 >> i) ? c : '-')))
  for (const [on, i, c] of [[0o4000, 2, 's'], [0o2000, 5, 's'], [0o1000, 8, 't']] as const) if (bits & on) out[i] = out[i] === 'x' ? c : c.toUpperCase()
  return out.join('')
}

export function sizeOf(node: VNode): number {
  return node.kind === 'file' ? (node.size ?? new TextEncoder().encode(node.content).length) : 4096
}

/** Glob → RegExp for a single path segment (supports * and ?). */
export function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')
  return new RegExp(`^${escaped}$`)
}
