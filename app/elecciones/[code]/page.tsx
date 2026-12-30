'use client';

import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconCheck, IconClockHour4, IconEyeOff, IconHandFinger, IconLock, IconUserCheck, IconUserPlus, IconUserStar, IconUsersGroup } from '@tabler/icons-react';
import { electionBrand, motifTile, rosettePath, type BrandMotif, type ElectionBrand } from '@/lib/sst-elections/brand';
import styles from './elections.module.css';
import { brandName, brandText } from '../../../lib/brand/config';

// Public voting page of the SST committee elections (COPASST / Workplace Coexistence Committee).
// The page is a ballot printed on the security paper of the company that owns the election
// (colors, guilloche rosette, border motif and motion per company; see lib/sst-elections/brand.ts).
// Mobile first: welcome → identification → ballot → confirmation (press and hold) → receipt.
// The ballot is secret: the server stores it without any link to the voter.
// Same link, earlier stage (nominations): welcome (stand for election / nominate a colleague) →
// identification → colleague's name and area → confirmation → sent. One nomination per person.

type Candidate = { id: number; fullName: string; area: string | null; position: string | null; proposal: string | null; photoUrl: string | null };

type Election = {
  code: string;
  company: string;
  committee: 'copasst' | 'coexistence';
  committeeLabel: string;
  committeeShort: string;
  committeeDescription: string;
  title: string;
  description: string | null;
  periodLabel: string | null;
  seats: number;
  status: 'draft' | 'nominations' | 'open' | 'closed';
  opensAt: string | null;
  closesAt: string | null;
  votingOpen: boolean;
  nominationsOpen: boolean;
  serverTime: string;
  candidates: Candidate[];
};

/**
 * 'voted' / 'nominationClosed': the form stays closed for a person who already voted or nominated (this
 * device or their document). 'nominee', 'nominateConfirm' and 'nominated' belong to the nominations stage.
 */
type Step = 'welcome' | 'identify' | 'ballot' | 'confirm' | 'done' | 'voted' | 'nominee' | 'nominateConfirm' | 'nominated' | 'nominationClosed';
const VOTE_STEPS: { key: Step; label: string }[] = [
  { key: 'identify', label: 'Identificación' },
  { key: 'ballot', label: 'Tarjetón' },
  { key: 'confirm', label: 'Confirmación' },
];
const SELF_STEPS: { key: Step; label: string }[] = [
  { key: 'identify', label: 'Identificación' },
  { key: 'nominateConfirm', label: 'Confirmación' },
];
const OTHER_STEPS: { key: Step; label: string }[] = [
  { key: 'identify', label: 'Identificación' },
  { key: 'nominee', label: 'A quién postulas' },
  { key: 'nominateConfirm', label: 'Confirmación' },
];

type NominationMode = 'self' | 'other';

const BLANK = 'blank' as const;
type Choice = number | typeof BLANK | null;
const HOLD_MS = 1200;

const MOTIF_CLASS: Record<BrandMotif, string> = {
  network: styles.motifNetwork,
  hexagon: styles.motifHexagon,
  cross: styles.motifCross,
  rings: styles.motifRings,
  grid: styles.motifGrid,
  waves: styles.motifWaves,
  route: styles.motifRoute,
};

/** Only the participation receipt is kept on the device, never the vote. */
type StoredReceipt = { code: string; at: string };
const storageKey = (code: string) => `sst-election-voted:${code}`;

function readStoredReceipt(code: string): StoredReceipt | null {
  try {
    const raw = window.localStorage.getItem(storageKey(code));
    const v = raw ? (JSON.parse(raw) as Partial<StoredReceipt>) : null;
    return v && typeof v.code === 'string' && typeof v.at === 'string' ? { code: v.code, at: v.at } : null;
  } catch {
    return null;
  }
}

function storeReceipt(code: string, receipt: StoredReceipt): void {
  try {
    window.localStorage.setItem(storageKey(code), JSON.stringify(receipt));
  } catch {
    // Private mode or full storage: the server still refuses a second vote.
  }
}

/** Nomination already sent from this device (who was nominated, never who nominated). */
type StoredNomination = { name: string; at: string; kind: NominationMode };
const nominationKey = (code: string) => `sst-election-nominated:${code}`;

function readStoredNomination(code: string): StoredNomination | null {
  try {
    const raw = window.localStorage.getItem(nominationKey(code));
    const v = raw ? (JSON.parse(raw) as Partial<StoredNomination>) : null;
    return v && typeof v.name === 'string' && typeof v.at === 'string' && (v.kind === 'self' || v.kind === 'other') ? { name: v.name, at: v.at, kind: v.kind } : null;
  } catch {
    return null;
  }
}

function storeNomination(code: string, n: StoredNomination): void {
  try {
    window.localStorage.setItem(nominationKey(code), JSON.stringify(n));
  } catch {
    // Private mode or full storage: the server still refuses a second nomination.
  }
}

function initials(name: string): string {
  const w = name.trim().split(/\s+/);
  return ((w[0]?.[0] ?? '') + (w.length > 1 ? (w[w.length > 2 ? 2 : 1]?.[0] ?? '') : '')).toUpperCase();
}

function formatDocument(value: string): string {
  const d = value.replace(/\D/g, '').slice(0, 12);
  // Thousands dots from the right (1.023.456.789) without a backtracking regex.
  const groups: string[] = [];
  for (let end = d.length; end > 0; end -= 3) groups.unshift(d.slice(Math.max(0, end - 3), end));
  return groups.join('.');
}

