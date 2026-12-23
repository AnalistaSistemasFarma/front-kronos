import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionUser } from '../../../../lib/chat/http';
import { getInvoicesCompany } from '../../../../lib/invoices/access';
import { listInvoiceAuthorizers, listUserDepartments } from '../../../../lib/invoices/authorization';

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

    const departments = await listUserDepartments(user.id);
    const requested = Number(params.get('departmentId'));
    const department =
      departments.length === 1 ? departments[0] : departments.find((d) => d.id === requested) ?? null;

    const authorizers = department
      ? (await listInvoiceAuthorizers(companyId, { source: 'synerlink', id: department.id })).filter(
          (a) => a.email.toLowerCase() !== user.email.toLowerCase()
        )
      : [];

    return NextResponse.json(
      { departments, departmentId: department?.id ?? null, authorizers },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (error) {
    console.error('Error listing supplier invoice authorizers:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
