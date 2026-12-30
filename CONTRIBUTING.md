# Contributing

```sh
npm ci
npm run dev                          # Chrome with live reload
npm run check                        # lint, types and unit tests
npx playwright install chromium      # once
npm run test:e2e                     # real browsers, local relay, no internet
npm run test:drift                   # ten-minute sync test
npm run test:relays                  # real public relays (needs internet)
```

## Layout

| Folder                          | Contents                                     |
| ------------------------------- | -------------------------------------------- |
| `packages/protocol`             | Messages, invites and clock. No browser code |
| `packages/p2p`                  | Connections, host rules and calls            |
| `apps/extension/src/sync`       | Keeps one video in step with the party       |
| `apps/extension/src/adapters`   | One folder per site                          |
| `apps/extension/src/party`      | The party, in a hidden page                  |
| `apps/extension/src/background` | Tabs, storage and permissions for the party  |
| `apps/extension/src/ui`         | What people see, in the video page and popup |
| `apps/join-page`                | Static page for invite links                 |

The offscreen document owns the connections and the call. The script in the video tab, the chat over
the video and the popup talk to it through extension ports, described in `src/messages.ts`. The
background does what that document cannot, described in `src/requests.ts`.

Commits follow [Conventional Commits](https://www.conventionalcommits.org), which set the next
version: see [docs/RELEASING.md](docs/RELEASING.md).

## Adding a site

1. Copy the closest folder in `src/adapters` and extend `GenericAdapter`.
2. Add it to `registry.ts`, and an imitation page to `tests/e2e/sites.spec.ts`.
3. Keep it `experimental` until every step in `docs/MANUAL_TESTS.md` passes.

## Rules

- Write site support by observing the site yourself. Do not copy code, text or selectors from
  other watch-party extensions.
- Do not bypass copy protection, payments, ads or regions.
- Do not add tracking, remote code or broad permissions.
- Text from other people goes through `textContent`, never HTML.
- User-visible text goes in both `en` and `es` in `public/_locales`.
