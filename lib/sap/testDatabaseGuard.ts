import { esEntornoPruebas } from '../entorno';
import { isOneDriveSandbox } from '../onedrive/root';
import { sentryEnvironment } from '../sentry';

const TEST_DATABASE = /^z_PRUEBAS_/i;

export const NOT_A_TEST_DATABASE = 'Este ambiente es de pruebas y la conexión de la empresa no apunta a una base de pruebas de SAP. No se creó nada en SAP.';

/** Every sign must say production. A deployment that does not identify itself counts as testing. */
const isProduction = () => sentryEnvironment() === 'production' && !esEntornoPruebas() && !isOneDriveSandbox();

/** Outside production, SynerLink only writes in the test databases of SAP. */
export function canWriteInSap(companyDB: string | null | undefined): boolean {
  return isProduction() || TEST_DATABASE.test(String(companyDB ?? '').trim());
}
