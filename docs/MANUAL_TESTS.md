# Manual tests

Automated browsers cannot sign in to paid sites or answer Safari's prompts. Mark a site as
`tested` in its adapter only after every step passes. Record the date and browser version.

## Safari first check (about 10 minutes)

1. Run `npm run build:safari`, open the app, and enable the extension.
2. Start a party on any page with a video. The party window must open and show your name.
3. Join from Chrome. Play, pause and seek from both sides.
4. Join the call in both, turn on both cameras, and check that you see and hear each other.
5. Leave the party window behind other windows for five minutes. The party must stay connected.

## Each site (about 5 minutes per browser)

Use two profiles or two people, each with their own account.

1. Start a party during a video, and join from the second browser with *Open video*.
2. Play, pause, jump forward ten minutes and jump back. Both sides must follow within a second.
3. During an ad on one side, the other must wait and then continue.
4. Let the next episode start. The guest must follow it.
5. In full screen, open the chat with a click. It must not cover the player's controls.
   In Chrome, also open Picture in Picture: your friends must stay visible above the film.

## Two networks (about 5 minutes)

Connect one device through home Wi-Fi and the other through a phone hotspot. Try an invite, then
manual codes. Hold a call without headphones and listen for echo.

## Results

| Test | Chrome | Safari |
|---|---|---|
| First check | Automated | Pending |
| YouTube | Pending: long jumps, ads, next video | Pending |
| Netflix | Pending | Pending |
| Disney+ | Pending | Pending |
| Prime Video | Pending | Pending |
| Crunchyroll | Pending | Pending |
| Two networks | Pending | Pending |
