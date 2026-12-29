'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, FileButton, Group, List, Loader, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { IconAlertCircle, IconCheck, IconDatabase, IconFileSpreadsheet, IconUpload } from '@tabler/icons-react';

type Summary = { installed: boolean; canReplace?: boolean; rows: number; customers: number; loadedAt: string | null; loadedBy: string | null };
type UploadResult = Summary & { saved: number; problems: string[] };

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Bogota' }) : 'Nunca';

/**
 * Customer–product master (DATOS sheet of the export workbook): what the new clarification proposes when
 * the customer and the items are chosen. Loading a workbook replaces the whole list.
 */
export default function MasterView() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<UploadResult | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/export-po-clarification/master', { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((body as { error?: string }).error || 'No se pudo leer el maestro');
      setSummary(body as Summary);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const upload = async (file: File | null) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    setResult(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/export-po-clarification/master', { method: 'POST', body: form });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((body as { error?: string }).error || 'No se pudo cargar el archivo');
      setResult(body as UploadResult);
      setSummary(body as UploadResult);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <Stack gap='md'>
      <Card withBorder radius='md' p='lg'>
        <Group justify='space-between' align='flex-start' wrap='wrap' gap='md'>
          <Stack gap={4} style={{ flex: '1 1 320px' }}>
            <Group gap='xs'>
              <IconDatabase size={20} />
              <Title order={4}>Maestro de clientes y productos</Title>
            </Group>
            <Text size='sm' c='dimmed'>
              Al crear una aclaración, el cliente propone país e Incoterm, y cada artículo propone su
              presentación y titular del registro. Solo se llenan los datos vacíos: lo que la persona escriba no se cambia.
            </Text>
            <Text size='sm' c='dimmed'>
              Suba el Excel del formato GCV-04-FR-015 con la hoja <b>DATOS</b> (puede estar oculta). La carga reemplaza
              toda la lista; la anterior queda guardada como respaldo.
            </Text>
            {summary?.canReplace === false ? (
              <Text size='sm' c='dimmed'>
                Solo Comercial exterior, quienes crean aclaraciones o un administrador pueden cargar el maestro.
              </Text>
            ) : null}
          </Stack>
          <FileButton onChange={(f) => void upload(f)} accept='.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'>
            {(props) => (
              <Button {...props} leftSection={<IconUpload size={16} />} loading={uploading} disabled={summary?.installed === false || summary?.canReplace === false}>
                Cargar Excel
              </Button>
            )}
          </FileButton>
        </Group>

        {summary === null && !error ? (
          <Group justify='center' p='md'>
            <Loader size='sm' />
          </Group>
        ) : null}

        {summary ? (
          summary.installed ? (
            <SimpleGrid cols={{ base: 1, xs: 3 }} mt='md'>
              <Stack gap={0}>
                <Text size='xs' c='dimmed'>Productos por cliente</Text>
                <Text fw={700} size='lg'>{summary.rows}</Text>
              </Stack>
              <Stack gap={0}>
                <Text size='xs' c='dimmed'>Clientes</Text>
                <Text fw={700} size='lg'>{summary.customers}</Text>
              </Stack>
              <Stack gap={0}>
                <Text size='xs' c='dimmed'>Última carga</Text>
                <Text fw={600} size='sm'>{when(summary.loadedAt)}</Text>
                {summary.loadedBy ? <Text size='xs' c='dimmed'>{summary.loadedBy}</Text> : null}
              </Stack>
            </SimpleGrid>
          ) : (
            <Alert mt='md' color='yellow' icon={<IconAlertCircle size={16} />}>
              El maestro aún no está instalado en esta base de datos. Pida a sistemas correr el script de la automatización
              de aclaraciones.
            </Alert>
          )
        ) : null}
      </Card>

      {error ? (
        <Alert color='red' icon={<IconAlertCircle size={16} />}>
          {error}
        </Alert>
      ) : null}

      {result ? (
        <Alert color='green' icon={<IconCheck size={16} />} title={`Se cargaron ${result.saved} productos de ${result.customers} clientes`}>
          {result.problems.length ? (
            <Stack gap='xs'>
              <Group gap='xs'>
                <IconFileSpreadsheet size={16} />
                <Text size='sm'>Filas del Excel que no se cargaron:</Text>
                <Badge color='yellow' variant='light'>{result.problems.length}</Badge>
              </Group>
              <List size='sm' spacing={2}>
                {result.problems.map((p) => (
                  <List.Item key={p}>{p}</List.Item>
                ))}
              </List>
            </Stack>
          ) : (
            <Text size='sm'>Todas las filas se cargaron sin observaciones.</Text>
          )}
        </Alert>
      ) : null}
    </Stack>
  );
}
