# Google Analytics & Search Performance - CMS UI Extension

OCP app that adds a **sidebar panel** to Optimizely CMS showing Google Analytics 4 metrics and Google Search Console top queries for the currently-open page.

> **Beta:** the CMS UI extension SDK is in beta. APIs may change.

## What this app does

Editors open any CMS page and see - without leaving the editor:

- **Page analytics** (GA4): Sessions, Users, Pageviews, Bounce Rate, Avg. Engagement Time for the last 7 / 30 / 90 days.
- **Search performance** (Search Console): the page's own Clicks, Impressions, CTR and Average Position, plus its top 10 queries ranked by clicks then impressions.

Each section loads independently and has its own error state with a Retry button.

## Architecture

```
┌─────────────────────────┐    invokeFunction({action, params})
│  CMS sidebar (iframe)   │ ───────────────────────────────────┐
│  GoogleAnalytics.sidebar│                                    │
└─────────────────────────┘                                    ▼
                                              ┌──────────────────────────┐
                                              │  Backend function (OCP)  │
                                              │  GaAnalytics.ts          │
                                              └────────────┬─────────────┘
                                                           │ Service Account JWT
                                                     ┌─────┴──────┐
                                                     ▼            ▼
                                              ┌──────────┐  ┌──────────┐
                                              │ GA4 Data │  │  Search  │
                                              │   API    │  │ Console  │
                                              └──────────┘  └──────────┘
```

- **Sidebar UI** (`src/cms-ui-extensions/analytics/GoogleAnalytics.sidebar.tsx`) - React 19 + Optimizely Axiom. Reads the page URL from `ContentState.publicUrl`, calls the backend, renders metric cards and the query table.
- **Backend function** (`src/backend/functions/GaAnalytics.ts`) - authenticates with Google using a service account, calls both APIs in parallel, returns independent per-section result envelopes.
- **Google API client** (`src/backend/lib/google.ts`) - `fetchGA4Report` and `fetchGscReport` with 10-second timeouts, plus `resolveGscProperty` which turns the configured Search Console property into an API identifier and an origin to resolve page URLs against.
- **Settings form** (`forms/settings.yml`) - per-install credentials stored in OCP.
- **Lifecycle hooks** (`src/backend/lifecycle/Lifecycle.ts`) - validates the service account JSON and the Search Console property before saving.

## Prerequisites

You need a **Google Cloud project** with a service account, and that service account must be granted read access on both the GA4 property and the Search Console property.

### Step 1 - Create a Google Cloud service account

