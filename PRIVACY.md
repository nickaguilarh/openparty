# Privacy

OpenParty has no server, accounts, analytics or ads. Its developers receive nothing.

## Who sees what

| Who                              | What they can see                                                                                  |
| -------------------------------- | -------------------------------------------------------------------------------------------------- |
| People in your party             | Your IP address, nickname, picture, color, chat, reactions, playback, and your call if you join it |
| Public relays                    | Your IP address, when you connect, and encrypted connection details                                |
| Public relays, as a last resort  | The same, plus how much you send and when. Playback and chat pass through them, encrypted          |
| STUN server                      | Your IP address                                                                                    |
| Your TURN server, if you add one | Your IP address and encrypted traffic                                                              |
| The video site                   | What it normally sees, and that something was added to its page                                    |

Relays and STUN servers cannot see your nickname, chat, video address or calls. WebRTC encrypts
all of that between browsers.

When two browsers cannot connect, directly or through a TURN server, their playback, chat,
reactions and profiles travel through the public relays, encrypted with a key that only the
invite holds. Camera and voice never do.

If you add a TURN server, your invites carry its address, user name and password, so that
friends can use it too. Turn this off in _Settings_.

The chat at the side of the video shows your friends' cameras, from a copy the party window
sends it over a connection that never leaves your computer. The video site cannot see inside it.
It does change the size of the site's page, to make room for the chat.

## What is stored

- **On your device:** your profile and settings. They are never sent to a cloud account.
  Also the nickname of each friend whose volume you lowered, up to 50, to use it again next time.
- **In memory only:** the rest of other people's profiles, and the chat. They disappear when the party ends.
- **Pictures** are re-encoded before sharing, which removes hidden data such as location.

Each party uses a new random identity, so people cannot link you between parties by ID.

## Services contacted

- **STUN:** `stun.cloudflare.com`, to discover your public address.
- **Relays:** five public Nostr relays, the same for every party: `relay.primal.net`, `nos.lol`,
  `relay.ditto.pub`, `relay.guggero.org` and `relay.nostrhub.fr`.

You can replace both in _Settings_. Manual codes use no relays. OpenParty does not control these
services, and they have their own privacy rules.

## Permissions

| Permission            | Reason                                                |
| --------------------- | ----------------------------------------------------- |
| `activeTab`           | Read the address of the tab where you click the icon  |
| `scripting`           | Control the video in that tab                         |
| `storage`             | Keep your profile and settings on your device         |
| Access to one site    | Requested when you start or join a party on that site |
| Camera and microphone | Requested by the browser when you join a call         |

The browser may list "all websites" as _optional_, because OpenParty can work on any site you
choose. It only ever requests the site you are using.
