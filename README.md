<div align="center">
  <img src="public/icons/mark.svg" width="72" height="72" alt="">
  <h1>Heads Down</h1>
  <p>A party game you play with your phone on your forehead. Your friends see the card and give you clues.</p>
  <p><strong>18 decks</strong> &nbsp;·&nbsp; <strong>2,580 cards</strong> &nbsp;·&nbsp; <strong>30–90s rounds</strong></p>
  <p><a href="https://nebez.github.io/headsdown/"><strong>Play Heads Down ↗</strong></a> &nbsp;·&nbsp; <a href="#install-and-play-offline">Install on your phone</a></p>
  <a href="https://nebez.github.io/headsdown/"><img src="docs/gameplay.gif" width="720" alt="A landscape phone tilts down to score Jurassic Park, then up to pass Titanic before showing the scorecard."></a>
</div>

## Play a round

1. **Pick a deck and a timer.** Choose 30, 60 or 90 seconds. Tap **Start round** and hold the phone sideways against your forehead, screen facing your friends. The first card appears on “go.”
2. **Guess out loud.** Your friends describe the card without saying the answer.
3. **Tilt down for correct or up to pass.** A chime confirms a correct guess and a buzzer marks a pass. Face the screen toward your friends again to get ready for the next tilt.

Turn the phone upright to pause. The clock ticks through the final ten seconds, then the scorecard shows what you got and what you passed. On a computer, use **↓** for correct and **↑** to pass.

## Pick a deck

| <img src="public/art/harry-potter.png" width="64" alt=""><br>Harry Potter | <img src="public/art/star-wars.png" width="64" alt=""><br>Star Wars | <img src="public/art/songs.png" width="64" alt=""><br>Sing It! |
| :---: | :---: | :---: |
| Hedwig · The Sorting Hat · Quidditch | Yoda · The Millennium Falcon · Tatooine | Dancing Queen · Mr. Brightside · Let It Go |
| Medium · 120 cards | Medium · 120 cards | Easy · 120 cards |

<details>
<summary><strong>Browse all 18 decks by difficulty</strong></summary>

| Difficulty | Decks |
| --- | --- |
| Easy | Animal Kingdom, Food & Drink, Sports, Act It Out, Everyday Things, On the Job, Sing It! |
| Medium | At the Movies, Music Icons, TV Favorites, Around the World, Cartoons, Harry Potter, Star Wars |
| Hard | Famous Faces, Video Games, Bookshelf, Myth & Magic |

Every round shuffles the deck. **Around the World** has 150 geography cards, from the Eiffel Tower to the Great Barrier Reef.

</details>

## Install and play offline

Open the game on your phone and tap **Install app**. In Safari on iPhone, use **Share → Add to Home Screen**. Launch it once while online and look for **Ready for offline play** in the deck library. All decks, artwork and sounds are then available offline.

While online, the app checks for releases when it opens, when you return to it, and every minute it stays on screen. When **Update ready** appears, finish your round and return to the library. Once all open games are back there, the app switches versions and shows **Game updated**. An interrupted download offers **Retry**, and your current version stays playable.

<details>
<summary><strong>Phone sideways but the countdown hasn’t started?</strong></summary>

Check your phone’s rotation lock. The countdown starts in landscape, and returning to portrait pauses the clock. For sound on iPhone, turn off Silent Mode and check the media volume. The Start button plays a short sound check.

</details>

## Run it locally

Heads Down runs entirely in the browser using HTML, CSS and JavaScript modules. Node.js builds the static site and generates a service worker that verifies each offline file. A push to `main` runs the unit tests, builds `dist/` and publishes it to GitHub Pages.

```sh
mise install
mise exec -- npm ci
mise exec -- npm run build
mise exec -- node tests/browser/serve.mjs
```

Rebuild after editing the source, then reload the [local game](http://127.0.0.1:4183/headsdown/).

<details>
<summary><strong>Run the tests</strong></summary>

```sh
mise exec -- npm test
mise exec -- npx playwright install chromium
mise exec -- npm run build
mise exec -- npm run test:browser
```

Playwright starts its own server on port 4183, so stop the local preview first. To use an existing Chrome installation, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its executable.

</details>

Artwork, typefaces and countdown voice credits are in the [third-party notices](THIRD-PARTY-NOTICES.md).
