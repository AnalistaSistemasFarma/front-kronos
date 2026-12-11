/**
 * Demo block that uses EVERY chart kind (sample for agents and for the chat).
 * Kept as a fixture so the tests prove it parses.
 */
export const ALL_CHARTS_SAMPLE = [
  'root = Stack([kpis, row1, row2, combo, row3, heat])',
  'kpis = Stack([k1, k2, k3], "row")',
  'k1 = StatCard("Ventas del mes", "$ 1.250 M", "vs. noviembre 2025", "up", [920, 980, 1010, 1100, 1180, 1250])',
  'k2 = StatCard("Pedidos", 384, "últimos 30 días", "up", [310, 325, 340, 352, 371, 384])',
  'k3 = StatCard("Tiempo medio de entrega", "2,4 días", "meta 3 días", "down", [3.4, 3.1, 2.9, 2.8, 2.6, 2.4])',
  'row1 = Stack([sales, trend], "row")',
  'sales = Chart("bar", ["Jul", "Ago", "Sep", "Oct", "Nov", "Dic"], [{name: "2025", values: [810, 860, 905, 940, 1010, 1080]}, {name: "2026", values: [920, 980, 1010, 1100, 1180, 1250]}], "Ventas por mes (millones COP)", {unit: "M"})',
  'trend = Chart("area", ["Jul", "Ago", "Sep", "Oct", "Nov", "Dic"], [{name: "Margen bruto", values: [31.2, 32.5, 30.8, 33.9, 34.6, 35.1]}], "Margen bruto mensual", {unit: "%", decimals: 1})',
  'row2 = Stack([lines, top], "row")',
  'lines = Chart("line", ["Sem 1", "Sem 2", "Sem 3", "Sem 4"], [{name: "Radicadas", values: [142, 155, 149, 168]}, {name: "Resueltas", values: [130, 151, 158, 160]}], "Solicitudes por semana")',
  'top = Chart("barH", ["Clínica Santa María", "Hospital San Rafael", "Drogas La Economía", "Cruz Verde", "Audifarma"], [{name: "Ventas", values: [182500000, 156300000, 121800000, 98400000, 76200000]}], "Top 5 clientes", {currency: true})',
  'combo = Chart("combo", ["Jul", "Ago", "Sep", "Oct", "Nov", "Dic"], [{name: "Ventas (M COP)", values: [920, 980, 1010, 1100, 1180, 1250]}, {name: "Cumplimiento", values: [76.7, 81.7, 84.2, 91.7, 98.3, 104.2]}], "Ventas y cumplimiento de meta", {rightUnit: "%", decimals: 0})',
  'row3 = Stack([share, mix, funnel, goal], "row")',
  'share = Chart("donut", ["OneLATAM Pharma", "Farmalogica", "Laboratorios Ryan", "Kelab", "Abamia"], [{name: "Ventas", values: [540, 410, 300, 120, 80]}], "Participación por empresa (M COP)", {unit: "M"})',
  'mix = Chart("pie", ["Institucional", "Comercial", "Licitaciones"], [{name: "Pedidos", values: [212, 118, 54]}], "Pedidos por canal")',
  'funnel = Chart("funnel", ["Ofertas", "Pedidos", "Facturas", "Recaudo"], [{name: "Documentos", values: [480, 312, 268, 231]}], "Embudo oferta → pedido → factura")',
  'goal = Chart("gauge", ["Meta diciembre"], [{name: "Ventas", values: [1250]}], "Cumplimiento de meta", {target: 1200, max: 1500, unit: "M"})',
  'mixStack = Chart("stacked", ["Bogotá", "Medellín", "Cali", "Barranquilla"], [{name: "Abiertas", values: [42, 28, 19, 11]}, {name: "En proceso", values: [35, 22, 14, 9]}, {name: "Cerradas", values: [120, 84, 61, 40]}], "Solicitudes por sede y estado")',
  'mixStackH = Chart("stackedH", ["Compras", "Tesorería", "Contabilidad"], [{name: "Vencidas", values: [6, 3, 2]}, {name: "A tiempo", values: [21, 14, 9]}], "ANS por proceso")',
  'heat = Stack([mixStack, mixStackH, hm])',
  'hm = Chart("heatmap", ["7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18"], [{name: "Lun", values: [4, 12, 18, 21, 17, 9, 6, 14, 19, 16, 11, 5]}, {name: "Mar", values: [3, 10, 16, 19, 15, 8, 5, 13, 17, 15, 10, 4]}, {name: "Mié", values: [5, 11, 17, 22, 18, 10, 7, 15, 20, 17, 12, 6]}, {name: "Jue", values: [4, 9, 15, 18, 16, 9, 6, 12, 16, 14, 9, 4]}, {name: "Vie", values: [6, 13, 19, 24, 20, 11, 5, 10, 13, 11, 7, 3]}], "Solicitudes por día y hora")',
].join('\n');
