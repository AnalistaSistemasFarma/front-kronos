'use client';

import { Accordion, Badge, Chip, Code, Group, Stack, Switch, Text } from '@mantine/core';
import { byCompany, evaluate, evaluateBase, type Catalog, type Effect } from '../../../lib/agent-controls/engine';
import { ACCESS_LABEL, companyLabel, EFFECT_COLOR, EFFECT_LABEL } from '../../../lib/agent-controls/wording';
import type { StoredRule } from './types';
import type { Switches } from './useSwitches';

const STRENGTH: Effect[] = ['allow', 'confirm', 'deny'];

/** The people that the base policy names. Everyone else is denied. */
export function basePeople(catalog: Catalog): string[] {
  return [...new Set(catalog.rules.filter((r) => r.effect !== 'deny').flatMap((r) => r.persons))].filter((p) => p !== '*').sort();
}

/** What a person gets today for each function: one effect, or the list by company when it changes. */
function summary(catalog: Catalog, rules: StoredRule[], person: string, tool: Catalog['tools'][number]) {
  const companies = byCompany(tool) ? catalog.companies : [null];
  const answers = companies
    .filter((company) => evaluateBase(catalog, { person, tool: tool.name, company }).effect !== 'deny' || !byCompany(tool))
    .map((company) => ({ company, ...evaluate(catalog, rules, { person, tool: tool.name, company }) }));
  const effects = [...new Set(answers.map((a) => a.effect))].sort((a, b) => STRENGTH.indexOf(a) - STRENGTH.indexOf(b));
  return effects.map((effect) => ({
    effect,
    companies: byCompany(tool) ? answers.filter((a) => a.effect === effect).map((a) => a.company as string) : [],
    changed: answers.some((a) => a.effect === effect && a.rule.startsWith('control:')),
  }));
}

const offers = (catalog: Catalog, person: string, tool: Catalog['tools'][number]) =>
  (byCompany(tool) ? catalog.companies : [null]).some((company) => evaluateBase(catalog, { person, tool: tool.name, company }).effect !== 'deny');

export function PermissionSwitch({ switches, label, kind, target, short }: { switches: Switches; label: string; kind: 'tool' | 'group'; target: string; short?: boolean }) {
  const scope = { target_kind: kind, target, company: '*' };
  const { on, lockedBy } = switches.state(scope);
  return (
    <Switch
      mt={short ? 6 : 0}
      size='sm'
      color='green'
      checked={on}
      disabled={switches.disabled || lockedBy !== null}
      onChange={() => switches.toggle(scope, label)}
      label={short ? (on ? 'Activo' : 'Revocado') : label}
      description={lockedBy ?? undefined}
      aria-label={`${on ? 'Revocar' : 'Restaurar'}: ${label}`}
      data-testid={`switch-${target}`}
    />
  );
}

export function BasePolicyList({ catalog, rules, person, switches }: { catalog: Catalog; rules: StoredRule[]; person: string; switches: Switches }) {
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
              <Stack gap='md'>
                {!switches.readOnly && <PermissionSwitch switches={switches} label={`Toda el área: ${group.label}`} kind='group' target={group.id} />}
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
                            {s.companies.length && s.companies.length < catalog.companies.length ? `: ${s.companies.map(companyLabel).join(', ')}` : ''}
                          </Badge>
                        ))}
                      </Stack>
                    </Group>
                    {!switches.readOnly && offers(catalog, person, tool) && <PermissionSwitch switches={switches} label={tool.label} kind='tool' target={tool.name} short />}
                    {!switches.readOnly && byCompany(tool) && offers(catalog, person, tool) && (
                      <Group gap={6} mt={6}>
                        {catalog.companies
                          .filter((company) => evaluateBase(catalog, { person, tool: tool.name, company }).effect !== 'deny')
                          .map((company) => {
                            const scope = { target_kind: 'tool' as const, target: tool.name, company };
                            const { on, lockedBy } = switches.state(scope);
                            return (
                              <Chip
                                key={company}
                                size='xs'
                                color='green'
                                checked={on}
                                disabled={switches.disabled || lockedBy !== null}
                                onChange={() => switches.toggle(scope, `${tool.label}, ${companyLabel(company)}`)}
                                data-testid={`chip-${tool.name}-${company}`}
                              >
                                {companyLabel(company)}
                              </Chip>
                            );
                          })}
                      </Group>
                    )}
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
