# Testing on the real X in Chrome

The automated tests use a mock of X. This is how to check the script against the real, signed-in X: a Claude session on the user's computer drives the user's own Chrome through the Claude in Chrome extension. The user is already signed in to X there, so no password or cookie ever changes hands.

## One-time setup (the user)

1. In the Chrome where you are signed in to X, install **Claude in Chrome** and sign it in with your Claude account.
2. In the same Chrome, install **Violentmonkey** (or Tampermonkey) from the Chrome Web Store. Open `chrome://extensions`, choose **Details** on it, and turn on **Allow user scripts** (Chrome needs this for any userscript manager).
3. Install X Focus into it by opening:
   `https://raw.githubusercontent.com/harshbg/x-focus/main/x-focus.user.js`
   and choosing Install. It updates itself from the same address.
4. Clone this repository on the computer and start a Claude session there with Chrome connected: the Claude desktop app (Code) on the cloned folder, or Claude Code in a terminal in that folder with Chrome enabled (`/chrome`).
5. Ask it to test X Focus in Chrome following TESTING.md.

### On a Mac

- Git: if `git` is missing, Terminal offers to install the command line tools; or run `xcode-select --install`.
- Clone into your home folder:
  ```bash
  git clone https://github.com/harshbg/x-focus.git ~/x-focus
  ```
- The session: open the Claude desktop app for Mac, go to Code, and pick the `~/x-focus` folder. Or, in Terminal, `cd ~/x-focus` and start `claude`, then turn on Chrome with `/chrome`.
- The local file for the dev loop below is `file:///Users/<your Mac user name>/x-focus/x-focus.user.js`.
- The automated tests need Node.js (`brew install node`, or the installer from nodejs.org), then once in `~/x-focus`:
  ```bash
  npm install playwright
  ```
  ```bash
  npx playwright install chromium
  ```

The timer also runs in Chrome, with its own daily budget separate from the phone's. Set a generous limit there.

## Trying a change before pushing it

Violentmonkey can follow a file on disk: in its dashboard, use **+** then **Install from URL** with `file:///<path to the clone>/x-focus.user.js` (Chrome needs **Allow access to file URLs** turned on for Violentmonkey), and keep the install tab open with **Track external edits** ticked. Each save reloads the script; reload the x.com tab to run it. Disable the GitHub-installed copy while doing this so only one runs.

## The loop (for the Claude session)

1. Make the Chrome window about 430 × 900 so X uses its phone layout, and open `https://x.com/home`.
2. Look, screenshot, and scroll a few screens. Check:
   - the timer bar at the top, coloured by thirds, with 10-minute blocks
   - videos show as a thin "Video hidden" strip (also when X shows "The media could not be played")
   - ads show as "Ad hidden"; nothing else is hidden by mistake (open a few normal posts' text)
   - no live audio or Spaces bar under the header, and no empty band between the avatar row and the first post
   - the tab strip under the header is gone; the three buttons at the bottom switch to For you, Following and the first pinned list
   - holding a picture shows that post in colour
3. Read the page. Run this in the x.com tab and read the result:
   ```js
   document.dispatchEvent(new Event('xfocus:report'));
   document.documentElement.getAttribute('data-xf-report');
   ```
   It describes the header, the tab strip, the live bar, the posts on screen and what the script marked. Use it to see X's current markup before changing detection.
4. Fix in `x-focus.user.js`, add the new shape to `test/mock.html` with a check in the tests, run the three test files, then re-check in Chrome.
5. Bump the version, commit, push to `main`.

Only look and scroll on X: do not like, repost, reply, post or follow.
