import {beforeEach, describe, expect, it, vi} from 'vitest';

const mockFetch = vi.fn();
const mockSettingsGet = vi.fn();

vi.mock('@zaiusinc/app-sdk', () => ({
  Function: class {
    request: {bodyJSON: unknown};
    constructor(req: {bodyJSON: unknown}) {
      this.request = req;
    }
  },
  Response: class {
    status: number;
    body: unknown;
    constructor(status: number, body: unknown) {
      this.status = status;
      this.body = body;
    }
  },
  logger: {error: vi.fn()},
  storage: {
    settings: {get: mockSettingsGet},
  },
}));

const {VercelRedirects} = await import('./VercelRedirects');

type Result = {status: number; body: {ok: boolean; error?: string; message?: string; result?: unknown}};

function makeFunction(body: unknown) {
  return new VercelRedirects({bodyJSON: body} as never);
}

async function run(body: unknown) {
  return (await makeFunction(body).perform()) as unknown as Result;
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {status, headers: {'Content-Type': 'application/json'}});
}

function lastCall() {
  const [url, init] = mockFetch.mock.calls.at(-1) as [URL, RequestInit];
  return {
    url,
    method: init.method,
    headers: init.headers as Record<string, string>,
    body: init.body ? JSON.parse(init.body as string) : undefined,
  };
}

const CREDS = {apiToken: 'tok', projectId: 'proj', teamId: ''};
const STAGED = {alias: null, version: {id: 'v1', isStaging: true}};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', mockFetch);
  mockSettingsGet.mockResolvedValue(CREDS);
  mockFetch.mockResolvedValue(jsonResponse(STAGED));
});

