'use client';

import { useState } from 'react';
import {
  Table,
  TextInput,
  NumberInput,
  Select,
  Switch,
  Button,
  ActionIcon,
  Text,
  ScrollArea,
  Group,
  Paper,
  Stack,
  FileButton,
  Alert,
} from '@mantine/core';
import {
  IconPlus,
  IconTrash,
  IconDownload,
  IconUpload,
  IconAlertCircle,
} from '@tabler/icons-react';
import { isSapColumn, type TableColumn, type TableRow } from '../../../../../lib/requests-general/tableField';
import {
  downloadTableTemplate,
  parseTableExcelFile,
} from '../../../../../lib/requests-general/tableExcel';
import { ResizableTh, useColumnWidths } from '../../../../../components/ui/ResizableTh';
import { defaultWidths, widthsTable } from '../../../../../components/request-general/tableColumnWidths';
import SapOptionSelect from './SapOptionSelect';
import UserCellSelect from './UserCellSelect';

interface TableFieldInputProps {
  label: string;
  required: boolean;
  columns: TableColumn[];
  rows: TableRow[];
  onChange: (rows: TableRow[]) => void;
  companyId?: number;
  error?: string;
  /** Phone: one card for each row, instead of a table wider than the screen. */
  cards?: boolean;
}

/**
 * Render editable de un campo de tipo "Tabla" en el formulario de la solicitud.
 * Muestra una tabla con columnas tipadas; el usuario agrega/borra filas
 * ilimitadas y cada celda usa el input correspondiente al tipo de su columna.
 */
