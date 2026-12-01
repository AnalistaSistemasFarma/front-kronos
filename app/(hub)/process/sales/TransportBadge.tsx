'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Alert, Badge, Group, Text, Tooltip } from '@mantine/core';
import { IconSnowflake, IconSun, IconTruckDelivery } from '@tabler/icons-react';
import {
  TRANSPORT_LABELS,
  transportCounts,
  transportSummary,
  type ItemTransport,
  type TransportType,
} from '../../../../lib/sales/transport';

/**
 * Cold / dry transport of the offer items (OLP: OITM.U_IT_TipoTransporte).
 * The hook asks the API only for codes it has not seen yet; companies without the field get enabled=false.
 */
export function useItemTransport(companyId: string | number, codes: (string | undefined | null)[]) {
  const [enabled, setEnabled] = useState(false);
  const [items, setItems] = useState<Record<string, ItemTransport>>({});
  const asked = useRef(new Set<string>());
  const disabled = useRef(false);
  const key = codes.map((c) => String(c ?? '').trim()).filter(Boolean).sort().join('|');

  useEffect(() => {
    asked.current = new Set();
    disabled.current = false;
    setItems({});
    setEnabled(false);
  }, [companyId]);

  useEffect(() => {
    if (!companyId || disabled.current) return;
    const pending = [...new Set(key.split('|').filter(Boolean))].filter((c) => !asked.current.has(c));
    if (!pending.length) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      pending.forEach((c) => asked.current.add(c));
      fetch('/api/sales/item-transport', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: Number(companyId), codes: pending }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (cancelled || !d) return;
          if (!d.enabled) {
            disabled.current = true;
            return;
          }
          setEnabled(true);
          setItems((prev) => ({ ...prev, ...(d.items ?? {}) }));
        })
        .catch(() => pending.forEach((c) => asked.current.delete(c)));
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [companyId, key]);

  return { enabled, items };
}

export function TransportBadge({ info }: { info?: ItemTransport | null }) {
  if (!info?.transport) return <Text size="xs" c="dimmed">—</Text>;
  const cold = info.transport === 'FRIO';
  const badge = (
    <Badge size="sm" variant="light" color={cold ? 'blue' : 'orange'} leftSection={cold ? <IconSnowflake size={12} /> : <IconSun size={12} />}>
      {TRANSPORT_LABELS[info.transport]}
    </Badge>
  );
  return info.temperature ? (
    <Tooltip label={`Temperatura: ${info.temperature}`} withArrow multiline maw={240}>
      {badge}
    </Tooltip>
  ) : (
    badge
  );
}

/** Document-level summary: one type for the whole offer, or a warning when cold and dry are mixed. */
export function TransportSummary({ types }: { types: (TransportType | null | undefined)[] }) {
  const summary = transportSummary(types);
  if (!summary) return null;
  const { frio, seco } = transportCounts(types);
  if (summary === 'MIXTO') {
    return (
      <Alert color="yellow" variant="light" p="xs" icon={<IconTruckDelivery size={18} />}>
        <Text size="sm" fw={600}>Transporte: {TRANSPORT_LABELS.MIXTO}</Text>
        <Text size="xs">
          {frio} línea(s) de frío y {seco} de seco. Revise si el despacho debe ir por separado.
        </Text>
      </Alert>
    );
  }
  const cold = summary === 'FRIO';
  return (
    <Group gap={6}>
      <IconTruckDelivery size={16} />
      <Text size="sm" fw={600}>Transporte:</Text>
      <Badge variant="light" color={cold ? 'blue' : 'orange'} leftSection={cold ? <IconSnowflake size={12} /> : <IconSun size={12} />}>
        {TRANSPORT_LABELS[summary]}
      </Badge>
    </Group>
  );
}
