import {
  logger,
  resetLocalSettingsStore,
  storage,
  SubmittedFormData,
  Request as AppRequest,
} from '@zaiusinc/app-sdk';
import {beforeEach, describe, expect, it, vi} from 'vitest';

import {Lifecycle} from './Lifecycle';

const SECTION = 'vercel';
const ACTION = 'save';

let lifecycle: Lifecycle;

// Outside the OCP runtime `storage.settings` is an in-memory store, so the real one is used and reset.
beforeEach(() => {
  vi.clearAllMocks();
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
  it('stores the three settings the function reads and reports success', async () => {
    const result = await save({apiToken: 'token-1', projectId: 'prj-1', teamId: 'team-1'});

    const response = result.getResponse(SECTION);
    expect(response.errors).toEqual({});
    expect(response.toasts).toEqual([{intent: 'success', message: 'Vercel settings saved.'}]);
    expect(await stored()).toEqual({apiToken: 'token-1', projectId: 'prj-1', teamId: 'team-1'});
  });

  it('treats the team ID as optional', async () => {
    await save({apiToken: 'token-1', projectId: 'prj-1'});

    expect(await stored()).toEqual({apiToken: 'token-1', projectId: 'prj-1', teamId: ''});
  });

  it('trims whitespace around every value', async () => {
    await save({apiToken: ' token-1 ', projectId: ' prj-1\n', teamId: ' team-1 '});

    expect(await stored()).toEqual({apiToken: 'token-1', projectId: 'prj-1', teamId: 'team-1'});
  });

  it('keeps the stored token when the token field is left blank', async () => {
    await storage.settings.put(SECTION, {apiToken: 'token-1', projectId: 'prj-1', teamId: ''});

    const result = await save({apiToken: '', projectId: 'prj-2', teamId: 'team-2'});

    expect(result.getResponse(SECTION).errors).toEqual({});
    expect(await stored()).toEqual({apiToken: 'token-1', projectId: 'prj-2', teamId: 'team-2'});
  });

  it('requires a token and a project ID and stores nothing', async () => {
    const result = await save({apiToken: '', projectId: ' '});

    const response = result.getResponse(SECTION);
    expect(response.errors?.['vercel.apiToken']).toEqual(['Enter a Vercel API token.']);
    expect(response.errors?.['vercel.projectId']).toEqual(['Enter the Vercel project ID.']);
    expect(response.toasts).toEqual([{intent: 'danger', message: 'An API token and a project ID are required.'}]);
    expect(await stored()).toEqual({});
  });

  it('reports only the missing project ID when a token is already stored', async () => {
    await storage.settings.put(SECTION, {apiToken: 'token-1', projectId: 'prj-1', teamId: ''});

    const result = await save({apiToken: '', projectId: ''});

    const errors = result.getResponse(SECTION).errors ?? {};
    expect(Object.keys(errors)).toEqual(['vercel.projectId']);
    expect(await stored()).toEqual({apiToken: 'token-1', projectId: 'prj-1', teamId: ''});
  });

  it('replaces the stored object rather than merging into it', async () => {
    await storage.settings.put(SECTION, {apiToken: 'token-1', projectId: 'prj-1', staleKey: 'left over'});

    await save({apiToken: 'token-1', projectId: 'prj-1'});

    expect(await stored()).not.toHaveProperty('staleKey');
  });

  it('ignores a section or action it does not handle', async () => {
    const result = await lifecycle.onSettingsForm('other', 'save', {apiToken: 'token-1', projectId: 'prj-1'});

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
