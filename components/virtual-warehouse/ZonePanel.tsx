'use client';

import { Anchor, Badge, Card, CloseButton, Group, Stack, Text } from '@mantine/core';
import { IconFileText } from '@tabler/icons-react';
import Link from 'next/link';
import { ZONE_CATEGORY_LABEL } from '../../lib/virtual-warehouse/constants';
import type { WarehouseZoneDto } from '../../lib/virtual-warehouse/rules';

const PENDING = 'Por definir';

function Row({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <Text size='xs' c='dimmed' tt='uppercase' fw={600}>
        {label}
      </Text>
      <Text size='sm' c={value ? undefined : 'dimmed'}>
        {value || PENDING}
      </Text>
    </div>
  );
}

/** Detail card of a zone: regulatory category, conditions, notes and linked SGC documents. */
export default function ZonePanel({ zone, onClose, compact }: { zone: WarehouseZoneDto; onClose?: () => void; compact?: boolean }) {
  const area = zone.area.toLocaleString('es-CO', { maximumFractionDigits: 1 });
  return (
    <Card withBorder radius='md' p='md' data-testid='warehouse-zone-panel' style={{ borderLeft: `6px solid ${zone.color}` }}>
      <Group justify='space-between' align='flex-start' wrap='nowrap' gap='xs'>
        <Group gap='xs' wrap='nowrap' style={{ minWidth: 0 }}>
          <Badge size='lg' color={zone.color} autoContrast style={{ flexShrink: 0 }}>
            {zone.number}
          </Badge>
          <Text fw={700} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            {zone.name}
          </Text>
        </Group>
        {onClose && <CloseButton aria-label='Cerrar' onClick={onClose} />}
      </Group>
      <Group gap={6} mt='xs'>
        <Badge variant='light' color={zone.color} autoContrast>
          {ZONE_CATEGORY_LABEL[zone.category]}
        </Badge>
        {zone.approximate && (
          <Badge variant='outline' color='orange'>
            Aproximado
          </Badge>
        )}
      </Group>
      <Text size='sm' mt='xs'>
        Área ≈ {area} m²{zone.height >= 0.2 ? ` · altura ≈ ${zone.height.toLocaleString('es-CO')} m` : ' · zona demarcada en el piso'}
      </Text>
      {!compact && (
        <Stack gap={8} mt='sm'>
          <Row label='Temperatura' value={zone.temperature} />
          <Row label='Condiciones' value={zone.conditions} />
          <Row label='Área responsable' value={zone.responsibleArea} />
          {zone.notes && <Row label='Notas' value={zone.notes} />}
          <div>
            <Text size='xs' c='dimmed' tt='uppercase' fw={600}>
              Documentos del SGC
            </Text>
            {zone.documents.length === 0 ? (
              <Text size='sm' c='dimmed'>
                Sin documentos vinculados
              </Text>
            ) : (
              zone.documents.map((d) => (
                <Anchor key={d.id} component={Link} href={d.href} size='sm' style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <IconFileText size={16} />
                  {d.code} · {d.title}
                </Anchor>
              ))
            )}
          </div>
        </Stack>
      )}
    </Card>
  );
}
