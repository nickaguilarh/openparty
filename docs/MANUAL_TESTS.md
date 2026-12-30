# Manual tests

Automated browsers cannot sign in to paid sites or answer Safari's prompts. Mark a site as
`tested` in its adapter only after every step passes. Record the date and browser version.

## Safari first check (about 10 minutes)

1. Run `npm run build:safari`, open the app, and enable the extension.
2. Start a party on any page with a video. The party must appear at the side
   of the video with your name, and no window may open.
3. Join from Chrome. Play, pause and seek from both sides.
4. Join the call in both, turn on both cameras, and check that you see and hear each other.
5. In Safari, press Picture in Picture. A floating video must show your friend large and you
   small. Send a message from Chrome: it must appear in the floating video.
6. With it still open, use another tab for one minute. The faces must keep moving, and camera
   changes and new messages must still appear.
7. Close the floating video from its own button, then open it again.
8. Leave the browser behind other windows for five minutes. The party must stay connected.
9. Reload the page during the call. Your friend must not see you leave, and your camera and
   microphone must come back within a few seconds. Safari may ask for them again.
10. Close the tab. The camera's light must go off at once. Click the OpenParty icon and go back.
11. Quit the browser during a party. Your friend must see you leave within 20 seconds.

## Each site (about 5 minutes per browser)

Use two profiles or two people, each with their own account.

1. Start a party during a video, and join from the second browser with *Open video*.
2. Play, pause, jump forward ten minutes and jump back. Both sides must follow within a second.
3. During an ad on one side, the other must wait and then continue.
4. Let the next episode start. The guest must follow it.
5. With the chat open, the film and the player's controls must end where the chat begins, both
   in the page and in the player's full screen. Folding the chat must give the width back.
   In Chrome, also open Picture in Picture: your friends must stay visible above the film.

## Reactions and the chat over the video (about 3 minutes per browser)

1. Send each reaction from the chat over the video. They must float up
   the right side of the film on both sides, and the film's volume must not change. Send one more
   after a minute without any: Safari once closed the idle connection.
2. Open the chat and press its Picture in Picture button. Your friends must float above the film,
   and stay after closing the chat.
3. Fold the chat with its arrow, then reload the page: it must stay folded. Open it again from
   its tab.
4. With cameras on, their pictures must show at the top of the chat. With five or more, four
   are shown, and someone speaking off screen must take a place.
5. With the video itself in full screen (its own button on a plain video), reactions must still
   float up. The chat is hidden there. In Safari, also open the chat's Picture in Picture, go
   into full screen and back: the floating video must keep moving. While it floats, the chat
   may be hidden in full screen.
6. From the chat, turn the microphone and camera on and off, open the settings, which must be
   in the center of the page, and leave (two presses).
7. In a browser that has not yet allowed the microphone, press it in the chat: the browser must
   ask there. On a site that forbids it, the chat must offer to allow it in a tab.
8. During a party, open the popup: people, microphone and camera must match the chat.

## Disney+ (about 5 minutes, two accounts)

1. While the film plays, nobody must show *In an ad*.
2. Jump forward ten minutes on one side. Both time bars must show the same minute.
3. On a plan with ads, the other person must wait during an ad and both continue together.

## Signal quality (about 2 minutes, between two networks)

1. Signal bars must appear on your friend in the chat.
2. Press the bars: delay and loss must show and change over time, and in a call
   also the size of their video, or that their camera is off.

## Failed connections (about 3 minutes)

1. Turn the network off and join with an invite. The chat must show *Trying again* and the
   connection details, then give up after five retries.
2. Repeat, turning the network back on during a retry: it must connect by itself.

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
