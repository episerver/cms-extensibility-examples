import {
  Alert,
  AxiomProvider,
  Box,
  Button,
  Field,
  FieldLabel,
  Flex,
  Input,
  Select,
  SelectContent,
  SelectTrigger,
  Spinner,
} from '@optiaxiom/react';

import {register, type ContentState, type ExtensionContext} from '@optimizely/cms-extensibility-sdk';
import {useCallback, useEffect, useRef, useState} from 'react';
import {STATUS_CODE_OPTIONS} from './vercelRedirects/constants';
import {useVercelRedirects} from './vercelRedirects/useVercelRedirects';

function deriveSourcePath(publicUrl: string): string {
  try {
    return new URL(publicUrl).pathname;
  } catch {
    return publicUrl;
  }
}

function PageRedirectPanel({context}: {context: ExtensionContext}) {
  const [contentState, setContentState] = useState<ContentState>(null);
  const [destination, setDestination] = useState('');
  const [statusCode, setStatusCode] = useState('301');
  const [existingRedirect, setExistingRedirect] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const loadedForSource = useRef<string | null>(null);

  const {listRedirects, createRedirect, editRedirect, deleteRedirect, publishStaged} =
    useVercelRedirects(context);

  useEffect(() => {
    context.extension.setReady();
    const unsub = context.content.subscribe(setContentState);
    context.content.get().then(setContentState);
    return unsub;
  }, [context]);

  const sourcePath = contentState?.publicUrl ? deriveSourcePath(contentState.publicUrl) : null;

  const load = useCallback(async (source: string) => {
    setLoadError(null);
    setExistingRedirect(null);
    loadedForSource.current = source;
    // Walk every page (250 is the API maximum) so a redirect beyond the first page is still found.
    for (let page = 1; ; page++) {
      const res = await listRedirects(page, 250);
      if (loadedForSource.current !== source) {
        return;
      }
      if (!res.ok) {
        setLoadError(res.message ?? res.error);
        return;
      }
      const match = res.result.redirects.find((r) => r.source === source);
      if (match || page >= (res.result.pagination?.numPages ?? 1)) {
        setExistingRedirect(!!match);
        setDestination(match?.destination ?? '');
        return;
      }
    }
  }, [listRedirects]);

  useEffect(() => {
    if (sourcePath && sourcePath !== loadedForSource.current) {
      load(sourcePath);
    }
  }, [sourcePath, load]);

  const mutateAndPublish = async (action: () => ReturnType<typeof createRedirect>) => {
    setBusy(true);
    setSaveError(null);
    const res = await action();
    if (!res.ok) {
      setSaveError(res.message ?? res.error);
      setBusy(false);
      return;
    }
    const pub = await publishStaged(res.result.version.id);
    setBusy(false);
    if (!pub.ok) setSaveError(pub.message ?? pub.error);
  };

  const handleSave = () => {
    if (!sourcePath || !destination) return;
    mutateAndPublish(() =>
      existingRedirect
        ? editRedirect({source: sourcePath, destination, statusCode: parseInt(statusCode)})
        : createRedirect({source: sourcePath, destination, statusCode: parseInt(statusCode)})
    ).then(() => setExistingRedirect(true));
  };

  const handleRemove = () => {
    if (!sourcePath) return;
    mutateAndPublish(() => deleteRedirect(sourcePath)).then(() => {
      setExistingRedirect(false);
      setDestination('');
    });
  };

  if (!sourcePath) {
    return (
      <Box p="16">
        <Alert>No page context available. Open a content item to manage its redirect.</Alert>
      </Box>
    );
  }

  if (existingRedirect === null && !loadError) {
    return (
      <Flex alignItems="center" justifyContent="center" p="16">
        <Spinner />
      </Flex>
    );
  }

  return (
    <Flex flexDirection="column" gap="16" p="16">
      <Field>
        <FieldLabel>Source path</FieldLabel>
        <Input readOnly value={sourcePath} />
      </Field>

      {loadError ? (
        <Flex flexDirection="column" gap="8">
          <Alert>{loadError}</Alert>
          <Box><Button onClick={() => load(sourcePath)}>Retry</Button></Box>
        </Flex>
      ) : (
        <>
          <Field>
            <FieldLabel>Destination</FieldLabel>
            <Input
              disabled={busy}
              onChange={(e) => setDestination(e.target.value)}
              placeholder="/new-path or https://example.com"
              value={destination}
            />
          </Field>

          <Field>
            <FieldLabel>Status code</FieldLabel>
            <Select
              onValueChange={setStatusCode}
              options={STATUS_CODE_OPTIONS}
              value={statusCode}
            >
              <SelectTrigger />
              <SelectContent />
            </Select>
          </Field>

          {saveError && <Alert>{saveError}</Alert>}

          <Flex alignItems="center" gap="8" flexDirection="row">
            <Button disabled={!destination || busy} onClick={handleSave}>
              {busy ? <Spinner /> : 'Save'}
            </Button>
            {existingRedirect && (
              <Button disabled={busy} onClick={handleRemove}>Remove</Button>
            )}
          </Flex>
        </>
      )}
    </Flex>
  );
}

register((context) => (
  <AxiomProvider>
    <PageRedirectPanel context={context} />
  </AxiomProvider>
));