function fmtDate(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('es-CO', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' });
}

function splitDuration(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return { d: Math.floor(s / 86400), h: Math.floor((s % 86400) / 3600), m: Math.floor((s % 3600) / 60), s: s % 60 };
}

function brandStyle(brand: ElectionBrand): React.CSSProperties {
  const tile = motifTile(brand.motif, brand.primary);
  return {
    ['--brand' as string]: brand.primary,
    ['--brand-2' as string]: brand.secondary,
    ['--brand-d' as string]: brand.primaryDark,
    ['--brand-2d' as string]: brand.secondaryDark,
    ['--motif' as string]: tile.url,
    ['--motif-size' as string]: `${tile.size}px`,
    ...(brand.font ? { ['--brand-font' as string]: brand.font } : {}),
  };
}

function Countdown({ target, offset, label }: { target: string; offset: number; label: string }) {
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + offset), 1000);
    return () => clearInterval(t);
  }, [offset]);
  const left = splitDuration(new Date(target).getTime() - now);
  const parts = [
    { v: left.d, l: 'días' },
    { v: left.h, l: 'horas' },
    { v: left.m, l: 'min' },
    { v: left.s, l: 'seg' },
  ];
  return (
    <div className={styles.countdown} role="timer" aria-label={`${label}: ${left.d} días, ${left.h} horas y ${left.m} minutos`}>
      <span className={styles.countdownLabel}>{label}</span>
      <div className={styles.countdownRow} aria-hidden>
        {parts.map((p) => (
          <span key={p.l} className={styles.countdownCell}>
            <span className={styles.countdownValue}>{String(p.v).padStart(2, '0')}</span>
            <span className={styles.countdownUnit}>{p.l}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Guilloche rosette of the company: three hypotrochoid layers drawn in once on load. */
function Rosette({ brand, className }: { brand: ElectionBrand; className?: string }) {
  const layers = useMemo(
    () => [rosettePath(brand.rosette, 96, 0), rosettePath(brand.rosette, 74, Math.PI / brand.rosette.R), rosettePath({ ...brand.rosette, d: Math.round(brand.rosette.d * 0.6) }, 52, 0)],
    [brand.rosette],
  );
  return (
    <svg className={`${styles.rosette} ${className ?? ''}`} viewBox="-100 -100 200 200" aria-hidden>
      {layers.map((d, i) => (
        <path key={i} d={d} pathLength={1} className={styles.rosetteLine} style={{ ['--layer' as string]: String(i) }} />
      ))}
    </svg>
  );
}

/** Rubber stamp of the company: ring text around its mark. */
function Seal({ brand, ring, sub, className }: { brand: ElectionBrand; ring: string; sub: string; className?: string }) {
  const id = `seal-ring-${brand.key}`;
  const radius = 62;
  return (
    <svg className={`${styles.seal} ${className ?? ''}`} viewBox="0 0 160 160" aria-hidden>
      <defs>
        <path id={id} d={`M80 ${80 - radius}a${radius} ${radius} 0 1 1 -0.01 0`} />
      </defs>
      <circle cx="80" cy="80" r="76" className={styles.sealRing} />
      <circle cx="80" cy="80" r="70" className={styles.sealRingThin} />
      <circle cx="80" cy="80" r="47" className={styles.sealRingThin} />
      <text className={styles.sealText}>
        <textPath href={`#${id}`} textLength={2 * Math.PI * radius - 4} lengthAdjust="spacing">
          {ring}
        </textPath>
      </text>
      <text x="80" y="84" textAnchor="middle" className={styles.sealMark}>
        {brand.mark}
      </text>
      <text x="80" y="104" textAnchor="middle" className={styles.sealSub}>
        {sub}
      </text>
    </svg>
  );
}

/** The voter's mark: a brand ring drawn around the chosen photo plus a check. */
function SelectionMark() {
  return (
    <>
      <svg className={styles.mark} viewBox="0 0 100 100" aria-hidden>
        <circle className={styles.markRing} cx="50" cy="50" r="47" pathLength={1} />
      </svg>
      <span className={styles.markCheck} aria-hidden>
        <IconCheck size={16} stroke={3} />
      </span>
    </>
  );
}

function Avatar({ c, size = 'md' }: { c: Candidate; size?: 'md' | 'lg' }) {
  const [broken, setBroken] = useState(false);
  const cls = size === 'lg' ? styles.avatarLg : styles.avatar;
  if (c.photoUrl && !broken) {
    // eslint-disable-next-line @next/next/no-img-element -- small photo served by our API with its own cache
    return <img className={cls} src={c.photoUrl} alt="" width={size === 'lg' ? 140 : 96} height={size === 'lg' ? 140 : 96} loading="lazy" decoding="async" onError={() => setBroken(true)} />;
  }
  return (
    <span className={`${cls} ${styles.avatarInitials}`} aria-hidden>
      {initials(c.fullName)}
    </span>
  );
}

/** Press and hold to confirm (pointer, Space or Enter): avoids votes by accident. */
function HoldButton({ onDone, disabled, label }: { onDone: () => void; disabled: boolean; label: string }) {
  const [progress, setProgress] = useState(0);
  const start = useRef<number | null>(null);
  const raf = useRef<number | null>(null);
  const done = useRef(false);

  const stop = useCallback(() => {
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = null;
    start.current = null;
    if (!done.current) setProgress(0);
  }, []);

  const tick = useCallback(() => {
    if (start.current === null) return;
    const p = Math.min(1, (performance.now() - start.current) / HOLD_MS);
    setProgress(p);
    if (p >= 1) {
      done.current = true;
      stop();
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate?.(40);
      onDone();
      return;
    }
    raf.current = requestAnimationFrame(tick);
  }, [onDone, stop]);

  const begin = useCallback(() => {
    if (disabled || start.current !== null || done.current) return;
    start.current = performance.now();
    raf.current = requestAnimationFrame(tick);
  }, [disabled, tick]);

  useEffect(() => () => stop(), [stop]);
  useEffect(() => {
    if (!disabled) done.current = false;
  }, [disabled]);

  return (
    <button
      type="button"
      className={styles.holdBtn}
      disabled={disabled}
      aria-describedby="hold-help"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture?.(e.pointerId);
        begin();
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          begin();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') stop();
      }}
      onContextMenu={(e) => e.preventDefault()}
      data-filled={progress >= 0.45 ? '' : undefined}
      style={{ ['--hold' as string]: String(progress) }}
    >
      <span className={styles.holdFill} aria-hidden />
      <span className={styles.holdLabel}>{progress > 0 && progress < 1 ? 'Sigue presionando…' : label}</span>
    </button>
  );
}

/** Ballot paper: border printed with the company motif, a moving security ribbon and the masthead. */
function Paper({ brand, election, children, className, rosette = false }: { brand: ElectionBrand; election: Election | null; children: React.ReactNode; className?: string; rosette?: boolean }) {
  return (
    <section className={`${styles.paper} ${className ?? ''}`}>
      {rosette ? <Rosette brand={brand} className={styles.paperRosette} /> : null}
      <div className={styles.masthead}>
        {brand.logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- local brand asset
          <img className={styles.logo} src={brand.logo} alt={election?.company || brand.label} height={34} />
        ) : (
          <span className={styles.companyName}>{election?.company || brand.label}</span>
        )}
        {election ? (
          <span className={styles.mastheadMeta}>
            <span>{election.status === 'nominations' ? 'Postulaciones' : 'Tarjetón electoral'}</span>
            <strong>{election.committeeShort}</strong>
          </span>
        ) : null}
      </div>
      <div className={styles.ribbon} aria-hidden />
      <div className={styles.paperBody}>{children}</div>
    </section>
  );
}

export default function ElectionPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const [election, setElection] = useState<Election | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [step, setStep] = useState<Step>('welcome');

  const [document, setDocument] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [firstName, setFirstName] = useState('');

  const [choice, setChoice] = useState<Choice>(null);
  const [openProposal, setOpenProposal] = useState<number | null>(null);
  const [receipt, setReceipt] = useState<{ code: string; at: string } | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const [mode, setMode] = useState<NominationMode | null>(null);
  const [nomineeName, setNomineeName] = useState('');
  const [nomineeArea, setNomineeArea] = useState('');
  const [nomination, setNomination] = useState<StoredNomination | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/public/sst-elections/${encodeURIComponent(code)}`, { cache: 'no-store' })
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!alive) return;
        if (!r.ok || !j) {
          setLoadError(j?.error || 'No encontramos esta elección. Revise el enlace que le compartieron.');
          return;
        }
        setElection(j as Election);
        setOffset(new Date((j as Election).serverTime).getTime() - Date.now());
        // Already voted (or nominated) from this device: the form opens closed.
        if ((j as Election).nominationsOpen) {
          const sent = readStoredNomination(code);
          if (sent) {
            setNomination(sent);
            setStep('nominationClosed');
          }
          return;
        }
        const stored = readStoredReceipt(code);
        if (stored) {
          setReceipt(stored);
          setStep('voted');
        }
      })
      .catch(() => alive && setLoadError('No hay conexión. Revise su internet e intente de nuevo.'));
    return () => {
      alive = false;
    };
  }, [code]);

  // Move the focus to the title of each step (screen readers and keyboard).
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: false });
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [step]);

  const brand = useMemo(() => electionBrand(election?.company), [election?.company]);
  const themeStyle = useMemo(() => brandStyle(brand), [brand]);
  const chosen = useMemo(() => (typeof choice === 'number' ? election?.candidates.find((c) => c.id === choice) ?? null : null), [choice, election]);
  const nominating = Boolean(election?.nominationsOpen);
  const STEPS = nominating ? (mode === 'other' ? OTHER_STEPS : SELF_STEPS) : VOTE_STEPS;
  const stepIndex = STEPS.findIndex((s) => s.key === step);
  const pageClass = `${styles.page} ${MOTIF_CLASS[brand.motif]}`;

  /** The person already voted: forget what was typed and show the closed form. */
  function closeForVoter(stored: StoredReceipt | null) {
    setReceipt(stored);
    setToken(null);
    setChoice(null);
    setDocument('');
    setFullName('');
    setEmail('');
    setError(null);
    setStep('voted');
  }

  /** Shared computer or tablet: let the next person start (the server still blocks whoever already took part). */
  function nextPerson() {
    setReceipt(null);
    setNomination(null);
    setFirstName('');
    setError(null);
    setToken(null);
    setChoice(null);
    setDocument('');
    setFullName('');
    setEmail('');
    setMode(null);
    setNomineeName('');
    setNomineeArea('');
    setStep(nominating ? 'welcome' : 'identify');
  }

  /** The person already sent a nomination: forget what was typed and show the closed form. */
  function closeForNominator(stored: StoredNomination | null) {
    setNomination(stored);
    setToken(null);
    setDocument('');
    setFullName('');
    setEmail('');
    setNomineeName('');
    setNomineeArea('');
    setError(null);
    setStep('nominationClosed');
  }

  function startNomination(m: NominationMode) {
    setMode(m);
    setError(null);
    setStep('identify');
  }

  function nomineeNext(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (nomineeName.trim().split(/\s+/).length < 2) return setError('Escribe el nombre y el apellido de la persona que postulas.');
    if (!nomineeArea.trim()) return setError('Escribe el área o el cargo de la persona, para que SST la ubique.');
    setStep('nominateConfirm');
  }

  async function sendNomination() {
    if (!token || !mode) return;
    setBusy(true);
    setError(null);
    try {
      const r = await fetch(`/api/public/sst-elections/${encodeURIComponent(code)}/nominate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          mode === 'self'
            ? { token, kind: 'self', email: email.trim() || undefined }
            : { token, kind: 'other', nomineeName: nomineeName.trim(), nomineeArea: nomineeArea.trim() }
        ),
      });
      const j = await r.json().catch(() => null);
      if (j?.reason === 'already') return closeForNominator(null);
      if (!r.ok) {
        setError(j?.error || 'No se pudo enviar la postulación.');
        if (j?.expired) {
          setToken(null);
          setStep('identify');
        }
        return;
      }
      const sent: StoredNomination = { name: String(j.nomineeName), at: String(j.createdAt || new Date().toISOString()), kind: mode };
      storeNomination(code, sent);
      setNomination(sent);
      setToken(null);
      // Nothing of the person stays typed on a shared device.
      setDocument('');
      setFullName('');
      setEmail('');
      setNomineeName('');
      setNomineeArea('');
      setStep('nominated');
    } catch {
      setError('No hay conexión. Tu postulación NO se envió; intenta de nuevo.');
    } finally {
      setBusy(false);
    }
  }

  async function identify(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const doc = document.replace(/\D/g, '');
    if (doc.length < 5) return setError('Escriba su número de cédula completo.');
    if (fullName.trim().split(/\s+/).length < 2) return setError('Escriba su nombre y su apellido.');
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError('El correo no es válido o déjelo vacío.');
    if (nominating && !mode) return setStep('welcome');
    setBusy(true);
    try {
      const r = await fetch(`/api/public/sst-elections/${encodeURIComponent(code)}/identify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ document: doc, fullName }),
      });
      const j = await r.json().catch(() => null);
      if (j?.alreadyVoted) return closeForVoter(null);
      if (j?.alreadyNominated) return closeForNominator(null);
      if (!r.ok) return setError(j?.error || 'No se pudo validar su identidad.');
      setToken(j.token);
      setFirstName(j.firstName || '');
      // The stage may have changed since the page loaded: follow what the server answered.
      if (j.purpose === 'nominate') setStep(mode === 'other' ? 'nominee' : 'nominateConfirm');
      else setStep('ballot');
    } catch {
      setError('No hay conexión. Revise su internet e intente de nuevo.');
    } finally {
      setBusy(false);
    }
  }

  const vote = useCallback(async () => {
    if (!token || choice === null) return;
    setBusy(true);
    setError(null);
    try {
      const r = await fetch(`/api/public/sst-elections/${encodeURIComponent(code)}/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, candidateId: choice === BLANK ? null : choice, email: email.trim() || undefined }),
      });
      const j = await r.json().catch(() => null);
      if (j?.reason === 'already') return closeForVoter(null);
      if (!r.ok) {
        setError(j?.error || 'No se pudo registrar el voto.');
        if (j?.expired) {
          setToken(null);
          setStep('identify');
        }
        return;
      }
      const done = { code: String(j.receipt), at: String(j.votedAt) };
      storeReceipt(code, done);
      setReceipt(done);
      setToken(null);
      // Nothing of the voter stays typed on a shared device.
      setDocument('');
      setFullName('');
      setEmail('');
      setStep('done');
    } catch {
      setError('No hay conexión. Su voto NO se registró; intente de nuevo.');
    } finally {
      setBusy(false);
    }
  }, [token, choice, code, email]);

  // ---------------------------------------------------------------------------
  // States without ballot
  // ---------------------------------------------------------------------------

  if (loadError) {
    return (
      <main className={pageClass} style={themeStyle}>
        <div className={styles.shell}>
          <Paper brand={brand} election={null} className={styles.stateCard}>
            <h1 className={styles.titleSm}>Elección no disponible</h1>
            <p className={styles.lead}>{loadError}</p>
          </Paper>
        </div>
      </main>
    );
  }

  if (!election) {
    return (
      <main className={pageClass} style={themeStyle} aria-busy="true">
        <div className={styles.shell}>
          <section className={`${styles.paper} ${styles.paperLoading}`}>
            <div className={styles.paperBody}>
              <div className={styles.skeletonLine} style={{ width: '40%' }} />
              <div className={styles.skeletonTitle} />
              <div className={styles.skeletonLine} style={{ width: '90%' }} />
              <div className={styles.skeletonLine} style={{ width: '70%' }} />
              <span className="sr-only">Cargando la elección…</span>
            </div>
          </section>
        </div>
      </main>
    );
  }

  const notYet = election.status === 'open' && !election.votingOpen && election.opensAt && new Date(election.opensAt).getTime() > Date.now() + offset;
  const sealRing = `${election.committeeShort} ✦ ${election.company} ✦ voto secreto ✦ `.toUpperCase();
  const sealSub = election.periodLabel || new Date(election.serverTime).getFullYear().toString();
  const seatsText = `Se eligen ${election.seats} principal${election.seats === 1 ? '' : 'es'} y ${election.seats} suplente${election.seats === 1 ? '' : 's'}.`;

  const stepper =
    stepIndex >= 0 ? (
      <div className={styles.progress}>
        <span className={styles.progressText}>
          Paso {stepIndex + 1} de {STEPS.length}: {STEPS[stepIndex].label.toLowerCase()}
        </span>
        <ol className={styles.progressBar} aria-label="Pasos para votar">
          {STEPS.map((s, i) => (
            <li key={s.key} className={i <= stepIndex ? styles.progressOn : ''} aria-current={i === stepIndex ? 'step' : undefined}>
              <span className="sr-only">{s.label}</span>
            </li>
          ))}
        </ol>
      </div>
    ) : null;

  return (
    <main className={pageClass} style={themeStyle}>
      <div className={styles.shell}>
        {step === 'welcome' && nominating ? (
          <Paper brand={brand} election={election} rosette className={styles.enter}>
            <div aria-labelledby="nominate-title" role="group">
              {election.periodLabel ? <p className={styles.period}>Periodo {election.periodLabel}</p> : null}
              <h1 id="nominate-title" ref={headingRef} tabIndex={-1} className={styles.title}>
                Postulaciones abiertas
              </h1>
              <p className={styles.lead}>
                {election.title}. ¿Quieres representar a tus compañeros en el {election.committeeLabel}, o conoces a alguien que lo haría bien? {election.committeeDescription}
              </p>
              <ul className={styles.promises}>
                <li>
                  <IconUsersGroup size={22} stroke={1.6} className={styles.promiseIcon} aria-hidden />
                  <span>
                    <strong>Postúlate tú o postula a un compañero.</strong> No necesitas propuestas ni documentos.
                  </span>
                </li>
                <li>
                  <IconHandFinger size={22} stroke={1.6} className={styles.promiseIcon} aria-hidden />
                  <span>
                    <strong>Una sola postulación</strong> por persona habilitada.
                  </span>
                </li>
                <li>
                  <IconUserCheck size={22} stroke={1.6} className={styles.promiseIcon} aria-hidden />
                  <span>
                    <strong>SST revisa cada postulación</strong> y confirma con la persona antes de que salga en el tarjetón.
                  </span>
                </li>
              </ul>
              <div className={styles.choiceGrid} role="group" aria-label="¿Qué quieres hacer?">
                <button type="button" className={`${styles.box} ${styles.choice}`} onClick={() => startNomination('self')}>
                  <span className={`${styles.avatar} ${styles.choiceIcon}`} aria-hidden>
                    <IconUserStar size={40} stroke={1.5} />
                  </span>
                  <span className={styles.boxName}>Quiero postularme</span>
                  <span className={styles.boxMeta}>Me gustaría ser candidato</span>
                </button>
                <button type="button" className={`${styles.box} ${styles.choice}`} onClick={() => startNomination('other')}>
                  <span className={`${styles.avatar} ${styles.choiceIcon}`} aria-hidden>
                    <IconUserPlus size={40} stroke={1.5} />
                  </span>
                  <span className={styles.boxName}>Quiero postular a alguien</span>
                  <span className={styles.boxMeta}>Conozco a un compañero que lo haría bien</span>
                </button>
              </div>
            </div>
          </Paper>
        ) : null}

        {step === 'welcome' && !nominating ? (
          <Paper brand={brand} election={election} rosette className={styles.enter}>
            <div aria-labelledby="welcome-title" role="group">
              {election.periodLabel ? <p className={styles.period}>Periodo {election.periodLabel}</p> : null}
              <h1 id="welcome-title" ref={headingRef} tabIndex={-1} className={styles.title}>
                {election.title}
              </h1>
              <p className={styles.lead}>{election.description || `Elige a quien te representará en el ${election.committeeLabel}. ${election.committeeDescription}`}</p>

              <ul className={styles.promises}>
                <li>
                  <IconEyeOff size={22} stroke={1.6} className={styles.promiseIcon} aria-hidden />
                  <span>
                    <strong>Tu voto es secreto.</strong> Nadie, ni siquiera SST, puede ver por quién votaste.
                  </span>
                </li>
                <li>
                  <IconHandFinger size={22} stroke={1.6} className={styles.promiseIcon} aria-hidden />
                  <span>
                    <strong>Un solo voto</strong> por persona habilitada.
                  </span>
                </li>
                <li>
                  <IconClockHour4 size={22} stroke={1.6} className={styles.promiseIcon} aria-hidden />
                  <span>
                    <strong>Toma menos de un minuto</strong> desde el celular o el computador.
                  </span>
                </li>
              </ul>

              {election.votingOpen && election.closesAt ? <Countdown target={election.closesAt} offset={offset} label="La votación cierra en" /> : null}
              {notYet && election.opensAt ? <Countdown target={election.opensAt} offset={offset} label="La votación abre en" /> : null}

              {election.votingOpen ? (
                <button type="button" className={styles.primary} onClick={() => setStep('identify')}>
                  Quiero votar
                </button>
              ) : (
                <div className={styles.notice} role="status">
                  {election.status === 'closed'
                    ? 'La votación ya cerró. Gracias por participar.'
                    : notYet
                      ? `La votación abre el ${fmtDate(election.opensAt)}.`
                      : election.status === 'open'
                        ? 'La votación ya cerró. Gracias por participar.'
                        : 'La votación aún no está abierta.'}
                </div>
              )}
            </div>

            {election.candidates.length > 0 ? (
              <div className={styles.stub} aria-label="Candidatos">
                <div className={styles.peekFaces}>
                  {election.candidates.slice(0, 6).map((c) => (
                    <Avatar key={c.id} c={c} />
                  ))}
                </div>
                <span>
                  <strong>
                    {election.candidates.length} candidato{election.candidates.length === 1 ? '' : 's'}
                  </strong>{' '}
                  en el tarjetón. {seatsText}
                </span>
              </div>
            ) : null}
          </Paper>
        ) : null}

        {step === 'identify' ? (
          <Paper brand={brand} election={election} className={styles.enter}>
            {stepper}
            <h1 id="identify-title" ref={headingRef} tabIndex={-1} className={styles.titleSm}>
              Primero, confirmemos que estás habilitado
            </h1>
            <p className={styles.lead}>
              {nominating
                ? 'Usamos tus datos solo para comprobar que estás en el listado de trabajadores habilitados. Cada persona envía una sola postulación.'
                : 'Usamos tus datos solo para comprobar que estás en el listado de votantes. Tu voto se guarda por separado y no queda ligado a ti.'}
            </p>
            <form className={styles.form} onSubmit={identify} noValidate aria-labelledby="identify-title">
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Número de cédula</span>
                <input
                  className={styles.input}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="1.023.456.789"
                  value={formatDocument(document)}
                  onChange={(e) => setDocument(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  required
                />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Nombre completo</span>
                <input
                  className={styles.input}
                  autoComplete="name"
                  placeholder="Como aparece en la empresa"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value.slice(0, 150))}
                  required
                />
              </label>
              {mode === 'other' && nominating ? null : (
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>
                    Correo <span className={styles.optional}>(opcional)</span>
                  </span>
                  <input className={styles.input} type="email" inputMode="email" autoComplete="email" placeholder="tucorreo@empresa.com" value={email} onChange={(e) => setEmail(e.target.value.slice(0, 254))} />
                  <span className={styles.hint}>
                    {nominating ? 'Para que SST te contacte y confirme tu postulación.' : 'Queda junto a tu constancia de participación, nunca junto a tu voto.'}
                  </span>
                </label>
              )}
              {error ? (
                <p className={styles.error} role="alert">
                  {error}
                </p>
              ) : null}
              <div className={styles.actions}>
                <button type="button" className={styles.ghost} onClick={() => setStep('welcome')}>
                  Atrás
                </button>
                <button type="submit" className={styles.primary} disabled={busy}>
                  {busy ? <span className={styles.spinner} aria-hidden /> : null}
                  {busy ? 'Validando…' : 'Continuar'}
                </button>
              </div>
            </form>
          </Paper>
        ) : null}

        {step === 'ballot' ? (
          <Paper brand={brand} election={election} className={`${styles.enter} ${styles.paperWide}`}>
            {stepper}
            <h1 id="ballot-title" ref={headingRef} tabIndex={-1} className={styles.titleSm}>
              {firstName ? `${firstName}, ` : ''}¿quién te representa?
            </h1>
            <p className={styles.lead}>Toca la tarjeta de tu candidato. Puedes cambiar de opinión antes de confirmar.</p>
            <div className={styles.grid} role="radiogroup" aria-labelledby="ballot-title">
              {election.candidates.map((c, i) => {
                const selected = choice === c.id;
                return (
                  <div key={c.id} className={styles.slot}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`${styles.box} ${selected ? styles.boxOn : ''} ${choice !== null && !selected ? styles.boxDim : ''}`}
                      onClick={() => setChoice(c.id)}
                    >
                      <span className={styles.boxNumber} aria-hidden>
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      <span className={styles.boxPhoto}>
                        <Avatar c={c} />
                        {selected ? <SelectionMark /> : null}
                      </span>
                      <span className={styles.boxName}>{c.fullName}</span>
                      {c.position || c.area ? <span className={styles.boxMeta}>{[c.position, c.area].filter(Boolean).join(', ')}</span> : null}
                    </button>
                    {c.proposal ? (
                      <button type="button" className={styles.proposalBtn} aria-expanded={openProposal === c.id} onClick={() => setOpenProposal(openProposal === c.id ? null : c.id)}>
                        {openProposal === c.id ? 'Ocultar propuesta' : 'Leer propuesta'}
                      </button>
                    ) : null}
                    {c.proposal && openProposal === c.id ? <p className={styles.proposal}>{c.proposal}</p> : null}
                  </div>
                );
              })}
              <div className={styles.slot}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={choice === BLANK}
                  className={`${styles.box} ${choice === BLANK ? styles.boxOn : ''} ${choice !== null && choice !== BLANK ? styles.boxDim : ''}`}
                  onClick={() => setChoice(BLANK)}
                >
                  <span className={styles.boxPhoto}>
                    <span className={`${styles.avatar} ${styles.blankIcon}`} aria-hidden />
                    {choice === BLANK ? <SelectionMark /> : null}
                  </span>
                  <span className={styles.boxName}>Voto en blanco</span>
                  <span className={styles.boxMeta}>No elijo a ningún candidato</span>
                </button>
              </div>
            </div>
          </Paper>
        ) : null}

        {step === 'ballot' ? (
          <div className={`${styles.dock} ${choice !== null ? styles.dockOn : ''}`}>
            <span className={styles.dockText}>{choice === BLANK ? 'Voto en blanco' : chosen ? chosen.fullName : 'Elige una opción'}</span>
            <button type="button" className={styles.primary} disabled={choice === null} onClick={() => setStep('confirm')}>
              Continuar
            </button>
          </div>
        ) : null}

        {step === 'confirm' ? (
          <Paper brand={brand} election={election} className={`${styles.enter} ${styles.center}`}>
            {stepper}
            <h1 id="confirm-title" ref={headingRef} tabIndex={-1} className={styles.titleSm}>
              Confirma tu voto
            </h1>
            <div className={styles.finalChoice}>
              <span className={styles.boxPhoto}>
                {chosen ? <Avatar c={chosen} size="lg" /> : <span className={`${styles.avatarLg} ${styles.blankIcon}`} aria-hidden />}
                <SelectionMark />
              </span>
              <strong className={styles.finalName}>{chosen ? chosen.fullName : 'Voto en blanco'}</strong>
              {chosen && (chosen.position || chosen.area) ? <span className={styles.boxMeta}>{[chosen.position, chosen.area].filter(Boolean).join(', ')}</span> : null}
            </div>
            <p id="hold-help" className={styles.hint}>
              Mantén presionado el botón hasta que se llene: así sellas el tarjetón. Con el teclado, mantén presionada la barra espaciadora. Después de sellarlo no se puede cambiar.
            </p>
            {error ? (
              <p className={styles.error} role="alert">
                {error}
              </p>
            ) : null}
            <HoldButton onDone={vote} disabled={busy} label={busy ? 'Registrando…' : 'Mantén presionado para sellar tu voto'} />
            <button type="button" className={styles.ghost} onClick={() => setStep('ballot')} disabled={busy}>
              Cambiar mi elección
            </button>
          </Paper>
        ) : null}

        {step === 'done' && receipt ? (
          <section className={`${styles.doneScene}`} aria-labelledby="done-title">
            <div className={styles.deposit} aria-hidden>
              <div className={styles.miniBallot}>
                <span className={styles.miniLine} />
                <span className={styles.miniLine} />
                <span className={styles.miniLine} />
                <Seal brand={brand} ring={sealRing} sub={sealSub} className={styles.miniSeal} />
              </div>
              <div className={styles.urn}>
                <span className={styles.urnSlot} />
                <span className={styles.urnBody}>
                  {brand.logo ? (
                    // eslint-disable-next-line @next/next/no-img-element -- local brand asset
                    <img src={brand.logo} alt="" className={styles.urnLogo} />
                  ) : (
                    <span className={styles.urnMark}>{brand.mark}</span>
                  )}
                </span>
              </div>
            </div>
            <div className={styles.doneText}>
              <h1 id="done-title" ref={headingRef} tabIndex={-1} className={styles.title}>
                Tu voto ya está en la urna
              </h1>
              <p className={styles.lead}>Gracias por participar{firstName ? `, ${firstName}` : ''}. Tu voto es secreto: nadie puede saber por quién votaste.</p>
            </div>
            <Receipt receipt={receipt} election={election} />
            <button type="button" className={styles.ghost} onClick={() => window.print()}>
              Imprimir o guardar en PDF
            </button>
            {election.votingOpen ? (
              <button type="button" className={styles.linkBtn} onClick={nextPerson}>
                ¿Otra persona va a votar en este equipo?
              </button>
            ) : null}
          </section>
        ) : null}

        {step === 'voted' ? (
          <Paper brand={brand} election={election} className={`${styles.enter} ${styles.center}`}>
            <IconLock size={40} stroke={1.5} className={styles.stateIcon} aria-hidden />
            <h1 id="voted-title" ref={headingRef} tabIndex={-1} className={styles.titleSm}>
              Ya registraste tu voto
            </h1>
            <p className={styles.lead}>Este formulario quedó cerrado para ti: cada persona vota una sola vez y el voto no se puede cambiar. Tu voto es secreto.</p>
            {receipt ? (
              <>
                <Receipt receipt={receipt} election={election} />
                <button type="button" className={styles.ghost} onClick={() => window.print()}>
                  Imprimir o guardar en PDF
                </button>
              </>
            ) : (
              <p className={styles.hint}>Si crees que es un error, comunícate con el equipo de SST de tu empresa.</p>
            )}
            {election.votingOpen ? (
              <button type="button" className={styles.linkBtn} onClick={nextPerson}>
                ¿Otra persona va a votar en este equipo?
              </button>
            ) : null}
          </Paper>
        ) : null}

        {step === 'nominee' ? (
          <Paper brand={brand} election={election} className={styles.enter}>
            {stepper}
            <h1 id="nominee-title" ref={headingRef} tabIndex={-1} className={styles.titleSm}>
              {firstName ? `${firstName}, ` : ''}¿a quién postulas?
            </h1>
            <p className={styles.lead}>Escribe el nombre como lo conocen en la empresa y dónde trabaja. SST lo ubica en el listado y habla con la persona antes de incluirla en el tarjetón.</p>
            <form className={styles.form} onSubmit={nomineeNext} noValidate aria-labelledby="nominee-title">
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Nombre completo de la persona</span>
                <input className={styles.input} autoComplete="off" placeholder="Nombre y apellido" value={nomineeName} onChange={(e) => setNomineeName(e.target.value.slice(0, 150))} required />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Área o cargo</span>
                <input className={styles.input} autoComplete="off" placeholder="Por ejemplo: Producción, turno noche" value={nomineeArea} onChange={(e) => setNomineeArea(e.target.value.slice(0, 120))} required />
              </label>
              {error ? (
                <p className={styles.error} role="alert">
                  {error}
                </p>
              ) : null}
              <div className={styles.actions}>
                <button type="submit" className={styles.primary}>
                  Continuar
                </button>
              </div>
            </form>
          </Paper>
        ) : null}

        {step === 'nominateConfirm' ? (
          <Paper brand={brand} election={election} className={`${styles.enter} ${styles.center}`}>
            {stepper}
            <h1 id="nominate-confirm-title" ref={headingRef} tabIndex={-1} className={styles.titleSm}>
              {mode === 'self' ? 'Confirma tu postulación' : 'Confirma a quién postulas'}
            </h1>
            <div className={styles.finalChoice}>
              <span className={styles.boxPhoto}>
                <span className={`${styles.avatarLg} ${styles.avatarInitials}`} aria-hidden>
                  {mode === 'self' ? <IconUserStar size={56} stroke={1.4} /> : initials(nomineeName)}
                </span>
                <SelectionMark />
              </span>
              <strong className={styles.finalName}>{mode === 'self' ? `${firstName || 'Tú'}, como candidato` : nomineeName}</strong>
              <span className={styles.boxMeta}>{mode === 'self' ? election.committeeShort : nomineeArea}</span>
            </div>
            <p className={styles.hint}>
              {mode === 'self'
                ? 'SST revisará tu postulación y te contactará para confirmarla y pedirte una foto para el tarjetón.'
                : 'SST revisará la postulación y hablará con la persona: solo sale en el tarjetón si acepta. Ella no sabrá quién la postuló.'}{' '}
              Después de enviarla no se puede cambiar.
            </p>
            {error ? (
              <p className={styles.error} role="alert">
                {error}
              </p>
            ) : null}
            <button type="button" className={styles.primary} onClick={sendNomination} disabled={busy}>
              {busy ? <span className={styles.spinner} aria-hidden /> : null}
              {busy ? 'Enviando…' : 'Enviar postulación'}
            </button>
            <button type="button" className={styles.ghost} onClick={() => setStep(mode === 'other' ? 'nominee' : 'welcome')} disabled={busy}>
              {mode === 'other' ? 'Cambiar los datos' : 'Cancelar'}
            </button>
          </Paper>
        ) : null}

        {step === 'nominated' && nomination ? (
          <Paper brand={brand} election={election} rosette className={`${styles.enter} ${styles.center}`}>
            <IconCheck size={44} stroke={1.8} className={styles.stateIcon} aria-hidden />
            <h1 id="nominated-title" ref={headingRef} tabIndex={-1} className={styles.title}>
              ¡Postulación enviada!
            </h1>
            <p className={styles.lead}>
              {nomination.kind === 'self'
                ? 'Gracias por querer representar a tus compañeros. SST revisará tu postulación y te contactará.'
                : `Postulaste a ${nomination.name}. SST revisará la postulación y hablará con la persona.`}{' '}
              Cuando abra la votación, este mismo enlace mostrará el tarjetón.
            </p>
            <button type="button" className={styles.linkBtn} onClick={nextPerson}>
              ¿Otra persona va a postular en este equipo?
            </button>
          </Paper>
        ) : null}

        {step === 'nominationClosed' ? (
          <Paper brand={brand} election={election} className={`${styles.enter} ${styles.center}`}>
            <IconLock size={40} stroke={1.5} className={styles.stateIcon} aria-hidden />
            <h1 id="nomination-closed-title" ref={headingRef} tabIndex={-1} className={styles.titleSm}>
              Ya enviaste tu postulación
            </h1>
            <p className={styles.lead}>
              Este formulario quedó cerrado para ti: cada persona envía una sola postulación.
              {nomination ? (nomination.kind === 'self' ? ' Te postulaste como candidato.' : ` Postulaste a ${nomination.name}.`) : ''} Cuando abra la votación, este mismo
              enlace mostrará el tarjetón.
            </p>
            {!nomination ? <p className={styles.hint}>Si crees que es un error, comunícate con el equipo de SST de tu empresa.</p> : null}
            <button type="button" className={styles.linkBtn} onClick={nextPerson}>
              ¿Otra persona va a postular en este equipo?
            </button>
          </Paper>
        ) : null}

        <footer className={styles.footer}>
          {nominating ? 'Postulaciones' : 'Votación'} en línea con {brandName()}, de {brandText('Group Shared Services')}
        </footer>
      </div>
      {receipt && (step === 'done' || step === 'voted') ? <PrintSheet receipt={receipt} election={election} brand={brand} sealRing={sealRing} sealSub={sealSub} /> : null}
    </main>
  );
}