export default function TableFieldInput({
  label,
  required,
  columns,
  rows,
  onChange,
  companyId,
  error,
  cards = false,
}: TableFieldInputProps) {
  // Cargue masivo por Excel: resultado del último archivo procesado.
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [importSummary, setImportSummary] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const { widths, total, setWidth } = useColumnWidths(widthsTable(label), defaultWidths(columns));

  const handleDownloadTemplate = async () => {
    try {
      await downloadTableTemplate(label, columns);
    } catch (err) {
      console.error('Error generando la plantilla Excel:', err);
      setImportErrors(['No se pudo generar la plantilla Excel.']);
    }
  };

  const handleExcelFile = async (file: File | null) => {
    if (!file) return;
    setImporting(true);
    setImportErrors([]);
    setImportSummary(null);
    try {
      const { rows: parsedRows, errors } = await parseTableExcelFile(file, columns);
      if (parsedRows.length > 0) {
        onChange([...rows, ...parsedRows]);
      }
      setImportErrors(errors);
      setImportSummary(
        parsedRows.length > 0
          ? `${parsedRows.length} fila(s) cargada(s) desde ${file.name}` +
              (errors.length > 0 ? ` (${errors.length} con errores, no cargadas)` : '')
          : errors.length === 0
            ? 'El archivo no tiene filas diligenciadas.'
            : null
      );
    } catch (err) {
      console.error('Error cargando el Excel:', err);
      setImportErrors(['No se pudo procesar el archivo.']);
    } finally {
      setImporting(false);
    }
  };

  const updateCell = (rowIndex: number, colKey: string, value: unknown) => {
    const next = rows.map((r, i) =>
      i === rowIndex ? { ...r, [colKey]: value } : r
    );
    onChange(next);
  };

  const addRow = () => {
    onChange([...rows, {}]);
  };

  const removeRow = (rowIndex: number) => {
    onChange(rows.filter((_, i) => i !== rowIndex));
  };

  if (columns.length === 0) {
    return (
      <div>
        <Text fw={500} size='sm' mb={4}>
          {label}
        </Text>
        <Text size='sm' c='dimmed'>
          Esta tabla no tiene columnas configuradas.
        </Text>
      </div>
    );
  }

  const renderCell = (col: TableColumn, rowIndex: number) => {
    const raw = rows[rowIndex]?.[col.key];
    const commonSize = cards ? 'md' : 'xs';
    const cellLabel = `${col.label}, fila ${rowIndex + 1}`;

    switch (col.type) {
      case 'number':
        return (
          <NumberInput
            size={commonSize}
            aria-label={cellLabel}
            placeholder='0'
            value={raw === undefined || raw === null || raw === '' ? '' : (raw as number | string)}
            onChange={(v) =>
              updateCell(rowIndex, col.key, v === '' || v === null ? undefined : v)
            }
            hideControls
            allowNegative={false}
          />
        );
      case 'money':
        return (
          <NumberInput
            size={commonSize}
            aria-label={cellLabel}
            placeholder='0'
            value={raw === undefined || raw === null || raw === '' ? '' : (raw as number | string)}
            onChange={(v) =>
              updateCell(rowIndex, col.key, v === '' || v === null ? undefined : v)
            }
            thousandSeparator='.'
            decimalSeparator=','
            decimalScale={0}
            allowNegative={false}
            hideControls
            min={0}
          />
        );
      case 'date':
        return (
          <TextInput
            size={commonSize}
            aria-label={cellLabel}
            type='date'
            value={typeof raw === 'string' ? raw : ''}
            onChange={(e) => updateCell(rowIndex, col.key, e.currentTarget.value)}
          />
        );
      case 'select':
        return (
          <Select
            size={commonSize}
            aria-label={cellLabel}
            placeholder='Seleccione'
            data={(col.options || []).map((o) => ({ value: o, label: o }))}
            value={typeof raw === 'string' ? raw : null}
            onChange={(v) => updateCell(rowIndex, col.key, v ?? undefined)}
            clearable
            comboboxProps={{ withinPortal: true }}
          />
        );
      case 'yesno':
        return (
          <Switch
            size={cards ? 'md' : undefined}
            aria-label={cellLabel}
            checked={raw === true}
            onChange={(e) => updateCell(rowIndex, col.key, e.currentTarget.checked)}
            label={raw === true ? 'Sí' : 'No'}
          />
        );
      case 'url':
        return (
          <TextInput
            size={commonSize}
            aria-label={cellLabel}
            type='url'
            placeholder='https://…'
            value={typeof raw === 'string' ? raw : ''}
            onChange={(e) => updateCell(rowIndex, col.key, e.currentTarget.value)}
          />
        );
      case 'user':
        return <UserCellSelect size={commonSize} ariaLabel={cellLabel} value={typeof raw === 'string' ? raw : null} onChange={(v) => updateCell(rowIndex, col.key, v ?? undefined)} />;
      case 'sap_items':
      case 'sap_business_partners':
        return isSapColumn(col.type) ? (
          <SapOptionSelect
            source={col.type}
            companyId={companyId}
            label=''
            ariaLabel={cellLabel}
            size={cards ? 'md' : undefined}
            value={typeof raw === 'string' ? raw : undefined}
            onChange={(v) => updateCell(rowIndex, col.key, v || undefined)}
          />
        ) : null;
      case 'text':
      default:
        return (
          <TextInput
            size={commonSize}
            aria-label={cellLabel}
            placeholder='Escriba…'
            value={typeof raw === 'string' ? raw : ''}
            onChange={(e) => updateCell(rowIndex, col.key, e.currentTarget.value)}
          />
        );
    }
  };

  return (
    <div>
      <Group gap={4} mb={6} align='center'>
        <Text fw={500} size='sm'>
          {label}
        </Text>
        {required && !cards && (
          <Text component='span' c='red' size='sm'>
            *
          </Text>
        )}
      </Group>

      {cards ? (
        <Stack gap='sm'>
          {rows.map((_, rowIndex) => (
            <Paper key={rowIndex} withBorder radius={12} p='sm' data-testid='table-row-card'>
              <Group justify='space-between' wrap='nowrap'>
                <Text fw={600}>Fila {rowIndex + 1}</Text>
                <ActionIcon color='red' variant='subtle' size={44} onClick={() => removeRow(rowIndex)} aria-label={`Quitar fila ${rowIndex + 1}`}>
                  <IconTrash size={20} />
                </ActionIcon>
              </Group>
              <Stack gap='xs'>
                {columns.map((col) => (
                  <div key={col.key}>
                    <Text size='sm' fw={500} mb={4}>
                      {col.label}
                      {!col.required && (
                        <Text span c='dimmed' size='sm'>
                          {' '}
                          opcional
                        </Text>
                      )}
                    </Text>
                    {renderCell(col, rowIndex)}
                  </div>
                ))}
              </Stack>
            </Paper>
          ))}
        </Stack>
      ) : (
        <ScrollArea type='auto' offsetScrollbars='x'>
          <Table withTableBorder withColumnBorders verticalSpacing='xs' horizontalSpacing='xs' layout='fixed' style={{ width: total + 48 }}>
            <Table.Thead>
              <Table.Tr>
                {columns.map((col) => (
                  <ResizableTh key={col.key} col={col.key} width={widths[col.key]} onResize={setWidth} style={{ whiteSpace: 'normal' }}>
                    {col.label}
                    {col.required && (
                      <Text component='span' c='red'>
                        {' '}
                        *
                      </Text>
                    )}
                  </ResizableTh>
                ))}
                <Table.Th style={{ width: 48 }} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.length === 0 ? (
                <Table.Tr>
                  <Table.Td colSpan={columns.length + 1}>
                    <Text size='sm' c='dimmed' ta='center'>
                      Sin filas. Use &quot;Agregar fila&quot; para comenzar.
                    </Text>
                  </Table.Td>
                </Table.Tr>
              ) : (
                rows.map((_, rowIndex) => (
                  <Table.Tr key={rowIndex}>
                    {columns.map((col) => (
                      <Table.Td key={col.key}>{renderCell(col, rowIndex)}</Table.Td>
                    ))}
                    <Table.Td>
                      <ActionIcon
                        color='red'
                        variant='subtle'
                        onClick={() => removeRow(rowIndex)}
                        title='Quitar fila'
                      >
                        <IconTrash size={16} />
                      </ActionIcon>
                    </Table.Td>
                  </Table.Tr>
                ))
              )}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      )}

      <Group mt='xs' gap='xs'>
        <Button
          size={cards ? 'md' : 'xs'}
          variant='light'
          leftSection={<IconPlus size={16} />}
          onClick={addRow}
        >
          Agregar fila
        </Button>
        <Button
          size={cards ? 'md' : 'xs'}
          variant='subtle'
          leftSection={<IconDownload size={16} />}
          onClick={handleDownloadTemplate}
        >
          Descargar plantilla
        </Button>
        <FileButton
          onChange={handleExcelFile}
          accept='.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        >
          {(props) => (
            <Button
              {...props}
              size={cards ? 'md' : 'xs'}
              variant='subtle'
              loading={importing}
              leftSection={<IconUpload size={16} />}
            >
              Cargar Excel
            </Button>
          )}
        </FileButton>
      </Group>

      {importSummary && (
        <Text size='xs' c={importErrors.length > 0 ? 'orange' : 'teal'} mt={6}>
          {importSummary}
        </Text>
      )}

      {importErrors.length > 0 && (
        <Alert
          color='red'
          mt={6}
          p='xs'
          icon={<IconAlertCircle size={16} />}
          title='Errores en el archivo'
        >
          {importErrors.slice(0, 8).map((e, i) => (
            <Text size='xs' key={i}>
              {e}
            </Text>
          ))}
          {importErrors.length > 8 && (
            <Text size='xs' c='dimmed'>
              …y {importErrors.length - 8} error(es) más
            </Text>
          )}
        </Alert>
      )}

      {error && (
        <Text size='sm' c='red' mt={6}>
          {error}
        </Text>
      )}
    </div>
  );
}
