# Computer of Things

A free, open source Windows app that teaches cybersecurity from "what is a computer?" up to advanced topics, for Computer & Communications Engineering (CCE), Computer Science (CS) and Information Technology (IT) students. The terminal, the network and the Python sandbox are simulated inside the app, so you need no virtual machine.

- **Everything is free.** Every room, lab and walkthrough, with no account, no ads and no daily limits.
- **Private.** Your progress stays on your computer. See the [privacy policy](windows/PRIVACY.md).
- **Yours to change.** The license is [GPL-3.0](LICENSE).
- **For learning only.** It gives you no degree, certificate or professional title, and promises no job. See the [terms of use](windows/TERMS.md).
- **Made with the help of AI.** The code and the lessons were made by Surgeeliolive with Claude, an AI by Anthropic. Lessons can contain mistakes. If you find one, please [open an issue](https://github.com/Surgeeliolive/computer-of-things/issues).

Built with Tauri 2, React, TypeScript, Tailwind CSS and SQLite.

## What works today

| Part | State |
| --- | --- |
| Phase 0, "What is a Computer?" | Room 01, shared by every major: 7 tasks, 22 questions, 6 videos, a terminal lab and a code sandbox |
| Rooms | 159 of 290 are written: 51 of 95 for CCE, 56 of 103 for CS and 52 of 92 for IT. The others are listed in the app as "In development" and are being added |
| Roadmaps | An outline of topics for each major: 7 phases in 3 stages, over 1 to 3 years |
| Major Matcher | 30 questions, plus 6 about how you like to work |
| AI tutor | Offline hints work without an account. Ollama was tested against a stand-in server. Claude and OpenAI have not been tried with a real key |
| Windows installer | Version 1.1.1 is on the [Releases page](https://github.com/Surgeeliolive/computer-of-things/releases), with everything listed here. It is not signed yet, so Windows may warn you |

## Versions

Every version stays on the [Releases page](https://github.com/Surgeeliolive/computer-of-things/releases), so you can always download an older one. [CHANGELOG.md](windows/CHANGELOG.md) lists what changed in each. The newest is the best choice, because older versions keep the mistakes that were fixed later.

## Work on the code

The app is in the `windows` folder. Run every command on this page there, and read every path as starting there:

```powershell
cd windows
```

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

This builds the installers, with all three majors:

```powershell
npm run desktop:build
```

[BUILD.md](windows/BUILD.md) shows how to include only one or two.

They land in `src-tauri/target/release/bundle/`, the `.exe` in `nsis` and the `.msi` in `msi`. The first build downloads the Rust packages and takes much longer than later ones. It also downloads the packaging tools: NSIS (2 MB) for the `.exe` and WiX (39 MB) for the `.msi`. To make only the `.exe`:

```powershell
npm run desktop:build -- --bundles nsis
```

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
| `src/data/majors/` | One file per major with its roadmap (`cce.ts`, `cs.ts`, `it.ts`), a folder with its rooms, and the shared `phase0.ts` |
| `src/data/majors/index.ts` | The registry: which majors are in this build |
| `src/data/majors/sources.ts` | The open courses, books and frameworks each module is modelled on |
| `src/data/majors/*.test.ts` | The checks every room and roadmap must pass, including that no answer leaks |
| `src/data/matcher.json` | The Major Matcher's questions |
| `src/config/economy.ts` | XP, ranks and the format of flags |
| `src/pages/` | Welcome page, Dashboard, Roadmap, Major Matcher, Settings |
| `src/room/` | The room page: tasks, terminal, code sandbox, AI tutor |
| `src/lib/terminal/`, `src/lib/python/` | The simulated shell and network, and the Python interpreter |
| `src/lib/ai/` | AI providers, the tutor's rules, offline hints, the check that hides answers |
| `src/lib/db/` | Reading and saving progress |
| `src-tauri/migrations/0001_init.sql` | The database schema, shared by the desktop app and the browser version |
| `src-tauri/` | The Windows side: window, permissions, icons, installer settings |

The desktop app keeps a learner's data in `%APPDATA%\com.computerofthings.desktop\computer_of_things.db`.

## Add a room

1. Choose a room from a roadmap, such as `it-p2-m2-r2` in `src/data/majors/it.ts`.
2. Copy a room from the same major's folder, such as `src/data/majors/it/it-p2-m2-r1.json`, to a new file and give it that `id` and title. `src/types/content.ts` describes every field.
3. Import the file at the top of `it.ts`, and add it to `rooms` at the bottom. The roadmap then shows the room as playable.
4. Hash each answer and paste the result into the question. Rooms never contain readable answers.

   ```powershell
   npm run hash-answer -- t1-q1 exact "COT{your_flag}"
   ```

   Use `exact` for flags, `ci` to ignore upper and lower case, and `loose` to ignore punctuation too. The question's `id` is part of the hash, so if you rename a question, hash its answers again.
5. For answers that come out of the lab, write the commands that find them into `playthrough.json` in the same folder. The tests follow them; the app never includes them.
6. Run `npm test`. It plays the lab, tries the example commands, checks that hints and tutor replies give nothing away, and that no `id` is used twice.

Write everything in your own words. Rooms only follow the topics of the open courses. Their texts have licenses of their own that don't fit this project's.

Four fields do more than they seem to:

- `gist`: a few plain sentences about the task. The offline tutor uses them to explain it.
- `format`: the shape of the answer, such as `****-**`. A wrong answer that can't fit it doesn't count as an attempt.
- `objectives`: write each one as a sentence with the command and path in backticks, such as "Read `flag1.txt` with `cat`". The app ticks it when the learner does it.
- `starter` in `lab`: the program that waits in the Code Sandbox.

## AI tutor

Learners choose a provider in Settings and use their own account. Without one, they get the offline hints.

- **Claude** uses Claude Opus 5.6 by default. If its safety filter declines a question, another Claude model may answer instead (`fallbacks` in `src/lib/ai/providers.ts`). Opus 5.6 requires 30-day data retention, so for organizations with zero data retention, add `claude-opus-5-5` to the list in that file.
- **OpenAI or compatible** works with any service that has an OpenAI-style chat API.
- **Ollama** runs on the learner's computer. Download the model first: `ollama pull llama3.1:8b`.

The tutor can't look answers up, because rooms only contain hashes. It is told to teach with hints, and every reply is checked before it appears: flags and answers to unsolved questions are blanked out. That is why replies arrive all at once.

API keys are encrypted by Windows (DPAPI) before they are saved in the learner's local database. The browser preview can't do that, so don't use a real key there.

The `unsafe-headers` feature in `src-tauri/Cargo.toml` lets the app remove the `Origin` header that Tauri adds. Ollama refuses requests that carry it.

## If you publish your own version

- **Choose your own brand.** The colors are in `src/index.css` and the icon is `app-icon.svg`. `FLAG_PREFIX` in `src/config/economy.ts` changes the `COT{...}` flag format, but you also need to search the project for `COT`, update the room text and hash the flags again.
- **Follow the license.** Share your source code under GPL-3.0 as well, and give your version its own name so nobody mistakes it for this one.

## Help out

Reports of mistakes, new rooms and code are all welcome: [CONTRIBUTING.md](.github/CONTRIBUTING.md) explains how, and the [code of conduct](.github/CODE_OF_CONDUCT.md) applies. Security problems go through [SECURITY.md](.github/SECURITY.md), not a public issue.

## License and legal

Computer of Things is free software under the [GNU General Public License, version 3](LICENSE). That covers the code and the rooms. The [terms of use](windows/TERMS.md) and the [privacy policy](windows/PRIVACY.md) apply to the app.

It uses open source libraries under the MIT, Apache 2.0, BSD, ISC and MPL 2.0 licenses, plus the fonts Ubuntu (Ubuntu Font Licence) and JetBrains Mono (SIL Open Font License). [THIRD-PARTY-NOTICES.txt](windows/THIRD-PARTY-NOTICES.txt) lists them all with their licenses. After changing packages, renew it with `node scripts/third-party-notices.mjs`.

This is an independent project. It isn't affiliated with or endorsed by TryHackMe, Hack The Box or any other organisation named in it.

**Only test systems that belong to you or that you have written permission to test.**
