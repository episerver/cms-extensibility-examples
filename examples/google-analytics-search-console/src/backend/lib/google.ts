import {logger} from '@zaiusinc/app-sdk';
import {GoogleAuth} from 'google-auth-library';

const GA4_BASE = 'https://analyticsdata.googleapis.com/v1beta';
const GSC_BASE = 'https://www.googleapis.com/webmasters/v3';
const TIMEOUT_MS = 10_000;
const SC_DOMAIN_PREFIX = 'sc-domain:';
const GSC_QUERY_LIMIT = 10;
/** Ranking is done here rather than by the API, so fetch a pool big enough to rank from. */
const GSC_FETCH_LIMIT = 500;

export interface GscProperty {
  /** Identifier the API expects in the `sites/{siteUrl}` path segment. */
  siteUrl: string;
  /** Origin that relative page URLs are resolved against before filtering on `page`. */
  baseUrl: string;
}

/** Checked before `new URL`, which would otherwise silently drop these rather than reject. */
const NOT_A_BARE_HOST = /[/?#@:]/;

/** Two or more hostname labels, matched against the punycoded host so IDN passes as ASCII. */
const PUBLIC_HOSTNAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/**
 * A scheme means a URL-prefix property, a bare hostname a Domain one. Anything else returns
 * undefined rather than being coerced, since `http://` and `https://` are separate properties in
 * Search Console. Defaulting `baseUrl` to https is safe by contrast: `sc-domain:` carries no
 * scheme, and the origin only resolves relative page URLs.
 */
export function resolveGscProperty(siteUrl: string): GscProperty | undefined {
  const trimmed = siteUrl.trim();
  if (!trimmed) return undefined;

  const explicitDomain = trimmed.toLowerCase().startsWith(SC_DOMAIN_PREFIX);
  const candidate = explicitDomain ? trimmed.slice(SC_DOMAIN_PREFIX.length).trim() : trimmed;

  if (!candidate.includes('://')) {
    // A lone trailing slash is how people write a domain; a real path is not.
    const host = candidate.replace(/\/$/, '');
    if (!host || NOT_A_BARE_HOST.test(host)) return undefined;
    let hostname: string;
    try {
      hostname = new URL(`https://${host}`).hostname;
    } catch {
      return undefined;
    }
    if (!PUBLIC_HOSTNAME.test(hostname)) return undefined;
    return {siteUrl: `${SC_DOMAIN_PREFIX}${hostname}`, baseUrl: `https://${hostname}/`};
  }

  if (explicitDomain) return undefined;

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  if (!PUBLIC_HOSTNAME.test(url.hostname)) return undefined;
  // A property is a URL prefix, so it never carries either of these.
  if (url.search || url.hash) return undefined;
  // `href` canonicalises the trailing slash, host case and IDN the way Search Console stores it.
  return {siteUrl: url.href, baseUrl: url.href};
}

/**
 * The corrected input to suggest when a value is close to valid - only strips parts that can never
 * belong to a property, then re-resolves. Never guesses a scheme.
 */
export function suggestGscProperty(siteUrl: string): string | undefined {
  const trimmed = siteUrl.trim();
  const cleaned = trimmed.replace(/[?#].*$/, '');
  if (!cleaned || cleaned === trimmed) return undefined;
  return resolveGscProperty(cleaned) ? cleaned : undefined;
}

export class GoogleApiError extends Error {
  public readonly api: 'ga4' | 'gsc';
  public readonly status: number;
  constructor(api: 'ga4' | 'gsc', status: number) {
    super(`${api} API returned HTTP ${status}`);
    this.name = 'GoogleApiError';
    this.api = api;
    this.status = status;
  }
}

export class GoogleApiTimeoutError extends Error {
  public readonly api: 'ga4' | 'gsc';
  constructor(api: 'ga4' | 'gsc') {
    super(`${api} API request timed out`);
    this.name = 'GoogleApiTimeoutError';
    this.api = api;
  }
}

async function getAccessToken(serviceAccountJson: string, scopes: string[]): Promise<string> {
  const credentials = JSON.parse(serviceAccountJson) as object;
  const auth = new GoogleAuth({credentials, scopes});
  const client = await auth.getClient();
  const {token} = await client.getAccessToken();
  if (!token) throw new Error('Failed to obtain Google access token');
  return token;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  api: 'ga4' | 'gsc',
  timeoutMs: number = TIMEOUT_MS,
): Promise<Response> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetch(url, {...init, signal: ac.signal});
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new GoogleApiTimeoutError(api);
    }
    throw err;
    /* v8 ignore next 3 -- v8 attributes no count to a `finally`; all four exits are covered. */
  } finally {
    clearTimeout(timer);
  }
}

const UNVERIFIED_PERMISSION = 'siteUnverifiedUser';
/** Well under the 10s an outbound call gets: this runs inside a settings save, which must return. */
const SITES_TIMEOUT_MS = 3_000;

