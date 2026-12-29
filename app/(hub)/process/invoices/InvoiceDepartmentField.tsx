'use client';

import { useEffect, useMemo, useState } from 'react';
import { Alert, Select, Stack, Text } from '@mantine/core';
import { IconBuilding, IconUserCheck } from '@tabler/icons-react';
import { brandName } from '../../../../lib/brand/config';

interface Department {
  id: number;
  name: string;
}

export interface InvoiceAuthorizerOption {
  id: string;
  name: string;
  email: string;
  departments: Department[];
  /** Can authorize every invoice of the department, not only the assigned ones. */
  byDepartment: boolean;
}

export interface InvoiceAuthorizerState {
  authorizers: InvoiceAuthorizerOption[];
  /** The creator is the only person with the permission in the company. */
  onlyCreator: boolean;
  authorizerId: string | null;
  setAuthorizerId: (id: string | null) => void;
  departmentId: number | null;
  setDepartmentId: (id: number | null) => void;
  authorizer: InvoiceAuthorizerOption | null;
  department: Department | null;
  recipients: InvoiceAuthorizerOption[];
  loading: boolean;
  loaded: boolean;
  error: string | null;
  problem: string | null;
}

export function useInvoiceAuthorizers(companyId: number | null, opened: boolean): InvoiceAuthorizerState {
  const [authorizers, setAuthorizers] = useState<InvoiceAuthorizerOption[]>([]);
  const [onlyCreator, setOnlyCreator] = useState(false);
  const [authorizerId, setAuthorizerIdState] = useState<string | null>(null);
  const [departmentId, setDepartmentId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (opened) return;
    setAuthorizerIdState(null);
    setDepartmentId(null);
    setLoaded(false);
  }, [opened]);

  useEffect(() => {
    if (!opened || companyId == null) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/invoices/authorizers?companyId=${companyId}`, { cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'No se pudieron cargar los autorizadores');
        if (cancelled) return;
        setAuthorizers(Array.isArray(data.authorizers) ? data.authorizers : []);
        setOnlyCreator(Boolean(data.onlyCreator));
        setLoaded(true);
      })
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [opened, companyId]);

  const authorizer = authorizers.find((a) => a.id === authorizerId) ?? null;

  const setAuthorizerId = (id: string | null) => {
    setAuthorizerIdState(id);
    const next = authorizers.find((a) => a.id === id);
    setDepartmentId(next?.departments.length === 1 ? next.departments[0].id : null);
  };

  const department = authorizer?.departments.find((d) => d.id === departmentId) ?? null;
  const recipients = useMemo(
    () =>
      department
        ? authorizers.filter((a) => a.id === authorizerId || (a.byDepartment && a.departments.some((d) => d.id === department.id)))
        : [],
    [authorizers, authorizerId, department]
  );

  let problem: string | null = null;
  if (error) problem = 'no se pudieron cargar los autorizadores';
  else if (!loaded) problem = 'espera a que carguen los autorizadores';
  else if (!authorizer) problem = 'elige el autorizador';
  else if (!department) problem = `elige el departamento de ${authorizer.name}`;

  return {
    authorizers,
    onlyCreator,
    authorizerId,
    setAuthorizerId,
    departmentId,
    setDepartmentId,
    authorizer,
    department,
    recipients,
    loading,
    loaded,
    error,
    problem,
  };
}

export function InvoiceAuthorizerField({ state }: { state: InvoiceAuthorizerState }) {
  if (state.error) {
    return (
      <Alert color='red' title='No se pudieron cargar los autorizadores'>
        {state.error}
      </Alert>
    );
  }
  if (state.loaded && state.authorizers.length === 0) {
    return (
      <Alert color='red' title={state.onlyCreator ? 'No hay otro autorizador' : 'Sin autorizadores'}>
        {state.onlyCreator
          ? 'Eres la única persona con el permiso de autorizar facturas en esta empresa, y no puedes autorizar una factura que tú creas. Pide a sistemas que le asigne el permiso a otra persona.'
          : 'Nadie tiene el permiso de autorizar facturas en esta empresa. Pide a sistemas que asigne uno.'}
      </Alert>
    );
  }
  return (
    <Stack gap='xs'>
      <Select
        label='Autorizador'
        placeholder={state.loading ? 'Cargando…' : 'Busca por nombre'}
        data={state.authorizers.map((a) => ({
          value: a.id,
          label: a.departments.length > 0 ? a.name : `${a.name} — Sin departamento en ${brandName()}`,
          disabled: a.departments.length === 0,
        }))}
        value={state.authorizerId}
        onChange={state.setAuthorizerId}
        searchable
        nothingFoundMessage='Sin coincidencias'
        comboboxProps={{ withinPortal: true, zIndex: 1100 }}
        leftSection={<IconUserCheck size={16} />}
        required
      />
      {state.authorizer && state.authorizer.departments.length > 1 ? (
        <Select
          label='Departamento'
          description={`${state.authorizer.name} está en varios departamentos`}
          placeholder='Elige el departamento'
          data={state.authorizer.departments.map((d) => ({ value: String(d.id), label: d.name }))}
          value={state.departmentId != null ? String(state.departmentId) : null}
          onChange={(v) => state.setDepartmentId(v ? Number(v) : null)}
          comboboxProps={{ withinPortal: true, zIndex: 1100 }}
          leftSection={<IconBuilding size={16} />}
          required
        />
      ) : null}
      {state.department ? (
        <Text size='xs' c='dimmed'>
          La factura queda asignada a {state.authorizer?.name}. También la puede autorizar quien tenga el permiso «Facturas de mi
          Departamento» en {state.department.name}.
        </Text>
      ) : null}
    </Stack>
  );
}

export function InvoiceRecipients({
  departmentName,
  recipients,
}: {
  departmentName: string | null;
  recipients: { name: string }[];
}) {
  return (
    <div>
      <Text size='sm' fw={500}>
        Departamento: {departmentName ?? '—'}
      </Text>
      {recipients.length > 0 ? (
        <Text size='sm' c='dimmed'>
          Le llegará a: {recipients.map((r) => r.name).join(', ')}
        </Text>
      ) : (
        <Text size='sm' c='orange'>
          Hoy nadie puede autorizar esta factura. Se puede crear, pero pide a sistemas que asigne el permiso a alguien del
          departamento.
        </Text>
      )}
    </div>
  );
}
