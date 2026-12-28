# Security

## Reporting a problem

Please report vulnerabilities privately through the repository's _Security_ tab, not in a public
issue.

## Threat model

**Protected**

- _Relays cannot read or change a party._ Connection details are encrypted with a random room
  password from the invite. Media and messages are encrypted by WebRTC.
- _Guests cannot act as the host._ The invite contains the host's verified identity.
- _Messages from others are untrusted._ Each one is validated and limited in size (16 KB, or
  48 KB for profiles) and rate. Text is never treated as HTML. Pictures must be WebP.
- _Video sites cannot read the chat._ It runs in an extension frame inside a closed shadow root.
- _Invites are not sent to websites._ In a link, the invite comes after `#`, which browsers do
  not send. The join page has no scripts.
- _Someone removed stays out._ The host moves everyone else to a new room and password.

**Not protected**

- _Anyone with an invite can join_ and see the IP address, chat and profiles of everyone there.
- _Names are not verified._ Duplicate names are marked, but people can lie.
- _Participants can record_ what they see and hear.
- _The host is trusted._ A modified host can disrupt playback for everyone. A guest who takes
  over receives the same powers.
- _A party started with manual codes has no room to change_, so removing someone only
  disconnects them. They still need a new code to return.
- _A video site can detect OpenParty,_ and could move its own video, which the party would follow.

## Design rules

- No remote code: everything that runs is inside the extension package.
- The Netflix bridge runs in Netflix's page and accepts only play, pause and seek.
- Access is requested one site at a time.
