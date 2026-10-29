import {
  logger,
  resetLocalSettingsStore,
  storage,
  SubmittedFormData,
  Request as AppRequest,
} from '@zaiusinc/app-sdk';
import {beforeEach, describe, expect, it, vi} from 'vitest';

import {GoogleApiTimeoutError, listGscSites} from '../lib/google';
import {Lifecycle} from './Lifecycle';

vi.mock('../lib/google', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/google')>(),
  listGscSites: vi.fn(),
}));

const listSites = vi.mocked(listGscSites);

const SECTION = 'google_analytics';
const ACTION = 'saveGoogleCredentials';
const SA_JSON = '{"type":"service_account"}';

let lifecycle: Lifecycle;

// Outside the OCP runtime `storage.settings` is an in-memory LocalStore, so the real store can be
// used here rather than a mock - reset between tests to keep them independent.
beforeEach(() => {
  resetLocalSettingsStore();
  lifecycle = new Lifecycle();
  listSites.mockResolvedValue(['sc-domain:example.com']);
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
});

function save(formData: SubmittedFormData) {
  return lifecycle.onSettingsForm(SECTION, ACTION, formData);
}

function stored() {
  return storage.settings.get<Record<string, string>>(SECTION);
}

describe('onSettingsForm', () => {
  it('persists exactly the three settings the app reads', async () => {
    const result = await save({
      ga4PropertyId: '123456789',
      gscSiteUrl: 'example.com',
      serviceAccountJson: SA_JSON,
    });

    const response = result.getResponse(SECTION);
    expect(response.errors).toEqual({});
    expect(response.toasts).toEqual([
      {intent: 'success', message: 'Google Analytics settings saved.'},
    ]);
    const saved = await stored();
    expect(saved).toEqual({
      ga4PropertyId: '123456789',
      gscSiteUrl: 'example.com',
      serviceAccountJson: SA_JSON,
    });
    expect(Object.keys(saved).sort()).toEqual(['ga4PropertyId', 'gscSiteUrl', 'serviceAccountJson']);
  });

  it('replaces the stored object rather than merging into it', async () => {
    await storage.settings.put(SECTION, {
      ga4PropertyId: '1',
      staleKey: 'left over',
      gscSiteUrl: 'example.com',
      serviceAccountJson: SA_JSON,
    });

    await save({ga4PropertyId: '1', gscSiteUrl: 'example.com', serviceAccountJson: SA_JSON});

    expect(await stored()).not.toHaveProperty('staleKey');
  });

  it('trims surrounding whitespace before storing', async () => {
    await save({
      ga4PropertyId: '  123  ',
      gscSiteUrl: '  example.com  ',
      serviceAccountJson: `  ${SA_JSON}  `,
    });

    expect(await stored()).toEqual({
      ga4PropertyId: '123',
      gscSiteUrl: 'example.com',
      serviceAccountJson: SA_JSON,
    });
  });

  it('stores empty strings when the form omits fields entirely', async () => {
    await save({});

    expect(await stored()).toEqual({ga4PropertyId: '', gscSiteUrl: '', serviceAccountJson: ''});
  });

  it('treats non-string field values as absent', async () => {
    await save({ga4PropertyId: 42, gscSiteUrl: true, serviceAccountJson: ['a']});

    expect(await stored()).toEqual({ga4PropertyId: '', gscSiteUrl: '', serviceAccountJson: ''});
  });

  it('keeps the stored service account key when the secret field is left blank', async () => {
    await storage.settings.put(SECTION, {ga4PropertyId: '1', gscSiteUrl: '', serviceAccountJson: SA_JSON});

    await save({ga4PropertyId: '2', gscSiteUrl: 'example.com', serviceAccountJson: ''});

    expect(listSites).toHaveBeenCalledWith(SA_JSON);
    expect(await stored()).toEqual({ga4PropertyId: '2', gscSiteUrl: 'example.com', serviceAccountJson: SA_JSON});
  });

  it('replaces the stored service account key when a new one is submitted', async () => {
    const newJson = '{"type":"service_account","client_email":"new@example.com"}';
    await storage.settings.put(SECTION, {ga4PropertyId: '1', gscSiteUrl: '', serviceAccountJson: SA_JSON});

    await save({ga4PropertyId: '1', gscSiteUrl: '', serviceAccountJson: newJson});

    expect((await stored()).serviceAccountJson).toBe(newJson);
  });

  it('accepts an empty Search Console property, since it is optional', async () => {
    const result = await save({ga4PropertyId: '123', gscSiteUrl: '', serviceAccountJson: SA_JSON});

    expect(result.getResponse(SECTION).toasts).toEqual([
      {intent: 'success', message: 'Google Analytics settings saved.'},
    ]);
    expect(await stored()).toMatchObject({gscSiteUrl: ''});
  });

  it.each([
    'example.com/blog',
    'example.com:8080',
    'ftp://example.com',
    'localhost',
  ])('rejects %s without persisting anything', async (gscSiteUrl) => {
    const result = await save({ga4PropertyId: '123', gscSiteUrl, serviceAccountJson: SA_JSON});

    const response = result.getResponse(SECTION);
    expect(response.errors?.['google_analytics.gscSiteUrl']).toEqual([
      'Enter a bare domain (example.com) for a Domain property, or a full URL including ' +
      'protocol (https://example.com/) for a URL-prefix property.',
    ]);
    expect(response.toasts).toEqual([
      {intent: 'danger', message: `"${gscSiteUrl}" is not a Search Console property.`},
    ]);
    expect(await stored()).toEqual({});
  });

  it('names the intended property when a page URL was pasted in by mistake', async () => {
    const result = await save({
      ga4PropertyId: '123',
      gscSiteUrl: 'https://example.com/#treatments',
      serviceAccountJson: SA_JSON,
    });

    expect(result.getResponse(SECTION).errors?.['google_analytics.gscSiteUrl']).toEqual([
      'A Search Console property has no query string or #fragment. Did you mean https://example.com/?',
    ]);
    expect(listSites).not.toHaveBeenCalled();
    expect(await stored()).toEqual({});
  });

  it('rejects a property the service account cannot read, and names the ones it can', async () => {
    listSites.mockResolvedValue(['sc-domain:example.com']);

    const result = await save({
      ga4PropertyId: '123',
      gscSiteUrl: 'https://example.com/',
      serviceAccountJson: SA_JSON,
    });

    const response = result.getResponse(SECTION);
    expect(response.errors?.['google_analytics.gscSiteUrl']).toEqual([
      'No access to https://example.com/. This service account can read: sc-domain:example.com.',
    ]);
    expect(response.toasts).toEqual([
      {intent: 'danger', message: 'The service account has no access to https://example.com/.'},
    ]);
    expect(await stored()).toEqual({});
  });

  it('says so plainly when the service account can read no property at all', async () => {
    listSites.mockResolvedValue([]);

    const result = await save({ga4PropertyId: '123', gscSiteUrl: 'example.com', serviceAccountJson: SA_JSON});

    expect(result.getResponse(SECTION).errors?.['google_analytics.gscSiteUrl']?.[0]).toContain(
      'cannot read any Search Console property yet',
    );
    expect(await stored()).toEqual({});
  });

  it('saves when the configured property is one the service account can read', async () => {
    listSites.mockResolvedValue(['https://other.com/', 'sc-domain:example.com']);

    const result = await save({ga4PropertyId: '123', gscSiteUrl: 'example.com', serviceAccountJson: SA_JSON});

    expect(result.getResponse(SECTION).errors).toEqual({});
    expect(await stored()).toMatchObject({gscSiteUrl: 'example.com'});
  });

  it('does not reject over a difference in case alone', async () => {
    listSites.mockResolvedValue(['SC-Domain:Example.COM']);

    const result = await save({ga4PropertyId: '123', gscSiteUrl: 'example.com', serviceAccountJson: SA_JSON});

    expect(result.getResponse(SECTION).errors).toEqual({});
    expect(await stored()).toMatchObject({gscSiteUrl: 'example.com'});
  });

  it('saves anyway when Search Console cannot be reached to check', async () => {
    listSites.mockRejectedValue(new GoogleApiTimeoutError('gsc'));

    const result = await save({ga4PropertyId: '123', gscSiteUrl: 'example.com', serviceAccountJson: SA_JSON});

    expect(result.getResponse(SECTION).toasts).toEqual([
      {intent: 'success', message: 'Google Analytics settings saved.'},
    ]);
    expect(await stored()).toMatchObject({gscSiteUrl: 'example.com'});
    expect(logger.warn).toHaveBeenCalledWith(
      'Could not list Search Console properties, saving without that check.',
      expect.any(GoogleApiTimeoutError),
    );
  });

  it('skips the access check when there is no service account to check with', async () => {
    const result = await save({ga4PropertyId: '123', gscSiteUrl: 'example.com', serviceAccountJson: ''});

    expect(listSites).not.toHaveBeenCalled();
    expect(result.getResponse(SECTION).errors).toEqual({});
  });

  it('skips the access check when no property is configured', async () => {
    await save({ga4PropertyId: '123', gscSiteUrl: '', serviceAccountJson: SA_JSON});

    expect(listSites).not.toHaveBeenCalled();
  });

  it('rejects unparseable service account JSON without persisting anything', async () => {
    const result = await save({
      ga4PropertyId: '123',
      gscSiteUrl: 'example.com',
      serviceAccountJson: 'not json',
    });

    const response = result.getResponse(SECTION);
    expect(response.errors?.['google_analytics.serviceAccountJson']).toEqual([
      'Invalid JSON - paste the full contents of the key file.',
    ]);
    expect(response.toasts).toEqual([
      {intent: 'danger', message: 'Service Account JSON is not valid JSON.'},
    ]);
    expect(await stored()).toEqual({});
  });

  it.each([
    ['an unknown action', SECTION, 'somethingElse'],
    ['an unknown section', 'other_section', ACTION],
  ])('ignores %s and warns', async (_label, section, action) => {
    const result = await lifecycle.onSettingsForm(section, action, {});

    const response = result.getResponse(section);
    expect(response.errors).toEqual({});
    expect(response.toasts).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      'Unsupported section-action combination:', section, action,
    );
    expect(await stored()).toEqual({});
  });
});

