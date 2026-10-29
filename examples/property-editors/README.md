# Property Editor Examples - CMS UI Extension

OCP app with four example **property editors** for Optimizely CMS content properties. Use them as a starting point for your own editors.

> **Beta:** the CMS UI extension SDK is in beta. APIs may change.

## What this app does

### Color Picker

Native HTML color picker for `string` properties, storing hex values (`#RRGGBB`).

- **Property type:** `string`
- Paired color swatch + text input with hex validation
- Readonly mode support

### Coordinate Picker

Map-based lat/lng picker for `string` properties, storing `{"lat": …, "lng": …}` as JSON.

- **Property type:** `string`
- Google Maps Static API preview tile
- Address search with debounced geocoding (via the `GoogleMapsConfig` backend function)
- Keyboard navigation on suggestions (↑ ↓ Enter Escape)
- Needs the Google Maps API key setting (`google.apiKey`)

### Icon Picker

Searchable grid of Optiaxiom icons for `string` (shortstring) properties, storing the icon name.

- **Property type:** `string` (`shortstring` format)
- Filterable icon grid from `@optiaxiom/icons`
- The selected icon is shown as a chip with a remove button that resets the value to an empty string
- Selected icon previewed in the search bar

### Embed Preview

URL-based embed editor for `string` properties, storing embed settings as JSON.

- **Property type:** `string`
- Supported platforms: YouTube, Vimeo, Spotify, SoundCloud, TikTok
- oEmbed thumbnail + title preview
- Configurable aspect ratio (16:9 / 4:3 / 1:1 / 9:16), autoplay, loop, muted, controls
- YouTube privacy mode (`youtube-nocookie.com`)

## Architecture

```
CMS property editor (iframe)         OCP backend function              Google
src/cms-ui-extensions/     -->  invokeFunction({action, ...})  -->  src/backend/functions/   -->  Geocoding + Static Maps APIs
*.property-editor.tsx                                               GoogleMapsConfig.ts
```

Only the Coordinate Picker calls the backend. `GoogleMapsConfig` reads `google.apiKey` from the app settings and proxies both geocoding and the static map image, so the key never reaches the browser. `src/backend/lifecycle/Lifecycle.ts` handles the settings form: it requires a key and stores it with `storage.settings.put`.

### Property editor pattern

1. `context.property.get()` - load initial value
2. `context.property.subscribe()` - react to external changes
3. `context.property.set(value)` - write new value
4. `context.extension.setReady()` - signal the editor is ready

## Configuration

Only the Coordinate Picker needs configuration. Open the app's settings, enter the value and click **Save**.

| Setting | Required | Description |
|---|---|---|
| API Key (`google.apiKey`) | yes | A Google Maps API key with **Maps Static API** and **Geocoding API** enabled. Stored as a secret. Leaving the field blank on a later save keeps the stored key |

Instead of typing it in, you can pre-seed `.ocp-local/settings.json` for local development (this folder is git-ignored, never commit a key):

```json
{
  "google": {
    "apiKey": "<your Google Maps API key>"
  }
}
```

## Commands

```bash
yarn install
yarn build       # backend bundle + UI bundle
yarn lint
yarn typecheck
yarn test        # vitest, single run
yarn validate    # lint + typecheck + test + build + ocp-app-sdk validate
```

## Local development

1. Build the app with `yarn build`.
2. Start the local runner with `ocp-local-env` (install once: `npm install -g @optimizely/ocp-local-env`) and open <http://localhost:3000>.
3. Click **Install App**. The settings form only appears after the app is installed.
4. Open **App Settings**, enter the key and click **Save** (skip this if you pre-seeded `.ocp-local/settings.json`).
5. Open **CMS UI Extensions** to try the editors.
6. The runner rebuilds on save. Reload the extension to see changes.

The local tool does not render the app description or docs pages (`assets/directory/overview.md`, `assets/docs/index.md`). They only appear in the OCP App Directory.

See the [local testing guide](https://docs.developers.optimizely.com/optimizely-connect-platform/docs/local-testing) for the tool itself.

## Deploy

Set up your environment first: [Configure your development environment](https://docs.developers.optimizely.com/optimizely-connect-platform/docs/configure-your-development-environment-ocp2). Reserve the app id once, then upload and install:

```bash
ocp app register --appId property_editor_examples --name "Property Editor Examples"
ocp app prepare --bump-dev-version --publish
ocp directory install property_editor_examples@<app_version> <tracker_id>
```

Then open the OCP App Directory, enter the Google Maps key and use the editors on `string` properties.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Settings tab says to install the app | Click **Install App** first |
| Save reports a missing key | A key is required. The field may be left blank only when one is already stored |
| Coordinate Picker shows "Google Maps not configured." | The key has not been saved in the app settings |
| Map preview or address search returns nothing | The key lacks **Maps Static API** or **Geocoding API**, or it has restrictions that exclude this use |
