// Renders a lesson's content blocks: text, code, callouts, tables, videos and diagrams.
import { Brain, Check, CircleCheckBig, CirclePlay, Copy, ExternalLink, Info, Lightbulb, LoaderCircle, Scale, Target, TriangleExclamationPoint, WifiOff } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Rich } from '../components/ui'
import { TRACK_LIST } from '../data/majors'
import { openExternal } from '../lib/platform'
import type { Block, CalloutVariant, RoomContent } from '../types/content'
import { Widget } from './widgets'

const CALLOUT: Record<CalloutVariant, { box: string; icon: ReactNode }> = {
  info: { box: 'bg-tool/10', icon: <Info size={18} className="text-tool" /> },
  tip: { box: 'bg-raised/60', icon: <Lightbulb size={18} className="text-medium" /> },
  warning: { box: 'bg-medium/10', icon: <TriangleExclamationPoint size={18} className="text-medium" /> },
  success: { box: 'bg-go/10', icon: <CircleCheckBig size={18} className="text-go" /> },
  ethics: { box: 'bg-insane/12', icon: <Scale size={18} className="text-insane" /> },
}

export function Callout({ variant, title, children }: { variant: CalloutVariant; title?: string; children: ReactNode }) {
  const c = CALLOUT[variant]
  return (
    <aside className={`flex gap-3.5 rounded-md px-4 py-3.5 ${c.box}`}>
      <span className="mt-0.5 shrink-0">{c.icon}</span>
      <div className="min-w-0 text-[15px] leading-relaxed">
        {title && <p className="font-medium">{title}</p>}
        <div className={title ? 'mt-0.5 text-ink-dim' : 'text-ink-dim'}>{children}</div>
      </div>
    </aside>
  )
}

export function CopyButton({ text, className = '' }: { text: string; className?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      aria-label={copied ? 'Copied' : 'Copy'}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1600)
        } catch {
          /* The clipboard can be blocked; the text is still selectable. */
        }
      }}
      className={`flex h-7 w-7 items-center justify-center rounded-md text-ink-mute hover:bg-raised hover:text-ink ${className}`}
    >
      {copied ? <Check size={14} className="text-go" /> : <Copy size={14} />}
    </button>
  )
}

