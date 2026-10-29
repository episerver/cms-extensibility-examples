import {
  AuthorizationGrantResult,
  CanUninstallResult,
  Lifecycle as AppLifecycle,
  LifecycleResult,
  LifecycleSettingsResult,
  logger,
  storage,
  SubmittedFormData,
  Request as AppRequest,
} from '@zaiusinc/app-sdk';
import {listGscSites, resolveGscProperty, suggestGscProperty} from '../lib/google';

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

    if (section === 'google_analytics' && action === 'saveGoogleCredentials') {
      const ga4PropertyId = typeof formData.ga4PropertyId === 'string' ? formData.ga4PropertyId.trim() : '';
      const gscSiteUrl = typeof formData.gscSiteUrl === 'string' ? formData.gscSiteUrl.trim() : '';
      const submittedJson = typeof formData.serviceAccountJson === 'string' ? formData.serviceAccountJson.trim() : '';
      const stored = await storage.settings.get<{serviceAccountJson?: string}>('google_analytics');
      // A blank secret field keeps the key that is already stored.
      const serviceAccountJson = submittedJson || stored.serviceAccountJson || '';

      const gscProperty = gscSiteUrl ? resolveGscProperty(gscSiteUrl) : undefined;
      if (gscSiteUrl && !gscProperty) {
        const suggestion = suggestGscProperty(gscSiteUrl);
        return result
          .addError(
            'gscSiteUrl',
            suggestion
              ? `A Search Console property has no query string or #fragment. Did you mean ${suggestion}?`
              : 'Enter a bare domain (example.com) for a Domain property, or a full URL including '
                + 'protocol (https://example.com/) for a URL-prefix property.',
          )
          .addToast('danger', `"${gscSiteUrl}" is not a Search Console property.`);
      }

      if (submittedJson) {
        try {
          JSON.parse(submittedJson);
        } catch {
          return result
            .addError('serviceAccountJson', 'Invalid JSON - paste the full contents of the key file.')
            .addToast('danger', 'Service Account JSON is not valid JSON.');
        }
      }

      // A site registered as both a Domain and a URL-prefix property has separate permissions on
      // each, so a well-formed value can still be one this account cannot read.
      if (gscProperty && serviceAccountJson) {
        const accessible = await this.accessibleGscSites(serviceAccountJson);
        // Compared case-insensitively: a canonicalisation difference must not block a valid save.
        const target = gscProperty.siteUrl.toLowerCase();
        if (accessible && !accessible.some((site) => site.toLowerCase() === target)) {
          const available = accessible.length
            ? `This service account can read: ${accessible.join(', ')}.`
            : 'This service account cannot read any Search Console property yet - add it under Settings → Users and permissions.';
          return result
            .addError('gscSiteUrl', `No access to ${gscProperty.siteUrl}. ${available}`)
            .addToast('danger', `The service account has no access to ${gscProperty.siteUrl}.`);
        }
      }

      // `put` replaces the whole object, so any key an older version wrote is dropped here.
      await storage.settings.put('google_analytics', {
        ga4PropertyId,
        gscSiteUrl,
        serviceAccountJson,
      });
      return result.addToast('success', 'Google Analytics settings saved.');
    }

    logger.warn('Unsupported section-action combination:', section, action);
    return result;
  }

  /** Undefined means "could not check, do not block" - an outage must not make settings unsavable. */
  private async accessibleGscSites(serviceAccountJson: string): Promise<string[] | undefined> {
    try {
      return await listGscSites(serviceAccountJson);
    } catch (err) {
      logger.warn('Could not list Search Console properties, saving without that check.', err);
      return undefined;
    }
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
