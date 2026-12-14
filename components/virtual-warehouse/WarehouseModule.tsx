'use client';

/**
 * Virtual warehouses page frame (same line as the Vitrina): breadcrumb, title, company and warehouse
 * selectors. The company list comes from /api/virtual-warehouses (subprocess × company); every
 * request carries the company and the server checks it again.
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Alert, Anchor, Breadcrumbs, Card, Group, Loader, Select, Text, Title } from '@mantine/core';
import { IconAlertTriangle, IconBuildingWarehouse, IconChevronRight } from '@tabler/icons-react';
import { WAREHOUSE_MODULE_NAME } from '../../lib/virtual-warehouse/constants';
import type { WarehouseCompanyAccess, WarehouseDetail, WarehouseSummary } from '../../lib/virtual-warehouse/rules';
import WarehouseViewer from './WarehouseViewer';

const STORAGE_KEY = 'virtual-warehouses:company';

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: 'no-store' });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || (res.status === 401 ? 'Su sesión expiró.' : 'No se pudo cargar la información.'));
  return body;
}

function preferredCompany(): string | null {
  if (typeof window === 'undefined') return null;
  const url = new URLSearchParams(window.location.search).get('empresa');
  if (url) return url;
  try {
    return window.sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export default function WarehouseModule() {
  const [companies, setCompanies] = useState<WarehouseCompanyAccess[] | null>(null);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [warehouses, setWarehouses] = useState<WarehouseSummary[] | null>(null);
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [detail, setDetail] = useState<WarehouseDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    getJson<{ companies: WarehouseCompanyAccess[] }>('/api/virtual-warehouses')
      .then((b) => {
        setCompanies(b.companies);
        const p = preferredCompany();
        const match = b.companies.find((c) => String(c.idCompany) === p) ?? b.companies[0];
        if (match) setCompanyId(String(match.idCompany));
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  useEffect(() => {
    if (!companyId) return;
    try {
      window.sessionStorage.setItem(STORAGE_KEY, companyId);
    } catch {
      /* no storage */
    }
    setWarehouses(null);
    setDetail(null);
    getJson<{ warehouses: WarehouseSummary[] }>(`/api/virtual-warehouses?company=${companyId}`)
      .then((b) => {
        setWarehouses(b.warehouses);
        setWarehouseId(b.warehouses[0] ? String(b.warehouses[0].id) : null);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [companyId]);

  useEffect(() => {
    if (!companyId || !warehouseId) return;
    setLoading(true);
    setDetail(null);
    getJson<{ warehouse: WarehouseDetail }>(`/api/virtual-warehouses/${warehouseId}?company=${companyId}`)
      .then((b) => setDetail(b.warehouse))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [companyId, warehouseId]);

  if (error) {
    return (
      <Alert color='red' icon={<IconAlertTriangle size={18} />} title={WAREHOUSE_MODULE_NAME} m='md'>
        {error}
      </Alert>
    );
  }
  if (!companies) {
    return (
      <Group justify='center' mt='xl'>
        <Loader />
      </Group>
    );
  }
  if (companies.length === 0) {
    return (
      <Alert color='yellow' icon={<IconAlertTriangle size={18} />} title={WAREHOUSE_MODULE_NAME} m='md' data-testid='warehouse-no-access'>
        No tiene el permiso {WAREHOUSE_MODULE_NAME} en ninguna empresa. Lo asigna un administrador en Administración → Usuarios.
      </Alert>
    );
  }

  const company = companies.find((c) => String(c.idCompany) === companyId) ?? null;
  const current = warehouses?.find((w) => String(w.id) === warehouseId) ?? null;

  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--mantine-color-body)', overflowX: 'hidden' }}>
      <div className='max-w-7xl mx-auto py-3 sm:py-8 px-3 sm:px-6 lg:px-8'>
        <Card shadow='sm' p={{ base: 'md', sm: 'xl' }} radius='md' withBorder mb='md'>
          <Breadcrumbs separator={<IconChevronRight size={16} />} mb='sm' style={{ flexWrap: 'wrap' }}>
            <Anchor component={Link} href='/process'>
              Procesos
            </Anchor>
            <Text>{WAREHOUSE_MODULE_NAME}</Text>
          </Breadcrumbs>
          <Group justify='space-between' align='flex-end' wrap='wrap' gap='md'>
            <div style={{ minWidth: 0 }}>
              <Title order={1} fz={{ base: 26, sm: 30 }} className='font-bold mb-1 flex items-center gap-3' data-testid='warehouse-title'>
                <IconBuildingWarehouse size={28} style={{ flexShrink: 0, color: 'var(--mantine-primary-color-filled)' }} />
                {WAREHOUSE_MODULE_NAME}
              </Title>
              <Text size='md' c='dimmed'>
                {current ? `${current.name}${current.address ? ` · ${current.address}` : ''}` : `Bodegas de ${company?.companyName ?? ''}`}
              </Text>
            </div>
            <Group gap='sm' align='flex-end' wrap='wrap' w={{ base: '100%', sm: 'auto' }}>
              {companies.length > 1 && (
                <Select
                  label='Empresa'
                  size='md'
                  allowDeselect={false}
                  data={companies.map((c) => ({ value: String(c.idCompany), label: c.companyName }))}
                  value={companyId}
                  onChange={setCompanyId}
                  w={{ base: '100%', sm: 240 }}
                  data-testid='warehouse-company'
                />
              )}
              {warehouses && warehouses.length > 1 && (
                <Select
                  label='Bodega'
                  size='md'
                  allowDeselect={false}
                  data={warehouses.map((w) => ({ value: String(w.id), label: w.name }))}
                  value={warehouseId}
                  onChange={setWarehouseId}
                  w={{ base: '100%', sm: 280 }}
                  data-testid='warehouse-select'
                />
              )}
            </Group>
          </Group>
        </Card>
        {warehouses && warehouses.length === 0 && (
          <Alert color='blue' title='Sin bodegas'>
            Esta empresa aún no tiene bodegas configuradas.
          </Alert>
        )}
        {loading && (
          <Group justify='center' mt='xl'>
            <Loader />
          </Group>
        )}
        {detail && <WarehouseViewer key={detail.id} warehouse={detail} />}
      </div>
    </div>
  );
}
