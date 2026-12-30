# OpenParty: complete serverless implementation in ~/Projects/openparty

## Context

Teleparty is proprietary. The inspected builds (Chrome 5.9.4, Safari 5.9.2) ask for
access to all sites and send tab URLs, titles and account emails to analytics. The
Safari build also bundles Google Tag Manager with a Facebook pixel.

Goal: an open-source extension that syncs playback, chat and video calls directly
between browsers, with no accounts, tracking, ads or server to run.

Confirmed scope:
- Full implementation for Chrome and Safari.
- YouTube, Netflix, Disney+, Prime Video, Crunchyroll and a general adapter for other
  websites.
- Peer-to-peer connections, joined through public relays by default, with manual codes
  as a fallback.
- Video and voice calls inside the party.
- User profiles stored only on the user's device and shared only over WebRTC with the
  people in the party.

## Starting point

- `~/Projects/openparty` does not exist, so there is no code to reuse.
- Available: Node 26.13, npm 11.20, Xcode 27.3, Chrome, Safari. pnpm is missing: use
  **npm workspaces** and install nothing globally.
- Current versions: WXT 0.21.5, Trystero 0.27.0 (MIT), Zod 4.6.7, Vitest 5.1.2,
  Playwright 1.66.1, TypeScript 7.1.2. If WXT does not support TypeScript 7, pin the
  newest version it supports.
- The npm name `openparty` is taken. Use private `@openparty/*` packages; the public
  name can be decided before publishing.

## Ground rules

- Clean-room: copy no Teleparty code, assets, text or selectors. Do not open
  `/tmp/teleparty.*` or the installed app while building.
- No DRM, paywall, ad or region bypass. Every viewer uses their own account.
- License MIT; check dependency licenses.
- Git: `git init -b feature/initial-implementation`, so nothing is committed to
  `main`. Load the `commit-pr` skill before committing. One signed commit per phase,
  English messages, no AI attribution. If GPG signing fails, stop and report it.
- No GitHub repo, push, page publishing or store submission without a separate request.

## Layout

    docs/PLAN.md                    this plan
    packages/protocol/src/          messages.ts, invite.ts, clock.ts
    packages/p2p/src/               transport.ts, relays.ts, manual.ts, host.ts, call.ts
    apps/extension/entrypoints/     background.ts, offscreen/ (holds the party), popup/,
                                    sidebar/ (the party over the video), reactions/, allow/,
                                    player.ts, netflix-bridge.ts
    apps/extension/src/messages.ts  what the interface, the video tab and the party say
    apps/extension/src/requests.ts  what the background does for them
    apps/extension/src/background/  one party at a time: tabs, scripts, storage, permissions
    apps/extension/src/party/       the party itself, behind service.ts
    apps/extension/src/profile/     store.ts, avatar.ts
    apps/extension/src/sync/        engine.ts
    apps/extension/src/adapters/    types.ts, registry.ts, generic/, youtube/,
                                    netflix/, disney/, prime/, crunchyroll/
    apps/extension/src/ui/          parts of the sidebar and the popup
    apps/extension/public/_locales/ en, es
    apps/join-page/                 one static page for invite links
    tests/e2e/                      Playwright tests, local video page, local relay
    README, CONTRIBUTING, SECURITY, PRIVACY, LICENSE, .github/workflows/ci.yml

## Design

**Transport.** One interface (`send`, `onMessage`, `onPeer`, `close`), two versions:
- *Relays (default):* Trystero over Nostr. A random room ID and password are created
  per party; the password encrypts the handshake. Evaluate BitTorrent trackers as a
  second relay type if Nostr proves unreliable.
- *Manual codes:* plain `RTCPeerConnection`. The host creates a code for each guest,
  the guest returns one, and the host pastes it. Codes work once.

**Topology.** Everyone connects to everyone (mesh), so call video goes directly between
people. The host still assigns `seq`, keeps the clock and enforces permissions. With
manual codes a guest needs only one exchange, with the host, who then passes along the
connection details for the other guests. Limit of 8 people. If the host leaves, the
longest-connected guest takes over. If everyone leaves, the first person back with the old
invite becomes the host: after 15 s in the room (with a relay reachable) without hearing from
one. Such a restarted party has term 0, or 1 once someone follows it, and gives way to a host
that was there all along; between two restarted ones the higher term wins, then the lower ID.