/** Prompts and comments get a little colour; everything else stays plain. */
/** What a learner wants to copy from an example with prompts: the commands only. */
function typedLines(code: string): string {
  const typed = code.split('\n').flatMap((l) => /^(?:\S+@\S+?:\S+?[$#]|PS [^>]*>) (.*)$/.exec(l)?.[1] ?? [])
  return typed.length ? typed.join('\n') : code
}

function shellLine(line: string, key: number): ReactNode {
  const powershell = /^(PS [^>]*>) ?(.*)$/.exec(line)
  if (powershell) {
    return (
      <span key={key}>
        <span className="text-tool">{powershell[1]}</span> {powershell[2]}
        {'\n'}
      </span>
    )
  }
  const prompt = /^(\S+@\S+?):(\S+?)([$#]) ?(.*)$/.exec(line)
  if (prompt) {
    return (
      <span key={key}>
        <span className="text-go">{prompt[1]}</span>:<span className="text-tool">{prompt[2]}</span>
        {prompt[3]} {prompt[4]}
        {'\n'}
      </span>
    )
  }
  const comment = /^(.*?)(\s#\s.*)$/.exec(line)
  return (
    <span key={key}>
      {comment ? (
        <>
          {comment[1]}
          <span className="text-ink-mute">{comment[2]}</span>
        </>
      ) : (
        line
      )}
      {'\n'}
    </span>
  )
}

function CodeBlock({ code, lang, caption }: { code: string; lang?: string; caption?: string }) {
  return (
    <figure>
      <div className="group relative rounded-md border border-line bg-chrome">
        <pre className="overflow-x-auto px-4 py-3.5 font-mono text-[13px] leading-[1.65] text-[#d7dce4]">{lang === 'shell' ? code.split('\n').map(shellLine) : code}</pre>
        <CopyButton text={lang === 'shell' ? typedLines(code) : code} className="absolute right-1.5 top-1.5 bg-chrome opacity-0 focus-visible:opacity-100 group-hover:opacity-100" />
      </div>
      {caption && <figcaption className="mt-2 text-[13px] text-ink-mute">{caption}</figcaption>}
    </figure>
  )
}

/** Shows only a thumbnail until it is clicked, so YouTube loads nothing before the learner asks for it. */
export function VideoEmbed({ youtubeId, title, channel }: { youtubeId: string; title: string; channel?: string }) {
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(true)
  const [offline, setOffline] = useState(false)
  return (
    <figure className="min-w-0">
      <div className="relative aspect-video overflow-hidden rounded-md border border-line bg-chrome">
        {playing ? (
          <iframe
            className="absolute inset-0 h-full w-full"
            src={`https://www.youtube-nocookie.com/embed/${youtubeId}?autoplay=1&rel=0`}
            title={title}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
            onLoad={() => setLoading(false)}
          />
        ) : (
          <button type="button" onClick={() => setPlaying(true)} aria-label={`Play video: ${title}`} className="group absolute inset-0 h-full w-full">
            {offline ? (
              <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center text-sm text-ink-dim">
                <WifiOff size={22} />
                Videos need an internet connection. Everything else in this room works offline.
              </span>
            ) : (
              <>
                <img
                  src={`https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`}
                  alt=""
                  loading="lazy"
                  onError={() => setOffline(true)}
                  className="h-full w-full object-cover opacity-75 transition-opacity group-hover:opacity-90"
                />
                <span className="absolute left-1/2 top-1/2 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-chrome/85 text-ink transition-colors group-hover:bg-tool group-hover:text-white">
                  <CirclePlay size={30} />
                </span>
              </>
            )}
          </button>
        )}
      </div>
      <figcaption className="mt-2 flex items-start justify-between gap-4 text-[13px]">
        <span className="min-w-0 text-ink-dim">
          {title}
          {/* The box stays black until YouTube's player has arrived. This sits below it, because a video can start before its page has finished loading. */}
          {playing && loading ? (
            <span role="status" className="flex items-center gap-1.5 text-ink-mute">
              <LoaderCircle size={13} className="shrink-0 animate-spin" /> Loading from YouTube. On a slow connection this can take a minute or two.
            </span>
          ) : (
            channel && <span className="block text-ink-mute">{channel} on YouTube</span>
          )}
        </span>
        <button
          type="button"
          onClick={() => void openExternal(`https://www.youtube.com/watch?v=${youtubeId}`)}
          className="flex shrink-0 items-center gap-1 text-ink-mute hover:text-ink"
        >
          <ExternalLink size={13} /> Open in browser
        </button>
      </figcaption>
    </figure>
  )
}

/** Active recall: answer in your head first, then check. Nothing is scored. */
function SelfCheck({ prompt, answer }: { prompt: string; answer: string }) {
  const [shown, setShown] = useState(false)
  return (
    <div className="rounded-md border border-dashed border-line-strong px-4 py-3.5 text-[15px] leading-relaxed">
      <p className="flex gap-3">
        <Brain size={18} className="mt-0.5 shrink-0 text-tool" />
        <span>
          <span className="font-medium">Check yourself: </span>
          <Rich text={prompt} />
        </span>
      </p>
      <div className="mt-2 pl-[30px]">
        {shown ? (
          <p className="text-ink-dim">
            <Rich text={answer} />
          </p>
        ) : (
          <button type="button" onClick={() => setShown(true)} className="text-sm text-tool hover:underline">
            Show the answer
          </button>
        )}
      </div>
    </div>
  )
}

function BlockView({ block, room }: { block: Block; room: RoomContent }) {
  switch (block.type) {
    case 'p':
      return (
        <p className="reading">
          <Rich text={block.text} />
        </p>
      )
    case 'h':
      return <h3 className="pt-3 text-xl font-medium">{block.text}</h3>
    case 'list': {
      const items = block.items.map((item) => (
        <li key={item} className="pl-1.5">
          <Rich text={item} />
        </li>
      ))
      return block.ordered ? (
        <ol className="reading list-decimal space-y-1.5 pl-6 marker:text-ink-mute">{items}</ol>
      ) : (
        <ul className="reading list-disc space-y-1.5 pl-6 marker:text-go">{items}</ul>
      )
    }
    case 'code':
      return <CodeBlock code={block.code} lang={block.lang} caption={block.caption} />
    case 'callout':
      return (
        <Callout variant={block.variant} title={block.title}>
          <Rich text={block.text} />
        </Callout>
      )
    case 'video':
      return <VideoEmbed youtubeId={block.youtubeId} title={block.title} channel={block.channel} />
    case 'widget':
      return <Widget id={block.widget} room={room} />
    case 'outcomes':
      return (
        <section className="rounded-md border border-line bg-panel px-5 py-4">
          <h3 className="flex items-center gap-2 text-[15px] font-medium">
            <Target size={17} className="text-go" /> By the end you'll be able to
          </h3>
          <ul className="mt-2 list-disc space-y-1 pl-6 text-[15px] leading-relaxed text-ink-dim marker:text-go">
            {block.items.map((item) => (
              <li key={item} className="pl-1">
                <Rich text={item} />
              </li>
            ))}
          </ul>
        </section>
      )
    case 'selfcheck':
      return <SelfCheck prompt={block.prompt} answer={block.answer} />
    case 'perspectives':
      return (
        <dl className="divide-y divide-line rounded-md border border-line">
          {TRACK_LIST.map((t) => (
            <div key={t.id} className="flex gap-3.5 px-4 py-3 text-[15px] leading-relaxed">
              <dt className="flex w-16 shrink-0 items-center gap-2 self-start font-medium">
                <span className="h-2 w-2 rounded-full" style={{ background: t.color }} aria-hidden="true" />
                {t.short}
              </dt>
              <dd className="min-w-0 text-ink-dim">
                <Rich text={block.views[t.id]} />
              </dd>
            </div>
          ))}
        </dl>
      )
    case 'table':
      return (
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="w-full text-left text-[15px]">
            <thead>
              <tr className="bg-raised/60 text-sm">
                {block.headers.map((h) => (
                  <th key={h} scope="col" className="px-4 py-2.5 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, i) => (
                <tr key={i} className="border-t border-line">
                  {row.map((cell, j) => (
                    <td key={j} className="px-4 py-2.5 align-top text-ink-dim">
                      <Rich text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
  }
}

export function Blocks({ blocks, room }: { blocks: Block[]; room: RoomContent }) {
  // Neighbouring videos share a row.
  const groups: Block[][] = []
  for (const b of blocks) {
    const last = groups[groups.length - 1]
    if (b.type === 'video' && last?.[0].type === 'video') last.push(b)
    else groups.push([b])
  }
  return (
    <div className="selectable space-y-5">
      {groups.map((g, i) =>
        g[0].type === 'video' ? (
          <div key={i} className={`grid gap-5 ${g.length > 1 ? '@xl:grid-cols-2' : 'max-w-xl'}`}>
            {g.map((b, j) => (
              <BlockView key={j} block={b} room={room} />
            ))}
          </div>
        ) : (
          <BlockView key={i} block={g[0]} room={room} />
        ),
      )}
    </div>
  )
}
