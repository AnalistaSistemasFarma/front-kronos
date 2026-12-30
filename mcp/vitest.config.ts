import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    globals: false,
    // La suite cubre las 49 herramientas: «Consultar a un agente» encendido (en producción va apagado
    // por defecto; test/correo-agente-bandera.test.ts prueba el apagado).
    // The dashboard tools default grant (on in production) is off for the legacy tool-count tests;
    // test/dashboards.test.ts turns it on explicitly. Same for the project administration default grant
    // (test/project-admin.test.ts turns it on) and for the own-image tool (test/agent-image.test.ts).
    env: { CORREO_AGENTE_HABILITADO: 'true', MCP_DASHBOARD_TOOLS_DEFAULT: 'off', MCP_PROJECT_ADMIN_TOOLS_DEFAULT: 'off', MCP_AGENT_IMAGE_TOOL_DEFAULT: 'off' },
  },
});
