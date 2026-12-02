import { describe, expect, it } from 'vitest';
import { matchDescription, normalizeDescription, searchTokens } from './descriptionMatch';
import { matchItem, packFromName, rankLine, type ItemInfo } from './itemPrediction';

/**
 * Cruz Verde orders OLP items by brand (Nicolás Rivera, 2026-12-01, SynerLink msg 43764). In OLP the brand lives in
 * the foreign name (OITM.FrgnName): 10920 «EVEROLIMUS 1MG TAB INST CAJA X 60» / «CERTICAN 1MG TAB INST CAJA X 60».
 * Real item master rows (OLP, read only) and the real lines of Cruz Verde POs 3653158 and 3649125.
 */
const item = (ItemCode: string, ItemName: string, foreignName: string, pack: number): ItemInfo => ({ ItemCode, ItemName, foreignName, active: true, pack, stock: 10 });
const ITEMS = new Map<string, ItemInfo>([
  item('10899', 'DICLOFENACO SODICO 50MG GRAGEA INST CAJA X 30', 'VOLTAREN 50MG GRAGEA INST CAJA X 30', 30),
  item('10900', 'DICLOFENACO SODICO 75MG AMPOLLA INST CAJA X 5', 'VOLTAREN 75MG AMPOLLA INST CAJA X 5', 5),
  item('10906', 'CARBAMAZEPINA RT 200MG GRAGEA INST CAJA X 20', 'TEGRETOL RT 200MG GRAGEA INST CAJA X 20', 20),
  item('10907', 'CARBAMAZEPINA RT 400MG GRAGEA INST CAJA X 20', 'TEGRETOL RT 400MG GRAGEA INST CAJA X 20', 20),
  item('10908', 'OXCARBAZEPINA 300MG/5ML(6%) SUSP ORAL X 100ML INST FRASCO', 'TRILEPTAL 300MG/5ML(6%) SUSP ORAL X 100ML INST FRASCO', 1),
  item('10909', 'OXCARBAZEPINA FCT 300MG TAB REC INST CAJA X 30', 'TRILEPTAL FCT 300MG TAB REC INST CAJA X 30', 30),
  item('10910', 'OXCARBAZEPINA FCT 600MG TAB REC INST CAJA X 30', 'TRILEPTAL FCT 600MG TAB REC INST CAJA X 30', 30),
  item('10912', 'OMALIZUMAB PFS 75MG/0.5ML(150MG/ML) SOL INY JER PREL INST CAJA X 1', 'XOLAIR PFS 75MG/0.5ML(150MG/ML) SOL INY JER PREL INST CAJA X 1', 1),
  item('10913', 'OMALIZUMAB PFS 150MG/ML SOL INY JER PREL INST CAJA X 1', 'XOLAIR PFS 150MG/ML SOL INY JER PREL INST CAJA X 1', 1),
  item('10915', 'SECUKINUMAB 150MG/ML SOL INY JERPREL INST CAJA X 1', 'COSENTYX 150MG/ML SOL INY JERPREL INST CAJA X 1', 1),
  item('10916', 'SECUKINUMAB 300MG/ML SOL INY JERPREL INST CAJA X 1', 'COSENTYX 300MG/ML SOL INY JERPREL INST CAJA X 1', 1),
  item('10917', 'CANAKINUMAB 150MG/ML SOL INY INST VIAL CAJA X 1', 'ILARIS 150MG/ML SOL INY INST VIAL CAJA X 1', 1),
  item('10918', 'EVEROLIMUS 0.5MG TAB INST CAJA X 60', 'CERTICAN 0.5MG TAB INST CAJA X 60', 60),
  item('10919', 'EVEROLIMUS 0.75MG TAB INST CAJA X 60', 'CERTICAN 0.75MG TAB INST CAJA X 60', 60),
  item('10920', 'EVEROLIMUS 1MG TAB INST CAJA X 60', 'CERTICAN 1MG TAB INST CAJA X 60', 60),
  item('10921', 'MICOFENOLATO SODIO 360MG TAB LIB RET INST CAJA X 120', 'MYFORTIC 360MG TAB LIB RET INST CAJA X 120', 120),
  item('10922', 'MICOFENOLATO SODIO 180MG TAB LIB RET INST CAJA X 120', 'MYFORTIC 180MG TAB LIB RET INST CAJA X 120', 120),
  item('10924', 'CICLOSPORINA NEORAL 100MG CAPSULA INST CAJA X 50', 'SANDIMMUN NEORAL 100MG CAPSULA INST CAJA X 50', 50),
  item('10925', 'CICLOSPORINA NEORAL 50MG CAPSULA INST CAJA X 50', 'SANDIMMUN NEORAL 50MG CAPSULA INST CAJA X 50', 50),
  item('10923', 'CICLOSPORINA 50MG/ML SOL INY AMP INST CAJA X 10', 'SANDIMMUN 50MG/ML SOL INY AMP INST CAJA X 10', 10),
  item('10927', 'CICLOSPORINA NEORAL 25MG CAPSULA INST CAJA X 50', 'SANDIMMUN NEORAL 25MG CAPSULA INST CAJA X 50', 50),
  item('10933', 'IMATINIB 100MG TAB REC INST CAJA X 180', 'GLIVEC 100MG TAB REC INST CAJA X 180', 180),
  item('10934', 'IMATINIB 400MG TAB REC INST CAJA X 30', 'GLIVEC 400MG TAB REC INST CAJA X 30', 30),
  item('10935', 'DEFERASIROX 180MG TAB REC INST CAJ X 30', 'JADENU 180MG TAB REC INST CAJ X 30', 30),
  item('10936', 'DEFERASIROX 360MG TAB REC INST CAJ X 30', 'JADENU 360MG TAB REC INST CAJ X 30', 30),
  item('10944', 'TRAMETINIB 0.5MG TAB REC INST CAJA X 30', 'MEKINIST 0.5MG TAB REC INST CAJA X 30', 30),
  item('10945', 'TRAMETINIB 2MG TAB REC INST CAJA X 30', 'MEKINIST 2MG TAB REC INST CAJA X 30', 30),
  item('10948', 'DABRAFENIB 50MG CAP INST CAJA X 120', 'TAFINLAR 50MG CAP INST CAJA X 120', 120),
  item('10949', 'DABRAFENIB 75MG CAP INST CAJA X 120', 'TAFINLAR 75MG CAP INST CAJA X 120', 120),
  item('10952', 'PAZOPANIB 200MG TAB REC INST CAJA X 30', 'VOTRIENT 200MG TAB REC INST CAJA X 30', 30),
  item('10953', 'PAZOPANIB 400MG TAB REC INST CAJA X 60', 'VOTRIENT 400MG TAB REC INST CAJA X 60', 60),
  item('10914', 'GLICOPIRRONIO BROMURO+INDACATE (50+110)MCG CAP POLV INH INST CAJA X 30', 'ULTIBRO BREEZHALER+INH (50+110)MCG CAP POLV INH INST CAJA X 30', 30),
  item('10954', 'GLICOPIRRONIO BROMURO 63MCG (50GR) CAP INST CAJA X 30', 'SEEBRI BREEZHALER 63MCG (50GR) CAP INST CAJA X 30', 30),
].map((it) => [it.ItemCode, it]));

