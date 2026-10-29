import {
  AxiomProvider,
  Box,
  Button,
  Card,
  Grid,
  Group,
  Spinner,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
  Text,
  Tooltip,
} from '@optiaxiom/react';
import {register, type ContentState, type ExtensionContext} from '@optimizely/cms-extensibility-sdk';
import {GA_ANALYTICS_FUNCTION_ID} from '@shared/constants';
import {useCallback, useEffect, useRef, useState} from 'react';

interface GA4Metrics {
  sessions: number;
  users: number;
  pageviews: number;
  avgEngagementTime: number;
  bounceRate: number;
}

interface GscQuery {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

interface GscPageTotals {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

interface GscReport {
  totals: GscPageTotals | null;
  queries: GscQuery[];
}

type SectionResult<T> =
  | {ok: true; data: T}
  | {ok: false; error: string};

interface FetchResult {
  ga4: SectionResult<GA4Metrics>;
  gsc: SectionResult<GscReport>;
  resolvedPagePath: string;
}

type Envelope<T> =
  | {ok: true; result: T}
  | {ok: false; error: string; message?: string};

type Outcome =
  | {status: 'ok'; data: FetchResult}
  | {status: 'error'; message: string};

const DATE_OPTIONS = [
  {label: '7d', value: 7},
  {label: '30d', value: 30},
  {label: '90d', value: 90},
] as const;

/** Mirrors the backend limit; only used to label the list as truncated. */
const GSC_QUERY_LIMIT = 10;

/** Ties an outcome to its request so a stale response is never rendered. */
export function requestKey(url: string, days: number): string {
  return `${days}|${url}`;
}

/** Derived client-side so the header survives a range change, when no response is loaded. */
export function pagePathOf(url: string): string {
  try {
    return new URL(url, 'http://localhost').pathname;
  } catch {
    return url;
  }
}

export function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return m > 0 ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}

export function formatPercent(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

export function formatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

const UPSTREAM_PREFIX = 'upstream_';

/** 403 gets its own wording because the usual cause is a property the account was never granted. */
export function sectionErrorMessage(error: string, label: string): string {
  if (error === 'timeout') return `${label} did not respond in time.`;
  if (error === `${UPSTREAM_PREFIX}403`) {
    return `No access to this ${label} property. Check that the service account has been added to `
      + 'the exact property configured in app settings.';
  }
  if (error.startsWith(UPSTREAM_PREFIX)) {
    return `${label} rejected the request (HTTP ${error.slice(UPSTREAM_PREFIX.length)}).`;
  }
  return `Failed to load ${label} data.`;
}

function MetricCard({label, value}: {label: string; value: string}) {
  return (
    <Card p="12">
      <Box display="flex" flexDirection="column" gap="4">
        <Text color="fg.secondary" fontSize="xs">{label}</Text>
        <Text fontSize="lg" fontWeight="700">{value}</Text>
      </Box>
    </Card>
  );
}

function SectionHeader({
  title,
  open,
  onToggle,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <Group justifyContent="space-between" alignItems="center">
      <Text fontWeight="700">{title}</Text>
      <Button appearance="subtle" onClick={onToggle} size="sm">
        {open ? '▲' : '▼'}
      </Button>
    </Group>
  );
}

function GA4Section({result, onRetry}: {result: SectionResult<GA4Metrics>; onRetry: () => void}) {
  if (!result.ok) {
    return (
      <Group flexDirection="column" gap="8" alignItems="start">
        <Text color="fg.error" fontSize="sm">{sectionErrorMessage(result.error, 'Google Analytics')}</Text>
        <Button appearance="default" onClick={onRetry} size="sm">Retry</Button>
      </Group>
    );
  }

  const {sessions, users, pageviews, avgEngagementTime, bounceRate} = result.data;
  return (
    <Grid gap="8" gridTemplateColumns="2">
      <MetricCard label="Sessions" value={formatNumber(sessions)} />
      <MetricCard label="Users" value={formatNumber(users)} />
      <MetricCard label="Pageviews" value={formatNumber(pageviews)} />
      <MetricCard label="Bounce rate" value={formatPercent(bounceRate)} />
      <MetricCard label="Avg. engagement" value={formatDuration(avgEngagementTime)} />
    </Grid>
  );
}

/** Open state is tracked here because the tooltip alone reacts only to hover, not tap. */
function InfoTooltip({content}: {content: string}) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);

  const dismiss = () => {
    setHovered(false);
    setPinned(false);
  };

