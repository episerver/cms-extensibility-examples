import {logger} from '@zaiusinc/app-sdk';
import {beforeEach, describe, expect, it, vi} from 'vitest';

import {
  fetchGA4Report,
  fetchGscReport,
  GoogleApiError,
  GoogleApiTimeoutError,
  listGscSites,
  resolveGscProperty,
  suggestGscProperty,
} from './google';

let accessToken: string | null = 'test-token';

vi.mock('google-auth-library', () => ({
  GoogleAuth: vi.fn(() => ({
    getClient: async () => ({
      getAccessToken: async () => ({token: accessToken}),
    }),
  })),
}));

const SA_JSON = JSON.stringify({type: 'service_account', client_email: 'a@b.iam.gserviceaccount.com'});

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

beforeEach(() => {
  accessToken = 'test-token';
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
});

describe('resolveGscProperty', () => {
  describe('infers a Domain property from a bare hostname', () => {
    it.each([
      ['example.com', 'sc-domain:example.com', 'https://example.com/'],
      ['blog.example.com', 'sc-domain:blog.example.com', 'https://blog.example.com/'],
      ['EXAMPLE.COM', 'sc-domain:example.com', 'https://example.com/'],
      ['  example.com  ', 'sc-domain:example.com', 'https://example.com/'],
      ['example.com/', 'sc-domain:example.com', 'https://example.com/'],
      ['sc-domain:example.com', 'sc-domain:example.com', 'https://example.com/'],
      ['SC-DOMAIN:example.com', 'sc-domain:example.com', 'https://example.com/'],
      ['sc-domain: example.com', 'sc-domain:example.com', 'https://example.com/'],
      ['münchen.de', 'sc-domain:xn--mnchen-3ya.de', 'https://xn--mnchen-3ya.de/'],
    ])('%s', (input, siteUrl, baseUrl) => {
      expect(resolveGscProperty(input)).toEqual({siteUrl, baseUrl});
    });
  });

  describe('infers a URL-prefix property when a protocol is present', () => {
    it.each([
      ['https://example.com', 'https://example.com/'],
      ['https://example.com/', 'https://example.com/'],
      ['http://example.com/', 'http://example.com/'],
      ['https://example.com/blog/', 'https://example.com/blog/'],
      ['  https://example.com/  ', 'https://example.com/'],
      ['https://EXAMPLE.com/', 'https://example.com/'],
      ['https://münchen.de/', 'https://xn--mnchen-3ya.de/'],
    ])('%s', (input, expected) => {
      expect(resolveGscProperty(input)).toEqual({siteUrl: expected, baseUrl: expected});
    });
  });

  describe('rejects ambiguous input instead of guessing', () => {
    it.each([
      ['', 'empty'],
      ['   ', 'whitespace only'],
      ['sc-domain:', 'prefix with no host'],
      ['sc-domain:/', 'prefix with only a slash'],
      ['example.com/blog', 'protocol-less with a path'],
      ['example.com:8080', 'protocol-less with a port'],
      ['user@example.com', 'protocol-less with userinfo'],
      ['example.com?a=b', 'protocol-less with a query'],
      ['example.com#frag', 'protocol-less with a fragment'],
      ['ftp://example.com', 'non-HTTP scheme'],
      ['mailto:a@b.com', 'scheme that URL parses but is not a site'],
      ['localhost', 'single-label host'],
      ['examplecom', 'single-label host (typo)'],
      ['http://localhost:3000/', 'single-label host with a protocol'],
      ['sc-domain:https://example.com', 'contradictory prefix and scheme'],
      ['https://', 'malformed URL'],
      ['-.', 'malformed hostname that URL still parses'],
      ['https://-./', 'malformed hostname behind a protocol'],
      ['example..com', 'empty hostname label'],
      ['-example.com', 'hostname label starting with a hyphen'],
      ['https://example.com/#treatments', 'fragment behind a protocol'],
      ['https://example.com/?utm_source=x', 'query string behind a protocol'],
      ['https://example.com/blog/#top', 'fragment on a path-scoped property'],
      ['example[1].com', 'bracket that URL cannot parse as a host'],
      ['exa mple.com', 'space in the hostname'],
      ['exa%mple.com', 'stray percent in the hostname'],
    ])('%s (%s)', (input) => {
      expect(resolveGscProperty(input)).toBeUndefined();
    });
  });
});