/** [description, quantity, unit price, expected item] — as printed on the POs. */
const PO_3653158: [string, number, number, string][] = [
  ['CERTICAN 1MG TAB INST CAJ X 60', 6, 1534860, '10920'],
  ['VOTRIENT 200MG TAB REC INST FCO X 30', 7, 1809030, '10952'],
  ['COSENTYX 300MG/2ML(150MG/ML) SOL INY INST CAJ X 1AUTO INY X 2ML', 1, 3763588, '10916'],
];
const PO_3649125: [string, number, number, string][] = [
  ['TAFINLAR 50MG CAP INST FCO X 120', 3, 12650909, '10948'],
  ['SANDIMMUN 50MG CAP BLAND INST CAJ X 50', 113, 207784, '10925'],
  ['MEKINIST 0.5MG TAB REC INST FCO X 30', 2, 3810780, '10944'],
  ['SANDIMMUN 100MG CAP BLAND INST CAJ X 50', 56, 415682, '10924'],
  ['TEGRETOL RT 400MG TAB LIB PROL INST CAJ X 20', 400, 14720, '10907'],
  ['TAFINLAR 75MG CAP INST FCO X 120', 2, 18976606, '10949'],
  ['TEGRETOL RT 200MG TAB LIB PROL INST CAJ X 20', 600, 7360, '10906'],
  ['TRILEPTAL 300MG TAB REC INST CAJ X 30', 280, 19260, '10909'],
  ['JADENU 180MG TAB REC INST CAJ X 30', 8, 869700, '10935'],
  ['MYFORTIC 180MG TAB LIB RET INST CAJ X 120', 5, 291960, '10922'],
  ['SEEBRI BREEZHALER 50MCG CAP POLV INH INST CAJ X 30', 24, 112560, '10954'],
  ['VOLTAREN 50MG TAB REC INST CAJ X 30', 3, 66511, '10899'],
  ['GLIVEC 100MG TAB REC INST CAJ X 180', 2, 3715560, '10933'],
  ['ILARIS 150MG/ML SOL INY INST CAJ X 1VIAL X 1ML', 2, 33153456, '10917'],
  ['MYFORTIC 360MG TAB LIB RET INST CAJ X 120', 12, 584040, '10921'],
  ['SANDIMMUN 25MG CAP BLAND INST CAJ X 50', 41, 103864, '10927'],
  ['JADENU 360MG TAB REC INST CAJ X 30', 6, 1739430, '10936'],
  ['XOLAIR 150MG/ML SOL INY INST CAJ X 1JER PREL', 177, 1138920, '10913'],
  ['GLIVEC 400MG TAB REC INST CAJ X 30', 3, 2477040, '10934'],
];

