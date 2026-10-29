import * as App from '@zaiusinc/app-sdk';
import {vercelFetch} from '../lib/vercelApi';

interface RequestBody {
  action?: unknown;
  redirect?: unknown;
  source?: unknown;
  versionId?: unknown;
  page?: unknown;
  perPage?: unknown;
}

interface VercelRedirect {
  source: string;
  destination: string;
  statusCode?: number;
  permanent?: boolean;
  caseSensitive?: boolean;
  preserveQueryParams?: boolean;
}

function toApiRedirect(redirect: VercelRedirect): VercelRedirect {
  return {
    source: redirect.source,
    destination: redirect.destination,
    statusCode: redirect.statusCode,
    permanent: redirect.permanent,
    caseSensitive: redirect.caseSensitive,
    preserveQueryParams: redirect.preserveQueryParams,
  };
}

function ok<T>(result: T) {
  return {ok: true, result};
}

function fail(error: string, message?: string) {
  return message ? {ok: false, error, message} : {ok: false, error};
}

function normaliseError(err: unknown): {status: number; body: ReturnType<typeof fail>} {
  if (err && typeof err === 'object') {
    const e = err as Record<string, unknown>;
    const status = typeof e['statusCode'] === 'number' ? e['statusCode'] : 500;
    if (status === 401) {
      return {status: 401, body: fail('invalid_token', 'Vercel API token is invalid or expired. Generate a new token in your Vercel account settings.')};
    }
    if (status === 403) {
      return {status: 403, body: fail('access_denied', 'Access denied. Bulk Redirects requires a Vercel Pro or Enterprise plan, or the token lacks the required permissions.')};
    }
    const message = typeof e['message'] === 'string' ? e['message'] : String(err);
    return {status, body: fail('vercel_api_error', message)};
  }
  return {status: 500, body: fail('vercel_api_error', String(err))};
}

export class VercelRedirects extends App.Function {
  public async perform(): Promise<App.Response> {
    try {
      const body = (this.request.bodyJSON ?? {}) as RequestBody;
      const action = typeof body.action === 'string' ? body.action : '';

      const settings = await App.storage.settings.get('vercel');

      const token = settings['apiToken'] as string | undefined;
      const projectId = settings['projectId'] as string | undefined;
      const teamId = (settings['teamId'] as string | undefined) ?? '';

      if (!token) {
        return new App.Response(503, fail('missing_config', 'Vercel API Token is not configured. Set it in the app settings (vercel.apiToken).'));
      }
      if (!projectId) {
        return new App.Response(503, fail('missing_config', 'Vercel Project ID is not configured. Set it in the app settings (vercel.projectId).'));
      }

      const scope ={projectId, teamId: teamId || undefined};

      switch (action) {
        case 'listRedirects': {
          const page = typeof body.page === 'number' ? body.page : 1;
          const perPage = typeof body.perPage === 'number' ? body.perPage : 50;
          const res = await vercelFetch(token, 'GET', '/v1/bulk-redirects', {query: {...scope, page, perPage}});
          return new App.Response(200, ok(res));
        }

        case 'createRedirect': {
          const redirect = body.redirect as Partial<VercelRedirect> | undefined;
          if (!redirect?.source || !redirect?.destination) {
            return new App.Response(400, fail('missing_fields', 'source and destination are required.'));
          }
          const res = await vercelFetch(token, 'PUT', '/v1/bulk-redirects', {
            query: {teamId: scope.teamId},
            body: {...scope, redirects: [toApiRedirect(redirect as VercelRedirect)]},
          });
          return new App.Response(200, ok(res));
        }

        case 'editRedirect': {
          const redirect = body.redirect as Partial<VercelRedirect> | undefined;
          if (!redirect?.source) {
            return new App.Response(400, fail('missing_fields', 'source is required.'));
          }
          const res = await vercelFetch(token, 'PATCH', '/v1/bulk-redirects', {
            query: scope,
            body: {redirect: toApiRedirect(redirect as VercelRedirect)},
          });
          return new App.Response(200, ok(res));
        }

        case 'deleteRedirect': {
          const source = typeof body.source === 'string' ? body.source : null;
          if (!source) {
            return new App.Response(400, fail('missing_fields', 'source is required.'));
          }
          const res = await vercelFetch(token, 'DELETE', '/v1/bulk-redirects', {
            query: scope,
            body: {redirects: [source]},
          });
          return new App.Response(200, ok(res));
        }

        case 'publishStaged': {
          const versionId = typeof body.versionId === 'string' ? body.versionId : null;
          if (!versionId) {
            return new App.Response(400, fail('missing_fields', 'versionId is required.'));
          }
          const res = await vercelFetch(token, 'POST', '/v1/bulk-redirects/versions', {
            query: scope,
            body: {id: versionId, action: 'promote'},
          });
          return new App.Response(200, ok(res));
        }

        default:
          return new App.Response(400, fail('unknown_action', `Unknown action: "${action}"`));
      }
    } catch (err) {
      App.logger.error('VercelRedirects failed:', err);
      const {status, body: errBody} = normaliseError(err);
      return new App.Response(status, errBody);
    }
  }
}
