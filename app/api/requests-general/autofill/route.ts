import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { AUTOFILL_SOURCES, type AutofillSource, type AutofillValues } from '../../../../lib/requests-general/autofill';
import { hasClarificationAccess } from '../../../../lib/export-po-clarification/access';
import { fillForCustomer, fillForItem, itemCodeOf } from '../../../../lib/export-po-clarification/master';
import { MasterUnavailableError, loadMaster } from '../../../../lib/export-po-clarification/masterDb';
import { withMssqlPool } from '../../../../lib/mssqlPool';

/**
 * GET /api/requests-general/autofill?source=export_customer_product&customer=<value>&items=A,B
 * What the master proposes for the customer and the items chosen in a create-request form
 * (see lib/requests-general/autofill.ts). Read only. Each source answers only to users of its module
 * (export_customer_product → export clarification access); without it the form simply proposes nothing.
 */

const MAX_ITEMS = 100;

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email;
  if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });

  const params = new URL(req.url).searchParams;
  const source = params.get('source') as AutofillSource | null;
  if (!source || !AUTOFILL_SOURCES.includes(source)) return NextResponse.json({ error: 'Origen no válido' }, { status: 400 });
  // The only source today belongs to the export clarification module; a new source adds its own check here.
  if (!(await hasClarificationAccess(email))) return NextResponse.json({ error: 'No tiene acceso a estos datos' }, { status: 403 });
  const customer = (params.get('customer') ?? '').slice(0, 300);
  const items = [...new Set((params.get('items') ?? '').split(',').map(itemCodeOf).filter(Boolean))].slice(0, MAX_ITEMS);

  try {
    const rows = await withMssqlPool((pool) => loadMaster(pool));
    const byItem: Record<string, AutofillValues> = {};
    for (const code of items) {
      const fill = fillForItem(rows, code, customer || undefined);
      if (fill) byItem[code] = fill;
    }
    return NextResponse.json(
      { customer: customer ? fillForCustomer(rows, customer) : null, items: byItem },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    // Not installed yet: the form simply proposes nothing.
    if (err instanceof MasterUnavailableError) return NextResponse.json({ customer: null, items: {} });
    console.error('Error reading autofill values:', err);
    return NextResponse.json({ error: 'No se pudieron consultar los datos' }, { status: 500 });
  }
}
