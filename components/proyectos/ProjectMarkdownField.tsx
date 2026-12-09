'use client';

import { useState } from 'react';
import { Box, Input, Tabs, Text, Textarea } from '@mantine/core';
import ChatMarkdown from '../chat/ChatMarkdown';

/**
 * Markdown text field for the project «Detalles» panel and the new-project modal
 * (description and assistant instructions, 2026-12-09).
 *
 * The textarea is still the source of truth (plain text in the DB, no schema change).
 * «Vista previa» renders it with the chat's renderer (ChatMarkdown): same closed element
 * whitelist, no raw HTML, safe URL schemes only.
 *
 * Read-only (no edit permission or archived project): only the rendered Markdown is shown.
 */
export interface ProjectMarkdownFieldProps {
  label: string;
  description?: string;
  value: string;
  onChange?: (value: string) => void;
  readOnly?: boolean;
  maxLength?: number;
  minRows?: number;
  maxRows?: number;
  placeholder?: string;
  /** Text shown when the field is empty and read-only. */
  emptyText?: string;
  testId?: string;
}

export function ProjectMarkdown({ content, className }: { content: string; className?: string }) {
  return <ChatMarkdown content={content} className={['proyecto-md', className].filter(Boolean).join(' ')} />;
}

export default function ProjectMarkdownField({
  label,
  description,
  value,
  onChange,
  readOnly = false,
  maxLength,
  minRows = 2,
  maxRows = 8,
  placeholder,
  emptyText = 'Sin contenido.',
  testId,
}: ProjectMarkdownFieldProps) {
  const [tab, setTab] = useState<string | null>('write');
  const hasContent = value.trim().length > 0;

  if (readOnly) {
    return (
      <Input.Wrapper label={label} description={description} data-testid={testId ? `${testId}-readonly` : undefined}>
        <Box className='proyecto-md-box' mt={4}>
          {hasContent ? (
            <ProjectMarkdown content={value} />
          ) : (
            <Text size='sm' c='dimmed'>
              {emptyText}
            </Text>
          )}
        </Box>
      </Input.Wrapper>
    );
  }

  return (
    <Input.Wrapper label={label} description={description}>
      <Tabs value={tab} onChange={setTab} variant='outline' radius='md' keepMounted mt={4}>
        <Tabs.List>
          <Tabs.Tab value='write' data-testid={testId ? `${testId}-tab-write` : undefined}>
            Escribir
          </Tabs.Tab>
          <Tabs.Tab value='preview' data-testid={testId ? `${testId}-tab-preview` : undefined}>
            Vista previa
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value='write' pt='xs'>
          <Textarea
            aria-label={label}
            value={value}
            onChange={(e) => onChange?.(e.currentTarget.value)}
            maxLength={maxLength}
            autosize
            minRows={minRows}
            maxRows={maxRows}
            placeholder={placeholder}
            data-testid={testId}
          />
        </Tabs.Panel>
        <Tabs.Panel value='preview' pt='xs'>
          <Box className='proyecto-md-box' data-testid={testId ? `${testId}-preview` : undefined}>
            {hasContent ? (
              <ProjectMarkdown content={value} />
            ) : (
              <Text size='sm' c='dimmed'>
                Nada que mostrar todavía.
              </Text>
            )}
          </Box>
        </Tabs.Panel>
      </Tabs>
      <Text size='xs' c='dimmed' mt={4}>
        Admite Markdown: **negrita**, *cursiva*, - para listas, # para títulos y [texto](https://…) para enlaces.
      </Text>
    </Input.Wrapper>
  );
}
