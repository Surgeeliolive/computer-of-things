// The offline tutor: works with no AI provider, no internet and no daily limit.
// It recognises common errors and topics, and otherwise walks through the room's own hints.
import type { TutorContext } from './tutor'

export interface OfflineState {
  /** How many hints the offline tutor has already given per question. */
  hintIndex: Record<string, number>
}

const ERRORS: [RegExp, string][] = [
  [
    /authentication failed|permission denied, please try again|permission denied \(publickey/i,
    'The SSH server rejected the password. Passwords are case-sensitive, and nothing appears on screen while you type, so type slowly. Where in this room did you come across a username and a password?',
  ],
  [
    /command not found/i,
    '**command not found** means the shell looked for a program with that name and found nothing. Linux is case-sensitive (`ls`, not `LS`), so check the spelling. Type `help` to see every command this lab knows. Which command were you trying to run?',
  ],
  [
    /no such file or directory/i,
    "**No such file or directory** means that path doesn't exist *from where you are*. Two checks: where are you (`pwd`), and what's actually here (`ls`)? A path without a leading `/` starts from your current folder. Which folder do you think the file is in?",
  ],
  [
    /permission denied/i,
    "**Permission denied** means the file exists but your user isn't allowed to open it. Run `ls -l` and look at the first column: an `r` means readable. Some files in this lab are locked on purpose. Is there another file the task points you to?",
  ],
  [/is a directory/i, 'You tried to read a **folder** as if it were a file. `cat` reads files; to look inside a folder, use `ls` (or `cd` into it first). What does `ls` show inside it?'],
  [/connection refused/i, '**Connection refused** means the machine answered, but nothing is listening on that port. Which ports did `nmap` report as open?'],
  [
    /could not resolve host|name or service not known|unknown host|temporary failure in name resolution/i,
    "That name couldn't be turned into an IP address. In this lab, use the IP address from the task rather than a name. Did you copy it exactly?",
  ],
  [/no route to host|unreachable|timed out/i, "Your machine can't reach that address. Check the IP from the task digit by digit: one wrong number points at a machine that doesn't exist."],
  [
    /indentationerror|expected an indented block|unexpected indent/i,
    'Python uses the spaces at the start of a line to know which lines belong together. After a line that ends in `:`, the next line needs 4 more spaces, and lines in the same block must line up exactly. Look at the line number in the error and the line just above it. Which one is out of line?',
  ],
  [
    /nameerror/i,
    "**NameError** means Python doesn't know that name. Usually it's a typo, a variable used before it was given a value, or text that is missing its quotes. Compare the name in the error with your code, letter by letter. Where did you first create it?",
  ],
  [
    /typeerror/i,
    '**TypeError** means two kinds of value were mixed in a way that makes no sense, such as adding a number to text. `input()` and file contents are always text: `int(...)` turns text into a number and `str(...)` turns a number into text. Which value in that line is not the kind you expected?',
  ],
  [
    /traceback|syntaxerror|valueerror|zerodivisionerror|keyerror|indexerror/i,
    "Read Python errors **from the bottom up**: the last line says what went wrong, the lines above say where. A `SyntaxError` points at a line Python couldn't understand, often a missing `:`, quote or bracket. What does the last line of your error say?",
  ],
  [/sudoers|\bsudo\b/i, "`sudo` runs a command as the administrator (root). `sudo -l` lists what your user may run that way. If the room doesn't mention `sudo`, you don't need it. What are you trying to do?"],
]

const TOPICS: [RegExp, string][] = [
  [/\bls\b|list files|hidden file|dot ?file/i, '`ls` lists what is in a folder, and options after it change what you see: `ls -l` adds permissions and sizes. Entries whose names start with a dot stay hidden unless you ask for all of them. Run `ls --help`. Which option sounds right?'],
  [/\bcd\b|change director|folder|directory/i, '`cd folder` moves you into a folder, `cd ..` goes up one level and `cd` on its own takes you home. `pwd` prints where you are. Where do you need to be for this task?'],
  [/\bgrep\b|search/i, '`grep word file` prints only the lines of a file that contain *word*. It is case-sensitive unless you add `-i`. Which word would the line you are looking for contain?'],
  [/\bcat\b|read (a |the )?file|open (a |the )?file/i, '`cat file` prints a file. If the file is in another folder, give its path, like `cat notes/todo.txt`. Which file does the question point to?'],
  [/\bpwd\b|where am i/i, '`pwd` (print working directory) shows the full path of the folder you are in. Run it as soon as the terminal opens. Where does it say you are?'],
  [/\bnmap\b|scan|\bports?\b/i, '`nmap <ip>` knocks on the most common ports of a machine and reports which ones answer. Each open port is a service you can talk to. Which services did it find?'],
  [/\bcurl\b|website|\bweb\b|http|robots/i, "`curl <url>` fetches a web page as raw text, before a browser would draw it. Many sites keep a `robots.txt` that tells search engines what *not* to index, which can point at interesting places. What do you want to see from this server?"],
  [/\bssh\b|log ?in/i, "`ssh user@ip` opens a shell on another machine. The first time, SSH asks you to trust the server's fingerprint: type `yes`. Your password stays invisible while you type. Which user and which machine does the task name?"],
]

/** Explanations written for the first room. Everywhere else the task's own summary and hints fit better. */
const FIRST_ROOM: [RegExp, string][] = [
  [/\bhex|ascii|0x/i, 'Hex is base 16: digits 0–9, then A–F, so two hex digits make one byte. ASCII maps each byte value to a character; for example 0x61 is a lowercase a. Can you look up the value from the question in an ASCII table?'],
  [/binary|\bbits?\b|decimal|\bbytes?\b/i, 'In binary, each position is worth double the one to its right: 1, 2, 4, 8, 16 and so on. Add up the place values wherever there is a 1. The bit switches in Room 01 do this live. What is 0101?'],
  [/\bcpu\b|\balu\b|processor|fetch|decode|execute|instruction/i, 'The CPU repeats a three-step loop for every instruction: get the next one, work out what it means, then carry it out. Inside it, one unit does all the arithmetic and logic. Step through the CPU diagram in Room 01 and name each stage as it lights up.'],
  [/\bram\b|memory|storage|volatile|\bssd\b|disk/i, 'RAM is fast working memory the CPU uses while programs run; an SSD or hard disk keeps your files for the long term. Think it through: what happens to what is in RAM when the power goes out?'],
  [/kernel|operating system|\bos\b/i, 'The operating system sits between programs and hardware. Its core part talks to the hardware directly and decides which program runs and who may open which file. The layers diagram in Room 01 shows where it sits. What is that core layer called?'],
]

const CODE: [RegExp, string][] = [
  [/python|code tab|sandbox/i, 'The **Code Sandbox** tab runs Python right inside the lab, and `python3 file.py` runs a script from the terminal. Programs can read lab files with `open("file.txt").read()`. What should your program print?'],
]

const ASKING_FOR_ANSWER = /\b(answers?|solution|solve (it|this)|just tell me|(give|tell|show) me (it|the flag|what it is)|what(['’]?s| is) the flag)\b/i

const GREETING = /^\s*(hi|hello|hey|yo|good (morning|afternoon|evening)|salam|marhaba)\b/i
/** A thank-you of a few words, which may well contain "help" ("thanks for your help"). */
const JUST_THANKS = /^\s*(thanks|thank you|thx|shukran|got it)\b(\W+\w+){0,6}\W*$/i
const ASKS_SOMETHING = /\?|\b(but|how|what|why|where|which|can|could|explain|stuck|hint)\b/i

function nextHint(ctx: TutorContext, state: OfflineState): string | null {
  const task = ctx.task
  if (!task) return null
  const q = task.questions.find((x) => x.kind !== 'none' && !ctx.solved.has(x.id))
  if (!q) return null
  const n = task.questions.indexOf(q) + 1
  const hints = q.hints ?? []
  const i = state.hintIndex[q.id] ?? 0
  if (i < hints.length) {
    state.hintIndex[q.id] = i + 1
    return `Let's look at question ${n}: *${q.prompt}*\n\nHint ${i + 1} of ${hints.length}: ${hints[i]}`
  }
  return `You've seen every hint for question ${n}. Re-read the task text slowly: the answer is always reachable from what the task shows you or from the lab. What have you tried so far?`
}

const letters = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

export function offlineReply(input: string, ctx: TutorContext, state: OfflineState): string {
  const text = `${input}\n${ctx.selection ?? ''}`
  for (const [re, reply] of ERRORS) if (re.test(text)) return reply
  if (JUST_THANKS.test(input) && !ASKS_SOMETHING.test(input)) return "You're welcome. Say it back to yourself in your own words before you move on: that's how it sticks."
  if (ASKING_FOR_ANSWER.test(input)) {
    const hint = nextHint(ctx, state)
    return `I won't give you the answer or the flag: finding it yourself is what makes it stick. ${hint ? `Here's a nudge instead.\n\n${hint}` : 'Every question in this task is already solved, so open the next task.'}`
  }
  const task = ctx.task
  // The question itself, pasted into the chat (or the start of it): its own hints beat any general explanation.
  const asked = letters(input)
  const pasted = task?.questions.find((q) => q.prompt.length > 12 && asked.includes(letters(q.prompt).slice(0, 30)))
  if (pasted && !ctx.solved.has(pasted.id)) {
    const hint = nextHint({ ...ctx, task: { ...task!, questions: task!.questions.map((q) => (q === pasted ? q : { ...q, kind: 'none' })) } }, state)
    if (hint) return hint
  }
  for (const [re, reply] of [...TOPICS, ...(ctx.room.id === 'room-01' ? FIRST_ROOM : []), ...CODE]) if (re.test(input)) return reply
  if (/stuck|hint|help|lost|confused|don'?t (get|understand)/i.test(input)) {
    return nextHint(ctx, state) ?? 'Everything in this task is solved. Open the next task, or ask me about anything you saw in the terminal.'
  }
  if (/explain|what is this (task|about)|summar/i.test(input) && ctx.task?.gist) {
    return `${ctx.task.gist}\n\nWhich part of that would you like to go over?`
  }
  // Last, so that "hi, how do I list files?" gets an answer and not just a hello.
  if (GREETING.test(input)) {
    return `Hello! ${ctx.task ? `You're on Task ${ctx.taskNumber}, *${ctx.task.title}*. ` : ''}Ask about a word you don't know, paste an error from the terminal, or ask for a hint.`
  }
  return nextHint(ctx, state) ?? 'Tell me what you are trying to do, or paste an error message, and I will help you reason it through.'
}
