# Choosing the majors in a build

`VITE_MAJORS` decides which majors are compiled into the app: `CCE`, `CS`, `IT`, or any mix of them. If you don't set it, you get all three.

The [README](../README.md) lists what you have to install before the first build. Run the commands below in PowerShell, in the `windows` folder. Each one builds the installers and then clears the setting, so it can't slip into your next build.

## All 3 majors (the default)

```powershell
npm run desktop:build
```

## 1 major

```powershell
$env:VITE_MAJORS = "CCE"; npm run desktop:build; Remove-Item Env:VITE_MAJORS
```

Use `"CS"` or `"IT"` for the other two.

## 2 majors

```powershell
$env:VITE_MAJORS = "CCE,CS"; npm run desktop:build; Remove-Item Env:VITE_MAJORS
```

`"CCE,IT"` and `"CS,IT"` work the same way.

## Try a choice before you build

The setting works with every command, so you can look at a version in the browser first:

```powershell
$env:VITE_MAJORS = "CS,IT"; npm run dev
```

Stop it with Ctrl+C, then clear the setting:

```powershell
Remove-Item Env:VITE_MAJORS
```

To test one combination, use `npm test` in the same way.

To keep a choice on this computer, put it in a file called `.env.local` in the `windows` folder. Git ignores that file, and a value set in PowerShell wins over it.

```text
VITE_MAJORS=CCE,IT
```

## Good to know

- Upper and lower case, spaces and order don't matter. A name that isn't a major stops the build with a message.
- Phase 0 and the 30-question Major Matcher are in every build. With two majors, the matcher compares those two. With one, it says how well that major fits.
- The roadmap and rooms of a major you leave out are not in the finished app at all.
- Every build has the same installer name and the same app identity. Copy the installers somewhere else before you build another combination. Installing one version replaces the other.
- A learner's progress is kept when they move to a build with other majors. If their major is missing, the dashboard asks them to choose another. In a build with a single major, that one is chosen for them.

## How it works

Each major is one file with a folder of rooms next to it: `src/data/majors/cce.ts`, `cs.ts` and `it.ts`, plus `phase0.ts` for the shared start. `vite.config.ts` reads `VITE_MAJORS` and turns it into three constants. `src/data/majors/index.ts` is the only file that uses them, and the rest of the app asks it which majors exist.
