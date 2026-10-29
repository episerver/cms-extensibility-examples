import {
  AuthorizationGrantResult,
  CanUninstallResult,
  Lifecycle as AppLifecycle,
  LifecycleResult,
  LifecycleSettingsResult,
  logger,
  Request as AppRequest,
  storage,
  SubmittedFormData,
} from '@zaiusinc/app-sdk';

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export class Lifecycle extends AppLifecycle {
  public async onInstall(): Promise<LifecycleResult> {
    return {success: true};
  }

  public async onUpgrade(_fromVersion: string): Promise<LifecycleResult> {
    return {success: true};
  }

  public async onFinalizeUpgrade(_fromVersion: string): Promise<LifecycleResult> {
    return {success: true};
  }

  public async onAfterUpgrade(): Promise<LifecycleResult> {
    return {success: true};
  }

  public async canUninstall(): Promise<CanUninstallResult> {
    return {uninstallable: true};
  }

  public async onUninstall(): Promise<LifecycleResult> {
    return {success: true};
  }

  public async onSettingsForm(
    section: string,
    action: string,
    formData: SubmittedFormData,
  ): Promise<LifecycleSettingsResult> {
    const result = new LifecycleSettingsResult();

    if (section === 'vercel' && action === 'save') {
      const stored = await storage.settings.get<{apiToken?: string}>('vercel');
      // A blank field keeps the token that is already stored.
      const apiToken = text(formData.apiToken) || stored.apiToken || '';
      const projectId = text(formData.projectId);
      const teamId = text(formData.teamId);

      if (!apiToken) {
        result.addError('apiToken', 'Enter a Vercel API token.');
      }
      if (!projectId) {
        result.addError('projectId', 'Enter the Vercel project ID.');
      }
      if (!apiToken || !projectId) {
        return result.addToast('danger', 'An API token and a project ID are required.');
      }

      await storage.settings.put('vercel', {apiToken, projectId, teamId});
      return result.addToast('success', 'Vercel settings saved.');
    }

    logger.warn('Unsupported section-action combination:', section, action);
    return result;
  }

  public async onAuthorizationRequest(
    _section: string,
    _formData: SubmittedFormData,
  ): Promise<LifecycleSettingsResult> {
    return new LifecycleSettingsResult().addToast('danger', 'OAuth is not supported.');
  }

  public async onAuthorizationGrant(_request: AppRequest): Promise<AuthorizationGrantResult> {
    return new AuthorizationGrantResult('').addToast('danger', 'OAuth is not supported.');
  }
}
