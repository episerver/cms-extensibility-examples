import * as App from '@zaiusinc/app-sdk';
import {logger, resetLocalSettingsStore, storage} from '@zaiusinc/app-sdk';
import {beforeEach, describe, expect, it, vi} from 'vitest';

import {
  fetchGA4Report,
  fetchGscReport,
  GA4Metrics,
  GoogleApiError,
  GoogleApiTimeoutError,
  GscReport,
} from '../lib/google';
import {GaAnalytics} from './GaAnalytics';

vi.mock('../lib/google', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/google')>(),
  fetchGA4Report: vi.fn(),
  fetchGscReport: vi.fn(),
}));

const GA4: GA4Metrics = {sessions: 10, users: 8, pageviews: 12, avgEngagementTime: 30, bounceRate: 0.5};
const GSC: GscReport = {
  totals: {clicks: 3, impressions: 40, ctr: 0.075, position: 5.5},
  queries: [{query: 'widgets', clicks: 3, impressions: 40, ctr: 0.075, position: 5.5}],
};
const EMPTY_GSC: GscReport = {totals: null, queries: []};
const SA_JSON = '{"type":"service_account"}';

const ga4Mock = vi.mocked(fetchGA4Report);
const gscMock = vi.mocked(fetchGscReport);

interface Envelope {
  ok: boolean;
  error?: string;
  message?: string;
  result?: {
    ga4: {ok: boolean; data?: GA4Metrics; error?: string};
    gsc: {ok: boolean; data?: GscReport; error?: string};
    resolvedPagePath: string;
  };
}

function invoke(body: unknown): Promise<App.Response> {
  const request = new App.Request(
    'POST', '/', {}, [], body === undefined ? null : Buffer.from(JSON.stringify(body)),
  );
  return new GaAnalytics(request).perform();
}

function fetchData(params: unknown): Promise<App.Response> {
  return invoke({action: 'fetchData', params});
}

function bodyOf(response: App.Response): Envelope {
  return JSON.parse(new TextDecoder().decode(response.bodyAsU8Array)) as Envelope;
}

async function configure(settings: Record<string, string>) {
  await storage.settings.put('google_analytics', settings);
}

const FULL_SETTINGS = {ga4PropertyId: '123', gscSiteUrl: 'example.com', serviceAccountJson: SA_JSON};

beforeEach(() => {
  resetLocalSettingsStore();
  ga4Mock.mockResolvedValue(GA4);
  gscMock.mockResolvedValue(GSC);
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  vi.spyOn(logger, 'info').mockImplementation(() => undefined);
});

describe('request routing', () => {
  it.each([
    ['an unrecognised action', {action: 'nope'}],
    ['a non-string action', {action: 7}],
    ['no action at all', {}],
    ['no body at all', undefined],
  ])('rejects %s with 400 unknown_action', async (_label, body) => {
    const response = await invoke(body);

    expect(response.status).toBe(400);
    expect(bodyOf(response)).toMatchObject({ok: false, error: 'unknown_action'});
  });

  it.each([
    ['no params object', undefined],
    ['no url', {}],
    ['a non-string url', {url: 5}],
    ['a blank url', {url: '   '}],
  ])('rejects %s with 400 missing_url', async (_label, params) => {
    const response = await fetchData(params);

    expect(response.status).toBe(400);
    expect(bodyOf(response)).toMatchObject({ok: false, error: 'missing_url'});
  });

  it('rejects a page URL that cannot be parsed even against a base', async () => {
    await configure(FULL_SETTINGS);

    const response = await fetchData({url: 'http://['});

    expect(response.status).toBe(400);
    expect(bodyOf(response)).toMatchObject({ok: false, error: 'invalid_url'});
  });
});

describe('credential resolution', () => {
  it.each([
    ['the GA4 property ID', {gscSiteUrl: 'example.com', serviceAccountJson: SA_JSON}],
    ['the service account JSON', {ga4PropertyId: '123', gscSiteUrl: 'example.com'}],
    ['everything', {}],
  ])('returns 503 when %s is missing', async (_label, settings) => {
    await configure(settings);

    const response = await fetchData({url: '/about'});

    expect(response.status).toBe(503);
    expect(bodyOf(response)).toMatchObject({ok: false, error: 'missing_credentials'});
    expect(ga4Mock).not.toHaveBeenCalled();
  });

  it('uses the stored settings to reach GA4 and Search Console', async () => {
    await configure(FULL_SETTINGS);

    const response = await fetchData({url: '/about'});

    expect(response.status).toBe(200);
    expect(ga4Mock).toHaveBeenCalledWith(SA_JSON, '123', '/about', 30);
    expect(gscMock).toHaveBeenCalledWith(SA_JSON, 'sc-domain:example.com', expect.any(String), 30);
  });
});

