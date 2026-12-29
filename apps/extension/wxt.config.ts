import { defineConfig } from 'wxt';

export default defineConfig({
  imports: false,
  manifest: ({ browser }) => ({
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    default_locale: 'en',
    icons: { 16: 'icon/16.png', 32: 'icon/32.png', 48: 'icon/48.png', 128: 'icon/128.png' },
    permissions: ['activeTab', 'scripting', 'storage'],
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
