# OpenParty

Watch videos in sync with friends, with chat and video calls. Browsers connect directly to
each other: there are no accounts, no tracking and no OpenParty server.

> **Status: early version.** Tested automatically in Chromium. Safari builds, but has not been
> tested by hand yet. See [what has been tested](docs/MANUAL_TESTS.md).

| Site                                       | Status                                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Pages with a standard video player         | Tested                                                                                      |
| YouTube                                    | Experimental: play, pause and short jumps work on the real site, long jumps are unconfirmed |
| Netflix, Disney+, Prime Video, Crunchyroll | Experimental: tested only on imitation pages                                                |

Everyone needs their own access to the video. OpenParty never copies or shares the video, and
does not bypass payments, ads, regions or copy protection.

## Install

You need [Node.js](https://nodejs.org) 22.12 or later.

```sh
npm ci
npm run build
```

**Chrome:** open `chrome://extensions`, turn on _Developer mode_, choose _Load unpacked_ and
select `apps/extension/.output/chrome-mv3`.

**Safari** (needs a Mac with Xcode): run `npm run build:safari` and open the app it prints. In
Safari's settings, turn on the developer features, allow unsigned extensions and enable
OpenParty. Safari forgets the unsigned permission each time it quits.

## Use

1. Open a video, click the OpenParty icon, choose a nickname and press **Start a party here**.
   The party appears at the side of the video.
2. Press **Copy invite** and send it privately.
3. Friends click the icon on any page, paste the invite, press **Join** and then open the video.

Reloading the page keeps you in the party. If you close its tab, your camera stops at once and you
leave after 30 seconds; click the icon to come back.

**Manual codes** connect without public relays. You exchange two codes with each friend: they
paste yours, and you paste their reply. Each code works once.

## Limits

- Up to 8 people. Four cameras are on screen at once; with more, whoever speaks takes a place.
- The chat sits at the right of the video and the page gets narrower to make room. On sites
  where it cannot, the chat covers part of the picture: fold it away with its arrow.
- Reactions float over the video without any sound. They cannot be seen when a site puts only
  the video itself in full screen.
- Some networks block direct connections. Playback and chat then go through the public relays,
  so the party stays in sync, but without camera or voice. A TURN server brings those back: add
  one under _Settings_, and your invites lend it to your friends. Manual codes use no relays.
- Picture in Picture keeps your friends above the film, even in full screen, with the latest
  message. Its buttons stay at the side of the video. Browsers without it do not show the button.
- It needs Chrome 116 or Safari 27.3, or later.
- Video calls send your camera to each person separately, which uses a lot of upload bandwidth.
  With up to three people in the call the camera runs at 720p, up to 1.5 Mbps each; with more, at 360p.
- Custom players that are not standard web videos may not work.

## Privacy and security

People in your party can see your IP address, because browsers connect directly. Read
[PRIVACY.md](PRIVACY.md) and the threat model in [SECURITY.md](SECURITY.md).

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). OpenParty is an independent project, not affiliated with any streaming
site or other watch-party product.
