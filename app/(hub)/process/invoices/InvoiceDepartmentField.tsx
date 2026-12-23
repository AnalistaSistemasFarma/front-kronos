'use client';

import { useEffect, useState } from 'react';
import { Alert, Select, Text } from '@mantine/core';
import { IconBuilding } from '@tabler/icons-react';

interface Department {
  id: number;
  name: string;
}

interface Recipient {
  id: string;
  name: string;
  email: string;
}

export interface InvoiceDepartmentState {
  departments: Department[];
  departmentId: number | null;
  setDepartmentId: (id: number | null) => void;
  department: Department | null;
  recipients: Recipient[];
  loading: boolean;
  loaded: boolean;
  error: string | null;
  problem: string | null;
}

export function useInvoiceDepartment(companyId: number | null, opened: boolean): InvoiceDepartmentState {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [departmentId, setDepartmentId] = useState<number | null>(null);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (opened) return;
    setDepartmentId(null);
    setRecipients([]);
    setLoaded(false);
  }, [opened]);

  useEffect(() => {
    if (!opened || companyId == null) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ companyId: String(companyId) });
    if (departmentId != null) params.set('departmentId', String(departmentId));
    fetch(`/api/invoices/authorizers?${params}`, { cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'No se pudo cargar el departamento');
        if (cancelled) return;
        setDepartments(Array.isArray(data.departments) ? data.departments : []);
        setRecipients(Array.isArray(data.authorizers) ? data.authorizers : []);
        if (departmentId == null && data.departmentId != null) setDepartmentId(Number(data.departmentId));
        setLoaded(true);
      })
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [opened, companyId, departmentId]);

  const department = departments.find((d) => d.id === departmentId) ?? null;
  let problem: string | null = null;
  if (error) problem = 'no se pudo cargar tu departamento';
  else if (!loaded) problem = 'espera a que cargue tu departamento';
  else if (departments.length === 0) problem = 'tu usuario no tiene departamento en SynerLink';
  else if (!department) problem = 'elige el departamento de la factura';

  return { departments, departmentId, setDepartmentId, department, recipients, loading, loaded, error, problem };
}

export function InvoiceDepartmentField({ state }: { state: InvoiceDepartmentState }) {
  if (state.error) {
    return (
      <Alert color='red' title='No se pudo cargar tu departamento'>
        {state.error}
      </Alert>
    );
  }
  if (state.loaded && state.departments.length === 0) {
    return (
      <Alert color='red' title='Sin departamento'>
        Tu usuario no tiene departamento en SynerLink, así que la factura no llegaría a ningún autorizador. Pide a sistemas
        que te lo asigne.
      </Alert>
    );
  }
  if (state.departments.length === 1) {
    return (
      <div>
        <Text size='sm' fw={500}>
          Departamento
        </Text>
        <Text size='sm'>{state.departments[0].name}</Text>
      </div>
    );
  }
  return (
    <Select
      label='Departamento'
      description='La factura llega a los autorizadores de este departamento'
      placeholder='Elige el departamento'
      data={state.departments.map((d) => ({ value: String(d.id), label: d.name }))}
      value={state.departmentId != null ? String(state.departmentId) : null}
      onChange={(v) => state.setDepartmentId(v ? Number(v) : null)}
      comboboxProps={{ withinPortal: true, zIndex: 1100 }}
      leftSection={<IconBuilding size={16} />}
      required
    />
  );
}

export function InvoiceRecipients({ state }: { state: InvoiceDepartmentState }) {
  return (
    <div>
      <Text size='sm' fw={500}>
        Departamento: {state.department?.name ?? '—'}
      </Text>
      {state.recipients.length > 0 ? (
        <Text size='sm' c='dimmed'>
          Le llegará a: {state.recipients.map((r) => r.name).join(', ')}
        </Text>
      ) : (
        <Text size='sm' c='orange'>
          Nadie en este departamento tiene el permiso de autorizar facturas en la empresa. La factura queda creada, pero
          avisa a sistemas para que asigne un autorizador.
        </Text>
      )}
    </div>
  );
}
