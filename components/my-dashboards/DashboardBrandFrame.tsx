'use client';

/**
 * Company brand frame of a "Mis tableros" page ("Línea gráfica", 2026-12-10, conv 6 msg 1757):
 * header with the company logo, brand colors as CSS variables (KPI and card accents), the brand
 * chart palette and the brand font. Light and dark. The owner picks the brand among their companies.
 */
import { useMemo, type CSSProperties, type ReactNode } from 'react';
import { Box, Group, Select, Text } from '@mantine/core';
import { ChartPaletteOverrideContext } from '../dashboard/useDashboardChartPalette';
import { useTheme } from '../providers';
import { DASHBOARD_THEMES, themeCssVars, themeOf, type ThemeKey } from '../../lib/my-dashboards/themes';

export default function DashboardBrandFrame({
  themeKey,
  companyLogo,
  title,
  options,
  saving,
  onChange,
  children,
}: {
  themeKey: string | null;
  /** company.company_logo for brands without a logo file in the repo. */
  companyLogo: string | null;
  title: string;
  /** Themes the owner may choose (empty for viewers: no selector). */
  options: ThemeKey[];
  saving?: boolean;
  onChange?: (theme: ThemeKey) => void;
  children: ReactNode;
}) {
  const { theme: scheme } = useTheme();
  const dark = scheme === 'dark';
  const theme = themeOf(themeKey);
  const vars = useMemo(() => themeCssVars(theme, dark), [theme, dark]);
  const palette = useMemo(() => ({ light: theme.palette.light, dark: theme.palette.dark }), [theme]);
  const logo = theme.logo ? (dark ? theme.logo.dark : theme.logo.light) : companyLogo;

  return (
    <ChartPaletteOverrideContext.Provider value={palette}>
      <Box className={`dash-theme dash-theme--${theme.key}`} style={vars as CSSProperties} data-theme-key={theme.key}>
        <Group justify='space-between' wrap='wrap' gap='sm' className='dash-theme__header'>
          <Group gap='sm' wrap='nowrap' style={{ minWidth: 0 }}>
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logo} alt={`Logo ${theme.label}`} className='dash-theme__logo' />
            ) : (
              <Text fw={700} className='dash-theme__wordmark'>
                {theme.label}
              </Text>
            )}
            <Text fw={600} size='lg' lineClamp={1} className='dash-theme__title'>
              {title}
            </Text>
          </Group>
          {options.length > 1 && onChange && (
            <Select
              size='xs'
              w={220}
              label='Línea gráfica'
              data={options.map((k) => ({ value: k, label: DASHBOARD_THEMES[k].label }))}
              value={theme.key}
              onChange={(v) => v && v !== theme.key && onChange(v as ThemeKey)}
              allowDeselect={false}
              disabled={saving}
              styles={{ input: { fontSize: 16 } }}
            />
          )}
        </Group>
        {children}
      </Box>
    </ChartPaletteOverrideContext.Provider>
  );
}
