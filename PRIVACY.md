# Privacy policy

Last updated: 28 December 2026

Computer of Things runs on your computer. There is no account, no advertising, no analytics and no server of ours. The people who make the app receive nothing about you from it.

## What is stored, and where

The app saves these things in a database on your computer, at `%APPDATA%\com.computerofthings.desktop\computer_of_things.db`:

- the first name you type in (it can be anything), your major and your pace
- your answers, attempts, hints, XP, streak and Major Matcher results
- your AI tutor settings, including an API key if you enter one

**API keys are stored without encryption.** Anyone who can open your Windows account can read them. Use a key with a spending limit, and don't enter one on a shared computer.

Conversations with the tutor and the files in your practice labs are not saved. They are gone when you close the app.

Windows keeps the technical files of the app's window (WebView2) in `%LOCALAPPDATA%\com.computerofthings.desktop`.

## When the app uses the internet

| When | Who is contacted | What they receive |
| --- | --- | --- |
| You open a task that contains a video | Google (`i.ytimg.com`), for the preview picture | Your IP address and basic browser details |
| You press play on a video | YouTube (`youtube-nocookie.com`) | The same, plus what YouTube collects while a video plays. See [Google's privacy policy](https://policies.google.com/privacy) |
| You choose Claude, OpenAI or a compatible service as your AI tutor and send a message | The provider you chose | Your message, the conversation so far, your major, the room and task you are on with its text and questions, which questions you have solved, any terminal text you attached, and the last lines of the practice terminal. Your API key goes along to identify you |
| You choose Ollama | A program on your own computer, unless you enter another address | The same content |
| You click a link | The website behind it, in your browser | Whatever that website collects |
| The installer finds that your PC has no WebView2 | Microsoft, to download it | Your IP address and basic system details |

### Microsoft WebView2

The app's window is drawn by WebView2, a part of Windows made by Microsoft. It can send diagnostic data and crash reports about itself to Microsoft. We don't receive them and can't switch all of it off. You can limit it in Windows, under Settings > Privacy & security > Diagnostics & feedback. Microsoft explains it in [Data and privacy in WebView2](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/data-privacy).

The AI tutor is off until you set it up. Until then you get offline hints, which send nothing. Each provider handles what you send under its own privacy policy, so don't type personal information into the tutor.

The practice terminal, the practice network and the code sandbox are simulated. They can't reach the internet or the files on your computer.

## Your choices

- **See or copy your data:** it is a normal SQLite file at the path above.
- **Delete your progress:** Settings > Your data > Reset progress. Your name and AI settings stay.
- **Delete everything:** uninstall the app and delete the two folders named above.

## GitHub

Downloads, issues and discussions are on GitHub. [GitHub's privacy statement](https://docs.github.com/site-policy/privacy-policies/github-privacy-statement) applies there, and everything you post in an issue is public.

## Children

The app doesn't ask for an age and collects nothing. AI providers and YouTube have their own minimum ages. If you are under that age, use the offline hints or ask a parent or teacher.

## Changes and questions

Changes to this policy appear in this file, and its history on GitHub shows each one. For questions, [open an issue](https://github.com/Surgeeliolive/computer-of-things/issues). Please leave personal information out of it.

Changed versions of the app that other people publish may behave differently. This policy covers only the version in this repository.