describe('suggestGscProperty', () => {
  it.each([
    ['https://example.com/#treatments', 'https://example.com/'],
    ['https://example.com/?utm_source=x', 'https://example.com/'],
    ['https://example.com/blog/#top', 'https://example.com/blog/'],
    ['example.com#treatments', 'example.com'],
    ['example.com?a=b', 'example.com'],
    ['  https://example.com/#x  ', 'https://example.com/'],
  ])('suggests %s -> %s', (input, expected) => {
    expect(suggestGscProperty(input)).toBe(expected);
  });

  it.each([
    ['example.com', 'already valid, nothing to suggest'],
    ['https://example.com/', 'already valid'],
    ['example.com/blog', 'would need a scheme guessed, which is not a suggestion to make'],
    ['ftp://example.com', 'wrong scheme, stripping changes nothing'],
    ['#fragment-only', 'nothing left after stripping'],
    ['localhost#x', 'still not a public hostname once stripped'],
  ])('offers nothing for %s (%s)', (input) => {
    expect(suggestGscProperty(input)).toBeUndefined();
  });
});

describe('listGscSites', () => {
  it('returns the properties the account can read', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({
      siteEntry: [
        {siteUrl: 'sc-domain:example.com', permissionLevel: 'siteFullUser'},
        {siteUrl: 'https://example.com/', permissionLevel: 'siteOwner'},
      ],
    }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(listGscSites(SA_JSON)).resolves.toEqual([
      'sc-domain:example.com',
      'https://example.com/',
    ]);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://www.googleapis.com/webmasters/v3/sites');
    expect(init.method).toBe('GET');
  });

  it('omits properties the account is listed on but cannot read', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({
      siteEntry: [
        {siteUrl: 'sc-domain:example.com', permissionLevel: 'siteFullUser'},
        {siteUrl: 'https://unverified.com/', permissionLevel: 'siteUnverifiedUser'},
        {permissionLevel: 'siteOwner'},
      ],
    })));

    await expect(listGscSites(SA_JSON)).resolves.toEqual(['sc-domain:example.com']);
  });

  it('returns an empty list when the account is on no properties', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({})));

    await expect(listGscSites(SA_JSON)).resolves.toEqual([]);
  });

  it('throws GoogleApiError on a non-2xx response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({}, false, 401)));

    await expect(listGscSites(SA_JSON)).rejects.toMatchObject({api: 'gsc', status: 401});
  });
});

describe('fetchGA4Report', () => {
  it('maps the totals row onto the metric set', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({
      rows: [{metricValues: [{value: '100'}, {value: '80'}, {value: '150'}, {value: '600'}, {value: '0.25'}]}],
    }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchGA4Report(SA_JSON, '123', '/about', 30)).resolves.toEqual({
      sessions: 100,
      users: 80,
      pageviews: 150,
        avgEngagementTime: 6,
      bounceRate: 0.25,
    });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://analyticsdata.googleapis.com/v1beta/properties/123:runReport');
    expect(init.headers).toMatchObject({Authorization: 'Bearer test-token'});
    const body = JSON.parse(init.body as string);
    expect(body.dateRanges).toEqual([{startDate: '30daysAgo', endDate: 'yesterday'}]);
    expect(body.dimensionFilter.filter.inListFilter.values).toEqual(['/about', '/about/']);
  });

  it.each([
    ['/', ['/']],
    ['/about', ['/about', '/about/']],
    ['/about/', ['/about/', '/about']],
    ['', ['/']],
  ])('sends both path spellings for %s', async (pagePath, expected) => {
    const fetchMock = vi.fn(async () => jsonResponse({rows: []}));
    vi.stubGlobal('fetch', fetchMock);

    await fetchGA4Report(SA_JSON, '123', pagePath, 7);

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string).dimensionFilter.filter.inListFilter.values).toEqual(expected);
  });

  it('returns zeroes rather than an error when GA4 reports no rows', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({})));

    await expect(fetchGA4Report(SA_JSON, '123', '/', 30)).resolves.toEqual({
      sessions: 0,
      users: 0,
      pageviews: 0,
      avgEngagementTime: 0,
      bounceRate: 0,
    });
  });

  it('treats missing metric values as zero', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({rows: [{metricValues: []}]})));

    await expect(fetchGA4Report(SA_JSON, '123', '/', 30)).resolves.toMatchObject({sessions: 0, users: 0});
  });

  it('throws GoogleApiError on a non-2xx response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({error: 'denied'}, false, 403)));

    await expect(fetchGA4Report(SA_JSON, '123', '/', 30)).rejects.toThrow(GoogleApiError);
    await expect(fetchGA4Report(SA_JSON, '123', '/', 30)).rejects.toMatchObject({api: 'ga4', status: 403});
  });

  it('reports an unreadable error body as an empty string rather than failing twice', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      status: 500,
      text: async () => {
        throw new Error('stream already consumed');
      },
    } as unknown as Response)));

    await expect(fetchGA4Report(SA_JSON, '123', '/', 30)).rejects.toThrow(GoogleApiError);
    expect(logger.warn).toHaveBeenCalledWith('GA4 API error', 500, '');
  });

  it('converts an aborted request into GoogleApiTimeoutError', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    }));

    await expect(fetchGA4Report(SA_JSON, '123', '/', 30)).rejects.toThrow(GoogleApiTimeoutError);
  });

  it('rethrows a non-abort transport error untouched', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    }));

    await expect(fetchGA4Report(SA_JSON, '123', '/', 30)).rejects.toThrow('ECONNREFUSED');
  });

  it('rethrows a thrown non-Error value untouched', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw 'socket hang up';
    }));

    await expect(fetchGA4Report(SA_JSON, '123', '/', 30)).rejects.toBe('socket hang up');
  });

  it('fails when the auth library yields no token', async () => {
    accessToken = null;
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({rows: []})));

    await expect(fetchGA4Report(SA_JSON, '123', '/', 30)).rejects.toThrow('Failed to obtain Google access token');
  });
});

