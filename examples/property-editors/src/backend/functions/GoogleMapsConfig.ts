import * as App from '@zaiusinc/app-sdk';

interface RequestBody {
  action?: unknown;
  q?: unknown;
  lat?: unknown;
  lng?: unknown;
}

const MAPS_API = 'https://maps.googleapis.com/maps/api';

function isCoordinate(value: unknown, limit: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;
}

export class GoogleMapsConfig extends App.Function {
  public async perform(): Promise<App.Response> {
    const settings = await App.storage.settings.get('google');
    const apiKey = settings['apiKey'] as string | undefined;

    if (!apiKey) {
      return new App.Response(503, {ok: false, error: 'Google Maps API key is not configured. Set it in the app settings (google.apiKey).'});
    }

    const body = (this.request.bodyJSON ?? {}) as RequestBody;

    if (body.action === 'geocode' && typeof body.q === 'string' && body.q) {
      const res = await fetch(
        `${MAPS_API}/geocode/json?address=${encodeURIComponent(body.q)}&key=${encodeURIComponent(apiKey)}&language=en`
      );
      const data = await res.json();
      const features = (data.results ?? []).slice(0, 5).map((r: any) => ({
        label: r.formatted_address,
        lat: r.geometry.location.lat,
        lng: r.geometry.location.lng,
      }));
      return new App.Response(200, {ok: true, features});
    }

    if (body.action === 'staticMap') {
      return this.staticMap(apiKey, body.lat, body.lng);
    }

    // The key stays on the server; the editor only needs to know the app is configured.
    return new App.Response(200, {ok: true});
  }

  private async staticMap(apiKey: string, lat: unknown, lng: unknown): Promise<App.Response> {
    if (!isCoordinate(lat, 90) || !isCoordinate(lng, 180)) {
      return new App.Response(400, {ok: false, error: 'lat and lng must be valid coordinates.'});
    }

    const center = `${lat},${lng}`;
    const marker = encodeURIComponent(`color:red|${center}`);
    const res = await fetch(
      `${MAPS_API}/staticmap?center=${center}&zoom=14&size=400x150&scale=1&markers=${marker}&key=${encodeURIComponent(apiKey)}`
    );
    if (!res.ok) {
      return new App.Response(502, {ok: false, error: `Google Static Maps request failed (HTTP ${res.status}).`});
    }

    const contentType = res.headers.get('content-type') ?? 'image/png';
    const base64 = Buffer.from(await res.arrayBuffer()).toString('base64');
    return new App.Response(200, {ok: true, image: `data:${contentType};base64,${base64}`});
  }
}