**Where it runs.** A hidden extension page, the *offscreen document*, owns the WebRTC
connections, call, chat and participant list, in Chrome 116 and Safari 27.3 or later. It
outlives the pages of the video tab, so a reload or the next episode does not end the party.
Nothing opens in another window: the party is shown in a frame at the side of the video, and
in the toolbar popup.
- The offscreen document can only send messages, so the background does the rest for it. The
  browser stops the background when idle; it reads the party from `storage.session` each time.
- Only our own pages, and the script in the party's tab, may connect. The script never gets
  the invite.
- `storage.session` keeps the invite in memory to come back: if the hidden page stops by
  accident the party restarts by itself, except with manual codes, which work once.
- Closing the tab stops the camera and microphone at once and leaves after 30 s, unless the
  video is opened again. The popup then offers the way back. Leaving on purpose forgets it.
- The call also ends after 20 s without the frame on the page, because the frame is what
  shows that the camera is on. A reload takes a few seconds.
- Chrome: the frame asks for the camera, the hidden page opens it, and the frame shows the
  same streams. Safari: only the frame can open it, so streams cross between both over a
  WebRTC connection inside the computer, and are opened again after a reload.

**Video calls.** Off by default; joining a party never turns on a camera or microphone.
- Controls: camera, microphone, device choice, push-to-talk, mute a person locally,
  volume per person (remembered by nickname), leave call.
- Up to 8 people on voice and camera, with 4 cameras on screen. Video is captured and sent at 720p
  with up to three people in the call and 360p with more, and drops in
  quality, then to voice only, when the connection is weak. Playback sync has priority.
- Echo cancellation and noise suppression are on. The film's volume lowers while
  someone speaks (can be disabled), and the settings recommend headphones.
- Tiles live at the side of the video, and can float above everything in a Picture in Picture
  video, which has no buttons of its own.
- No recording. A visible indicator shows when the camera or microphone is on.

**Profiles.** Nickname, avatar and color, stored in `storage.local` on that device only.
- Sent over WebRTC to the host and participants when joining and after edits. Never sent
  to relays, and never placed in invites.
- Others keep it in memory only and delete it when the party ends.
- Avatars are resized to 128 px and re-encoded as WebP, 32 KB maximum. SVG is refused.
- No permanent ID is shared: each party uses a new random one. Names are not verified,
  so two people can use the same one; the interface marks duplicates.

**Encryption.** WebRTC encrypts all data, voice and video between browsers. Every
participant can read the chat and see the profiles.

**Invites.** A text code pasted into the popup always works. Links use
`<join-page>/#<invite>`: the page is static, has no scripts, and the popup reads the
link through `activeTab`. The fragment is never sent to the page's host. One-click
links need that page on free static hosting such as GitHub Pages; until Nick approves
publishing it, the text code is used. The invite is never put in the streaming site's
own URL, where that site could read it.

**Messages.** Zod-validated: `hello`, `profile`, `state`, `chat`, `presence`,
`call`, `signal`, `ping`, `bye`.
State is `{ paused, positionMs, rate, hostTimeMs, seq }`.

**Permissions.** `activeTab`, `scripting`, `storage`, `offscreen`, plus the current site's
origin, requested on click. The browser asks for camera and microphone the first time
someone joins a call. `*://*/*` is only *optional* in the manifest
so that "other websites" works; the code never requests it whole.

**Sync.** Clock offset is the median of several pings. Drift under 500 ms is ignored,
up to 2 s adjusts the playback rate, and above that seeks. Changes applied from the
network are marked so they are not sent back. The party waits during ads or buffering,
with a "Continue anyway" button. Everyone can control playback unless the host
restricts it.

**Adapters.** Shared interface: `matches`, `getVideoId`, `getState`, `play`, `pause`,
`seek`, `onChange`, `isAdPlaying`, `destroy`.
- *General:* the largest visible `<video>`, including open shadow roots. Embedded
  players on another domain need permission for that domain too.
