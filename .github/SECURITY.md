# Security

## Report a vulnerability

Please don't describe a security problem in a public issue. Use **Report a vulnerability** on the [Security page](https://github.com/Surgeeliolive/computer-of-things/security) of this repository, which only the maintainers can read. Say which version you use, how to repeat the problem and what an attacker could do with it.

This is a free project run in spare time, so there is no fixed answer time and no reward. Only the newest version gets fixes.

## What counts

- Room content or an AI reply that can run code outside the simulation
- A way for a website or another program to read the app's data
- A lab command that reaches the real network or real files

## Known, and not a vulnerability

- API keys are encrypted with Windows' data protection (DPAPI). Programs that run under the same Windows account can still ask Windows to decrypt them (see [PRIVACY.md](../windows/PRIVACY.md)).
- Answers can be guessed from their hashes, and progress can be edited. The app doesn't try to prevent cheating.
- The practice labs contain weak passwords, keys and mistakes on purpose. None of them are real.
