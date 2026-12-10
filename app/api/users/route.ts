import bcrypt from 'bcryptjs';
import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { checkAdminPrivileges } from '../../../lib/access-control';
import { lockIdentifier } from '../../../lib/auth/account-security/lockout';
import { getActiveLocks, type LockStatus } from '../../../lib/auth/account-security/lockout-store';
import { prisma } from '../../../lib/prisma';
import { authOptions } from '../auth/[...nextauth]/route';

// GET /api/users - List users with pagination and filters
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const isAdmin = await checkAdminPrivileges(session.user.email);
    if (!isAdmin) {
      return NextResponse.json({ error: 'Forbidden: Admin access required' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const page = parseInt(searchParams.get('page') || '1', 10);
    const limit = parseInt(searchParams.get('limit') || '10', 10);
    const search = searchParams.get('search')?.trim() || '';
    const role = searchParams.get('role') || '';
    const status = searchParams.get('status') || '';

    const skip = (page - 1) * limit;

    const where: {
      OR?: Array<
        | { name?: { contains: string } }
        | { email?: { contains: string } }
        | { identification?: { contains: string } }
      >;
      role?: string;
      isActive?: boolean;
    } = {};

    if (search) {
      // SQL Server: no usar mode 'insensitive' (no soportado por Prisma en este provider).
      // Busca en toda la tabla (no solo la página actual); la paginación se aplica después.
      where.OR = [
        { name: { contains: search } },
        { email: { contains: search } },
        { identification: { contains: search } },
      ];
    }

    if (role) {
      where.role = role;
    }

    if (status) {
      where.isActive = status === 'active';
    }

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          isActive: true,
          createdAt: true,
          phone: true,
          identification: true,
        },
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.user.count({ where }),
    ]);

    // Active failed-login locks (account lockout, 2026-12-10). Without the table the list still works.
    let locks = new Map<string, LockStatus>();
    try {
      locks = await getActiveLocks(users.map((u) => lockIdentifier('credentials', u.email) ?? ''));
    } catch (error) {
      console.error('[account-security] Could not read the active locks:', error instanceof Error ? error.message : error);
    }

    return NextResponse.json({
      users: users.map((u) => {
        const lock = locks.get(lockIdentifier('credentials', u.email) ?? '');
        return { ...u, lock: lock ? { lockedAt: lock.lockedAt, lockedUntil: lock.lockedUntil, failedAttempts: lock.failedAttempts } : null };
      }),
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error('Error fetching users:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// POST /api/users - Create new user
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const isAdmin = await checkAdminPrivileges(session.user.email);
    if (!isAdmin) {
      return NextResponse.json({ error: 'Forbidden: Admin access required' }, { status: 403 });
    }

    const { name, email, password, role = 'user', phone, identification } = await request.json();

    if (!name || !email || !password) {
      return NextResponse.json(
        { error: 'Name, email, and password are required' },
        { status: 400 }
      );
    }

    if (password.length < 8) {
      return NextResponse.json(
        { error: 'Password must be at least 8 characters long' },
        { status: 400 }
      );
    }

    const existingUser = await prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      return NextResponse.json({ error: 'User with this email already exists' }, { status: 400 });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    const user = await prisma.user.create({
      data: {
        name,
        email,
        password: hashedPassword,
        role,
        ...(phone && { phone }),
        ...(identification && { identification }),
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true,
        phone: true,
        identification: true,
      },
    });

    await prisma.userAuditLog.create({
      data: {
        user_id: user.id,
        action: 'CREATE',
        performed_by: session.user.email,
        details: `User created with role: ${role}`,
      },
    });

    return NextResponse.json({ user }, { status: 201 });
  } catch (error) {
    console.error('Error creating user:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
