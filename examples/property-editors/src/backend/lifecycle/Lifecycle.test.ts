import {
  logger,
  resetLocalSettingsStore,
  storage,
  SubmittedFormData,
  Request as AppRequest,
} from '@zaiusinc/app-sdk';
import {beforeEach, describe, expect, it, vi} from 'vitest';

import {Lifecycle} from './Lifecycle';

const SECTION = 'google';
const ACTION = 'save';

let lifecycle: Lifecycle;

// Outside the OCP runtime `storage.settings` is an in-memory store, so the real one is used and reset.
beforeEach(() => {
  resetLocalSettingsStore();
  lifecycle = new Lifecycle();
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
});

function save(formData: SubmittedFormData) {
  return lifecycle.onSettingsForm(SECTION, ACTION, formData);
}

function stored() {
  return storage.settings.get<Record<string, string>>(SECTION);
}

describe('onSettingsForm', () => {
  it('stores the API key the function reads and reports success', async () => {
    const result = await save({apiKey: 'key-1'});

    const response = result.getResponse(SECTION);
    expect(response.errors).toEqual({});
    expect(response.toasts).toEqual([{intent: 'success', message: 'Google Maps settings saved.'}]);
    expect(await stored()).toEqual({apiKey: 'key-1'});
  });

  it('trims whitespace around the key', async () => {
    await save({apiKey: '  key-1\n'});

    expect(await stored()).toEqual({apiKey: 'key-1'});
  });

  it('keeps the stored key when the field is left blank', async () => {
    await storage.settings.put(SECTION, {apiKey: 'key-1'});

    const result = await save({apiKey: ''});

    expect(result.getResponse(SECTION).errors).toEqual({});
    expect(await stored()).toEqual({apiKey: 'key-1'});
  });

  it('requires a key when none is stored and stores nothing', async () => {
    const result = await save({apiKey: '   '});

    const response = result.getResponse(SECTION);
    expect(response.errors?.['google.apiKey']).toEqual(['Enter a Google Maps API key.']);
    expect(response.toasts).toEqual([{intent: 'danger', message: 'A Google Maps API key is required.'}]);
    expect(await stored()).toEqual({});
  });

  it('ignores a section or action it does not handle', async () => {
    const result = await lifecycle.onSettingsForm('other', 'save', {apiKey: 'key-1'});

    expect(result.getResponse('other').errors).toEqual({});
    expect(await stored()).toEqual({});
    expect(logger.warn).toHaveBeenCalledOnce();
  });
});

describe('other lifecycle hooks', () => {
  it('succeed without doing anything', async () => {
    await expect(lifecycle.onInstall()).resolves.toEqual({success: true});
    await expect(lifecycle.onUpgrade('0.0.1')).resolves.toEqual({success: true});
    await expect(lifecycle.onFinalizeUpgrade('0.0.1')).resolves.toEqual({success: true});
    await expect(lifecycle.onAfterUpgrade()).resolves.toEqual({success: true});
    await expect(lifecycle.onUninstall()).resolves.toEqual({success: true});
    await expect(lifecycle.canUninstall()).resolves.toEqual({uninstallable: true});
  });

  it('reports that OAuth is not supported', async () => {
    const request = await lifecycle.onAuthorizationRequest(SECTION, {});
    const grant = await lifecycle.onAuthorizationGrant(new AppRequest('GET', '/oauth/callback', {}, [], null));

    expect(request.getResponse(SECTION).toasts).toEqual([{intent: 'danger', message: 'OAuth is not supported.'}]);
    // A grant result is scoped to the section given to its constructor, so it takes no argument.
    expect(grant.getResponse().toasts).toEqual([{intent: 'danger', message: 'OAuth is not supported.'}]);
  });
});