1. Open [console.cloud.google.com](https://console.cloud.google.com) and select (or create) a project.
2. **IAM & Admin → Service Accounts → Create Service Account**. Give it a name (e.g. `ocp-cms-analytics`).
3. Click through to the service account detail page → **Keys** tab → **Add Key → Create new key → JSON**.
4. Download the `.json` file - you will need its full contents in Step 4.

### Step 2 - Enable the required APIs

In the same GCP project, go to **APIs & Services → Library** and enable:

- **Google Analytics Data API** (`analyticsdata.googleapis.com`)
- **Google Search Console API** (`searchconsole.googleapis.com`)

### Step 3 - Find your GA4 Property ID

1. Open [analytics.google.com](https://analytics.google.com) and select your account and property.
2. **Admin** (gear icon, bottom-left) → **Property** column → **Property Settings**.
3. Copy the **Property ID** - a plain number, e.g. `123456789`. This is _not_ the `G-XXXXXXXX` stream ID.

### Step 4 - Grant the service account access to GA4

1. In Google Analytics **Admin** → **Property Access Management** (under the Property column).
2. Click **+** → **Add users**.
3. Enter the service account email (e.g. `my-account@my-project.iam.gserviceaccount.com`).
4. Role: **Viewer**. Save.

### Step 5 - Identify your Search Console property

1. Open [search.google.com/search-console](https://search.google.com/search-console).
2. Look at the property selector and copy the property into the **Search Console Property** setting. There is only one field - which of the two shapes you have is detected from what you enter:

| Property type | Shown as | Enter | Resolves to |
|---|---|---|---|
| **URL-prefix** | `https://example.com/` | `https://example.com/` - protocol included, exactly as shown | `https://example.com/` |
| **Domain** | `sc-domain:example.com` | `example.com` (the `sc-domain:` prefix is added for you, and accepted if you paste it) | `sc-domain:example.com` |

The rule is simply whether a protocol is present: `https://…` or `http://…` is a URL-prefix property, and a bare hostname is a Domain property. A few consequences worth knowing:

- Subdomains work either way - `blog.example.com` becomes `sc-domain:blog.example.com`.
- A path is preserved only on a URL-prefix property: `https://example.com/blog/` stays path-scoped.
- Anything in between is **rejected rather than guessed** - `example.com/blog`, `example.com:8080`, `ftp://example.com` and single-label hosts like `localhost` are refused. `http://` and `https://` prefixes are *separate properties* in Search Console, so inventing a protocol could silently query the wrong one. Add the protocol and it is accepted.

Saving a rejected value shows an inline error on the field. If one somehow reaches the backend, Search Console is skipped with a warning in the logs and GA4 metrics still render.

> **The same site can be registered as both shapes.** `example.com` and `https://example.com/` can both exist in Search Console as separate properties, each with **its own user list** and its own reported numbers. Being able to read one says nothing about the other. When you save the settings form, the app asks Search Console which properties the service account can actually read and rejects the value if yours is not among them, listing the ones that are - so a permissions gap shows up as a form error rather than an unexplained empty panel later.

> A Domain property covers every subdomain and protocol, but a per-page lookup needs one concrete origin - the app uses `https://<domain>/`. That is fine when pages are served from the bare domain and when the CMS supplies an absolute `publicUrl`, but a relative page URL on a `www.` site will not match. Use a URL-prefix property for that exact origin if so.

### Step 6 - Grant the service account access to Search Console

1. In Search Console → **Settings** → **Users and permissions**.
2. **Add user** → enter the service account email → Permission: **Full**. Add.

## Configuration

Every credential lives in OCP app settings - the app reads nothing from the environment:

| Setting | `storage.settings` key |
|---|---|
| GA4 Property ID | `google_analytics.ga4PropertyId` |
| Search Console Property | `google_analytics.gscSiteUrl` |
| Service Account JSON | `google_analytics.serviceAccountJson` |

`gscSiteUrl` determines the property type on its own - see [Step 5](#step-5--identify-your-search-console-property). Search Console is optional: leave it empty and the panel shows GA4 metrics only.

In production, fill these in via the **Settings** form inside the OCP App Directory and click **Save**.

### Local settings (optional)

Instead of typing them into the Settings form, you can pre-seed `.ocp-local/settings.json` (gitignored - never commit credentials):

```json
{
  "credentials": {},
  "google_analytics": {
    "ga4PropertyId": "YOUR_NUMERIC_PROPERTY_ID",
    "gscSiteUrl": "https://your-site.com/",
    "serviceAccountJson": "{\"type\":\"service_account\", ...paste minified JSON here...}"
  }
}
```

The `serviceAccountJson` value is the full contents of the downloaded `.json` key file, minified to a single line with internal quotes escaped.

The local runner seeds the **Settings** form from this file once the app is installed, so there is nothing to re-enter by hand.

## Commands

```bash
yarn install
yarn build         # backend bundle + UI bundle
yarn lint
yarn typecheck
yarn test          # vitest, single run
yarn test:watch    # vitest in watch mode
yarn test:coverage # vitest with coverage; fails below 100% on src/
yarn validate      # lint + typecheck + test:coverage + build + ocp-app-sdk validate
```

### Testing

Tests are colocated with their source as `*.test.ts` / `*.test.tsx` and run on
[vitest](https://vitest.dev). `src/` is held at 100% coverage, enforced by `yarn test:coverage` and
therefore by `yarn validate` - a new branch without a test fails the build.

Backend tests need no HTTP or OCP runtime: `storage.settings` falls back to an in-memory store
outside the runtime (reset with `resetLocalSettingsStore()`), and Google is reached through a stubbed
`fetch`. The sidebar test runs under jsdom and captures the callback passed to the SDK's `register()`
rather than importing the component directly.

> UI test files must end in `.test.tsx`. The UI build discovers entry points by the
> `<name>.<injection-point>.tsx` suffix, so a file named `Foo.test.sidebar.tsx` would be picked up as
> a second entry point and break the build.

## Local development

1. Build the app with `yarn build`.
2. Start the local runner with `ocp-local-env` (install once: `npm install -g @optimizely/ocp-local-env`) and open <http://localhost:3000>.
3. Click **Install App**. The settings form only appears after the app is installed.
4. Open **App Settings**, enter the values and click **Save** (skip this if you pre-seeded `.ocp-local/settings.json`).
5. Open **CMS UI Extensions** and pick the Analytics & Search panel.
6. The runner rebuilds on save. Reload the sidebar to see changes.

The local tool does not render the app description or docs pages (`assets/directory/overview.md`, `assets/docs/index.md`). They only appear in the OCP App Directory. See the [local testing guide](https://docs.developers.optimizely.com/optimizely-connect-platform/docs/local-testing) for the tool itself.

## Deploy

Reserve the app id once before the first upload, then upload and install:

```bash
ocp app register --appId google_analytics_search_console --name "Google Analytics & Search Performance"
ocp app prepare --bump-dev-version --publish
ocp directory install google_analytics_search_console@<app_version> <tracker_id>
```

`--bump-dev-version` increments the version in `app.yml` only; the `version` in `package.json` is
unrelated to the published app and is not kept in step.

Then open the OCP App Directory, enter the settings and enable the extension in CMS. Set up your environment first: [Configure your development environment](https://docs.developers.optimizely.com/optimizely-connect-platform/docs/configure-your-development-environment-ocp2).

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Settings tab says to install the app | Click **Install App** first |
| "No analytics available - page has not been published" | `ContentState.publicUrl` is empty; the page has not been published in CMS |
| `upstream_403` on GA4 or GSC | Service account not added to the property (Steps 4 / 6), or API not enabled (Step 2) |
| "No access to this Search Console property" | The service account is not on that property's user list. Both shapes of the same site are separate properties with separate permissions, so being added to `sc-domain:example.com` does not grant `https://example.com/`. Add the service account under **Settings → Users and permissions** on the exact property shown in the error, or change the setting to a property it already has |
| GSC skipped with a "not a Search Console property" warning | The configured value is neither a bare domain nor a full URL - e.g. `example.com/blog`. Add the protocol (`https://example.com/blog/`) or remove the path |
| `upstream_400` on GA4 | Wrong Property ID - make sure it's the numeric ID, not the `G-XXXXXXXX` stream ID |
| GSC returns empty data | Site not indexed by Google, no organic search traffic yet, or the resolved page URL does not match how Google recorded it (`www.` vs bare domain, trailing slash) |
| GSC queries show impressions but 0 clicks | Normal for a low-traffic page - an impression only means the result was shown |
| Page totals show clicks and impressions but no queries are listed | Search Console withholds queries it considers rare, and on a low-traffic page that can be every one of them. The page totals are reported separately for exactly this reason, so they will not add up to the listed queries |
| `missing_credentials` (HTTP 503) | `ga4PropertyId` or `serviceAccountJson` not configured |
