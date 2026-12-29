// The terms and the privacy policy: a reader that works offline, and the screen that asks people to accept them.
import { Check } from 'lucide-react'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../app/context'
import { ACCEPTED_KEY, LEGAL, acceptance, parseLegal, type LegalDoc } from '../lib/legal'
import { Button, Modal, Rich } from './ui'

function LegalText({ doc }: { doc: LegalDoc }) {
  return (
    <div className="selectable space-y-4 px-6 pb-6 pt-4 text-sm leading-relaxed text-ink-dim">
      {parseLegal(LEGAL[doc].text).map((block, i) => {
        if (block.type === 'heading') {
          return block.level === 2 ? (
            <h3 key={i} className="pt-3 text-[17px] font-medium text-ink">
              {block.text}
            </h3>
          ) : (
            <h4 key={i} className="pt-1 font-medium text-ink">
              {block.text}
            </h4>
          )
        }
        if (block.type === 'p') {
          return (
            <p key={i}>
              <Rich text={block.text} />
            </p>
          )
        }
        if (block.type === 'list') {
          return (
            <ul key={i} className="list-disc space-y-1.5 pl-5 marker:text-ink-mute">
              {block.items.map((item, k) => (
                <li key={k}>
                  <Rich text={item} />
                </li>
              ))}
            </ul>
          )
        }
        return (
          <table key={i} className="w-full border-collapse text-left">
            <thead>
              <tr>
                {block.head.map((cell, k) => (
                  <th key={k} scope="col" className="border-b border-line-strong py-2 pr-4 font-medium text-ink">
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, k) => (
                <tr key={k} className="border-b border-line align-top">
                  {row.map((cell, c) => (
                    <td key={c} className="py-2.5 pr-4">
                      <Rich text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )
      })}
    </div>
  )
}

/** A link inside a sentence that opens one of the two texts in the app. */
export function LegalLink({ doc, children }: { doc: LegalDoc; children?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="link" onClick={() => setOpen(true)}>
        {children ?? LEGAL[doc].title.toLowerCase()}
      </button>
      {/* Outside the sentence, because a dialog can't be part of a paragraph. */}
      {open &&
        createPortal(
          <Modal open onClose={() => setOpen(false)} title={LEGAL[doc].title} width="max-w-3xl" labelledBy={`legal-${doc}`}>
            <LegalText doc={doc} />
            <div className="flex justify-end border-t border-line px-6 py-4">
              <Button onClick={() => setOpen(false)}>Close</Button>
            </div>
          </Modal>,
          document.body,
        )}
    </>
  )
}

/** Comes before everything else until the current texts are accepted. */
export function AcceptTerms() {
  const app = useApp()
  const [ticked, setTicked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const accept = async () => {
    setBusy(true)
    setFailed(false)
    try {
      await app.setSetting(ACCEPTED_KEY, acceptance())
    } catch (e) {
      console.error(e)
      setFailed(true)
      setBusy(false)
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-2xl px-8 pb-16 pt-14">
        <h1 className="text-[31px] font-medium tracking-tight">Before you start</h1>
        <ul className="mt-7 space-y-5 text-[15px] leading-relaxed text-ink-dim">
          <li>
            <Rich text="**This app is for learning only.** It gives you no degree, certificate or academic credit, it doesn't make you an engineer or a computer scientist, and it doesn't promise a job." />
          </li>
          <li>
            <Rich text="**Stay legal.** Only test systems that belong to you or that you have written permission to test." />
          </li>
          <li>
            <Rich text="**Lessons can contain mistakes.** They were made with the help of AI, and no teacher or other expert has reviewed them." />
          </li>
          <li>
            <Rich text="**Your progress stays on this computer.** Videos and the AI tutor use other companies' services, and only when you choose to." />
          </li>
        </ul>

        {/* The links stay outside the label, so opening a text doesn't tick the box. */}
        <p className="mt-8 text-[15px] text-ink">
          Read the <LegalLink doc="terms" /> and the <LegalLink doc="privacy" />.
        </p>
        <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-lg border border-line-strong bg-card p-4 text-[15px] leading-relaxed has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-tool">
          <input type="checkbox" checked={ticked} onChange={(e) => setTicked(e.target.checked)} className="peer sr-only" />
          <span aria-hidden="true" className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border border-field bg-chrome text-transparent peer-checked:border-go peer-checked:bg-go peer-checked:text-chrome">
            <Check size={14} strokeWidth={3} />
          </span>
          <span>I accept the terms of use, and I have read the privacy policy.</span>
        </label>

        <div className="mt-6 flex items-center gap-4">
          <Button variant="go" size="lg" disabled={!ticked || busy} onClick={() => void accept()}>
            Accept and continue
          </Button>
          <span className="text-sm text-ink-mute">{ticked ? '' : "Tick the box to continue. If you don't agree, close the app."}</span>
        </div>
        {failed && (
          <p role="alert" className="mt-4 text-sm text-danger">
            This couldn't be saved. Check that the disk isn't full, then try again.
          </p>
        )}
      </div>
    </div>
  )
}
