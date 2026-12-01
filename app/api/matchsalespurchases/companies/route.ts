import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { prisma } from '@/lib/prisma';

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const companies = await prisma.company.findMany({
      where: { sap_endpoints: { some: {} } },
      select: { id_company: true, company: true },
      orderBy: { company: 'asc' },
    });

    return NextResponse.json({
      companies: companies.map((c) => ({ id: c.id_company, name: c.company })),
    });
  } catch (error) {
    console.error('Error listando empresas del cruce OV/OC:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
