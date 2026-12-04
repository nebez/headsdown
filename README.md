# Heads Down

[Play Heads Down](https://nebez.github.io/headsdown/)

Pick one of 15 decks, choose a 30-, 60-, or 90-second round, and hold your phone sideways against your forehead. Your friends describe the card while you guess. Tilt the screen toward the floor for a correct answer or toward the ceiling to pass. Between cards, bring the screen back to face your friends while keeping the phone sideways. On a computer, use the down arrow for correct and the up arrow to pass.

Hold the phone in landscape to hear “Three, two, one, go!” Each number plays as it appears, and the first card appears on “go.” The recordings are included for offline play. Rotating the screen to portrait pauses the countdown or the current round. Turn sideways again to continue. If the screen stays in portrait, check your phone’s rotation lock.

Tap **Start round** to hear a short sound check. If an iPhone is silent, turn off Silent Mode and check the volume. A rising chime confirms a correct guess, and a buzzer marks a pass. The clock ticks through the final ten seconds, with double ticks for the last three. Each answer also has a visual cue, and the next card respects the device’s reduced-motion preference.

The 15 decks contain 2,220 prompts. Movies, Animals, Food & Drink, Act It Out, and Everyday Things have 200 cards each. Six more decks have 150 cards each, and four have 80. Easy, Medium, and Hard labels estimate how much background knowledge a group will need. Cards are shuffled for every round, and the scorecard shows which guesses you got and which you passed.

## Install and play offline

Open the game over HTTPS. Use **Install app**, or choose **Share → Add to Home Screen** in Safari on iPhone. Open the installed app once while online and wait for **Ready for offline play** at the bottom of the deck library. The service worker saves the game, fonts, artwork, and all decks together.

When the app reconnects, it checks for a new release. A notice shows when an update is downloading. Once the download is verified, **Update ready** appears until all open games return to the deck library. The library reopens automatically and shows **Game updated** when the new release is running. If a download is interrupted, the current game remains playable and the notice offers **Retry**. The selected round length is saved on the device.

## Local development

Use the Node version in `mise.toml` and install the test dependencies locally.

```sh
mise install
mise exec -- npm ci
mise exec -- npm run build
mise exec -- node tests/browser/serve.mjs
```

Open [the local game](http://127.0.0.1:4183/headsdown/). The browser runs the JavaScript modules directly alongside plain HTML and CSS. Rebuild after source changes. On a push to `main`, GitHub Actions runs the unit tests and the Node.js build script. The script copies the static files to `dist/` and generates the service worker with a SHA-256 digest for each file. GitHub Pages serves that directory over HTTPS.

## Tests

```sh
mise exec -- npm test
mise exec -- npx playwright install chromium
mise exec -- npm run build
mise exec -- npm run test:browser
```

The browser suite starts its own server on port 4183. Stop a manual preview on that port first. To run against an existing Chrome installation, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its executable.

The game runs entirely in the browser. The static build includes all game assets. Category illustrations and fonts are credited in [third-party notices](THIRD-PARTY-NOTICES.md).
