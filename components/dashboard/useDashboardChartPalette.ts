'use client';

import { createContext, useContext } from 'react';
import { useTheme } from '../providers';
import { darkChartSeriesColors, statusChartVibrantColors } from '../../lib/theme/tokens';
import {
  dashboardChartTheme,
  dashboardChartThemeDark,
  categoricalChartPalette,
  categoricalChartPaletteDark,
  encargadoBarPalette,
  encargadoBarPaletteDark,
  encargadoBarPaletteMantine,
  statusChartColors,
  statusChartColorsDark,
} from './chartTheme';

/**
 * Categorical palette override for a subtree (2026-12-10): a "Mis tableros" page with a company
 * brand theme (lib/my-dashboards/themes.ts) paints its charts with that brand's colors.
 */
export const ChartPaletteOverrideContext = createContext<{ light: readonly string[]; dark: readonly string[] } | null>(null);

export function useDashboardChartPalette() {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const override = useContext(ChartPaletteOverrideContext);

  const statusColors = isDark ? statusChartColorsDark : statusChartColors;

  return {
    isDark,
    palette: isDark ? dashboardChartThemeDark : dashboardChartTheme,
    statusColors,
    /** Barras, donas y KPIs con color saturado */
    chartStatusColors: statusChartVibrantColors,
    statusSeries: [
      { name: 'Completada', label: 'Completadas', color: statusColors.completada },
      { name: 'Pendiente', label: 'Pendientes', color: statusColors.pendiente },
      { name: 'En Proceso', label: 'En proceso', color: statusColors.enProceso },
    ] as const,
    barPalette: isDark ? encargadoBarPaletteDark : encargadoBarPalette,
    barPaletteMantine: encargadoBarPaletteMantine,
    categoricalPalette: override ? (isDark ? override.dark : override.light) : isDark ? categoricalChartPaletteDark : categoricalChartPalette,
    seriesColors: isDark ? darkChartSeriesColors : encargadoBarPalette,
    labelColor: isDark ? dashboardChartThemeDark.chartAxisColor : dashboardChartTheme.chartAxisColor,
  };
}
