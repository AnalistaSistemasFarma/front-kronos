'use client';

import { Alert, Button, Card, Select, Stack, Text, TextInput, Title } from '@mantine/core';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { byCompany, type Answer, type Catalog } from '../../../lib/agent-controls/engine';
import { companyLabel, EFFECT_COLOR, EFFECT_LABEL, explain } from '../../../lib/agent-controls/wording';
import { postControls } from './types';

/** "Try it": the server decides with the same engine as the agent. Nothing is executed. */
export function TestPanel({ code, catalog, person }: { code: string; catalog: Catalog; person: string }) {
  const [email, setEmail] = useState(person);
  const [tool, setTool] = useState(catalog.tools[0]?.name ?? '');
  const [company, setCompany] = useState<string | null>(catalog.companies[0] ?? null);
  const [result, setResult] = useState<{ answer: Answer; enabled: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const chosen = catalog.tools.find((t) => t.name === tool);

  const run = async () => {
    setBusy(true);
    try {
      setResult(await postControls({ agent: code, action: 'test', person: email, tool, company: chosen && byCompany(chosen) ? company : null }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'No se pudo probar.');
    } finally {
      setBusy(false);
    }
  };
  const clear = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setResult(null);
  };

  return (
    <Card withBorder radius='md' data-testid='agent-test-panel'>
      <Stack gap='sm'>
        <Title order={3} size='h4'>
          Probar
        </Title>
        <Text size='sm' c='dimmed'>
          Vea qué pasaría, sin ejecutar nada.
        </Text>
        <TextInput label='Correo de la persona' value={email} onChange={(e) => clear(setEmail)(e.currentTarget.value)} />
        <Select
          label='Función'
          data={catalog.groups.map((g) => ({ group: g.label, items: catalog.tools.filter((t) => t.group === g.id).map((t) => ({ value: t.name, label: t.label })) }))}
          value={tool}
          onChange={(v) => v && clear(setTool)(v)}
          searchable
          allowDeselect={false}
        />
        {chosen && byCompany(chosen) && <Select label='Empresa' data={catalog.companies.map((c) => ({ value: c, label: companyLabel(c) }))} value={company} onChange={(v) => v && clear(setCompany)(v)} allowDeselect={false} />}
        <Button variant='light' onClick={() => void run()} loading={busy} data-testid='agent-test-run'>
          Probar
        </Button>
        {result && (
          <Alert color={EFFECT_COLOR[result.answer.effect]} variant='light' title={EFFECT_LABEL[result.answer.effect]} data-testid='agent-test-result'>
            {explain(result.answer.rule)}
            {!result.enabled && ' El agente está apagado: hoy no responde a nadie.'}
            {chosen?.note && result.answer.effect !== 'deny' && ` ${chosen.note}`}
          </Alert>
        )}
      </Stack>
    </Card>
  );
}
