# Google Analytics & Search Performance

Sidebar CMS extension showing Google Analytics 4 metrics and Google Search
Console query performance for the currently-open page.

## Setup

1. Create a Google Cloud service account and download its JSON key. Enable the
   **Google Analytics Data API** and the **Google Search Console API** on the
   project.
2. Grant the service account **Viewer** on your GA4 property (Admin > Property
   Access Management) and add it under **Settings > Users and permissions** in
   Search Console.
3. Install the app on your CMS instance, open its settings and fill in:
   - **GA4 Property ID** - the numeric ID from GA4 Admin, not the `G-XXXXXXXX`
     stream ID.
   - **Search Console Property** - a full URL with protocol
     (`https://example.com/`) for a URL-prefix property, or a bare domain
     (`example.com`) for a Domain property. Optional; leave it blank for GA4
     metrics only.
   - **Service Account JSON** - the full contents of the downloaded key file.
4. Open the CMS sidebar - the **Analytics & Search** panel appears.
