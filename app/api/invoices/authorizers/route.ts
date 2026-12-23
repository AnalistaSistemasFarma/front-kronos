import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionUser } from '../../../../lib/chat/http';
import { getInvoicesCompany } from '../../../../lib/invoices/access';
import { listCompanyInvoiceAuthorizers } from '../../../../lib/invoices/authorization';

export async function GET(request: NextRequest) {
  try {
    const user = await resolveSessionUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const params = new URL(request.url).searchParams;
    const companyId = Number(params.get('companyId'));
    if (!Number.isInteger(companyId) || companyId <= 0) {
      return NextResponse.json({ error: 'Falta la empresa' }, { status: 400 });
    }
    const company = await getInvoicesCompany(user.email, companyId);
    if (!company) return NextResponse.json({ error: 'Sin acceso a esta empresa' }, { status: 403 });

    const authorizers = (await listCompanyInvoiceAuthorizers(companyId)).filter((a) => a.id !== user.id);

    return NextResponse.json({ authorizers }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    console.error('Error listing supplier invoice authorizers:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