describe('credential validation', () => {
  it('returns 503 when token is missing', async () => {
    mockSettingsGet.mockResolvedValue({projectId: 'proj'});
    const res = await run({action: 'listRedirects'});
    expect(res.status).toBe(503);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('returns 503 when project ID is missing', async () => {
    mockSettingsGet.mockResolvedValue({apiToken: 'tok'});
    const res = await run({action: 'listRedirects'});
    expect(res.status).toBe(503);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('returns a JSON 500 instead of throwing when settings cannot be read', async () => {
    mockSettingsGet.mockRejectedValue(new Error('storage down'));
    const res = await run({action: 'listRedirects'});
    expect(res.status).toBe(500);
    expect(res.body.ok).toBe(false);
  });
});

describe('action dispatch', () => {
  it('returns 400 for unknown action', async () => {
    const res = await run({action: 'bogus'});
    expect(res.status).toBe(400);
  });

  it('listRedirects sends an authorised GET with defaults', async () => {
    mockFetch.mockResolvedValue(jsonResponse({redirects: [], pagination: {page: 1, per_page: 50, numPages: 0}}));
    const res = await run({action: 'listRedirects'});
    const call = lastCall();
    expect(res.status).toBe(200);
    expect(call.method).toBe('GET');
    expect(call.url.pathname).toBe('/v1/bulk-redirects');
    expect(call.url.searchParams.get('projectId')).toBe('proj');
    expect(call.url.searchParams.get('page')).toBe('1');
    expect(call.url.searchParams.get('perPage')).toBe('50');
    expect(call.url.searchParams.has('teamId')).toBe(false);
    expect(call.headers['Authorization']).toBe('Bearer tok');
  });

  it('listRedirects forwards paging', async () => {
    mockFetch.mockResolvedValue(jsonResponse({redirects: [], pagination: {page: 2, per_page: 250, numPages: 2}}));
    await run({action: 'listRedirects', page: 2, perPage: 250});
    const {url} = lastCall();
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.get('perPage')).toBe('250');
  });

  it('createRedirect stages with PUT and omits teamId when not set', async () => {
    const res = await run({action: 'createRedirect', redirect: {source: '/old', destination: '/new'}});
    const call = lastCall();
    expect(res.status).toBe(200);
    expect(call.method).toBe('PUT');
    expect(call.url.searchParams.has('teamId')).toBe(false);
    expect(call.body).toEqual({projectId: 'proj', redirects: [{source: '/old', destination: '/new'}]});
    expect(call.body).not.toHaveProperty('teamId');
  });

  it('createRedirect scopes the request to the team when teamId is set', async () => {
    mockSettingsGet.mockResolvedValue({...CREDS, teamId: 'team_1'});
    await run({action: 'createRedirect', redirect: {source: '/old', destination: '/new'}});
    const call = lastCall();
    expect(call.url.searchParams.get('teamId')).toBe('team_1');
    expect(call.body).toMatchObject({teamId: 'team_1', projectId: 'proj'});
  });

  it('editRedirect sends PATCH with the redirect', async () => {
    const res = await run({action: 'editRedirect', redirect: {source: '/old', destination: '/new2', statusCode: 308}});
    const call = lastCall();
    expect(res.status).toBe(200);
    expect(call.method).toBe('PATCH');
    expect(call.url.searchParams.get('projectId')).toBe('proj');
    expect(call.body).toEqual({redirect: {source: '/old', destination: '/new2', statusCode: 308}});
  });

  it('deleteRedirect sends DELETE with the source', async () => {
    const res = await run({action: 'deleteRedirect', source: '/old'});
    const call = lastCall();
    expect(res.status).toBe(200);
    expect(call.method).toBe('DELETE');
    expect(call.body).toEqual({redirects: ['/old']});
  });

  it('publishStaged promotes the version with POST', async () => {
    const res = await run({action: 'publishStaged', versionId: 'v1'});
    const call = lastCall();
    expect(res.status).toBe(200);
    expect(call.method).toBe('POST');
    expect(call.url.pathname).toBe('/v1/bulk-redirects/versions');
    expect(call.body).toEqual({id: 'v1', action: 'promote'});
  });
});

describe('input validation', () => {
  it.each([
    ['createRedirect without source', {action: 'createRedirect', redirect: {destination: '/new'}}],
    ['createRedirect without destination', {action: 'createRedirect', redirect: {source: '/old'}}],
    ['editRedirect without source', {action: 'editRedirect', redirect: {destination: '/new'}}],
    ['deleteRedirect without source', {action: 'deleteRedirect'}],
    ['publishStaged without versionId', {action: 'publishStaged'}],
  ])('returns 400 for %s', async (_name, body) => {
    const res = await run(body);
    expect(res.status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe('error normalisation', () => {
  it('maps 401 to invalid_token', async () => {
    mockFetch.mockResolvedValue(jsonResponse({error: {code: 'forbidden', message: 'bad token'}}, 401));
    const res = await run({action: 'listRedirects'});
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('invalid_token');
  });

  it('maps 403 to access_denied', async () => {
    mockFetch.mockResolvedValue(jsonResponse({error: {code: 'forbidden', message: 'plan'}}, 403));
    const res = await run({action: 'listRedirects'});
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('access_denied');
  });

  it('surfaces the Vercel error message for other statuses', async () => {
    mockFetch.mockResolvedValue(jsonResponse({error: {code: 'bad_request', message: 'Invalid teamId'}}, 400));
    const res = await run({action: 'createRedirect', redirect: {source: '/a', destination: '/b'}});
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ok: false, error: 'vercel_api_error', message: 'Invalid teamId'});
  });

  it('handles a non-JSON error body', async () => {
    mockFetch.mockResolvedValue(new Response('<html>gateway</html>', {status: 502}));
    const res = await run({action: 'listRedirects'});
    expect(res.status).toBe(502);
    expect(res.body.ok).toBe(false);
  });

  it('returns a JSON 500 when the network call throws', async () => {
    mockFetch.mockRejectedValue(new TypeError('fetch failed'));
    const res = await run({action: 'listRedirects'});
    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({ok: false, message: 'fetch failed'});
  });
});
