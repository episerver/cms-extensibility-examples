import {type ExtensionContext} from '@optimizely/cms-extensibility-sdk';
import {useCallback, useRef, useState} from 'react';
import {VERCEL_REDIRECTS_FUNCTION_ID} from '@shared/constants';

export interface VercelRedirect {
  source: string;
  destination: string;
  statusCode?: number;
  permanent?: boolean;
  caseSensitive?: boolean;
  preserveQueryParams?: boolean;
}

export interface VercelVersion {
  id: string;
  isStaging?: boolean;
  isLive?: boolean;
  alias?: string | null;
  redirectCount?: number;
}

export interface RedirectsPage {
  redirects: VercelRedirect[];
  pagination?: {page: number; per_page: number; numPages: number};
  version?: VercelVersion | null;
}

interface ActionState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

interface CacheEntry {
  data: RedirectsPage;
  page: number;
  perPage: number;
  expiresAt: number;
}

const CACHE_TTL_MS = 60_000;

function initialState<T>(): ActionState<T> {
  return {data: null, loading: false, error: null};
}

async function invoke<T>(
  context: ExtensionContext,
  action: string,
  params?: Record<string, unknown>,
): Promise<{ok: true; result: T} | {ok: false; error: string; message?: string}> {
  const res = await context.extension.invokeFunction(VERCEL_REDIRECTS_FUNCTION_ID, {action, ...params});
  return res.data as {ok: true; result: T} | {ok: false; error: string; message?: string};
}

export function useVercelRedirects(context: ExtensionContext) {
  const [listState, setListState] = useState<ActionState<RedirectsPage>>(initialState());
  const cache = useRef<CacheEntry | null>(null);

  const invalidateCache = () => { cache.current = null; };

  const listRedirects = useCallback(async (page = 1, perPage = 50) => {
    const hit = cache.current;
    if (hit && hit.page === page && hit.perPage === perPage && hit.expiresAt > Date.now()) {
      setListState({data: hit.data, loading: false, error: null});
      return {ok: true as const, result: hit.data};
    }

    setListState((prev) => ({...prev, loading: true, error: null}));
    try {
      const res = await invoke<RedirectsPage>(context, 'listRedirects', {page, perPage});
      if (res.ok) {
        cache.current = {data: res.result, page, perPage, expiresAt: Date.now() + CACHE_TTL_MS};
        setListState({data: res.result, loading: false, error: null});
      } else {
        setListState({data: null, loading: false, error: res.message ?? res.error});
      }
      return res;
    } catch {
      const error = 'Could not load redirects.';
      setListState({data: null, loading: false, error});
      return {ok: false as const, error, message: error};
    }
  }, [context]);

  const createRedirect = useCallback(async (redirect: VercelRedirect) => {
    const res = await invoke<{version: VercelVersion}>(context, 'createRedirect', {redirect});
    if (res.ok) invalidateCache();
    return res;
  }, [context]);

  const editRedirect = useCallback(async (redirect: VercelRedirect) => {
    const res = await invoke<{version: VercelVersion}>(context, 'editRedirect', {redirect});
    if (res.ok) invalidateCache();
    return res;
  }, [context]);

  const deleteRedirect = useCallback(async (source: string) => {
    const res = await invoke<{version: VercelVersion}>(context, 'deleteRedirect', {source});
    if (res.ok) invalidateCache();
    return res;
  }, [context]);

  const publishStaged = useCallback(async (versionId: string) => {
    return invoke<{version: VercelVersion}>(context, 'publishStaged', {versionId});
  }, [context]);

  return {
    listState,
    listRedirects,
    createRedirect,
    editRedirect,
    deleteRedirect,
    publishStaged,
  };
}
