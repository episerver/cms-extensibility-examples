import {
  Alert,
  AxiomProvider,
  Box,
  Button,
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EllipsisMenuButton,
  Field,
  FieldLabel,
  Flex,
  Input,
  Pagination,
  Select,
  SelectContent,
  SelectTrigger,
  Spinner,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
  Text,
} from '@optiaxiom/react';
import {register, type ExtensionContext} from '@optimizely/cms-extensibility-sdk';
import {useCallback, useEffect, useState} from 'react';
import {STATUS_CODE_OPTIONS} from './vercelRedirects/constants';
import {
  useVercelRedirects,
  type VercelRedirect,
} from './vercelRedirects/useVercelRedirects';


function RedirectFormFields({
  source,
  sourceReadOnly,
  destination,
  statusCode,
  error,
  onSourceChange,
  onDestinationChange,
  onStatusCodeChange,
}: {
  source: string;
  sourceReadOnly?: boolean;
  destination: string;
  statusCode: string;
  error: string | null;
  onSourceChange?: (v: string) => void;
  onDestinationChange: (v: string) => void;
  onStatusCodeChange: (v: string) => void;
}) {
  return (
    <Flex flexDirection="column" gap="16">
      {error && <Alert>{error}</Alert>}
      <Field>
        <FieldLabel>Source path</FieldLabel>
        {sourceReadOnly ? (
          <Text>{source}</Text>
        ) : (
          <Input
            onChange={(e) => onSourceChange?.(e.target.value)}
            placeholder="/old-path"
            value={source}
          />
        )}
      </Field>
      <Field>
        <FieldLabel>Destination</FieldLabel>
        <Input
          onChange={(e) => onDestinationChange(e.target.value)}
          placeholder="/new-path or https://example.com"
          value={destination}
        />
      </Field>
      <Field>
        <FieldLabel>Status code</FieldLabel>
        <Select
          onValueChange={onStatusCodeChange}
          options={STATUS_CODE_OPTIONS}
          value={statusCode}
        >
          <SelectTrigger />
          <SelectContent />
        </Select>
      </Field>
    </Flex>
  );
}

function RedirectManagerPanel({context}: {context: ExtensionContext}) {
  const [page, setPage] = useState(1);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [addSource, setAddSource] = useState('');
  const [addDest, setAddDest] = useState('');
  const [addCode, setAddCode] = useState('301');
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const [editTarget, setEditTarget] = useState<VercelRedirect | null>(null);
  const [editDest, setEditDest] = useState('');
  const [editCode, setEditCode] = useState('301');
  const [editError, setEditError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const {listState, listRedirects, createRedirect, editRedirect, deleteRedirect, publishStaged} =
    useVercelRedirects(context);

  const load = useCallback(
    (p: number) => { listRedirects(p); },
    [listRedirects],
  );

  useEffect(() => {
    context.extension.setReady();
    load(1);
  }, [context, load]);

  const mutateAndPublish = async (
    action: () => ReturnType<typeof createRedirect>,
    setError: (e: string | null) => void,
  ) => {
    const res = await action();
    if (!res.ok) { setError(res.message ?? res.error); return false; }
    const pub = await publishStaged(res.result.version.id);
    if (!pub.ok) { setGlobalError(pub.message ?? pub.error); return false; }
    load(page);
    return true;
  };

  const handleAdd = async () => {
    if (!addSource || !addDest) return;
    setAdding(true);
    setAddError(null);
    const ok = await mutateAndPublish(
      () => createRedirect({source: addSource, destination: addDest, statusCode: parseInt(addCode)}),
      setAddError,
    );
    setAdding(false);
    if (ok) { setAddOpen(false); setAddSource(''); setAddDest(''); setAddCode('301'); }
  };

  const handleEdit = async () => {
    if (!editTarget) return;
    setEditing(true);
    setEditError(null);
    const ok = await mutateAndPublish(
      () => editRedirect({source: editTarget.source, destination: editDest, statusCode: parseInt(editCode)}),
      setEditError,
    );
    setEditing(false);
    if (ok) setEditTarget(null);
  };

  const handleDelete = async (source: string) => {
    setGlobalError(null);
    await mutateAndPublish(() => deleteRedirect(source), setGlobalError);
  };

  const numPages = listState.data?.pagination?.numPages ?? 1;
  const redirects = listState.data?.redirects ?? [];

  return (
    <Flex flexDirection="column" gap="16" p="16">
      {globalError && <Alert>{globalError}</Alert>}

      <Flex alignItems="center" justifyContent="flex-end">
        <Dialog onOpenChange={setAddOpen} open={addOpen}>
          <DialogTrigger asChild>
            <Button>Add Redirect</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>Add Redirect</DialogHeader>
            <DialogBody>
              <RedirectFormFields
                destination={addDest}
                error={addError}
                onDestinationChange={setAddDest}
                onSourceChange={setAddSource}
                onStatusCodeChange={setAddCode}
                source={addSource}
                statusCode={addCode}
              />
            </DialogBody>
            <DialogFooter>
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
              <Button disabled={!addSource || !addDest || adding} onClick={handleAdd}>
                {adding ? <Spinner /> : 'Save'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </Flex>

      {listState.loading ? (
        <Flex alignItems="center" justifyContent="center" p="32">
          <Spinner />
        </Flex>
      ) : listState.error ? (
        <Flex flexDirection="column" gap="8">
          <Alert>{listState.error}</Alert>
          <Box>
            <Button onClick={() => load(page)}>Retry</Button>
          </Box>
        </Flex>
      ) : redirects.length === 0 ? (
        <Flex alignItems="center" flexDirection="column" gap="8" p="32">
          <Text>No redirects configured yet.</Text>
        </Flex>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHeaderCell>Source</TableHeaderCell>
              <TableHeaderCell>Destination</TableHeaderCell>
              <TableHeaderCell>Status</TableHeaderCell>
              <TableHeaderCell />
            </TableRow>
          </TableHeader>
          <TableBody>
            {redirects.map((r) => (
              <TableRow key={r.source}>
                <TableCell>{r.source}</TableCell>
                <TableCell>{r.destination}</TableCell>
                <TableCell>{r.statusCode ?? (r.permanent ? 308 : 307)}</TableCell>
                <TableCell>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <EllipsisMenuButton />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      <DropdownMenuItem
                        onClick={() => {
                          setEditTarget(r);
                          setEditDest(r.destination);
                          setEditCode(String(r.statusCode ?? (r.permanent ? 308 : 307)));
                          setEditError(null);
                        }}
                      >
                        Edit
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => handleDelete(r.source)}>
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {numPages > 1 && (
        <Pagination
          onPageChange={(p: number) => { setPage(p); load(p); }}
          page={page}
          total={numPages}
        />
      )}

      {editTarget && (
        <Dialog onOpenChange={(open) => !open && setEditTarget(null)} open>
          <DialogContent>
            <DialogHeader>Edit Redirect</DialogHeader>
            <DialogBody>
              <RedirectFormFields
                destination={editDest}
                error={editError}
                onDestinationChange={setEditDest}
                onStatusCodeChange={setEditCode}
                source={editTarget.source}
                sourceReadOnly
                statusCode={editCode}
              />
            </DialogBody>
            <DialogFooter>
              <DialogClose asChild>
                <Button onClick={() => setEditTarget(null)}>Cancel</Button>
              </DialogClose>
              <Button disabled={!editDest || editing} onClick={handleEdit}>
                {editing ? <Spinner /> : 'Save'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Flex>
  );
}

register((context) => (
  <AxiomProvider>
    <RedirectManagerPanel context={context} />
  </AxiomProvider>
));
