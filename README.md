# Computer of Things

A Windows desktop app that teaches cybersecurity from "what is a computer?" up to expert level, for Computer & Communications Engineering (CCE), Computer Science (CS) and Information Technology (IT) students. The terminal, the network and the Python sandbox are simulated inside the app, so learners need no virtual machine.

Built with Tauri 2, React, TypeScript, Tailwind CSS and SQLite.

## What works today

| Part | State |
| --- | --- |
| Room 01, "What is a Computer & Shell Basics" | Playable from start to finish: 7 tasks, 20 questions, 6 videos, a terminal lab and a code sandbox |
| Roadmaps | A full syllabus for each major, 7 phases over 1 to 3 years. Every room except Room 01 is only listed, marked "In development" |
| Major Matcher | Working: 30 questions, plus 6 about how you like to work |
| Moves, streaks, discounts, license keys | Working |
| AI tutor | Offline hints work without an account. Ollama was tested against a stand-in server. Claude and OpenAI have not been tried with a real key |
| Windows installers | Set up but not built yet (December 2026) |
| Online shop | Not connected, and the prices are placeholders |

## Run it in a browser

This is the quickest way to look around. You need Node.js 24, or 22.12 and later within version 22.

```powershell
npm install
```

```powershell
npm run dev
```

Then open <http://localhost:1420>. Progress is saved in that browser. The AI providers are meant for the desktop app; some refuse requests that come from a web page.

## Build the Windows installers

Install two things once. The second is a download of several gigabytes.

1. Rust:

   ```powershell
   winget install --id Rustlang.Rustup
   ```

2. Microsoft C++ Build Tools, with the "Desktop development with C++" workload:

   ```powershell
   winget install --id Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
   ```

You can also download them from [rustup.rs](https://rustup.rs) and [Microsoft](https://visualstudio.microsoft.com/visual-cpp-build-tools/). WebView2, which draws the app's window, already comes with Windows 10 and 11.

Open a new terminal so that it finds Rust. This runs the app in its own window and reloads it as you edit:

```powershell
npm run desktop:dev
```

This builds the installers:

```powershell
npm run desktop:build
```

They land in `src-tauri/target/release/bundle/`, the `.exe` in `nsis` and the `.msi` in `msi`. The first build downloads the Rust packages and takes much longer than later ones.

- **The `.msi` step fails with `failed to run light.exe`:** turn on VBSCRIPT in Settings > Apps > Optional features > More Windows features.
- **Signing:** the installers are not signed. Windows warns people who download them, and Smart App Control blocks them. Read [Tauri's signing guide](https://v2.tauri.app/distribute/sign/windows/) before you publish.
- **New version number:** change it in `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `APP_VERSION` in `src/pages/Settings.tsx`.

## Test it

```powershell
npm test
```

```powershell
npm run typecheck
```

## Where things are

| Path | What it holds |
| --- | --- |
| `src/data/curriculum/` | The three roadmaps |
| `src/data/rooms/` | Room content, and the checks every room must pass |
| `src/data/matcher.json` | The Major Matcher's questions |
| `src/config/economy.ts` | Moves, prices, discounts, XP and ranks |
| `src/pages/` | Welcome page, Dashboard, Roadmap, Major Matcher, Settings |
| `src/room/` | The room page: tasks, terminal, code sandbox, AI tutor |
| `src/lib/terminal/`, `src/lib/python/` | The simulated shell and network, and the Python interpreter |
| `src/lib/ai/` | AI providers, the tutor's rules, offline hints, the check that hides answers |
| `src/lib/db/` | Reading and saving progress |
| `src-tauri/migrations/0001_init.sql` | The database schema, shared by the desktop app and the browser version |
| `src-tauri/` | The Windows side: window, permissions, icons, installer settings |

The desktop app keeps a learner's data in `%APPDATA%\com.computerofthings.desktop\computer_of_things.db`.

## Add a room

1. Choose a room from a roadmap in `src/data/curriculum/`, such as `it-p0-m1-r4`.
2. Copy `src/data/rooms/room-01.json` to a new file and give it that `id`. `src/types/content.ts` describes every field.
3. Add the file to `src/data/rooms/index.ts`, and set `"playable": true` on the room's entry in the roadmap.
4. Hash each answer and paste the result into the question. Rooms never contain readable answers.

   ```powershell
   npm run hash-answer -- t1-q1 exact "THM{your_flag}"
   ```

   Use `exact` for flags, `ci` to ignore upper and lower case, and `loose` to ignore punctuation too. The question's `id` is part of the hash, so if you rename a question, hash its answers again.
5. Run `npm test`. It checks that the example commands print something in the room's own lab, that every hidden flag belongs to exactly one question, and that no `id` is used twice.

Three fields do more than they seem to:

- `gist`: a few plain sentences about the task. The offline tutor uses them to explain it.
- `format`: the shape of the answer, such as `****-**`. A wrong answer that can't fit it costs no move.
- `objectives`: write each one as a sentence with the command and path in backticks, such as "Read `flag1.txt` with `cat`". The app ticks it when the learner does it.

## Change moves, prices and discounts

They are all in `src/config/economy.ts`. `src/lib/gamification.test.ts` spells out the current numbers, so update both together.

`STORE_URL` is empty, so "Get Pro Mentor" says that checkout isn't connected. Once you set it, the button opens that page with the learner's discount added, such as `?discount=20`. Anyone can edit a link, so have the shop decide which discounts it accepts.

## License keys

A signed key unlocks Pro Mentor. The app checks it on the learner's computer, again at every start, without a server.

```powershell
npm run license -- issue --holder "Ada Lovelace" --days 365 --out .secrets/ada.txt
```

- `.secrets/license-private.pk8.b64` signs the keys. Anyone who has it can make their own, so back it up and never share or publish the `.secrets` folder. Git already ignores it.
- `.secrets/demo-pro-license.txt` is a key for trying Pro Mentor yourself.
- One key works on any number of computers and can't be cancelled before it expires. Changing that needs a license server.
- `npm run license -- keygen --force` replaces the signing key, which cancels every key you have issued.

## AI tutor

Learners choose a provider in Settings and use their own account. Without one, they get the offline hints.

- **Claude** uses Claude Opus 5.6 by default. If its safety filter declines a question, another Claude model may answer instead (`fallbacks` in `src/lib/ai/providers.ts`). Opus 5.6 requires 30-day data retention, so for organizations with zero data retention, add `claude-opus-5-5` to the list in that file.
- **OpenAI or compatible** works with any service that has an OpenAI-style chat API.
- **Ollama** runs on the learner's computer. Download the model first: `ollama pull llama3.1:8b`.

The tutor can't look answers up, because rooms only contain hashes. It is told to teach with hints, and every reply is checked before it appears: flags and answers to unsolved questions are blanked out. That is why replies arrive all at once.

API keys are saved unencrypted in the learner's local database.

The `unsafe-headers` feature in `src-tauri/Cargo.toml` lets the app remove the `Origin` header that Tauri adds. Ollama refuses requests that carry it.

## Before you publish

- **Choose your own brand.** The look and the `THM{...}` flags follow TryHackMe, whose name and style belong to them. `FLAG_PREFIX` in `src/config/economy.ts` changes the format, but you also need to search the project for `THM`, update the room text and hash the flags again.
- **Check YouTube's terms** before you put embedded videos in paid rooms.
- **Protect API keys**, for example with Windows Credential Manager.
- **Don't rely on moves and streaks as protection.** They use the computer's clock and a local file, so a determined learner can get around them.
