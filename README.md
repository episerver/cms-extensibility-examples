# Optimizely CMS Extensibility Examples

Example apps that extend Optimizely CMS with custom UI, built as Optimizely Connect Platform (OCP) apps. Each one is a complete, standalone project: copy a folder out and build it on its own.

> **Beta:** the CMS UI extension SDK is in beta. APIs may change.

## Examples

| Example | What it shows |
|---|---|
| [google-analytics-search-console](examples/google-analytics-search-console) | A sidebar panel with Google Analytics 4 metrics and Search Console queries for the open page |
| [vercel-redirects](examples/vercel-redirects) | A sidebar panel and a view for managing Vercel Bulk Redirects |
| [property-editors](examples/property-editors) | Four custom property editors: color, coordinates, icon and embed preview |

## Getting started

Every example uses the same layout and commands. Requirements: Node.js 22 and Yarn Classic (v1).

```bash
cd examples/<example>
yarn install
yarn validate    # lint, typecheck, tests, build and OCP app validation
```

See each example's `README.md` for its settings, architecture and deployment steps.

## Run locally with ocp-local-env

`ocp-local-env` is Optimizely's local test environment for OCP apps. It runs your built app on your machine, so you can try the UI extensions without deploying.

1. Install it once: `npm install -g @optimizely/ocp-local-env`
2. In an example folder, build the app: `yarn build`
3. Start it: `ocp-local-env`, then open <http://localhost:3000>
4. Click **Install App**. The settings form appears only after install.
5. Open **App Settings**, enter the values and click **Save**.
6. Open **CMS UI Extensions** and pick the extension. The runner rebuilds on save, so reload the extension to see changes.

Settings are entered in the form, never in environment variables or committed files. To skip typing them each time, you can pre-seed `.ocp-local/settings.json`. This folder is git-ignored, so never commit credentials.

The tool does not show the app description or docs pages (`assets/directory/overview.md`, `assets/docs/index.md`). They appear only in the OCP App Directory.

## Use an example as a starting point

1. Copy the example folder.
2. In `app.yml`, update `app_id`, `display_name`, `summary`, `version` and `categories`. Rename the functions, the `ui_extensions` names and their `entry_point`s, and rename the matching files under `src/backend/functions/` and `src/cms-ui-extensions/`.
3. In `package.json`, update `name`.
4. Replace the files in `assets/`: icon, logo, `directory/overview.md` and `docs/index.md`.
5. Replace the fields in `forms/settings.yml` and the matching handler in `src/backend/lifecycle/Lifecycle.ts`. Keep the pattern: a `button` with an `action`, and an `onSettingsForm` that validates the values and writes them with `storage.settings.put`.
6. Replace the backend client and actions, and wire your UI to them. Keep the `{ok, result}` / `{ok: false, error}` response envelope.
7. Run `yarn validate`.

## License

[Apache License 2.0](LICENSE)
