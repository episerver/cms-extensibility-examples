import * as App from '@zaiusinc/app-sdk';
import {logger, storage} from '@zaiusinc/app-sdk';
import {
  fetchGA4Report,
  fetchGscReport,
  GA4Metrics,
  GoogleApiError,
  GoogleApiTimeoutError,
  GscReport,
  resolveGscProperty,
} from '../lib/google';

interface FetchDataParams {
  url?: unknown;
  days?: unknown;
}

interface RequestBody {
  action?: unknown;
  params?: unknown;
}

type SectionResult<T> =
  | {ok: true; data: T}
  | {ok: false; error: string};

type Envelope<T> =
  | {ok: true; result: T}
  | {ok: false; error: string; message?: string};

function ok<T>(result: T): Envelope<T> {
  return {ok: true, result};
}

function fail(error: string, message?: string): Envelope<never> {
  return message ? {ok: false, error, message} : {ok: false, error};
}

function classifyError(err: unknown): string {
  if (err instanceof GoogleApiTimeoutError) return 'timeout';
  if (err instanceof GoogleApiError) return `upstream_${err.status}`;
  return 'internal_error';
}

/** Settles a section into its own result, so one API failing cannot blank the other. */
function section<T>(label: string, pending: Promise<T>): Promise<SectionResult<T>> {
  return pending.then(
    (data): SectionResult<T> => ({ok: true, data}),
    (err): SectionResult<T> => {
      logger.warn(`${label} fetch failed`, err);
      return {ok: false, error: classifyError(err)};
    },
  );
}

export class GaAnalytics extends App.Function {
  public async perform(): Promise<App.Response> {
    const body = (this.request.bodyJSON ?? {}) as RequestBody;
    const action = typeof body.action === 'string' ? body.action : '';
    const params = (body.params ?? {}) as Record<string, unknown>;

    if (action === 'fetchData') {
      return await this.handleFetchData(params as FetchDataParams);
    }

    return new App.Response(400, fail('unknown_action', action));
  }

  private async handleFetchData(params: FetchDataParams): Promise<App.Response> {
    const pageUrl = typeof params.url === 'string' ? params.url.trim() : '';
    const days = Math.min(90, Math.max(7, Number(params.days) || 30));

    if (!pageUrl) {
      return new App.Response(400, fail('missing_url'));
    }

    const saved = await storage.settings.get<{
      ga4PropertyId?: string;
      gscSiteUrl?: string;
      serviceAccountJson?: string;
    }>('google_analytics');

    const propertyId = saved.ga4PropertyId?.trim();
    const siteUrl = saved.gscSiteUrl?.trim();
    const saJson = saved.serviceAccountJson?.trim();

    if (!propertyId || !saJson) {
      return new App.Response(503, fail('missing_credentials', 'GA4 property ID and service account JSON are required. Configure them in app settings.'));
    }

    const gscProperty = siteUrl ? resolveGscProperty(siteUrl) : undefined;
    if (siteUrl && !gscProperty) {
      logger.warn(`"${siteUrl}" is not a Search Console property - expected a bare domain or a full URL including protocol. Skipping Search Console.`);
    }

    // publicUrl is absolute once a page is published and a relative path otherwise, so resolve
    // either against the Search Console property.
    let resolved: URL;
    try {
      resolved = new URL(pageUrl, gscProperty?.baseUrl ?? 'http://localhost');
    } catch {
      return new App.Response(400, fail('invalid_url', `"${pageUrl}" is not a valid URL.`));
    }
    const pagePath = resolved.pathname;

    const ga4Pending: Promise<SectionResult<GA4Metrics>> =
      section('GA4', fetchGA4Report(saJson, propertyId, pagePath, days));

    // Skipping carries its cause, because an empty report would read as "no search data" for an
    // unset property, a mistyped one, and a page that genuinely has none alike.
    let gscPending: Promise<SectionResult<GscReport>>;
    if (!siteUrl) {
      gscPending = Promise.resolve({ok: false, error: 'not_configured'});
    } else if (!gscProperty) {
      gscPending = Promise.resolve({ok: false, error: 'invalid_property'});
    } else {
      // Search Console filters on the full page URL, which is why it waits on a real origin.
      gscPending = section('GSC', fetchGscReport(saJson, gscProperty.siteUrl, resolved.href, days));
    }

    const [ga4, gsc] = await Promise.all([ga4Pending, gscPending]);

    const result = ok({ga4, gsc, resolvedPagePath: pagePath});
    logger.info('GaAnalytics response', JSON.stringify(result));
    return new App.Response(200, result);
  }
}
