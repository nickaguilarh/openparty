# Releasing

1. Merge pull requests with a **merge commit**, so their Conventional Commits reach the default
   branch. `fix:` raises the patch number; `feat:` raises the minor one.
2. release-please keeps a pull request open with the next version and `CHANGELOG.md`.
3. Merge it. The _Release_ workflow tags the version, builds both extensions, attests them and
   attaches them to the GitHub release.

To build a release again, run the _Release_ workflow by hand with its tag.

To check a downloaded file:

```sh
gh attestation verify openparty-<version>-chrome.zip --repo nickaguilarh/openparty
```

## Chrome Web Store

Publishing is manual: upload the `chrome.zip` of the release in the developer dashboard, with the
texts in [STORE.md](STORE.md).

## Signed Safari app (optional)

Needs the paid Apple Developer Program. Without these secrets the app is built unsigned, and
Safari only loads it with _Allow unsigned extensions_.

Secrets of the `apple-signing` environment:

| Name | Value |
| --- | --- |
| `APPLE_CERTIFICATE` | A _Developer ID Application_ certificate as `.p12`, in base64 |
| `APPLE_CERTIFICATE_PASSWORD` | Its password |
| `APPLE_TEAM_ID` | Your team ID |
| `APPLE_ID` | The account used to notarize |
| `APPLE_APP_PASSWORD` | An app-specific password for it |

## Optional

`RELEASE_PLEASE_TOKEN`, a fine-grained token with write access to contents and pull requests,
makes CI run on the release pull request.
