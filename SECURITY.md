# Security policy

Journal stores private notes, so security reports are taken seriously.

## Reporting a vulnerability

Please **don't open a public issue**. Instead, use GitHub's private reporting: go to the repository's **Security** tab and click **Report a vulnerability**.

Include what you found, how to reproduce it, and which version you tested. You'll get a reply as soon as possible. Once a fix is released, you'll be credited unless you'd rather stay anonymous.

## Supported versions

Security fixes go into the latest release. Please update before reporting.

## Scope

These are in scope:
- vault encryption and key handling
- the Tauri command surface
- the Content-Security-Policy and sandboxing
- import/export path handling
- the backup format

These are out of scope:
- attacks that need an attacker already running code as your Windows user while the vault is unlocked
- lost passwords when the recovery key is also lost (this is by design)
