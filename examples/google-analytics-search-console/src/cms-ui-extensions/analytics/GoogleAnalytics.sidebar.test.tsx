// @vitest-environment jsdom
import {cleanup, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {register, type ContentState, type ExtensionContext} from '@optimizely/cms-extensibility-sdk';
import {act, type ReactElement} from 'react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

vi.mock('@optimizely/cms-extensibility-sdk', () => ({register: vi.fn()}));

import {
  formatDuration,
  formatNumber,
  formatPercent,
  pagePathOf,
  requestKey,
  sectionErrorMessage,
} from './GoogleAnalytics.sidebar';

const renderExtension = vi.mocked(register).mock.calls[0]![0] as (
  context: ExtensionContext,
) => ReactElement;

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {promise, resolve, reject};
}

const GA4_DATA = {sessions: 1500, users: 900, pageviews: 2000, avgEngagementTime: 90, bounceRate: 0.42};
const GSC_TOTALS = {clicks: 42, impressions: 1200, ctr: 0.035, position: 7.25};

function query(name: string, clicks = 5) {
  return {query: name, clicks, impressions: 100, ctr: 0.05, position: 3.5};
}

function payload(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      ok: true,
      result: {
        ga4: {ok: true, data: GA4_DATA},
        gsc: {ok: true, data: {totals: GSC_TOTALS, queries: [query('widgets'), query('cheap widgets', 2)]}},
        resolvedPagePath: '/about',
        ...overrides,
      },
    },
    statusCode: 200,
  };
}

function contentState(publicUrl: string | undefined): ContentState {
  return {key: 'about', version: '1', locale: 'en', publicUrl} as ContentState;
}

interface Harness {
  context: ExtensionContext;
  emit: (state: ContentState | null) => void;
  contentGet: Deferred<ContentState | null>;
  invokeFunction: ReturnType<typeof vi.fn>;
  unsubscribe: ReturnType<typeof vi.fn>;
}

function harness(options: {emitOnSubscribe?: ContentState | null} = {}): Harness {
  const contentGet = deferred<ContentState | null>();
  const unsubscribe = vi.fn();
  const invokeFunction = vi.fn(async () => payload());
  let listener: ((state: ContentState | null) => void) | undefined;

  const result: Harness = {
    contentGet,
    unsubscribe,
    invokeFunction,
    emit: (state) => listener?.(state),
    context: {
      content: {
        subscribe: vi.fn((cb: (state: ContentState | null) => void) => {
          listener = cb;
          if ('emitOnSubscribe' in options) cb(options.emitOnSubscribe ?? null);
          return unsubscribe;
        }),
        get: vi.fn(() => contentGet.promise),
      },
      extension: {
        setReady: vi.fn(async () => undefined),
        invokeFunction,
      },
    } as unknown as ExtensionContext,
  };
  return result;
}

async function mountWith(h: Harness, publicUrl: string | undefined) {
  render(renderExtension(h.context));
  await act(async () => {
    h.contentGet.resolve(contentState(publicUrl));
  });
  return h;
}

beforeEach(() => {
  vi.useRealTimers();
});

afterEach(() => {
  cleanup();
});

describe('formatting helpers', () => {
  it.each([
    [1_500_000, '1.5M'],
    [2_000_000, '2.0M'],
    [1500, '1.5k'],
    [999, '999'],
    [0, '0'],
  ])('formatNumber(%s) is %s', (input, expected) => {
    expect(formatNumber(input)).toBe(expected);
  });

  it.each([
    [90, '1m 30s'],
    [3600, '60m 00s'],
    [45, '45s'],
    [0, '0s'],
  ])('formatDuration(%s) is %s', (input, expected) => {
    expect(formatDuration(input)).toBe(expected);
  });

  it('formats a ratio as a percentage', () => {
    expect(formatPercent(0.4237)).toBe('42.4%');
  });

  it('extracts the path from a page URL', () => {
    expect(pagePathOf('https://example.com/a/b')).toBe('/a/b');
    expect(pagePathOf('/relative')).toBe('/relative');
  });

  it('falls back to the raw value when the URL cannot be parsed', () => {
    expect(pagePathOf('http://[')).toBe('http://[');
  });

  it('keys an outcome by range and URL together', () => {
    expect(requestKey('/a', 30)).toBe('30|/a');
    expect(requestKey('/a', 7)).not.toBe(requestKey('/a', 30));
  });
});