  return (
    <Tooltip content={content} open={hovered || pinned}>
      <Box asChild color="fg.secondary" cursor="pointer" fontSize="xs">
        <button
          aria-label="More information"
          onBlur={dismiss}
          onClick={() => setPinned((p) => !p)}
          onFocus={() => setHovered(true)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') dismiss();
          }}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          type="button"
        >
          ⓘ
        </button>
      </Box>
    </Tooltip>
  );
}

function GscSection({result, onRetry}: {result: SectionResult<GscReport>; onRetry: () => void}) {
  if (!result.ok) {
    if (result.error === 'not_configured') {
      return (
        <Text color="fg.secondary" fontSize="sm">
          No Search Console property configured. Add one in app settings to see search performance.
        </Text>
      );
    }

    if (result.error === 'invalid_property') {
      return (
        <Text color="fg.error" fontSize="sm">
          The Search Console property in app settings is not a usable property. Enter a full URL
          including protocol (https://example.com/) or a bare domain (example.com).
        </Text>
      );
    }

    return (
      <Group flexDirection="column" gap="8" alignItems="start">
        <Text color="fg.error" fontSize="sm">{sectionErrorMessage(result.error, 'Search Console')}</Text>
        <Button appearance="default" onClick={onRetry} size="sm">Retry</Button>
      </Group>
    );
  }

  const {totals, queries} = result.data;

  if (!totals && queries.length === 0) {
    return <Text color="fg.secondary" fontSize="sm">No search data available for this page.</Text>;
  }

  return (
    <Group flexDirection="column" gap="20">
      {totals && (
        <Grid gap="8" gridTemplateColumns="2">
          <MetricCard label="Clicks" value={formatNumber(totals.clicks)} />
          <MetricCard label="Impressions" value={formatNumber(totals.impressions)} />
          <MetricCard label="CTR" value={formatPercent(totals.ctr)} />
          <MetricCard label="Avg. position" value={totals.position.toFixed(1)} />
        </Grid>
      )}

      <Group flexDirection="column" gap="8">
        <Group alignItems="center" gap="6">
          {/* Only claim a cut-off when the list actually hit the limit. */}
          <Text color="fg.secondary" fontSize="xs">
            {queries.length === GSC_QUERY_LIMIT ? `TOP ${GSC_QUERY_LIMIT} SEARCH QUERIES` : 'SEARCH QUERIES'}
          </Text>
          <InfoTooltip content="Google hides search terms it considers rare, but still counts them in the totals above. That is why these rows can all show 0 clicks on a page that has plenty." />
        </Group>

        {queries.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHeaderCell><Text fontSize="xs">Query</Text></TableHeaderCell>
                <TableHeaderCell><Text fontSize="xs">Clicks</Text></TableHeaderCell>
                <TableHeaderCell><Text fontSize="xs">Impr</Text></TableHeaderCell>
                <TableHeaderCell><Text fontSize="xs">CTR</Text></TableHeaderCell>
                <TableHeaderCell><Text fontSize="xs">Pos</Text></TableHeaderCell>
              </TableRow>
            </TableHeader>
            <TableBody>
              {queries.map((row) => (
                <TableRow key={row.query}>
                  <TableCell><Text fontSize="xs">{row.query}</Text></TableCell>
                  <TableCell><Text fontSize="xs" whiteSpace="nowrap">{formatNumber(row.clicks)}</Text></TableCell>
                  <TableCell><Text fontSize="xs" whiteSpace="nowrap">{formatNumber(row.impressions)}</Text></TableCell>
                  <TableCell><Text fontSize="xs" whiteSpace="nowrap">{formatPercent(row.ctr)}</Text></TableCell>
                  <TableCell><Text fontSize="xs" whiteSpace="nowrap">{row.position.toFixed(1)}</Text></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <Text color="fg.secondary" fontSize="sm">
            No individual search terms available for this page.
          </Text>
        )}
      </Group>
    </Group>
  );
}

function AnalyticsSidebar({context}: {context: ExtensionContext}) {
  // undefined until the first content state arrives; null once we know no content is open.
  const [content, setContent] = useState<ContentState | undefined>(undefined);
  const pageUrl = content?.publicUrl?.trim() || null;
  const [days, setDays] = useState<number>(30);
  const [outcome, setOutcome] = useState<{key: string; value: Outcome} | null>(null);
  const [ga4Open, setGa4Open] = useState(true);
  const [gscOpen, setGscOpen] = useState(true);
  const inFlight = useRef<Promise<unknown> | null>(null);

  const fetchData = useCallback(async (url: string, selectedDays: number) => {
    const key = requestKey(url, selectedDays);
    // Retry reuses the current key, so drop the old outcome to get back to the loading state.
    setOutcome(null);
    const pending = context.extension.invokeFunction(GA_ANALYTICS_FUNCTION_ID, {
      action: 'fetchData',
      params: {url, days: selectedDays},
    });
    inFlight.current = pending;
    try {
      const response = await pending;
      if (inFlight.current !== pending) return;
      const envelope = (response.data ?? {}) as Envelope<FetchResult>;
      setOutcome({
        key,
        value: envelope.ok
          ? {status: 'ok', data: envelope.result}
          : {status: 'error', message: envelope.message || envelope.error || `Request failed (HTTP ${response.statusCode}).`},
      });
    } catch (err) {
      if (inFlight.current !== pending) return;
      setOutcome({key, value: {status: 'error', message: err instanceof Error ? err.message : 'Request failed.'}});
    } finally {
      if (inFlight.current === pending) inFlight.current = null;
    }
  }, [context]);

  useEffect(() => {
    let cancelled = false;
    let received = false;

    const applyState = (state: ContentState) => {
      if (cancelled) return;
      received = true;
      setContent(state);
    };

    const unsubscribe = context.content.subscribe(applyState);
    // subscribe only delivers changes, so seed with the page the extension was opened on.
    context.content.get().then(
      (state) => {
        if (!received) applyState(state);
      },
      () => {
        if (!received) applyState(null);
      },
    );
    void context.extension.setReady();

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [context]);

  useEffect(() => {
    if (!pageUrl) return;
    void fetchData(pageUrl, days);
  }, [pageUrl, days, fetchData]);

  const handleDaysChange = useCallback((value: number) => {
    setDays(value);
  }, []);

  const handleRetry = useCallback(() => {
    if (pageUrl) void fetchData(pageUrl, days);
  }, [pageUrl, days, fetchData]);

  if (content === undefined) {
    return (
      <Box p="16">
        <Group justifyContent="center"><Spinner /></Group>
      </Box>
    );
  }

  if (!pageUrl) {
    return (
      <Box p="16">
        <Text color="fg.secondary" fontSize="sm">
          {content
            ? 'No analytics available - this page has not been published.'
            : 'No page selected.'}
        </Text>
      </Box>
    );
  }

  const current = outcome?.key === requestKey(pageUrl, days) ? outcome.value : null;

  return (
    // Extra padding right: the overlay scrollbar reserves no width and would paint over content.
    <Box pl="4" pr="12" py="12">
      <Group flexDirection="column" gap="16">

        {/* Page */}
        <Group flexDirection="column" gap="4">
          <Text color="fg.secondary" fontSize="xs">PAGE</Text>
          <Text fontSize="sm">{pagePathOf(pageUrl)}</Text>
        </Group>

        {/* Date range */}
        <Group flexDirection="column" gap="8">
          <Text color="fg.secondary" fontSize="xs">DATE RANGE</Text>
          <Group gap="8">
            {DATE_OPTIONS.map(({label, value}) => (
              <Button
                key={value}
                appearance={days === value ? 'primary' : 'default'}
                // Locked while a request is open so a second range cannot be picked mid-flight.
                disabled={!current}
                onClick={() => handleDaysChange(value)}
                size="sm"
              >
                {label}
              </Button>
            ))}
          </Group>
        </Group>

        {!current && (
          <Group justifyContent="center">
            <Spinner />
          </Group>
        )}

        {current?.status === 'error' && (
          <Group flexDirection="column" gap="8" alignItems="start">
            <Text color="fg.error" fontSize="sm">{current.message}</Text>
            <Button appearance="default" onClick={handleRetry} size="sm">Retry</Button>
          </Group>
        )}

        {current?.status === 'ok' && (
          <Group flexDirection="column" gap="16">

            {/* GA4 section */}
            <Group flexDirection="column" gap="12">
              <SectionHeader
                title="Page analytics"
                open={ga4Open}
                onToggle={() => setGa4Open((v) => !v)}
              />
              {ga4Open && (
                <GA4Section result={current.data.ga4} onRetry={handleRetry} />
              )}
            </Group>

            {/* GSC section */}
            <Group flexDirection="column" gap="12">
              <SectionHeader
                title="Search performance"
                open={gscOpen}
                onToggle={() => setGscOpen((v) => !v)}
              />
              {gscOpen && (
                <GscSection result={current.data.gsc} onRetry={handleRetry} />
              )}
            </Group>

          </Group>
        )}

      </Group>
    </Box>
  );
}

register((context) => (
  <AxiomProvider>
    <AnalyticsSidebar context={context} />
  </AxiomProvider>
));
