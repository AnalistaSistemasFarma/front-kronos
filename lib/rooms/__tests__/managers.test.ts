import { describe, expect, it } from 'vitest';
import { parseRooms, toPublicRooms, DEFAULT_SITE_NAME } from '../config';
import { BOOKING_CANCELLERS, bookingWindowFor, canCancelAnyBooking, validateCancelReason } from '../managers';
import { ROOM_MANAGERS, canManageRooms, validateNewRoom, validateRoomUpdate } from '../managers';

describe('room managers', () => {
  it('only Nicolás Rivera and Cristian Baldión', () => {
    expect([...ROOM_MANAGERS].sort()).toEqual(['cristian.baldion@gsslatam.com', 'nicolas.rivera@gsslatam.com']);
  });
  it('matches case-insensitively and rejects everyone else', () => {
    expect(canManageRooms('Cristian.Baldion@gsslatam.com ')).toBe(true);
    expect(canManageRooms('nicolas.rivera@gsslatam.com')).toBe(true);
    expect(canManageRooms('someone@gsslatam.com')).toBe(false);
    expect(canManageRooms('')).toBe(false);
    expect(canManageRooms(null)).toBe(false);
    expect(canManageRooms('cristian.baldion@gsslatam.com.evil.com')).toBe(false);
  });
});

describe('new room validation', () => {
  const ok = { companyId: 4, name: ' Sala   3 ', mailbox: ' Sala3@GssLatam.com ', windowDays: 15 };
  it('normalizes a valid room', () => {
    expect(validateNewRoom(ok)).toEqual({
      companyId: 4,
      name: 'Sala 3',
      mailbox: 'sala3@gsslatam.com',
      windowDays: 15,
    });
  });
  it('requires company, name and a valid mailbox', () => {
    expect(validateNewRoom({ ...ok, companyId: 0 })).toMatch(/empresa/);
    expect(validateNewRoom({ ...ok, companyId: 'x' })).toMatch(/empresa/);
    expect(validateNewRoom({ ...ok, name: '' })).toMatch(/nombre de la sala/);
    expect(validateNewRoom({ ...ok, mailbox: 'not-an-email' })).toMatch(/buzón/);
  });
  it('booking window between 1 and 1080 days', () => {
    expect(validateNewRoom({ ...ok, windowDays: 0 })).toMatch(/ventana/);
    expect(validateNewRoom({ ...ok, windowDays: 2.5 })).toMatch(/ventana/);
    expect(validateNewRoom({ ...ok, windowDays: 365 })).toMatchObject({ windowDays: 365 });
  });
});

describe('booking cancellers', () => {
  it('Cristian, Nicolás and Brenda can cancel any booking', () => {
    expect([...BOOKING_CANCELLERS].sort()).toEqual([
      'brenda.sanabria@gsslatam.com',
      'cristian.baldion@gsslatam.com',
      'nicolas.rivera@gsslatam.com',
    ]);
    expect(canCancelAnyBooking('Brenda.Sanabria@gsslatam.com')).toBe(true);
    expect(canCancelAnyBooking('someone@gsslatam.com')).toBe(false);
  });
  it('only Cristian, Nicolás and Brenda book beyond the room window', () => {
    expect(bookingWindowFor('brenda.sanabria@gsslatam.com', 7)).toBe(365);
    expect(bookingWindowFor('Cristian.Baldion@gsslatam.com', 7)).toBe(365);
    expect(bookingWindowFor('nicolas.rivera@gsslatam.com', 7)).toBe(365);
    expect(bookingWindowFor('someone@gsslatam.com', 7)).toBe(7);
    expect(bookingWindowFor(null, 7)).toBe(7);
  });
  it('Brenda cancels but does not manage rooms', () => {
    expect(canManageRooms('brenda.sanabria@gsslatam.com')).toBe(false);
  });
  it('reason is required and normalized', () => {
    expect(validateCancelReason('  ')).toMatch(/motivo/);
    expect(validateCancelReason('ok')).toMatch(/motivo/);
    expect(validateCancelReason(' Visita   de auditoría ')).toEqual({ reason: 'Visita de auditoría' });
    expect(validateCancelReason('x'.repeat(501))).toMatch(/máximo/);
  });
});

describe('room edit validation', () => {
  it('accepts name, company and window; never a mailbox', () => {
    expect(validateRoomUpdate({ companyId: 2, name: ' Sala  Norte ', windowDays: 30 })).toEqual({
      companyId: 2,
      name: 'Sala Norte',
      windowDays: 30,
    });
  });
  it('rejects an empty name or a missing company', () => {
    expect(validateRoomUpdate({ companyId: 2, name: '', windowDays: 30 })).toMatch(/nombre/);
    expect(validateRoomUpdate({ name: 'Sala', windowDays: 30 })).toMatch(/empresa/);
  });
});

describe('sites', () => {
  it('rooms from SALAS_ROOMS go to the default site', () => {
    const rooms = parseRooms('quietroom@gsslatam.com|Quiet Room');
    expect(toPublicRooms(rooms)).toEqual([
      { id: 'quietroom', name: 'Quiet Room', windowDays: 7, siteId: 0, siteName: DEFAULT_SITE_NAME },
    ]);
  });
});
