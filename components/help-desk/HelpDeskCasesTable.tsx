'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Group, Pagination, Table, Text } from '@mantine/core';
import { IconTicket, IconUser } from '@tabler/icons-react';
import type { HelpDeskCaseListItem } from '../../lib/help-desk/types';
import { getCaseContactEmail, getCaseContactEmailDisplay } from '../../lib/help-desk/contactEmail';
import { formatTicketDateTime } from '../../lib/help-desk/dates';
import { getPriorityColor, getPriorityIcon, getStatusColor } from '../../lib/help-desk/ticketDisplay';
import { saveTicketsListForNavigation } from '../../lib/help-desk/ticketsBoardStorage';

interface HelpDeskCasesTableProps {
  tickets: HelpDeskCaseListItem[];
  showRequester?: boolean;
  emptyMessage?: string;
  emptyHint?: string;
  /** Rows drawn per page; without it every case is drawn (slow with thousands of cases). */
  pageSize?: number;
}

export function HelpDeskCasesTable({
  tickets,
  showRequester = false,
  emptyMessage = 'No se encontraron casos',
  emptyHint = 'Intenta ajustar los filtros',
  pageSize,
}: HelpDeskCasesTableProps) {
  const router = useRouter();
  const [page, setPage] = useState(1);

  // Back to the first page whenever the list changes (new filter or search).
  useEffect(() => {
    setPage(1);
  }, [tickets]);

  const pageCount = pageSize ? Math.max(1, Math.ceil(tickets.length / pageSize)) : 1;
  const visibleTickets = useMemo(
    () => (pageSize ? tickets.slice((page - 1) * pageSize, page * pageSize) : tickets),
    [tickets, page, pageSize]
  );

  const openTicket = (ticket: HelpDeskCaseListItem) => {
    const contactEmail = getCaseContactEmail(ticket);
    const normalized = { ...ticket, email: contactEmail || undefined };
    try {
      sessionStorage.setItem('selectedTicket', JSON.stringify(normalized));
    } catch {
      // Sin espacio en sessionStorage: el detalle carga el caso por ?id=.
    }
    saveTicketsListForNavigation(tickets, ticket.id_case);
    router.push(`/process/help-desk/view-ticket?id=${ticket.id_case}`);
  };

  return (
    <div className='overflow-x-auto'>
      <Table striped highlightOnHover layout='fixed' className='min-w-[1080px]'>
        <Table.Thead>
          <Table.Tr>
            <Table.Th style={{ width: 88, minWidth: 88 }}>ID</Table.Th>
            <Table.Th style={{ width: '22%' }}>Asunto</Table.Th>
            {showRequester && <Table.Th style={{ width: '16%' }}>Solicitante</Table.Th>}
            <Table.Th>Empresa</Table.Th>
            <Table.Th>Prioridad</Table.Th>
            <Table.Th>Estado</Table.Th>
            <Table.Th>Fecha de Creación</Table.Th>
            <Table.Th>Fecha de Cierre</Table.Th>
            <Table.Th>Técnico Asignado</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {tickets.length === 0 ? (
            <Table.Tr>
              <Table.Td colSpan={showRequester ? 9 : 8} className='text-center py-12 text-gray-500'>
                <div className='flex flex-col items-center gap-3'>
                  <IconTicket size={48} className='text-gray-300' />
                  <Text size='lg' fw={500}>
                    {emptyMessage}
                  </Text>
                  <Text size='sm'>{emptyHint}</Text>
                </div>
              </Table.Td>
            </Table.Tr>
          ) : (
            visibleTickets.map((ticket) => {
              const contactEmail = getCaseContactEmail(ticket);
              const contactEmailLabel = getCaseContactEmailDisplay(ticket);

              return (
              <Table.Tr
                key={ticket.id_case}
                className='cursor-pointer hover:bg-gray-50 transition-colors'
                onClick={() => openTicket(ticket)}
              >
                <Table.Td style={{ width: 88, minWidth: 88 }} className='whitespace-nowrap'>
                  <Badge variant='light' color='blue' size='sm' className='font-mono tabular-nums'>
                    #{ticket.id_case}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  <Text fw={500} lineClamp={2} title={ticket.subject_case}>
                    {ticket.subject_case}
                  </Text>
                </Table.Td>
                {showRequester && (
                  <Table.Td>
                    <div>
                      <Text size='sm' fw={500} className='max-w-[200px] truncate'>
                        {ticket.requester_name || '—'}
                      </Text>
                      <Text
                        size='xs'
                        c='dimmed'
                        fs={contactEmail ? undefined : 'italic'}
                        className='max-w-[200px] truncate'
                        title={contactEmailLabel}
                      >
                        {contactEmailLabel}
                      </Text>
                    </div>
                  </Table.Td>
                )}
                <Table.Td>
                  <Text size='sm'>{ticket.company}</Text>
                </Table.Td>
                <Table.Td>
                  <Group gap={4}>
                    {getPriorityIcon(ticket.priority)}
                    <Badge color={getPriorityColor(ticket.priority)} variant='light' size='sm'>
                      {ticket.priority}
                    </Badge>
                  </Group>
                </Table.Td>
                <Table.Td>
                  <Badge color={getStatusColor(ticket.status)} variant='light' size='sm'>
                    {ticket.status}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  <Text size='sm'>{formatTicketDateTime(ticket.creation_date)}</Text>
                </Table.Td>
                <Table.Td>
                  <Text size='sm' c={ticket.end_date ? undefined : 'dimmed'}>
                    {formatTicketDateTime(ticket.end_date)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Group gap={4}>
                    <IconUser size={14} className='text-gray-400' />
                    <Text size='sm'>{ticket.nombreTecnico || 'Sin asignar'}</Text>
                  </Group>
                </Table.Td>
              </Table.Tr>
            );
            })
          )}
        </Table.Tbody>
      </Table>
      {pageSize && pageCount > 1 && (
        <Group justify='space-between' mt='md' gap='sm' className='min-w-[1080px]'>
          <Text size='sm' c='dimmed'>
            Mostrando {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, tickets.length)} de {tickets.length}
          </Text>
          <Pagination value={page} onChange={setPage} total={pageCount} size='sm' siblings={1} />
        </Group>
      )}
    </div>
  );
}
