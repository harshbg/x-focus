# X Focus

X (x.com) for one phone, made deliberately less fun:

- everything in greyscale, on a true black background
- no video, no ads (each is replaced by a small dotted "hidden" box)
- a daily time limit shown as a large countdown at the top, coloured blue, yellow and red by thirds
- a 3-second pause every time X is opened
- a full-screen check-in every 5 minutes that holds for one minute
- a weekly summary of minutes used and extra time taken
- an insight at every check-in, different each time, from usage tracked on the phone only (hour of day, visits, feeds, posts seen, likes and replies, check-in answers); all of them, with headline numbers and wins, under "Your stats and patterns" in settings
- an experiment on the check-in itself: no card, a neutral pattern, a progress card or a cost card, assigned at random; a check-in worked if you tap "I'm done" or leave before the next one. Equal testing for at least 21 days (and 25 measured check-ins per version), then Thompson sampling shows the best one most often. Results under "Experiment: what works best"
- a small daily allowance for seeing a post in colour: hold a finger on its picture
- three buttons at the bottom (Home, Following, the first pinned list) replace X's bar and the scrolling tab strip; Search, Notifications and Chat are in the settings screen
- no Spaces, Grok or Premium upsells

## Install

On the Android phone, download [dist/x-focus.apk](https://github.com/harshbg/x-focus/raw/main/dist/x-focus.apk) and tap it. Allow the install when Android asks, then sign in to X with username and password.

## How it is put together

`x-focus.user.js` is the whole product. It runs inside x.com and draws the timer, the check-ins and the settings.

`android/` is a thin Android app: one screen showing x.com in the system web view, which injects that script into every page. It also blocks video downloads, keeps the timer state outside the page, and can make one real tap on X's hidden tabs right after you touch the bottom bar (that is how the three buttons switch X's tabs).

The same script works as a userscript in Firefox for Android (Violentmonkey) and should work in Safari on iOS (Userscripts app).

## Updates

The app downloads `x-focus.user.js` from this repository's `main` branch (see `android/update-url.txt`) once a day, and switches to it the next time it comes to the front. "Check for updates" in the settings screen fetches it immediately. So changing the script here changes the app, with nothing to reinstall. Bump `@version` and `VERSION` in the script with each change; the version shows at the bottom of the settings screen.

Anyone who can push to this repository controls what runs inside the signed-in X session. Keep write access to yourself.

Only changes under `android/` need a new APK.

## Building the APK

No Gradle. On Ubuntu:

```bash
sudo apt install aapt apksigner zipalign dalvik-exchange android-sdk-platform-23 default-jdk
```

```bash
android/build.sh
```

After a build that changes the app shell, copy the new `x-focus.apk` to `dist/` so the download link stays current.

The build signs with `android/signing.jks`, which is not in this repository. Keep your copy: an APK signed with a different key will not install over the existing app.

## Analysing the experiment

In the app: settings, **Copy my data for Claude**. Save what it copies to a file, then:

```bash
python3 tools/analyze.py export.txt
```

It prints each card's success rate with a 90% range, the chance each is best and beats no card, how check-ins ended, individual cards, time of day, first vs later check-ins, week-by-week (novelty), how many more check-ins are needed, and daily usage before and during the experiment.

## Testing on the real X

See TESTING.md: a Claude session on your computer drives your own signed-in Chrome (Claude in Chrome plus Violentmonkey). CLAUDE.md tells any Claude session how the project works and how to ship a change.

## Tests

`test/` drives the script against a mock page shaped like X's mobile layout, in headless Chromium with Playwright.

```bash
node test/test.js
```

```bash
node test/test-app.js
```

```bash
node test/test-insights.js
```

The script has not been tested automatically against the real x.com, whose markup changes; selectors that stop matching fail quietly (nothing is hidden) rather than breaking the page.
