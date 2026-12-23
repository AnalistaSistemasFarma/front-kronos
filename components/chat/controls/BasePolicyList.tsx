'use client';

import { Accordion, Badge, Code, Group, Stack, Text } from '@mantine/core';
import { evaluate, evaluateBase, type Catalog, type Effect } from '../../../lib/agent-controls/engine';
import { ACCESS_LABEL, EFFECT_COLOR, EFFECT_LABEL } from '../../../lib/agent-controls/wording';
import type { StoredRule } from './types';

const STRENGTH: Effect[] = ['allow', 'confirm', 'deny'];

/** The people that the base policy names. Everyone else is denied. */
export function basePeople(catalog: Catalog): string[] {
  return [...new Set(catalog.rules.filter((r) => r.effect !== 'deny').flatMap((r) => r.persons))].filter((p) => p !== '*').sort();
}

/** What a person gets today for each function: one effect, or the list by company when it changes. */
function summary(catalog: Catalog, rules: StoredRule[], person: string, tool: Catalog['tools'][number]) {
  const companies = tool.needs_company ? catalog.companies : [null];
  const answers = companies
    .filter((company) => evaluateBase(catalog, { person, tool: tool.name, company }).effect !== 'deny' || !tool.needs_company)
    .map((company) => ({ company, ...evaluate(catalog, rules, { person, tool: tool.name, company }) }));
  const effects = [...new Set(answers.map((a) => a.effect))].sort((a, b) => STRENGTH.indexOf(a) - STRENGTH.indexOf(b));
  return effects.map((effect) => ({
    effect,
    companies: tool.needs_company ? answers.filter((a) => a.effect === effect).map((a) => a.company as string) : [],
    changed: answers.some((a) => a.effect === effect && a.rule.startsWith('control:')),
  }));
}

export function BasePolicyList({ catalog, rules, person }: { catalog: Catalog; rules: StoredRule[]; person: string }) {
  return (
    <Accordion variant='separated' multiple>
      {catalog.groups.map((group) => {
        const tools = catalog.tools.filter((t) => t.group === group.id);
        if (!tools.length) return null;
        const states = tools.flatMap((t) => summary(catalog, rules, person, t));
        return (
          <Accordion.Item key={group.id} value={group.id}>
            <Accordion.Control>
              <Group justify='space-between' gap='xs' pr='xs'>
                <Text fw={500}>{group.label}</Text>
                <Group gap={6}>
                  {STRENGTH.filter((e) => states.some((s) => s.effect === e)).map((e) => (
                    <Badge key={e} color={EFFECT_COLOR[e]} variant={states.some((s) => s.effect === e && s.changed) ? 'filled' : 'light'} tt='none'>
                      {EFFECT_LABEL[e]}
                    </Badge>
                  ))}
                </Group>
              </Group>
            </Accordion.Control>
            <Accordion.Panel>
              <Stack gap='sm'>
                {tools.map((tool) => (
                  <div key={tool.name}>
                    <Group justify='space-between' gap='xs' align='flex-start'>
                      <div style={{ flex: '1 1 12rem', minWidth: 0 }}>
                        <Text size='sm'>{tool.label}</Text>
                        <Text size='xs' c='dimmed' style={{ overflowWrap: 'anywhere' }}>
                          {ACCESS_LABEL[tool.access]} · <Code fz='xs'>{tool.name}</Code>
                        </Text>
                      </div>
                      <Stack gap={4} align='flex-end'>
                        {summary(catalog, rules, person, tool).map((s) => (
                          <Badge key={s.effect} color={EFFECT_COLOR[s.effect]} variant={s.changed ? 'filled' : 'light'} tt='none'>
                            {EFFECT_LABEL[s.effect]}
                            {s.companies.length && s.companies.length < catalog.companies.length ? `: ${s.companies.join(', ')}` : ''}
                          </Badge>
                        ))}
                      </Stack>
                    </Group>
                    {tool.note && (
                      <Text size='xs' c='dimmed'>
                        {tool.note}
                      </Text>
                    )}
                  </div>
                ))}
              </Stack>
            </Accordion.Panel>
          </Accordion.Item>
        );
      })}
    </Accordion>
  );
}