/** What the resolver's master search returns: items whose name OR foreign name has every search token. */
function masterFor(desc: string, withForeignName = true): string[] {
  const toks = searchTokens(normalizeDescription(desc));
  return [...ITEMS.values()]
    .filter((it) => [it.ItemName, ...(withForeignName ? [it.foreignName!] : [])].some((n) => toks.every((t) => normalizeDescription(n).text.includes(t))))
    .map((it) => it.ItemCode);
}
const rank = (desc: string, qty: number, price: number, withForeignName = true) =>
  rankLine({ ItemDescription: desc, Quantity: qty, UnitPrice: price }, { barcode: [], catalog: [], master: masterFor(desc, withForeignName) }, ITEMS, new Map());

describe('brand match on the foreign name (Cruz Verde)', () => {
  it('without the foreign name no line had a candidate (before)', () => {
    for (const [d, q, p] of [...PO_3653158, ...PO_3649125]) expect(rank(d, q, p, false).candidates).toEqual([]);
  });
  it.each([...PO_3653158, ...PO_3649125])('%s → %s', (d, q, p, expected) => {
    const r = rank(d, q, p);
    expect(r.candidates[0]?.ItemCode).toBe(expected);
    expect(r.candidates[0].reason).toContain('Coincide por marca (nombre extranjero');
    expect(r.candidates[0].foreignName).toBe(ITEMS.get(expected)!.foreignName);
    // Found by description only: never selected without the user (at most «media»).
    expect(r.autoSelected).toBe(false);
  });
  it('a brand match with strength scores like an ingredient + strength match on the name', () => {
    const byBrand = rank('CERTICAN 1MG TAB INST CAJ X 60', 6, 1534860).candidates[0];
    const byName = rank('EVEROLIMUS 1MG TAB INST CAJ X 60', 6, 1534860).candidates[0];
    expect(byName.ItemCode).toBe('10920');
    expect(byBrand.score).toBe(byName.score);
  });
  it('brand without the strength does not go ahead of the right strength', () => {
    const r = rank('CERTICAN 1MG TAB INST CAJ X 60', 6, 1534860);
    expect(r.candidates.map((c) => c.ItemCode)).toEqual(['10920', '10918', '10919']);
    expect(r.candidates[1].score).toBeLessThan(r.candidates[0].score);
    expect(r.candidates[1].reason).toContain('Concentración distinta');
  });
  it('the generic name keeps winning over a brand-only match', () => {
    const it2 = matchItem(normalizeDescription('EVEROLIMUS 1MG TAB'), ITEMS.get('10920')!);
    expect(it2.byBrand).toBe(false);
    expect(it2.dm).toMatchObject({ ingredientOk: true, strengthOk: true });
  });
  it('the brand is the first word: SEEBRI BREEZHALER is not ULTIBRO BREEZHALER', () => {
    expect(matchItem(normalizeDescription('SEEBRI BREEZHALER 50MCG CAP POLV INH INST CAJ X 30'), ITEMS.get('10914')!).byBrand).toBe(false);
    expect(rank('SEEBRI BREEZHALER 50MCG CAP POLV INH INST CAJ X 30', 24, 112560).candidates.map((c) => c.ItemCode)).toEqual(['10954']);
  });
  it('the brand item is not penalised as a «brand variant» when the PO asks for the brand', () => {
    expect(matchItem(normalizeDescription('TAFINLAR 50MG CAP INST FCO X 120'), ITEMS.get('10948')!).dm.brandVariant).toBe(false);
  });
});

describe('strengths and package', () => {
  it('«300MG/2ML(150MG/ML)» matches 300MG/ML, not 150MG/ML', () => {
    const po = normalizeDescription('COSENTYX 300MG/2ML(150MG/ML) SOL INY');
    expect(matchDescription(po, 'COSENTYX 300MG/ML SOL INY').strengthOk).toBe(true);
    expect(matchDescription(po, 'COSENTYX 150MG/ML SOL INY').strengthOk).toBe(false);
  });
  it('the exact strength set breaks the tie (XOLAIR 150MG/ML vs 75MG/0.5ML(150MG/ML))', () => {
    const r = rank('XOLAIR 150MG/ML SOL INY INST CAJ X 1JER PREL', 177, 1138920);
    expect(r.candidates.map((c) => c.ItemCode).slice(0, 2)).toEqual(['10913', '10912']);
    expect(r.candidates[0].score).toBeGreaterThan(r.candidates[1].score);
  });
  it('reads «CAJ X 60» and «FCO X 120» as packages', () => {
    expect(packFromName('CERTICAN 1MG TAB INST CAJ X 60')).toBe(60);
    expect(packFromName('TAFINLAR 50MG CAP INST FCO X 120')).toBe(120);
  });
  it('the PO package equal to the SAP sales package converts boxes to units', () => {
    const c = rank('TAFINLAR 50MG CAP INST FCO X 120', 3, 12650909).candidates[0];
    expect(c.factor).toBe(120);
    expect(c.reason).toContain('cantidad en unidades');
    // Another package: no conversion.
    expect(rank('VOTRIENT 200MG TAB REC INST FCO X 30', 7, 1809030).candidates[0].factor).toBe(30);
    expect(rank('XOLAIR 150MG/ML SOL INY INST CAJ X 1JER PREL', 177, 1138920).candidates[0].factor).toBe(1);
  });
});
