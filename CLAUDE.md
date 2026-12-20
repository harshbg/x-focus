# X Focus

X (x.com) for one person's Android phone, made deliberately less fun: greyscale, no video, no ads, no Spaces, a daily time limit with a countdown, a full-screen check-in every 5 minutes, usage insights, and an experiment on which check-in card works best. See README.md for the feature list.

## How it is built

- `x-focus.user.js` is the whole product. It runs inside x.com, draws its UI in a shadow root, and works as a plain userscript too.
- `android/` is a thin WebView app that injects that script into every x.com page and downloads newer versions of it from this repository's `main` branch (once a day, or on "Check for updates" in settings). **Pushing a script change to `main` ships it to the user's phone.**
- `android/signing.jks` is not in the repository (on purpose). Without it no APK can be built that installs over the user's app, so prefer script-only changes. The user keeps a copy in `x-focus-source.zip`.
- `tools/analyze.py` analyses a data export ("Copy my data for Claude" in settings).

## Making a change

1. Edit `x-focus.user.js`.
2. Bump the version in **both** places: the `// @version` line in the header and `var VERSION = '...'`. The app only switches to a script whose version is not lower than the one built into it.
3. Run the tests (Playwright and Chromium; `require('playwright')` must resolve):
   ```bash
   node test/test.js
   ```
   ```bash
   node test/test-app.js
   ```
   ```bash
   node test/test-insights.js
   ```
   All must print `ALL PASSED`. `test/mock.html` is a stand-in for X's mobile page; when X changes its markup, add the new shape to the mock and a check to the tests.
4. Check it on the real X in Chrome when you can (TESTING.md), then commit and push to `main`.
5. Regenerate the install page if its text changed: `install.html` is `install.template.html` with the script inserted where it says `{{SCRIPT}}` (HTML-escaped).

## X changes its markup

X's internal names (`data-testid`, structure) change without notice. Detection that keys on what the user can see (text such as "Ad" or "The media could not be played", a "+258" listener count, the role of an element) survives longer than detection on test ids. When something stops being hidden, get the real structure first (TESTING.md, "Read the page") rather than guessing.

## Rules

- Never ask for, store or use the user's X password, cookies or session tokens.
- When testing on the real X, only look and scroll. Do not like, repost, reply, post, follow, or open settings on X.
- Everything the analytics record stays on the phone. Do not add network calls that send usage data anywhere.
