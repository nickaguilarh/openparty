# Chrome Web Store

Package: `npm run zip`, then upload `apps/extension/.output/openpartyextension-<version>-chrome.zip`.
Every upload needs a higher version. A release on GitHub already has this file attached.

## Listing

- **Category:** Entertainment. **Languages:** English and Spanish.
- **Short description:** taken from `extDescription` in the package.

**Description (es):**

> Mira videos al mismo tiempo que tus amigos, cada quien en su navegador y con su propia cuenta.
> Play, pausa y saltos se sincronizan entre todos. Incluye chat sobre el video, reacciones y
> llamada con cámara. Sin cuentas de OpenParty, sin rastreo y sin servidor propio: los
> navegadores se conectan directamente entre sí. Hasta 8 personas.

**Description (en):**

> Watch videos at the same time as your friends, each in your own browser with your own account.
> Play, pause and seeking stay in sync. It has a chat over the video, reactions and a video call.
> No OpenParty accounts, no tracking and no server of ours: browsers connect to each other
> directly. Up to 8 people.

## Privacy tab

**Single purpose:** keep video playback in sync between friends, with chat and a call while they
watch.

| Permission | Justification |
| --- | --- |
| `activeTab` | Reads the address of the tab where the person clicks the icon, to start a party there. |
| `scripting` | Adds the playback control and the chat to that tab. |
| `storage` | Keeps the nickname, picture and settings on the device. |
| `offscreen` | Holds the connection and the call in a hidden page, so they survive reloading the video. |
| Host access (optional) | Requested for one site at a time, when the person starts or joins a party there. |

**Remote code:** none. All scripts are in the package.

**Data:** nothing reaches the developers, but the store also counts what the extension sends to
others. Declare personally identifiable information (nickname, picture, IP address), personal
communications (chat and call) and website content (the video being watched). Certify that data is
not sold, not used for other purposes and not used for creditworthiness.

**Privacy policy:**
<https://github.com/nickaguilarh/openparty/blob/main/PRIVACY.md>

## Images

- At least one screenshot, 1280×800, without a paid service's logo or film.
- Small promo tile, 440×280.
- Icon: `apps/extension/public/icon/128.png`.
