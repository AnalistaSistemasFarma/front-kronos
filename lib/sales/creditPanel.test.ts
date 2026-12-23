import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it } from 'vitest';
import { CreditError } from '@/app/(hub)/process/sales/SalesCreditPanel';

describe('credit panel error', () => {
  it('shows the message and a retry button, without figures', () => {
    const html = renderToStaticMarkup(
      createElement(MantineProvider, null, createElement(CreditError, { message: 'SAP cerró la conexión', onRetry: () => undefined }))
    );
    expect(html).toContain('SAP cerró la conexión');
    expect(html).toMatch(/<button[^>]*>.*Reintentar.*<\/button>/);
    expect(html).not.toContain('$ ');
  });
});
