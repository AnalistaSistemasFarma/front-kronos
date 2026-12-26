'use client';

import { Badge, Card, Stack, Switch, Table, Text, Title, Tooltip } from '@mantine/core';
import { byCompany, evaluateBase, type Catalog } from '../../../lib/agent-controls/engine';
import { companyLabel } from '../../../lib/agent-controls/wording';
import type { Switches } from './useSwitches';
import { brandName } from '../../../lib/brand/config';

/** Rows are companies, columns are areas. The first switch revokes the whole company. */
export function CompanyGrid({ catalog, person, switches }: { catalog: Catalog; person: string; switches: Switches }) {
  const groups = catalog.groups.filter((g) => catalog.tools.some((t) => t.group === g.id && byCompany(t)));
  if (!groups.length) return null;

  const cell = (group: Catalog['groups'][number] | null, company: string) => {
    if (group?.no_connector?.includes(company)) {
      return (
        <Text size='xs' c='dimmed' data-testid={`grid-${group.id}-${company}`}>
          Sin conector
        </Text>
      );
    }
    const tools = catalog.tools.filter((t) => byCompany(t) && (!group || t.group === group.id));
    const offered = tools.filter((t) => evaluateBase(catalog, { person, tool: t.name, company }).effect !== 'deny');
    if (!offered.length) {
      return (
        <Text size='sm' c='dimmed' title='La política base no lo incluye'>
          —
        </Text>
      );
    }
    const scope = { target_kind: group ? ('group' as const) : ('all' as const), target: group?.id ?? '*', company };
    const { on, lockedBy } = switches.state(scope);
    const label = `${group ? group.label : 'Toda la empresa'}, ${companyLabel(company)}`;
    const partial = on && offered.some((t) => !switches.state({ target_kind: 'tool', target: t.name, company }).on);
    if (switches.readOnly) {
      return (
        <Badge size='sm' tt='none' variant='light' color={partial ? 'orange' : on ? 'green' : 'red'} data-testid={`grid-${group?.id ?? 'all'}-${company}`}>
          {partial ? 'Parcial' : on ? 'Activo' : 'Revocado'}
        </Badge>
      );
    }
    return (
      <Tooltip label={lockedBy ?? (partial ? 'Hay funciones revocadas dentro de esta área.' : on ? 'Revocar' : 'Restaurar')} withArrow>
        <Stack gap={2} align='center'>
          <Switch
            checked={on}
            disabled={switches.disabled || lockedBy !== null}
            onChange={() => switches.toggle(scope, label)}
            color={partial ? 'orange' : 'green'}
            aria-label={`${on ? 'Revocar' : 'Restaurar'}: ${label}`}
            data-testid={`grid-${group?.id ?? 'all'}-${company}`}
          />
          {partial && (
            <Text size='xs' c='orange'>
              Parcial
            </Text>
          )}
        </Stack>
      </Tooltip>
    );
  };

  return (
    <Card withBorder radius='md' data-testid='agent-company-grid'>
      <Stack gap='sm'>
        <Title order={3} size='h4'>
          Permisos por empresa
        </Title>
        <Text size='sm' c='dimmed'>
          {switches.readOnly ? 'Así están hoy los permisos del agente.' : 'Apague un interruptor para revocar. Se aplica en segundos. Encenderlo de nuevo pide confirmación.'}
        </Text>
        <div style={{ overflowX: 'auto' }} data-testid='agent-company-grid-scroll'>
          <Table verticalSpacing='xs' horizontalSpacing={4} withRowBorders>
            <Table.Thead>
              <Table.Tr>
                <Table.Th fz='xs'>Empresa</Table.Th>
                <Table.Th ta='center' fz='xs'>Toda</Table.Th>
                {groups.map((g) => (
                  <Table.Th key={g.id} ta='center' fz='xs'>
                    {g.label.replace(/ \(.*\)$/, '')}
                  </Table.Th>
                ))}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {catalog.companies.map((company) => (
                <Table.Tr key={company}>
                  <Table.Td>
                    <Text size='sm' fw={500}>
                      {companyLabel(company)}
                    </Text>
                  </Table.Td>
                  <Table.Td ta='center'>{cell(null, company)}</Table.Td>
                  {groups.map((g) => (
                    <Table.Td key={g.id} ta='center'>
                      {cell(g, company)}
                    </Table.Td>
                  ))}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </div>
        <Text size='xs' c='dimmed'>
          En {brandName()}, el agente toma la empresa del registro, no de lo que escribe. Oculta los registros de una empresa revocada y los que no indican empresa.
          Correo, Teams, documentos y memoria no trabajan por empresa.
        </Text>
      </Stack>
    </Card>
  );
}
