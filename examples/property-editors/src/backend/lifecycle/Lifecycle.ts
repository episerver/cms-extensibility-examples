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

    if (section === 'google' && action === 'save') {
      const submitted = typeof formData.apiKey === 'string' ? formData.apiKey.trim() : '';
      const stored = await storage.settings.get<{apiKey?: string}>('google');
      // A blank field keeps the key that is already stored.
      const apiKey = submitted || stored.apiKey || '';

      if (!apiKey) {
        return result
          .addError('apiKey', 'Enter a Google Maps API key.')
          .addToast('danger', 'A Google Maps API key is required.');
      }

      await storage.settings.put('google', {apiKey});
      return result.addToast('success', 'Google Maps settings saved.');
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
