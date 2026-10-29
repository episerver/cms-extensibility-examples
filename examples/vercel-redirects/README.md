# Vercel Redirects - CMS UI Extension

OCP app that lets editors manage [Vercel Bulk Redirects](https://vercel.com/docs/redirects/bulk-redirects) from Optimizely CMS: a **sidebar panel** for the page being edited and a **view** that lists and manages every redirect of the project.

> **Beta:** the CMS UI extension SDK is in beta. APIs may change.

## What this app does

- **Page Redirect** (sidebar): shows the open page's path as the redirect source. Editors set a destination (a path or a full URL) and a status code, save it, or remove the existing redirect.
- **Redirect Manager** (view): a table of all redirects in the Vercel project with add, edit and delete actions.
- Status codes: `301` permanent, `302` temporary, `307` temporary (preserves method), `308` permanent (preserves method).
- Every change is staged on Vercel and promoted straight away, so a saved redirect goes live without a separate publish step.

## Architecture

```
CMS sidebar / view (iframe)          OCP backend function              Vercel
src/cms-ui-extensions/     -->  invokeFunction({action, ...})  -->  src/backend/functions/   -->  Bulk Redirects API
PageRedirect.sidebar.tsx                                            VercelRedirects.ts
RedirectManager.view.tsx                                            lib/vercelApi.ts (fetch helper)
```

The Vercel API token is stored as an OCP app setting and is only read by the backend function, so it never reaches the browser.

The backend calls the Vercel REST API (`/v1/bulk-redirects`) with plain `fetch` and has no third-party runtime dependencies, which keeps the function bundle small (about 10 KB). Requests time out after 20 seconds and Vercel errors are returned as readable messages.

Backend actions: `listRedirects`, `createRedirect`, `editRedirect`, `deleteRedirect`, `publishStaged`. Every response is `{ok: true, result}` or `{ok: false, error, message?}`.

`src/backend/lifecycle/Lifecycle.ts` handles the settings form: it checks the required values and stores them with `storage.settings.put`.

## Configuration

All configuration lives in the OCP app settings (form: `forms/settings.yml`). Open the app's settings, enter the values and click **Save**.

| Setting | Required | Description |
|---|---|---|
| API Token (`vercel.apiToken`) | yes | A Vercel API token with access to the project's bulk redirects. Stored as a secret. Leaving the field blank on a later save keeps the stored token |
| Project ID (`vercel.projectId`) | yes | The ID of the Vercel project to manage redirects for |
| Team ID (`vercel.teamId`) | no | Only needed when the project belongs to a Vercel team |

Bulk Redirects needs a Vercel Pro or Enterprise plan.

Instead of typing them in, you can pre-seed `.ocp-local/settings.json` for local development (this folder is git-ignored, never commit a token):

```json
{
  "vercel": {
    "apiToken": "<your Vercel API token>",
    "projectId": "<your Vercel project ID>",
    "teamId": ""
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
4. Open **App Settings**, enter the values and click **Save** (skip this if you pre-seeded `.ocp-local/settings.json`).
5. Open **CMS UI Extensions**. The Page Redirect panel is a sidebar and the Redirect Manager is a view.
6. The runner rebuilds on save. Reload the extension to see changes.

The local tool does not render the app description or docs pages (`assets/directory/overview.md`, `assets/docs/index.md`). They only appear in the OCP App Directory.

See the [local testing guide](https://docs.developers.optimizely.com/optimizely-connect-platform/docs/local-testing) for the tool itself.

## Deploy

Set up your environment first: [Configure your development environment](https://docs.developers.optimizely.com/optimizely-connect-platform/docs/configure-your-development-environment-ocp2). `app.yml` has no `version`, so `ocp app prepare` cannot build this app. Build, then deploy to a preview track:

```bash
ocp app register --appId vercel_redirects --name "Vercel Redirects"   # once
yarn build
ocp app deploy                                                          # your dev/<username> track
```

Run `yarn build` before every deploy so the package contains the latest code. Add `--force` if it reports that identical source was already deployed.

Install on a CMS instance, or switch an existing install to follow your track. Installs that follow a track rebind to every new deploy to it, so later deploys need no upgrade step:

```bash
ocp directory install vercel_redirects --previewTrack dev/<username> --scope <cms_instance_id>
ocp directory upgrade vercel_redirects --previewTrack dev/<username> --scope <cms_instance_id>
```

Release a real version with `ocp app promote --to <version>`. To pin an install to it: `ocp directory upgrade vercel_redirects --toVersion <version> --scope <cms_instance_id>`. Run `ocp <command> -h` to check the options.

Then open the OCP App Directory, enter the settings and enable the extensions in CMS. Settings are stored per installation, so a new install needs them entered again.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Settings tab says to install the app | Click **Install App** first |
| Save reports a missing token or project ID | Both are required. The token may be left blank only when one is already stored |
| `missing_config` (HTTP 503) | The API Token or Project ID has not been saved in the app settings |
| `invalid_token` (HTTP 401) | The Vercel token is invalid or expired. Generate a new one in your Vercel account settings |
| `access_denied` (HTTP 403) | The plan does not include Bulk Redirects (Pro or Enterprise needed), or the token lacks permissions |
| "No page context available. Open a content item to manage its redirect." | The sidebar was opened without a content item selected |
| Redirects of a team project are not found | Set the Team ID setting |
| "Failed to invoke function." | The platform could not run the function. Check that the installed build is the one you deployed (`yarn build`, then `ocp app deploy`), that the install follows your track, and look at the app logs. A function error returns JSON with an `error` and `message` instead |
| Changes do not show up after a deploy | An old build is still installed. Rebuild with `yarn build`, deploy again (use `--force` for identical source) and confirm the install follows the right track |
