import { describe, expect, it, vi } from 'vitest';
import { readCorreoConfig } from '../../correo/config';
import { canSendFromMailbox, findProgramMailbox, loadProgramMailbox, normalizeMailbox, sharedMailboxAccess } from '../mailbox';
import { privacyPolicyPath, privacyPolicyUrl } from '../privacyPolicy';

// Shared mailbox of a vigilance program and personal-data policy of the company (2026-12-22).

function pool(rows: unknown[] | Error) {
  const query = vi.fn(async () => {
    if (rows instanceof Error) throw rows;
    return { recordset: rows };
  });
  const request = () => {
    const r = { input: vi.fn(() => r), query };
    return r;
  };
  return { request } as never;
}

const missingTable = Object.assign(new Error('Invalid object name'), { number: 208 });

describe('program shared mailbox', () => {
  it('normalizes the address and rejects anything that is not one e-mail', () => {
    expect(normalizeMailbox('  FarmacoVigilancia@OLP.com ')).toBe('farmacovigilancia@olp.com');
    expect(normalizeMailbox('a@b.co; c@d.co')).toBeNull();
    expect(normalizeMailbox('')).toBeNull();
    expect(normalizeMailbox(null)).toBeNull();
  });

  it('loads the mailbox of the company and program, or null when missing', async () => {
    expect(await loadProgramMailbox(pool([{ mailbox: 'TV@olp.com', company: 'ONELATAMPHARMA ' }]), 3, 'technovigilance')).toEqual({
      companyId: 3,
      company: 'ONELATAMPHARMA',
      program: 'technovigilance',
      mailbox: 'tv@olp.com',
    });
    expect(await loadProgramMailbox(pool([]), 3, 'technovigilance')).toBeNull();
    expect(await loadProgramMailbox(pool([{ mailbox: 'no es correo', company: 'X' }]), 3, 'technovigilance')).toBeNull();
    expect(await loadProgramMailbox(pool([]), 0, 'technovigilance')).toBeNull();
  });

  it('treats a table that is not installed yet as no shared mailbox', async () => {
    expect(await loadProgramMailbox(pool(missingTable), 3, 'pharmacovigilance')).toBeNull();
    expect(await findProgramMailbox(pool(missingTable), 'fv@olp.com')).toBeNull();
    await expect(loadProgramMailbox(pool(new Error('timeout')), 3, 'pharmacovigilance')).rejects.toThrow('timeout');
  });

  it('finds a configured mailbox by address, only for a vigilance program', async () => {
    expect(await findProgramMailbox(pool([{ id_company: 3, company: 'OLP', module_key: 'pharmacovigilance', mailbox: 'fv@olp.com' }]), 'FV@olp.com')).toMatchObject({
      companyId: 3,
      program: 'pharmacovigilance',
      mailbox: 'fv@olp.com',
    });
    expect(await findProgramMailbox(pool([{ id_company: 3, company: 'OLP', module_key: 'other', mailbox: 'fv@olp.com' }]), 'fv@olp.com')).toBeNull();
    expect(await findProgramMailbox(pool([]), 'not an address')).toBeNull();
  });

  it('acts on the shared mailbox and keeps the person who acts as author', () => {
    const access = sharedMailboxAccess({ companyId: 3, company: 'ONELATAMPHARMA', program: 'technovigilance', mailbox: 'tv@olp.com' }, { idUser: 'u1', name: 'Ana' });
    expect(access).toMatchObject({ idUser: 'u1', nombre: 'Ana', email: 'tv@olp.com' }); // english-check-ignore: Correo module contract
    expect(access.empresas).toEqual([{ idCompany: 3, companyName: 'ONELATAMPHARMA' }]);
    expect(sharedMailboxAccess({ companyId: 3, company: 'OLP', program: 'technovigilance', mailbox: 'tv@olp.com' }, { idUser: 'u1', name: '' }).nombre).toBe('Tecnovigilancia · OLP');
  });

  it('is only used to send when its tenant may send (CORREO_<K>_ENVIO)', () => {
    const env = {
      CORREO_MODO: 'graph', // english-check-ignore: legacy env var
      CORREO_INQUILINOS: 'olp', // english-check-ignore: legacy env var
      CORREO_OLP_TENANT_ID: '6206efcd-0000-0000-0000-000000000000', // english-check-ignore: legacy env var
      CORREO_OLP_CLIENT_ID: '6206efcd-1111-1111-1111-111111111111', // english-check-ignore: legacy env var
      CORREO_OLP_CLIENT_SECRET: 'y', // english-check-ignore: legacy env var
      CORREO_OLP_DOMINIOS: 'onelatampharma.com', // english-check-ignore: legacy env var
    };
    const box = 'farmacovigilancia@onelatampharma.com';
    expect(canSendFromMailbox(readCorreoConfig(env), box)).toBe(true);
    expect(canSendFromMailbox(readCorreoConfig({ ...env, CORREO_OLP_ENVIO: 'false' }), box)).toBe(false); // english-check-ignore: legacy env var
    expect(canSendFromMailbox(readCorreoConfig({ ...env, CORREO_ENVIO_HABILITADO: 'false' }), box)).toBe(false); // english-check-ignore: legacy env var
  });
});

describe('personal-data policy', () => {
  it('has the One Latam Pharma PDF and nothing for other companies', () => {
    expect(privacyPolicyPath('ONELATAMPHARMA')).toBe('/pharmacovigilance/policies/onelatampharma-proteccion-datos.pdf');
    expect(privacyPolicyPath('One Latam Pharma S.A.S.')).not.toBeNull();
    expect(privacyPolicyPath('FARMALOGICA S.A.')).toBeNull();
    expect(privacyPolicyPath(null)).toBeNull();
  });

  it('builds the absolute link for e-mails only from an http(s) base', () => {
    expect(privacyPolicyUrl('ONELATAMPHARMA', 'https://synerlink.example:8445/')).toBe(
      'https://synerlink.example:8445/pharmacovigilance/policies/onelatampharma-proteccion-datos.pdf'
    );
    expect(privacyPolicyUrl('ONELATAMPHARMA', '')).toBeNull();
    expect(privacyPolicyUrl('ONELATAMPHARMA', 'javascript:alert(1)')).toBeNull();
    expect(privacyPolicyUrl('RYAN', 'https://synerlink.example')).toBeNull();
  });
});
