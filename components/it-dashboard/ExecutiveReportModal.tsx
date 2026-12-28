'use client';

import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Group, Modal, Paper, Select, SimpleGrid, Skeleton, Stack, Table, Text, ThemeIcon, Title } from '@mantine/core';
import { IconAlertCircle, IconPrinter, IconReportAnalytics } from '@tabler/icons-react';
import type { ExecutiveReport } from '../../lib/it-dashboard/executiveReport';
import CompanyLogo, { companyLogoSrc } from '../ui/CompanyLogo';
import { formatDate, formatMoney, formatNumber } from './assetFormat';
import { brandName, brandText } from '../../lib/brand/config';

const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const money = (n: number | null) => (n == null ? '—' : formatMoney(n));

/** Printable HTML of the report (opened in a new window; «Guardar como PDF» from the print dialog). */
function reportHtml(r: ExecutiveReport, origin: string): string {
  const logo = companyLogoSrc(r.company.name);
  const when = new Intl.DateTimeFormat('es-CO', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Bogota' }).format(new Date(r.generatedAt));
  const kpi = (label: string, value: string, hint = '') =>
    `<div class="kpi"><div class="kl">${esc(label)}</div><div class="kv">${esc(value)}</div><div class="kh">${esc(hint)}</div></div>`;
  const table = (head: string[], rows: string[][]) =>
    rows.length
      ? `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows
          .map((row) => `<tr>${row.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table>`
      : '<p class="empty">Sin registros.</p>';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Informe ejecutivo TI · ${esc(r.company.name)}</title>
<style>
@page { size: A4; margin: 16mm }
body { font-family: 'Segoe UI', Arial, sans-serif; color: #1f2937; font-size: 11px; }
header { display: flex; align-items: center; justify-content: space-between; border-bottom: 3px solid #0b5cab; padding-bottom: 10px; margin-bottom: 14px; }
header img { height: 56px; max-width: 160px; object-fit: contain; }
h1 { font-size: 20px; margin: 0; color: #0b5cab; } h2 { font-size: 14px; color: #0b5cab; margin: 18px 0 6px; border-bottom: 1px solid #dbe3ee; padding-bottom: 3px; }
.sub { color: #6b7280; font-size: 11px; }
.kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
.kpi { border: 1px solid #dbe3ee; border-radius: 6px; padding: 8px; } .kl { font-size: 9px; text-transform: uppercase; color: #6b7280; font-weight: 600; }
.kv { font-size: 16px; font-weight: 700; } .kh { font-size: 9px; color: #6b7280; }
table { width: 100%; border-collapse: collapse; margin-top: 4px; } th { background: #eef3fa; text-align: left; font-size: 10px; padding: 4px 6px; }
td { border-bottom: 1px solid #eef0f3; padding: 4px 6px; font-size: 10px; } .empty { color: #6b7280; font-style: italic; }
footer { margin-top: 18px; color: #9ca3af; font-size: 9px; text-align: center; }
</style></head><body>
<header><div><h1>Informe ejecutivo de TI</h1><div class="sub">${esc(r.company.name)} · ${esc(when)}</div></div>
${logo ? `<img src="${esc(origin + logo)}" alt="${esc(r.company.name)}">` : ''}</header>
<h2>Resumen</h2>
<div class="kpis">
${kpi('Activos de hardware', formatNumber(r.hardware.total), `${formatNumber(r.hardware.inUse)} en uso`)}
${kpi('Inversión en hardware', formatMoney(r.hardware.investment))}
${kpi('Software, certificados y dominios', formatNumber(r.software.total), `${formatNumber(r.software.licenses)} licencias`)}
${kpi('Costo mensual de proveedores', formatMoney(r.providers.monthlyCost), 'Telefonía y servicios')}
</div>
<h2>Hardware</h2>
<div class="kpis">
${kpi('En uso', formatNumber(r.hardware.inUse))}${kpi('En stock', formatNumber(r.hardware.stock))}${kpi('En préstamo', formatNumber(r.hardware.onLoan))}${kpi('Otros estados', formatNumber(r.hardware.other))}
</div>
${table(['Tipo', 'Total', 'En uso'], r.hardware.byType.map((t) => [t.type, formatNumber(t.total), formatNumber(t.inUse)]))}
<h2>Software, certificados y dominios</h2>
<div class="kpis">
${kpi('Registros', formatNumber(r.software.total))}${kpi('Inversión', formatMoney(r.software.investment))}${kpi('Vencidos', formatNumber(r.software.expired))}${kpi('Por vencer (30 días)', formatNumber(r.software.expiringSoon))}
</div>
${table(
  ['Tipo', 'Descripción', 'Proveedor', 'Licencias', 'Vence', 'Estado', 'Costo total'],
  r.software.items.map((s) => [s.kind, s.description, s.provider || '—', s.licenses == null ? '—' : formatNumber(s.licenses), s.expiration ? formatDate(s.expiration) : '—', s.state, money(s.total)])
)}
<h2>Proveedores</h2>
<div class="sub">Internet</div>
${table(['Canal', 'Proveedor', 'Ancho de banda', 'IP pública'], r.providers.internet.map((i) => [i.name, i.provider || '—', i.bandwidth || '—', i.publicIp || '—']))}
<div class="sub" style="margin-top:8px">Telefonía</div>
${table(['Servicio', 'Proveedor', 'Tipo', 'Líneas', 'Costo mensual'], r.providers.telephony.map((t) => [t.name, t.provider || '—', t.service || '—', t.lines == null ? '—' : formatNumber(t.lines), money(t.monthlyCost)]))}
<div class="sub" style="margin-top:8px">Proveedores de servicio</div>
${table(['Proveedor', 'Servicio', 'Contacto', 'Costo mensual', 'Fin del contrato'], r.providers.services.map((s) => [s.name, s.service || '—', s.contact || '—', money(s.monthlyCost), s.endDate ? formatDate(s.endDate) : '—']))}
<footer>DASHBOARD ACTIVOS TI · ${brandName()} · ${brandText('Group Shared Services Latinoamérica')}</footer>
</body></html>`;
}

/** «INFORME EJECUTIVO» (2026-12-10): one company, Hardware + Software + Proveedores, with its logo. */
export default function ExecutiveReportModal({
  opened,
  onClose,
  companyId,
  companies,
}: {
  opened: boolean;
  onClose: () => void;
  companyId: number | null;
  companies: Array<{ id: number; name: string }>;
}) {
  const [picked, setPicked] = useState<string | null>(companyId == null ? null : String(companyId));
  const [report, setReport] = useState<ExecutiveReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (opened) setPicked(companyId == null ? null : String(companyId));
  }, [opened, companyId]);

  useEffect(() => {
    if (!opened || !picked) {
      setReport(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/it-dashboard/executive-report?company=${picked}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error ?? 'No se pudo generar el informe.');
        if (!cancelled) setReport(json.report as ExecutiveReport);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'No se pudo conectar con el servidor.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [opened, picked]);

  const print = () => {
    if (!report) return;
    const w = window.open('', '_blank');
    if (!w) {
      setError(brandText('El navegador bloqueó la ventana del informe. Permita ventanas emergentes para SynerLink.'));
      return;
    }
    w.document.write(reportHtml(report, window.location.origin));
    w.document.close();
    w.focus();
    // Wait for the logo before printing.
    setTimeout(() => w.print(), 600);
  };

  const r = report;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size='70rem'
      radius='md'
      centered
      title={
        <Group gap='sm' wrap='nowrap'>
          <ThemeIcon variant='light' radius='md' size='lg' color='indigo'>
            <IconReportAnalytics size={20} />
          </ThemeIcon>
          <Text fw={700}>Informe ejecutivo</Text>
        </Group>
      }
    >
      <Stack gap='md'>
        <Group align='flex-end' justify='space-between'>
          <Select
            label='Empresa'
            placeholder='Elija la empresa'
            data={companies.filter((c) => c.id > 0).map((c) => ({ value: String(c.id), label: c.name }))}
            value={picked}
            onChange={setPicked}
            searchable
            w={320}
            comboboxProps={{ zIndex: 500, withinPortal: true }}
          />
          <Button leftSection={<IconPrinter size={16} />} disabled={!r} onClick={print}>
            Imprimir / Guardar PDF
          </Button>
        </Group>

        {error ? (
          <Alert color='red' variant='light' icon={<IconAlertCircle size={18} />}>
            {error}
          </Alert>
        ) : null}

        {!picked ? (
          <Text size='sm' c='dimmed' ta='center' py='lg'>
            Elija una empresa para generar su informe.
          </Text>
        ) : loading || !r ? (
          <Skeleton height={360} />
        ) : (
          <Stack gap='md'>
            <Group justify='space-between' wrap='nowrap'>
              <Stack gap={0}>
                <Title order={3}>{r.company.name}</Title>
                <Text size='xs' c='dimmed'>
                  {`Generado el ${new Intl.DateTimeFormat('es-CO', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Bogota' }).format(new Date(r.generatedAt))}`}
                </Text>
              </Stack>
              <CompanyLogo name={r.company.name} height={56} />
            </Group>

            <SimpleGrid cols={{ base: 2, md: 4 }} spacing='sm'>
              {[
                ['Activos de hardware', formatNumber(r.hardware.total), `${formatNumber(r.hardware.inUse)} en uso · ${formatNumber(r.hardware.stock)} en stock`],
                ['Inversión en hardware', formatMoney(r.hardware.investment), ''],
                ['Software y certificados', formatNumber(r.software.total), `${formatNumber(r.software.expired)} vencidos · ${formatNumber(r.software.expiringSoon)} por vencer`],
                ['Costo mensual proveedores', formatMoney(r.providers.monthlyCost), 'Telefonía y servicios'],
              ].map(([l, v, h]) => (
                <Paper key={l} withBorder radius='md' p='sm'>
                  <Text size='xs' c='dimmed' tt='uppercase' fw={600}>
                    {l}
                  </Text>
                  <Text fw={700} size='lg'>
                    {v}
                  </Text>
                  <Text size='xs' c='dimmed'>
                    {h}
                  </Text>
                </Paper>
              ))}
            </SimpleGrid>

            <Paper withBorder radius='md' p='sm'>
              <Text fw={600} size='sm' mb={6}>
                Hardware por tipo
              </Text>
              <Group gap={6}>
                {r.hardware.byType.map((t) => (
                  <Badge key={t.type} variant='light' size='lg'>
                    {`${t.type}: ${formatNumber(t.total)}`}
                  </Badge>
                ))}
                {!r.hardware.byType.length ? <Text size='sm' c='dimmed'>Sin activos.</Text> : null}
              </Group>
            </Paper>

            <Paper withBorder radius='md' p='sm'>
              <Text fw={600} size='sm' mb={6}>
                Software, certificados y dominios
              </Text>
              {r.software.items.length ? (
                <Table fz='xs' striped>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Tipo</Table.Th>
                      <Table.Th>Descripción</Table.Th>
                      <Table.Th>Licencias</Table.Th>
                      <Table.Th>Vence</Table.Th>
                      <Table.Th>Estado</Table.Th>
                      <Table.Th ta='right'>Costo total</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {r.software.items.map((s, i) => (
                      <Table.Tr key={i}>
                        <Table.Td>{s.kind}</Table.Td>
                        <Table.Td>{s.description}</Table.Td>
                        <Table.Td>{s.licenses == null ? '—' : formatNumber(s.licenses)}</Table.Td>
                        <Table.Td>{s.expiration ? formatDate(s.expiration) : '—'}</Table.Td>
                        <Table.Td>{s.state}</Table.Td>
                        <Table.Td ta='right'>{money(s.total)}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              ) : (
                <Text size='sm' c='dimmed'>
                  Sin registros.
                </Text>
              )}
            </Paper>

            <Paper withBorder radius='md' p='sm'>
              <Text fw={600} size='sm' mb={6}>
                Proveedores
              </Text>
              <Text size='sm'>{`Internet: ${r.providers.internet.map((i) => i.name).join(', ') || '—'}`}</Text>
              <Text size='sm'>{`Telefonía: ${r.providers.telephony.map((t) => t.name).join(', ') || '—'}`}</Text>
              <Text size='sm'>{`Proveedores de servicio: ${r.providers.services.map((s) => s.name).join(', ') || '—'}`}</Text>
            </Paper>
          </Stack>
        )}
      </Stack>
    </Modal>
  );
}
