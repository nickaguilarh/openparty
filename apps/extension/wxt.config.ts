import { defineConfig } from 'wxt';

export default defineConfig({
  imports: false,
  manifest: ({ browser }) => ({
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    default_locale: 'en',
    icons: { 16: 'icon/16.png', 32: 'icon/32.png', 48: 'icon/48.png', 128: 'icon/128.png' },
    // `offscreen` is the hidden page that holds the party while the video tab changes pages.
    permissions: ['activeTab', 'scripting', 'storage', 'offscreen'],
    ...(browser === 'safari'
      ? { browser_specific_settings: { safari: { strict_min_version: '27.3' } } }
      : { minimum_chrome_version: '116' }),
    // Never requested whole: the code asks for one site at a time, after a click.
    optional_host_permissions: ['*://*/*'],
    web_accessible_resources: [
      {
        resources: ['sidebar.html', 'reactions.html'],
        matches: ['*://*/*'],
        // Gives the page a changing address, so sites cannot detect the extension by URL.
        ...(browser === 'chrome' ? { use_dynamic_url: true } : {}),
      },
    ],
    content_security_policy: {
      extension_pages:
        "default-src 'self'; script-src 'self'; object-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: mediastream:; connect-src 'self' ws: wss:",
    },
  }),
});