function fmtFullDate(iso: string): string {
  return new Date(iso).toLocaleString('es-CO', { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' });
}

/** One-page printable certificate (only visible when printing or saving as PDF). */
function PrintSheet({ receipt, election, brand, sealRing, sealSub }: { receipt: StoredReceipt; election: Election; brand: ElectionBrand; sealRing: string; sealSub: string }) {
  return (
    <article className={styles.printSheet} aria-hidden>
      {/* Global on purpose: hides everything outside this page (environment badge, dev tools) on paper. */}
      <style>{'@media print { body * { visibility: hidden; } }'}</style>
      <header className={styles.printHead}>
        {brand.logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- local brand asset
          <img className={styles.printLogo} src={brand.logo} alt="" />
        ) : (
          <strong className={styles.companyName}>{election.company}</strong>
        )}
        <div className={styles.printHeadText}>
          <strong>Constancia de participación</strong>
          <span>{election.committeeLabel}</span>
        </div>
      </header>
      <div className={styles.printRibbon} />

      <h1 className={styles.printTitle}>{election.title}</h1>
      <p className={styles.printBody}>
        {election.company} hace constar que la persona que presenta este documento participó en la elección
        {election.periodLabel ? ` del periodo ${election.periodLabel}` : ''} y registró su voto en {brandName()}.
      </p>

      <dl className={styles.printFacts}>
        <div className={styles.printCode}>
          <dt>Código de constancia</dt>
          <dd>{receipt.code}</dd>
        </div>
        <div>
          <dt>Fecha y hora del voto</dt>
          <dd>{fmtFullDate(receipt.at)}</dd>
        </div>
        <div>
          <dt>Comité</dt>
          <dd>{election.committeeShort}</dd>
        </div>
        <div>
          <dt>Empresa</dt>
          <dd>{election.company}</dd>
        </div>
      </dl>

      <div className={styles.printFoot}>
        <p>
          Esta constancia prueba que votaste, no por quién votaste. El voto es secreto: se guarda sin ningún vínculo con tu identidad y nadie, ni siquiera el equipo de SST, puede
          consultarlo.
        </p>
        <Seal brand={brand} ring={sealRing} sub={sealSub} className={styles.printSeal} />
      </div>
      <footer className={styles.printFooter}>Documento generado por {brandName()}, de {brandText('Group Shared Services')}.</footer>
    </article>
  );
}

/** Stub torn from the ballot: proof of participation, never of the vote. */
function Receipt({ receipt, election }: { receipt: StoredReceipt; election: Election }) {
  return (
    <div className={styles.receipt}>
      <span className={styles.receiptLabel}>Constancia de participación</span>
      <span className={styles.receiptCode}>{receipt.code}</span>
      <span className={styles.receiptMeta}>
        {election.committeeShort}, {election.company}
        <br />
        {fmtDate(receipt.at)}
      </span>
    </div>
  );
}