- *YouTube, Disney+, Prime Video, Crunchyroll:* extend the general adapter with video
  ID, ad and next-episode detection.
- *Netflix:* a small page-context bridge calls Netflix's own player, because setting
  `currentTime` directly can break playback.

**Security.** User text goes through `textContent` only. All peer and page messages are
untrusted and validated. Limits: 16 KB per message
(48 KB for profiles). The host enforces rate limits, the size cap
and control permissions, and can remove a guest and rotate the room password.

**Privacy notice.** Before the first party, the popup explains that participants, the
relays and the STUN server can see your IP address. Relay and STUN addresses are listed
in PRIVACY.md and can be changed in settings.

## Phases

| # | Work | Done when | Agent time | Nick's time |
|---|---|---|---|---|
| 1 | Repo, PLAN.md, protocol, both transports, party window, and a trial of data plus camera in Chrome and Safari | Two Chrome profiles connect both ways with a fake camera; Safari result known | ~30 min | ~10 min |
| 2 | Popup, local profiles, sync engine, general adapter, reconnect, host takeover | Two Chrome profiles pass the sync test and see each other's profile | ~40 min | 0 |
| 3 | YouTube, Netflix, Disney+, Prime Video, Crunchyroll | YouTube passes in Chrome; the rest pass fixture tests and are ready for manual checks | ~30 min | ~40 min |
| 4 | Video and voice calls | Four Chrome profiles hold a call with fake cameras while sync stays on target | ~30 min | ~15 min |
| 5 | Chat sidebar, participants, host controls, English and Spanish | Keyboard and accessibility checks pass; player controls stay clear | ~15 min | ~5 min |
| 6 | Safari project, join page, CI, docs, threat model, final audit | Clean clone runs with one command; both builds produced | ~20 min | ~10 min |

Total: about 2 h 45 min of agent time and 80 min of Nick's time. Work continues between
phases without waiting for manual checks. The exception is phase 1: if Safari cannot
hold the connection or use the camera from the party window, stop and ask.

## Risks

1. **Some networks block direct connections.** Without a TURN server those people cannot
   join, and manual codes do not fix it. Show a clear error and allow a custom TURN
   server in settings.
2. **Public relays can fail or change.** Use several at once and offer manual codes.
3. **Safari may limit camera access or WebRTC in extension windows.** Tested first,
   before anything depends on it.
4. **Paid sites cannot be tested without Nick's accounts.** They stay labeled
   "experimental" until the manual checklist passes.
5. **"Other websites" cannot mean all of them.** Closed shadow roots and custom players
   may not work.
6. **Calls use a lot of upload bandwidth**, because each person sends video to everyone
   else. Hence the 4-camera limit and automatic quality reduction.
7. **Microphones can pick up the film.** Echo cancellation helps, but headphones work
   best.

## Verification

- `npm ci && npm run check` runs lint, types and unit tests.
- `npm run test:e2e` uses two Chrome profiles, the local video page and a local relay:
  play, pause, seek, late join, dropped connection, host leaving and manual codes.
  Drift must stay under 500 ms for 10 minutes.
- A separate test over the real public relays, using throwaway rooms and no personal
  data.
- One manual test between two different networks, such as home Wi-Fi and a phone hotspot.
- Network capture: traffic goes only to the video page, the listed relays, STUN and the
  other browser.
- Call tests with Chrome's fake camera and microphone: join, leave, mute, camera limit,
  person dropping out, weak connection, permission denied. Tracks must stop on leaving.
- Profile tests: data stays in local storage, reaches participants only over WebRTC, and
  is gone from their memory after the party. Oversized and SVG avatars are refused.
- One real call between two devices, to judge echo and quality by ear.
- Security tests: HTML in chat and nicknames, oversized and malformed messages, forged
  page messages, wrong password, reused manual code, guest trying host actions.
- `npm run build` for Chrome and Safari, then an unsigned `xcodebuild` of the Safari
  project.
- `docs/MANUAL_TESTS.md`: a checklist for each paid site in Chrome and Safari. The final
  report separates what was run from what still needs Nick.

## Out of scope for version 1

Own server, online accounts, profile sync between devices, call recording, screen
sharing, mobile apps, GIFs, public rooms, Firefox and store
publishing.
