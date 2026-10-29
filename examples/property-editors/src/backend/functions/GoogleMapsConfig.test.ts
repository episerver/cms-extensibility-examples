import {beforeEach, describe, expect, it, vi} from 'vitest';

const mocks = vi.hoisted(() => ({
  settingsGet: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock('@zaiusinc/app-sdk', () => ({
  Function: class {
    public request: unknown;

    public constructor(request: unknown) {
      this.request = request;
    }
  },
  Response: class {
    public constructor(public status: number, public body: unknown) {}
  },
  storage: {settings: {get: mocks.settingsGet}},
}));

const {GoogleMapsConfig} = await import('./GoogleMapsConfig');

async function call(body: unknown) {
  const response = await new GoogleMapsConfig({bodyJSON: body} as never).perform();
  return response as unknown as {status: number; body: Record<string, unknown>};
}

function geocodeResult(address: string, lat: number, lng: number) {
  return {formatted_address: address, geometry: {location: {lat, lng}}};
}

describe('GoogleMapsConfig', () => {
  beforeEach(() => {
    mocks.settingsGet.mockResolvedValue({apiKey: 'test-key'});
    vi.stubGlobal('fetch', mocks.fetch);
  });

  describe('without an API key', () => {
    it.each([{}, {apiKey: ''}])('responds 503 when settings are %j', async (settings) => {
      mocks.settingsGet.mockResolvedValue(settings);

      const res = await call({action: 'geocode', q: 'Paris'});

      expect(res.status).toBe(503);
      expect(res.body).toMatchObject({ok: false});
      expect(mocks.fetch).not.toHaveBeenCalled();
    });
  });

  describe('geocode action', () => {
    it('looks up the address with the configured key and maps the results', async () => {
      mocks.fetch.mockResolvedValue({
        json: async () => ({results: [geocodeResult('Paris, France', 48.85, 2.35)]}),
      });

      const res = await call({action: 'geocode', q: 'Paris & suburbs'});

      const url = String(mocks.fetch.mock.calls[0][0]);
      expect(url).toContain('https://maps.googleapis.com/maps/api/geocode/json');
      expect(url).toContain('address=Paris%20%26%20suburbs');
      expect(url).toContain('key=test-key');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ok: true, features: [{label: 'Paris, France', lat: 48.85, lng: 2.35}]});
    });

    it('returns at most five features', async () => {
      const results = Array.from({length: 8}, (_, i) => geocodeResult(`Place ${i}`, i, i));
      mocks.fetch.mockResolvedValue({json: async () => ({results})});

      const res = await call({action: 'geocode', q: 'Place'});

      expect(res.body.features).toHaveLength(5);
      expect((res.body.features as Array<{label: string}>)[4].label).toBe('Place 4');
    });

    it('returns no features when the response has no results', async () => {
      mocks.fetch.mockResolvedValue({json: async () => ({status: 'ZERO_RESULTS'})});

      const res = await call({action: 'geocode', q: 'Nowhere'});

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ok: true, features: []});
    });
  });

  describe('staticMap action', () => {
    function imageResponse(contentType: string | null) {
      return {
        ok: true,
        status: 200,
        headers: {get: () => contentType},
        arrayBuffer: async () => new TextEncoder().encode('png-bytes').buffer,
      };
    }

    it('proxies the map image as a data URL without exposing the key', async () => {
      mocks.fetch.mockResolvedValue(imageResponse('image/png'));

      const res = await call({action: 'staticMap', lat: 59.33, lng: 18.06});

      const url = String(mocks.fetch.mock.calls[0][0]);
      expect(url).toContain('https://maps.googleapis.com/maps/api/staticmap?center=59.33,18.06');
      expect(url).toContain('key=test-key');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ok: true, image: `data:image/png;base64,${btoa('png-bytes')}`});
      expect(JSON.stringify(res.body)).not.toContain('test-key');
    });

    it('defaults the content type to PNG when Google omits it', async () => {
      mocks.fetch.mockResolvedValue(imageResponse(null));

      const res = await call({action: 'staticMap', lat: 0, lng: 0});

      expect(String(res.body.image)).toMatch(/^data:image\/png;base64,/);
    });

    it.each([
      ['missing coordinates', {}],
      ['string coordinates', {lat: '1', lng: '2'}],
      ['latitude out of range', {lat: 91, lng: 0}],
      ['longitude out of range', {lat: 0, lng: -181}],
      ['non-finite values', {lat: Number.NaN, lng: 0}],
    ])('responds 400 for %s', async (_name, coords) => {
      const res = await call({action: 'staticMap', ...coords});

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ok: false});
      expect(mocks.fetch).not.toHaveBeenCalled();
    });

    it('responds 502 when Google rejects the request', async () => {
      mocks.fetch.mockResolvedValue({ok: false, status: 403});

      const res = await call({action: 'staticMap', lat: 1, lng: 2});

      expect(res.status).toBe(502);
      expect(res.body).toEqual({ok: false, error: 'Google Static Maps request failed (HTTP 403).'});
    });
  });

  describe('default request', () => {
    it.each([
      ['no action', {}],
      ['no body', undefined],
      ['a geocode action without a query', {action: 'geocode'}],
      ['an unknown action', {action: 'other', q: 'Paris'}],
    ])('confirms the app is configured without returning the key for %s', async (_name, body) => {
      const res = await call(body);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ok: true});
      expect(mocks.fetch).not.toHaveBeenCalled();
    });
  });
});