/** The properties this service account can read, as Search Console identifies them. */
export async function listGscSites(serviceAccountJson: string): Promise<string[]> {
  const token = await getAccessToken(serviceAccountJson, ['https://www.googleapis.com/auth/webmasters.readonly']);

  const res = await fetchWithTimeout(
    `${GSC_BASE}/sites`,
    {method: 'GET', headers: {Authorization: `Bearer ${token}`}},
    'gsc',
    SITES_TIMEOUT_MS,
  );

  if (!res.ok) {
    logger.warn('GSC sites.list error', res.status);
    throw new GoogleApiError('gsc', res.status);
  }

  const data = await res.json() as {siteEntry?: Array<{siteUrl?: string; permissionLevel?: string}>};
  return (data.siteEntry ?? []).flatMap((entry) =>
    entry.siteUrl && entry.permissionLevel !== UNVERIFIED_PERMISSION ? [entry.siteUrl] : []);
}

export interface GA4Metrics {
  sessions: number;
  users: number;
  pageviews: number;
  avgEngagementTime: number;
  bounceRate: number;
}

/** GA4 tracks `/a` and `/a/` as separate rows; prefix matching would instead fold in descendants. */
function pagePathVariants(pagePath: string): string[] {
  const path = pagePath || '/';
  if (path === '/') return ['/'];
  return path.endsWith('/') ? [path, path.slice(0, -1)] : [path, `${path}/`];
}

export async function fetchGA4Report(
  serviceAccountJson: string,
  propertyId: string,
  pagePath: string,
  days: number,
): Promise<GA4Metrics> {
  const token = await getAccessToken(serviceAccountJson, ['https://www.googleapis.com/auth/analytics.readonly']);
  const body = {
    dateRanges: [{startDate: `${days}daysAgo`, endDate: 'yesterday'}],
    metrics: [
      {name: 'sessions'},
      {name: 'activeUsers'},
      {name: 'screenPageViews'},
      {name: 'userEngagementDuration'},
      {name: 'bounceRate'},
    ],
    dimensionFilter: {
      filter: {
        fieldName: 'pagePath',
        inListFilter: {values: pagePathVariants(pagePath)},
      },
    },
    keepEmptyRows: false,
  };

  const res = await fetchWithTimeout(
    `${GA4_BASE}/properties/${propertyId}:runReport`,
    {
      method: 'POST',
      headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'},
      body: JSON.stringify(body),
    },
    'ga4',
  );

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    logger.warn('GA4 API error', res.status, errBody);
    throw new GoogleApiError('ga4', res.status);
  }

  const data = await res.json() as {
    rows?: Array<{metricValues: Array<{value: string}>}>;
  };

  // No dimensions are requested, so the report is a single totals row.
  const values = data.rows?.[0]?.metricValues ?? [];
  const metric = (i: number) => Number(values[i]?.value ?? 0);

  const sessions = metric(0);
  const engagementSeconds = metric(3);

  return {
    sessions,
    users: metric(1),
    pageviews: metric(2),
    // GA4 reports a total; its "average engagement time per session" is this division.
    avgEngagementTime: sessions > 0 ? engagementSeconds / sessions : 0,
    bounceRate: metric(4),
  };
}

export interface GscQuery {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface GscPageTotals {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface GscReport {
  /** Reported separately because Google withholds rare queries, so these will exceed the rows below. */
  totals: GscPageTotals | null;
  queries: GscQuery[];
}

interface GscRow {
  keys?: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export async function fetchGscReport(
  serviceAccountJson: string,
  siteUrl: string,
  pageUrl: string,
  days: number,
): Promise<GscReport> {
  const token = await getAccessToken(serviceAccountJson, ['https://www.googleapis.com/auth/webmasters.readonly']);

  const end = new Date();
  end.setDate(end.getDate() - 2);
  const start = new Date(end);
  start.setDate(start.getDate() - days + 1);
  const fmt = (d: Date) => d.toISOString().split('T')[0]!;

  const base = {
    startDate: fmt(start),
    endDate: fmt(end),
    dimensionFilterGroups: [{
      filters: [{dimension: 'page', operator: 'equals', expression: pageUrl}],
    }],
    dataState: 'final',
  };

  const run = async (body: object): Promise<GscRow[]> => {
    const res = await fetchWithTimeout(
      `${GSC_BASE}/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
      {
        method: 'POST',
        headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'},
        body: JSON.stringify(body),
      },
      'gsc',
    );

    if (!res.ok) {
      logger.warn('GSC API error', res.status);
      throw new GoogleApiError('gsc', res.status);
    }

    return (await res.json() as {rows?: GscRow[]}).rows ?? [];
  };

  const [totalRows, queryRows] = await Promise.all([
    run({...base, dimensions: ['page']}),
    run({...base, dimensions: ['query'], rowLimit: GSC_FETCH_LIMIT}),
  ]);

  const total = totalRows[0];

  // The API orders by clicks with an alphabetical tiebreak, which is arbitrary at zero clicks.
  const queries = queryRows
    .map((row) => ({
      query: row.keys?.[0] ?? '',
      clicks: row.clicks,
      impressions: row.impressions,
      ctr: row.ctr,
      position: row.position,
    }))
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    .slice(0, GSC_QUERY_LIMIT);

  return {
    totals: total
      ? {clicks: total.clicks, impressions: total.impressions, ctr: total.ctr, position: total.position}
      : null,
    queries,
  };
}
