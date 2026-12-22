// In-memory virtual filesystem built from a room's JSON (directories = objects, files = strings).
import type { DirJson } from '../../types/content'

export interface VDir {
  kind: 'dir'
  name: string
  children: Map<string, VNode>
  owner: string
  mode: string
  mtime: number
}

export interface VFile {
  kind: 'file'
  name: string
  content: string
  owner: string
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
  private denied: string[]
  private epoch: number

  constructor(json: DirJson, opts: VfsOptions) {
    this.user = opts.user
    this.home = opts.home
    this.epoch = opts.epoch ?? Math.floor((Date.now() - 37 * 86_400_000) / 60_000) * 60_000
    this.denied = (opts.denied ?? []).map((p) => p.replace(/\/+$/, '') || '/')
    this.root = this.build('', json, '')
    // Make sure the home directory always exists.
    this.mkdirp(this.home)
  }

  private ownerFor(path: string): string {
    return path === this.home || path.startsWith(this.home + '/') ? this.user : 'root'
  }

  private build(name: string, json: DirJson, path: string): VDir {
    const deniedDir = this.denied.includes(path || '/')
    const dir: VDir = {
      kind: 'dir',
      name,
      children: new Map(),
      owner: deniedDir ? 'root' : this.ownerFor(path || '/'),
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
    return this.denied.some((d) => abs === d || abs.startsWith(d === '/' ? '/' : d + '/'))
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
    return this.denied.some((d) => abs.startsWith(d === '/' ? '/' : d + '/') && abs !== d)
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
    // The learner may only modify their home directory and /tmp.
    if (!this.canWrite(path)) throw new VfsError('EACCES')
  }

  writeFile(abs: string, content: string, append = false): void {
    const { parent, name, parentPath } = this.parentAndName(abs)
    this.assertWritable(parentPath)
    const existing = parent.children.get(name)
    if (existing?.kind === 'dir') throw new VfsError('EISDIR')
    if (existing) {
      existing.content = append ? existing.content + content : content
      existing.mtime = Date.now()
    } else {
      parent.children.set(name, { kind: 'file', name, content, owner: this.user, mode: '-rw-r--r--', mtime: Date.now() })
    }
    parent.mtime = Date.now()
  }

  mkdir(abs: string): void {
    const { parent, name, parentPath } = this.parentAndName(abs)
    this.assertWritable(parentPath)
    if (parent.children.has(name)) throw new VfsError('EEXIST')
    parent.children.set(name, { kind: 'dir', name, children: new Map(), owner: this.user, mode: 'drwxr-xr-x', mtime: Date.now() })
    parent.mtime = Date.now()
  }

  /** Updates a node's timestamp (touch on an existing file). */
  touch(abs: string): void {
    const node = this.stat(abs)
    const { parentPath } = this.parentAndName(abs)
    this.assertWritable(parentPath)
    node.mtime = Date.now()
  }

  /** Changes permission bits; only the owner (the learner, inside home or /tmp) may do it. */
  chmod(abs: string, mode: string): void {
    const node = this.stat(abs)
    if (node.owner !== this.user) throw new VfsError('EPERM')
    node.mode = mode
  }

  /** True when the learner may create or delete entries in this directory. */
  canWrite(dir: string): boolean {
    return dir === this.home || dir.startsWith(this.home + '/') || dir === '/tmp' || dir.startsWith('/tmp/')
  }

  private mkdirp(abs: string): void {
    let node: VDir = this.root
    for (const part of abs.split('/').filter(Boolean)) {
      let next = node.children.get(part)
      if (!next) {
        next = { kind: 'dir', name: part, children: new Map(), owner: this.user, mode: 'drwxr-xr-x', mtime: this.epoch }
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

export function sizeOf(node: VNode): number {
  return node.kind === 'file' ? new TextEncoder().encode(node.content).length : 4096
}

/** Glob → RegExp for a single path segment (supports * and ?). */
export function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')
  return new RegExp(`^${escaped}$`)
}
