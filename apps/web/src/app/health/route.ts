import { NextResponse, type NextRequest } from 'next/server';
import { getPool } from '@twiggy/core';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const deep = req.nextUrl.searchParams.get('deep') === '1';
  if (!deep) {
    return NextResponse.json({ status: 'ok', service: 'twiggy-genie' });
  }

  try {
    await getPool().query('SELECT 1');
    return NextResponse.json({ status: 'ok', service: 'twiggy-genie', db: 'ok' });
  } catch {
    return NextResponse.json(
      { status: 'degraded', service: 'twiggy-genie', db: 'unreachable' },
      { status: 503 },
    );
  }
}