describe('Search Console property inference', () => {
  it('addresses a bare domain as a Domain property', async () => {
    await configure(FULL_SETTINGS);

    await fetchData({url: '/about'});

    expect(gscMock).toHaveBeenCalledWith(
      SA_JSON, 'sc-domain:example.com', 'https://example.com/about', 30,
    );
  });

  it('addresses a full URL as a URL-prefix property', async () => {
    await configure({...FULL_SETTINGS, gscSiteUrl: 'https://example.com/'});

    await fetchData({url: '/about'});

    expect(gscMock).toHaveBeenCalledWith(
      SA_JSON, 'https://example.com/', 'https://example.com/about', 30,
    );
  });

  it('keeps an absolute page URL rather than re-resolving it against the property', async () => {
    await configure(FULL_SETTINGS);

    const response = await fetchData({url: 'https://www.example.com/deep/page'});

    expect(gscMock).toHaveBeenCalledWith(
      SA_JSON, 'sc-domain:example.com', 'https://www.example.com/deep/page', 30,
    );
    expect(bodyOf(response).result?.resolvedPagePath).toBe('/deep/page');
  });

  it('skips Search Console but still reports GA4 when the property is unreadable', async () => {
    await configure({...FULL_SETTINGS, gscSiteUrl: 'example.com/blog'});

    const response = await fetchData({url: '/about'});

    expect(response.status).toBe(200);
    expect(gscMock).not.toHaveBeenCalled();
    expect(ga4Mock).toHaveBeenCalledWith(SA_JSON, '123', '/about', 30);
    const {result} = bodyOf(response);
    expect(result?.ga4).toEqual({ok: true, data: GA4});
    expect(result?.gsc).toEqual({ok: false, error: 'invalid_property'});
    expect(logger.warn).toHaveBeenCalledWith(
      '"example.com/blog" is not a Search Console property - expected a bare domain or a full URL including protocol. Skipping Search Console.',
    );
  });

  it('skips Search Console silently when no property is configured', async () => {
    await configure({ga4PropertyId: '123', serviceAccountJson: SA_JSON});

    const response = await fetchData({url: '/about'});

    expect(response.status).toBe(200);
    expect(gscMock).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
    expect(bodyOf(response).result?.gsc).toEqual({ok: false, error: 'not_configured'});
  });

  it('reports an empty report as data, not as an unconfigured property', async () => {
    await configure(FULL_SETTINGS);
    gscMock.mockResolvedValue(EMPTY_GSC);

    const response = await fetchData({url: '/about'});

    expect(gscMock).toHaveBeenCalled();
    expect(bodyOf(response).result?.gsc).toEqual({ok: true, data: EMPTY_GSC});
  });
});

describe('date range', () => {
  it.each([
    ['clamps below the floor', 1, 7],
    ['clamps above the ceiling', 365, 90],
    ['defaults when absent', undefined, 30],
    ['defaults when unparseable', 'abc', 30],
    ['defaults when zero', 0, 30],
    ['passes a value in range through', 60, 60],
  ])('%s', async (_label, days, expected) => {
    await configure(FULL_SETTINGS);

    await fetchData({url: '/about', days});

    expect(ga4Mock).toHaveBeenCalledWith(SA_JSON, '123', '/about', expected);
  });
});

describe('per-section failure isolation', () => {
  it('reports GA4 data when Search Console fails', async () => {
    await configure(FULL_SETTINGS);
    gscMock.mockRejectedValue(new GoogleApiError('gsc', 403));

    const response = await fetchData({url: '/about'});

    expect(response.status).toBe(200);
    const {result} = bodyOf(response);
    expect(result?.ga4).toEqual({ok: true, data: GA4});
    expect(result?.gsc).toEqual({ok: false, error: 'upstream_403'});
  });

  it('reports Search Console data when GA4 fails', async () => {
    await configure(FULL_SETTINGS);
    ga4Mock.mockRejectedValue(new GoogleApiTimeoutError('ga4'));

    const response = await fetchData({url: '/about'});

    expect(response.status).toBe(200);
    const {result} = bodyOf(response);
    expect(result?.ga4).toEqual({ok: false, error: 'timeout'});
    expect(result?.gsc).toEqual({ok: true, data: GSC});
  });

  it('classifies an unrecognised failure as an internal error', async () => {
    await configure(FULL_SETTINGS);
    ga4Mock.mockRejectedValue(new Error('boom'));
    gscMock.mockRejectedValue(new Error('boom'));

    const response = await fetchData({url: '/about'});

    expect(response.status).toBe(200);
    const {result} = bodyOf(response);
    expect(result?.ga4).toEqual({ok: false, error: 'internal_error'});
    expect(result?.gsc).toEqual({ok: false, error: 'internal_error'});
  });
});