describe('fetchGscReport', () => {
  function stubGsc(totalRows: unknown[], queryRows: unknown[]) {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      return jsonResponse({rows: body.dimensions[0] === 'page' ? totalRows : queryRows});
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('returns page totals and ranked queries', async () => {
    const fetchMock = stubGsc(
      [{clicks: 42, impressions: 900, ctr: 0.046, position: 7.3}],
      [
        {keys: ['cheap widgets'], clicks: 5, impressions: 100, ctr: 0.05, position: 4},
        {keys: ['widgets'], clicks: 20, impressions: 400, ctr: 0.05, position: 2},
      ],
    );

    const report = await fetchGscReport(SA_JSON, 'sc-domain:example.com', 'https://example.com/a', 30);

    expect(report.totals).toEqual({clicks: 42, impressions: 900, ctr: 0.046, position: 7.3});
    expect(report.queries.map((q) => q.query)).toEqual(['widgets', 'cheap widgets']);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.com/searchAnalytics/query');
    const body = JSON.parse(init.body as string);
    expect(body.dimensionFilterGroups[0].filters[0]).toEqual({
      dimension: 'page',
      operator: 'equals',
      expression: 'https://example.com/a',
    });
    expect(body.dataState).toBe('final');
  });

  it('breaks a clicks tie on impressions', async () => {
    stubGsc([], [
      {keys: ['low'], clicks: 0, impressions: 10, ctr: 0, position: 9},
      {keys: ['high'], clicks: 0, impressions: 90, ctr: 0, position: 8},
    ]);

    const report = await fetchGscReport(SA_JSON, 'sc-domain:example.com', 'https://example.com/a', 30);

    expect(report.queries.map((q) => q.query)).toEqual(['high', 'low']);
  });

  it('caps the query list at ten rows', async () => {
    const rows = Array.from({length: 25}, (_, i) => ({
      keys: [`q${i}`], clicks: 25 - i, impressions: 100, ctr: 0.1, position: 1,
    }));
    stubGsc([], rows);

    const report = await fetchGscReport(SA_JSON, 'sc-domain:example.com', 'https://example.com/a', 30);

    expect(report.queries).toHaveLength(10);
    expect(report.queries[0]?.query).toBe('q0');
  });

  it('substitutes an empty string for a row with no key', async () => {
    stubGsc([], [{clicks: 1, impressions: 2, ctr: 0.5, position: 1}]);

    const report = await fetchGscReport(SA_JSON, 'sc-domain:example.com', 'https://example.com/a', 30);

    expect(report.queries[0]?.query).toBe('');
  });

  it('returns null totals and no queries when Search Console has nothing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({})));

    await expect(fetchGscReport(SA_JSON, 'sc-domain:example.com', 'https://example.com/a', 30))
      .resolves.toEqual({totals: null, queries: []});
  });

  it('throws GoogleApiError on a non-2xx response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({}, false, 403)));

    await expect(fetchGscReport(SA_JSON, 'sc-domain:example.com', 'https://example.com/a', 30))
      .rejects.toMatchObject({api: 'gsc', status: 403});
  });

  it('lags the window by two days for data finality', async () => {
    const fetchMock = stubGsc([], []);
    vi.setSystemTime(new Date('2026-09-07T00:00:00Z'));

    await fetchGscReport(SA_JSON, 'sc-domain:example.com', 'https://example.com/a', 7);

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const {startDate, endDate} = JSON.parse(init.body as string);
    expect(endDate).toBe('2026-09-05');
    expect(startDate).toBe('2026-08-30');
    vi.useRealTimers();
  });
});