describe('sectionErrorMessage', () => {
  it('calls out a permissions problem on 403, the likeliest misconfiguration', () => {
    expect(sectionErrorMessage('upstream_403', 'Search Console')).toBe(
      'No access to this Search Console property. Check that the service account has been added '
      + 'to the exact property configured in app settings.',
    );
  });

  it('names the status for any other upstream failure', () => {
    expect(sectionErrorMessage('upstream_500', 'Google Analytics')).toBe(
      'Google Analytics rejected the request (HTTP 500).',
    );
  });

  it('distinguishes a timeout', () => {
    expect(sectionErrorMessage('timeout', 'Search Console')).toBe('Search Console did not respond in time.');
  });

  it('falls back to a generic message for anything unrecognised', () => {
    expect(sectionErrorMessage('internal_error', 'Google Analytics')).toBe(
      'Failed to load Google Analytics data.',
    );
  });
});

describe('page state', () => {
  it('shows a spinner until the first content state arrives', () => {
    const h = harness();

    render(renderExtension(h.context));

    expect(h.context.content.subscribe).toHaveBeenCalled();
    expect(h.context.extension.setReady).toHaveBeenCalled();
    expect(screen.queryByText('DATE RANGE')).not.toBeInTheDocument();
    expect(h.invokeFunction).not.toHaveBeenCalled();
  });

  it.each([
    ['no public URL', undefined],
    ['a blank public URL', '   '],
  ])('reports the page as unpublished when it has %s', async (_label, publicUrl) => {
    const h = harness();

    await mountWith(h, publicUrl);

    expect(screen.getByText('No analytics available - this page has not been published.')).toBeInTheDocument();
    expect(h.invokeFunction).not.toHaveBeenCalled();
  });

  it('reports no page selected when the content state is null', async () => {
    const h = harness();
    render(renderExtension(h.context));

    await act(async () => {
      h.contentGet.resolve(null);
    });

    expect(screen.getByText('No page selected.')).toBeInTheDocument();
  });

  it('reports no page selected when the content lookup fails', async () => {
    const h = harness();
    render(renderExtension(h.context));

    await act(async () => {
      h.contentGet.reject(new Error('no content'));
    });

    expect(screen.getByText('No page selected.')).toBeInTheDocument();
  });

  it('ignores the seeded lookup once subscribe has already delivered a state', async () => {
    const h = harness({emitOnSubscribe: contentState('/from-subscribe')});
    render(renderExtension(h.context));

    await act(async () => {
      h.contentGet.resolve(contentState('/from-get'));
    });

    expect(screen.getByText('/from-subscribe')).toBeInTheDocument();
    expect(screen.queryByText('/from-get')).not.toBeInTheDocument();
  });

  it('re-fetches when the CMS pushes a different page', async () => {
    const h = harness();
    await mountWith(h, '/about');
    await waitFor(() => expect(screen.getByText('Page analytics')).toBeInTheDocument());

    await act(async () => {
      h.emit(contentState('/contact'));
    });

    await waitFor(() => expect(screen.getByText('/contact')).toBeInTheDocument());
    expect(h.invokeFunction).toHaveBeenLastCalledWith('ga_analytics', {
      action: 'fetchData',
      params: {url: '/contact', days: 30},
    });
  });

  it('unsubscribes on unmount and ignores a late content push', async () => {
    const h = harness();
    await mountWith(h, '/about');

    cleanup();

    expect(h.unsubscribe).toHaveBeenCalled();
    expect(() => h.emit(contentState('/late'))).not.toThrow();
  });
});

