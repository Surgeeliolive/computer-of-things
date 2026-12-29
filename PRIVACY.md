# Privacy policy

Last updated: 29 December 2026 (version 2)

Computer of Things runs on your computer. It is made by [Surgeeliolive](https://github.com/Surgeeliolive), a private person, not a company. There is no account, no advertising, no analytics and no server of ours. The people who make the app receive nothing about you from it.

## What is stored, and where

The app saves these things in a database on your computer, at `%APPDATA%\com.computerofthings.desktop\computer_of_things.db`:

- the first name you type in (you can leave it empty or write anything), your major and your pace
- your answers, attempts, hints, XP, streak and Major Matcher results
- your AI tutor settings, including an API key if you enter one
- the date on which you accepted the terms

**API keys are encrypted by Windows**. The very first test versions saved them as plain text, and this version encrypts those when it starts. Someone who copies the database can't read the key without your Windows account. A program that runs under your own account still could, so use a key with a spending limit, and don't enter one on a shared computer.

Conversations with the tutor and the files in your practice labs are not saved. They are gone when you close the app.

Windows keeps the technical files of the app's window (WebView2) in `%LOCALAPPDATA%\com.computerofthings.desktop`.

## When the app uses the internet

| When | Who is contacted | What they receive |
| --- | --- | --- |
| You press play on a video | YouTube, a Google service | Your IP address, basic browser details, the ID of this app and what YouTube collects while a video plays. Nothing is loaded from YouTube before you press play. See [Google's privacy policy](https://policies.google.com/privacy) |
| You choose Claude, OpenAI or a compatible service as your AI tutor and send a message | The provider you chose | Your message, the conversation so far, your major, the room and task you are on with its text and questions, which questions you have solved, any terminal text you attached, and the last lines of the practice terminal. Your API key goes along to identify you |
| You choose Ollama | A program on your own computer, unless you enter another address | The same content |
| You click a link | The website behind it, in your browser | Whatever that website collects |
| The installer finds that your PC has no WebView2 | Microsoft, to download it | Your IP address and basic system details |

## Cookies

**The app sets no cookies of its own** and does no tracking, so there is no cookie banner. It remembers one thing about its window, the width of the lesson, in the app's local storage.

The app uses YouTube API Services to show videos. When you press play on one, YouTube's player loads. YouTube and Google can then set cookies and store similar data on your computer, in the folder of the app's window, to measure use and choose what they show. [Google's privacy policy](https://policies.google.com/privacy) explains what they collect and how they use it. We don't receive any of it. Each video says so before you press play. If you don't want that, use "Open in browser" or skip the video: no question needs it.

### Microsoft WebView2

The app's window is drawn by WebView2, a part of Windows made by Microsoft. It can send diagnostic data and crash reports about itself to Microsoft. We don't receive them and can't switch all of it off. You can limit it in Windows, under Settings > Privacy & security > Diagnostics & feedback. Microsoft explains it in [Data and privacy in WebView2](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/data-privacy).

The AI tutor is off until you set it up. Until then you get offline hints, which send nothing. Each provider handles what you send under its own privacy policy, so don't type personal information into the tutor.

The practice terminal, the practice network and the code sandbox are simulated. They can't reach the internet or the files on your computer.

## Your choices

- **See or copy your data:** it is a normal SQLite file at the path above.
- **Change it:** your name, major, pace and AI settings are in Settings.
- **Delete your progress:** Settings > Your data > Reset progress. Your name, your AI settings and the date you accepted the terms stay.
- **Delete everything:** uninstall the app and delete the two folders named above.

Because everything stays with you, we have no data about you that we could show, change, sell or delete.

## GitHub

Downloads, issues and discussions are on GitHub. [GitHub's privacy statement](https://docs.github.com/site-policy/privacy-policies/github-privacy-statement) applies there, and everything you post in an issue is public.

## Children

The app doesn't ask for an age and collects nothing. AI providers and YouTube have their own minimum ages. If you are under that age, use the offline hints or ask a parent or teacher.

## Changes and questions

Changes to this policy appear in this file, and its history on GitHub shows each one. For questions, [open an issue](https://github.com/Surgeeliolive/computer-of-things/issues). Please leave personal information out of it.

Changed versions of the app that other people publish may behave differently. This policy covers only the version in this repository.
