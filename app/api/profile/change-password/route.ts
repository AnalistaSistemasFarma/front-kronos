import bcrypt from 'bcryptjs';
import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { PasswordPolicyError, changeUserPassword } from '../../../../lib/auth/account-security/password-store';
import { prisma } from '../../../../lib/prisma';
import { authOptions } from '../../auth/[...nextauth]/route';

// Simple in-memory rate limiter
const rateLimitMap = new Map<string, { attempts: number; resetTime: number }>();
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000; // 15 minutes

function checkRateLimit(email: string): boolean {
  const now = Date.now();
  const record = rateLimitMap.get(email);

  if (!record || now > record.resetTime) {
    rateLimitMap.set(email, { attempts: 1, resetTime: now + WINDOW_MS });
    return true;
  }

  if (record.attempts >= MAX_ATTEMPTS) {
    return false;
  }

  record.attempts++;
  return true;
}

/**
 * POST /api/profile/change-password - the person changes their own password (also the forced
 * change after the first login, an admin reset or the expiry). The password policy and the
 * history come from the security settings (lib/auth/account-security).
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }

    if (!checkRateLimit(session.user.email.trim().toLowerCase())) {
      return NextResponse.json(
        { error: 'Demasiados intentos de cambio de contraseña. Espere 15 minutos e intente de nuevo.' },
        { status: 429 }
      );
    }

    const { currentPassword, newPassword, confirmPassword } = await request.json();

    if (!currentPassword || !newPassword || !confirmPassword) {
      return NextResponse.json(
        { error: 'La contraseña actual, la nueva y su confirmación son obligatorias' },
        { status: 400 }
      );
    }

    if (newPassword !== confirmPassword) {
      return NextResponse.json({ error: 'La nueva contraseña y su confirmación no coinciden' }, { status: 400 });
    }

    const user = await prisma.user.findUnique({
      where: { email: session.user.email },
    });

    if (!user || !user.password) {
      return NextResponse.json({ error: 'Usuario no encontrado o sin contraseña local' }, { status: 404 });
    }

    const isCurrentPasswordValid = await bcrypt.compare(currentPassword, user.password);
    if (!isCurrentPasswordValid) {
      return NextResponse.json({ error: 'La contraseña actual es incorrecta' }, { status: 400 });
    }

    try {
      await changeUserPassword({ userId: user.id, newPassword, actorEmail: session.user.email, action: 'self_change' });
    } catch (error) {
      if (error instanceof PasswordPolicyError) {
        return NextResponse.json({ error: error.errors.join(' '), errors: error.errors }, { status: 400 });
      }
      throw error;
    }

    await prisma.userAuditLog.create({
      data: {
        user_id: user.id,
        action: 'PASSWORD_CHANGE',
        performed_by: session.user.email,
        details: 'Password changed successfully',
      },
    });

    return NextResponse.json({ message: 'Contraseña cambiada correctamente' });
  } catch (error) {
    console.error('Error changing password:', error);
    return NextResponse.json({ error: 'Error interno al cambiar la contraseña' }, { status: 500 });
  }
}