describe('OAuth hooks', () => {
  it('reports that authorization requests are unsupported', async () => {
    const result = await lifecycle.onAuthorizationRequest(SECTION, {});

    expect(result.getResponse(SECTION).toasts).toEqual([
      {intent: 'danger', message: 'OAuth is not supported.'},
    ]);
  });

  it('reports that authorization grants are unsupported', async () => {
    const request = new AppRequest('GET', '/oauth/callback', {}, [], null);

    const result = await lifecycle.onAuthorizationGrant(request);

    // AuthorizationGrantResult scopes to the section given to its constructor, so getResponse
    // takes no argument here.
    expect(result.getResponse().toasts).toEqual([
      {intent: 'danger', message: 'OAuth is not supported.'},
    ]);
  });
});

describe('install and upgrade hooks', () => {
  it('succeeds on install', async () => {
    await expect(lifecycle.onInstall()).resolves.toEqual({success: true});
  });

  it('succeeds on upgrade', async () => {
    await expect(lifecycle.onUpgrade('0.0.1')).resolves.toEqual({success: true});
  });

  it('succeeds on finalize upgrade', async () => {
    await expect(lifecycle.onFinalizeUpgrade('0.0.1')).resolves.toEqual({success: true});
  });

  it('succeeds after upgrade', async () => {
    await expect(lifecycle.onAfterUpgrade()).resolves.toEqual({success: true});
  });

  it('permits uninstall', async () => {
    await expect(lifecycle.canUninstall()).resolves.toEqual({uninstallable: true});
  });

  it('succeeds on uninstall', async () => {
    await expect(lifecycle.onUninstall()).resolves.toEqual({success: true});
  });
});