describe('data panel', () => {
  it('renders GA4 metrics and Search Console results', async () => {
    const h = harness();
    await mountWith(h, '/about');

    await waitFor(() => expect(screen.getByText('Page analytics')).toBeInTheDocument());
    expect(h.invokeFunction).toHaveBeenCalledWith('ga_analytics', {
      action: 'fetchData',
      params: {url: '/about', days: 30},
    });

    expect(screen.getByText('1.5k')).toBeInTheDocument();      // sessions
    expect(screen.getByText('900')).toBeInTheDocument();       // users
    expect(screen.getByText('2.0k')).toBeInTheDocument();      // pageviews
    expect(screen.getByText('42.0%')).toBeInTheDocument();     // bounce rate
    expect(screen.getByText('1m 30s')).toBeInTheDocument();    // avg engagement

    expect(screen.getByText('Search performance')).toBeInTheDocument();
    expect(screen.getByText('42')).toBeInTheDocument();        // clicks
    expect(screen.getByText('1.2k')).toBeInTheDocument();      // impressions
    expect(screen.getByText('7.3')).toBeInTheDocument();       // avg position, one decimal
    expect(screen.getByText('widgets')).toBeInTheDocument();
    expect(screen.getByText('SEARCH QUERIES')).toBeInTheDocument();
  });

  it('labels the list as a top ten once it hits the limit', async () => {
    const h = harness();
    const queries = Array.from({length: 10}, (_, i) => query(`q${i}`, 10 - i));
    h.invokeFunction.mockResolvedValue(
      payload({gsc: {ok: true, data: {totals: GSC_TOTALS, queries}}}),
    );
    await mountWith(h, '/about');

    await waitFor(() => expect(screen.getByText('TOP 10 SEARCH QUERIES')).toBeInTheDocument());
  });

  it('reports when Search Console has nothing for the page', async () => {
    const h = harness();
    h.invokeFunction.mockResolvedValue(payload({gsc: {ok: true, data: {totals: null, queries: []}}}));
    await mountWith(h, '/about');

    await waitFor(() =>
      expect(screen.getByText('No search data available for this page.')).toBeInTheDocument());
  });

  it('distinguishes an unconfigured property from a page with no search data', async () => {
    const h = harness();
    h.invokeFunction.mockResolvedValue(payload({gsc: {ok: false, error: 'not_configured'}}));
    await mountWith(h, '/about');

    await waitFor(() =>
      expect(screen.getByText(/No Search Console property configured/)).toBeInTheDocument());
    expect(screen.queryByText('No search data available for this page.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: 'Retry'})).not.toBeInTheDocument();
  });

  it('names the accepted shapes when the configured property is unusable', async () => {
    const h = harness();
    h.invokeFunction.mockResolvedValue(payload({gsc: {ok: false, error: 'invalid_property'}}));
    await mountWith(h, '/about');

    await waitFor(() =>
      expect(screen.getByText(/not a usable property/)).toBeInTheDocument());
    expect(screen.queryByRole('button', {name: 'Retry'})).not.toBeInTheDocument();
  });

  it('explains totals with no individual queries behind them', async () => {
    const h = harness();
    h.invokeFunction.mockResolvedValue(payload({gsc: {ok: true, data: {totals: GSC_TOTALS, queries: []}}}));
    await mountWith(h, '/about');

    await waitFor(() =>
      expect(screen.getByText('No individual search terms available for this page.')).toBeInTheDocument());
    expect(screen.getByText('42')).toBeInTheDocument();
  });

  it('renders the query table without totals when only queries came back', async () => {
    const h = harness();
    h.invokeFunction.mockResolvedValue(
      payload({gsc: {ok: true, data: {totals: null, queries: [query('widgets')]}}}),
    );
    await mountWith(h, '/about');

    await waitFor(() => expect(screen.getByText('widgets')).toBeInTheDocument());
    expect(screen.queryByText('Avg. position')).not.toBeInTheDocument();
  });

  it('collapses and expands each section independently', async () => {
    const user = userEvent.setup();
    const h = harness();
    await mountWith(h, '/about');
    await waitFor(() => expect(screen.getByText('Page analytics')).toBeInTheDocument());

    const ga4Toggle = screen.getByText('Page analytics').parentElement!;
    await user.click(within(ga4Toggle).getByRole('button'));

    expect(screen.queryByText('Sessions')).not.toBeInTheDocument();
    expect(screen.getByText('Avg. position')).toBeInTheDocument();

    await user.click(within(ga4Toggle).getByRole('button'));
    expect(screen.getByText('Sessions')).toBeInTheDocument();

    const gscToggle = screen.getByText('Search performance').parentElement!;
    await user.click(within(gscToggle).getByRole('button'));
    expect(screen.queryByText('Avg. position')).not.toBeInTheDocument();
    expect(screen.getByText('Sessions')).toBeInTheDocument();
  });
});

describe('date range', () => {
  it('defaults to 30 days and re-fetches on change', async () => {
    const user = userEvent.setup();
    const h = harness();
    await mountWith(h, '/about');
    await waitFor(() => expect(screen.getByText('Page analytics')).toBeInTheDocument());

    await user.click(screen.getByRole('button', {name: '7d'}));

    await waitFor(() => expect(h.invokeFunction).toHaveBeenLastCalledWith('ga_analytics', {
      action: 'fetchData',
      params: {url: '/about', days: 7},
    }));
    await waitFor(() => expect(screen.getByText('Page analytics')).toBeInTheDocument());

    await user.click(screen.getByRole('button', {name: '90d'}));
    await waitFor(() => expect(h.invokeFunction).toHaveBeenLastCalledWith('ga_analytics', {
      action: 'fetchData',
      params: {url: '/about', days: 90},
    }));
  });

  it('locks the range buttons while a request is open', async () => {
    const h = harness();
    const pending = deferred<ReturnType<typeof payload>>();
    h.invokeFunction.mockReturnValue(pending.promise);

    render(renderExtension(h.context));
    await act(async () => {
      h.contentGet.resolve(contentState('/about'));
    });

    expect(screen.getByRole('button', {name: '30d'})).toBeDisabled();

    await act(async () => {
      pending.resolve(payload());
    });
    expect(screen.getByRole('button', {name: '30d'})).toBeEnabled();
  });

  it('discards a response that arrives after the range already moved on', async () => {
    const first = deferred<ReturnType<typeof payload>>();
    const second = deferred<ReturnType<typeof payload>>();
    const h = harness();
    h.invokeFunction.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    render(renderExtension(h.context));
    await act(async () => {
      h.contentGet.resolve(contentState('/about'));
    });

    await act(async () => {
      first.resolve(payload());
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', {name: '7d'}));

    const third = deferred<ReturnType<typeof payload>>();
    h.invokeFunction.mockReturnValueOnce(third.promise);
    await act(async () => {
      h.emit(contentState('/other'));
    });

    await act(async () => {
      second.resolve(payload({resolvedPagePath: '/stale'}));
    });
    expect(screen.queryByText('Page analytics')).not.toBeInTheDocument();

    await act(async () => {
      third.resolve(payload());
    });
    await waitFor(() => expect(screen.getByText('Page analytics')).toBeInTheDocument());
  });

  it('discards a failure that arrives after a newer request replaced it', async () => {
    const first = deferred<ReturnType<typeof payload>>();
    const stale = deferred<ReturnType<typeof payload>>();
    const current = deferred<ReturnType<typeof payload>>();
    const h = harness();
    h.invokeFunction.mockReturnValueOnce(first.promise).mockReturnValueOnce(stale.promise);

    render(renderExtension(h.context));
    await act(async () => {
      h.contentGet.resolve(contentState('/about'));
    });
    await act(async () => {
      first.resolve(payload());
    });

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', {name: '7d'}));

    h.invokeFunction.mockReturnValueOnce(current.promise);
    await act(async () => {
      h.emit(contentState('/other'));
    });

    await act(async () => {
      stale.reject(new Error('stale failure'));
    });
    expect(screen.queryByText('stale failure')).not.toBeInTheDocument();

    await act(async () => {
      current.resolve(payload());
    });
    await waitFor(() => expect(screen.getByText('Page analytics')).toBeInTheDocument());
  });
});

describe('error handling', () => {
  it.each([
    ['the message when the backend supplies one', {ok: false, error: 'boom', message: 'Backend said no.'}, 'Backend said no.'],
    ['the error code when there is no message', {ok: false, error: 'missing_credentials'}, 'missing_credentials'],
    ['the status code when the envelope is bare', {ok: false}, 'Request failed (HTTP 503).'],
  ])('surfaces %s', async (_label, data, expected) => {
    const h = harness();
    h.invokeFunction.mockResolvedValue({data, statusCode: 503});
    await mountWith(h, '/about');

    await waitFor(() => expect(screen.getByText(expected)).toBeInTheDocument());
  });

  it('falls back to an empty envelope when the response carries no data', async () => {
    const h = harness();
    h.invokeFunction.mockResolvedValue({statusCode: 500});
    await mountWith(h, '/about');

    await waitFor(() => expect(screen.getByText('Request failed (HTTP 500).')).toBeInTheDocument());
  });

  it.each([
    ['an Error', new Error('network down'), 'network down'],
    ['a non-Error rejection', 'nope', 'Request failed.'],
  ])('surfaces %s thrown by invokeFunction', async (_label, reason, expected) => {
    const h = harness();
    h.invokeFunction.mockRejectedValue(reason);
    await mountWith(h, '/about');

    await waitFor(() => expect(screen.getByText(expected)).toBeInTheDocument());
  });

  it('retries the whole request from the top-level error state', async () => {
    const user = userEvent.setup();
    const h = harness();
    h.invokeFunction.mockRejectedValueOnce(new Error('network down'));
    await mountWith(h, '/about');
    await waitFor(() => expect(screen.getByText('network down')).toBeInTheDocument());

    await user.click(screen.getByRole('button', {name: 'Retry'}));

    await waitFor(() => expect(screen.getByText('Page analytics')).toBeInTheDocument());
    expect(h.invokeFunction).toHaveBeenCalledTimes(2);
  });

  it('shows a per-section error and retries from it, leaving the other section alone', async () => {
    const user = userEvent.setup();
    const h = harness();
    h.invokeFunction.mockResolvedValueOnce(payload({
      ga4: {ok: false, error: 'timeout'},
      gsc: {ok: true, data: {totals: GSC_TOTALS, queries: [query('widgets')]}},
    }));
    await mountWith(h, '/about');

    await waitFor(() =>
      expect(screen.getByText('Google Analytics did not respond in time.')).toBeInTheDocument());
    expect(screen.getByText('widgets')).toBeInTheDocument();

    await user.click(screen.getByRole('button', {name: 'Retry'}));

    await waitFor(() => expect(screen.getByText('Sessions')).toBeInTheDocument());
  });

  it('shows a Search Console error while GA4 still renders', async () => {
    const user = userEvent.setup();
    const h = harness();
    h.invokeFunction.mockResolvedValueOnce(payload({gsc: {ok: false, error: 'upstream_403'}}));
    await mountWith(h, '/about');

    await waitFor(() => expect(screen.getByText(/No access to this Search Console property/)).toBeInTheDocument());
    expect(screen.getByText('Sessions')).toBeInTheDocument();

    await user.click(screen.getByRole('button', {name: 'Retry'}));

    await waitFor(() => expect(screen.getByText('widgets')).toBeInTheDocument());
  });
});

describe('query-list tooltip', () => {
  async function openPanel() {
    const h = harness();
    await mountWith(h, '/about');
    await waitFor(() => expect(screen.getByText('SEARCH QUERIES')).toBeInTheDocument());
    return screen.getByRole('button', {name: 'More information'});
  }

  it('opens on hover and closes on leave', async () => {
    const user = userEvent.setup();
    const info = await openPanel();

    await user.hover(info);
    await waitFor(() => expect(screen.getAllByText(/Google hides search terms/).length).toBeGreaterThan(0));

    await user.unhover(info);
    await waitFor(() => expect(screen.queryByText(/Google hides search terms/)).not.toBeInTheDocument());
  });

  it('pins open on click so it survives a pointer leave', async () => {
    const user = userEvent.setup();
    const info = await openPanel();

    await user.click(info);
    await user.unhover(info);

    await waitFor(() => expect(screen.getAllByText(/Google hides search terms/).length).toBeGreaterThan(0));
  });

  it('dismisses on Escape', async () => {
    const user = userEvent.setup();
    const info = await openPanel();

    await user.click(info);
    await waitFor(() => expect(screen.getAllByText(/Google hides search terms/).length).toBeGreaterThan(0));

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByText(/Google hides search terms/)).not.toBeInTheDocument());
  });

  it('leaves the tooltip alone for any other key', async () => {
    const user = userEvent.setup();
    const info = await openPanel();

    await user.click(info);
    await user.keyboard('a');

    expect(screen.getAllByText(/Google hides search terms/).length).toBeGreaterThan(0);
  });

  it('dismisses on blur', async () => {
    const user = userEvent.setup();
    const info = await openPanel();

    await user.click(info);
    await waitFor(() => expect(screen.getAllByText(/Google hides search terms/).length).toBeGreaterThan(0));

    await user.tab();

    await waitFor(() => expect(screen.queryByText(/Google hides search terms/)).not.toBeInTheDocument());
  });
});
