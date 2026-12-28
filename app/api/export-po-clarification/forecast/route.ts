import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { hasClarificationAccess } from '../../../../lib/export-po-clarification/access';
import {
  ForecastError,
  forecastMutation,
  readForecast,
  saveForecast,
} from '../../../../lib/export-po-clarification/forecastData';

async function handle(action: (email: string) => Promise<NextResponse>) {
  try {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email;
    if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    if (!(await hasClarificationAccess(email))) {
      return NextResponse.json({ error: 'No tiene acceso a este módulo' }, { status: 403 });
    }
    return await action(email);
  } catch (error) {
    if (error instanceof ForecastError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error in export clarification forecast:', error);
    return NextResponse.json({ error: 'No se pudo procesar el pronóstico' }, { status: 500 });
  }
}

export async function GET() {
  return handle(async (email) =>
    NextResponse.json(await readForecast(email), { headers: { 'Cache-Control': 'no-store' } })
  );
}

export async function POST(req: Request) {
  return handle(async (email) => {
    const body = await req.json().catch(() => null);
    const parsed = forecastMutation.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Revise los campos obligatorios, las cantidades y las fechas' }, { status: 400 });
    }
    await saveForecast(email, parsed.data);
    return NextResponse.json(await readForecast(email), { headers: { 'Cache-Control': 'no-store' } });
  });
}
