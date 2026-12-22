'use client';

import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { companyLogoSrc } from '@/components/ui/CompanyLogo';
import styles from './elections.module.css';

// Public voting page of the SST committee elections (COPASST / Workplace Coexistence Committee).
// Mobile first: welcome → identification → ballot → confirmation (press and hold) → receipt.
// The ballot is secret: the server stores it without any link to the voter.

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
  status: 'draft' | 'open' | 'closed';
  opensAt: string | null;
  closesAt: string | null;
  votingOpen: boolean;
  serverTime: string;
  candidates: Candidate[];
};

/** 'voted': the form stays closed for a person who already voted (this device or their document). */
type Step = 'welcome' | 'identify' | 'ballot' | 'confirm' | 'done' | 'voted';
const STEPS: { key: Step; label: string }[] = [
  { key: 'identify', label: 'Identificación' },
  { key: 'ballot', label: 'Tarjetón' },
  { key: 'confirm', label: 'Confirmación' },
  { key: 'done', label: 'Listo' },
];

const BLANK = 'blank' as const;
type Choice = number | typeof BLANK | null;
const HOLD_MS = 1200;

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

function initials(name: string): string {
  const w = name.trim().split(/\s+/);
  return ((w[0]?.[0] ?? '') + (w.length > 1 ? (w[w.length > 2 ? 2 : 1]?.[0] ?? '') : '')).toUpperCase();
}

function hue(key: string): number {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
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
      <div className={styles.countdownRow}>
        {parts.map((p) => (
          <div key={p.l} className={styles.countdownCell}>
            <span className={styles.countdownValue}>{String(p.v).padStart(2, '0')}</span>
            <span className={styles.countdownUnit}>{p.l}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Avatar({ c, size = 'md' }: { c: Candidate; size?: 'md' | 'lg' }) {
  const [broken, setBroken] = useState(false);
  const cls = size === 'lg' ? styles.avatarLg : styles.avatar;
  if (c.photoUrl && !broken) {
    // eslint-disable-next-line @next/next/no-img-element -- small photo served by our API with its own cache
    return <img className={cls} src={c.photoUrl} alt="" width={size === 'lg' ? 132 : 84} height={size === 'lg' ? 132 : 84} loading="lazy" decoding="async" onError={() => setBroken(true)} />;
  }
  const h = hue(c.fullName);
  return (
    <span className={`${cls} ${styles.avatarInitials}`} style={{ background: `linear-gradient(135deg, hsl(${h} 70% 55%), hsl(${(h + 40) % 360} 75% 45%))` }} aria-hidden>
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
        // Already voted from this device: the form opens closed, with the receipt.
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

  const chosen = useMemo(() => (typeof choice === 'number' ? election?.candidates.find((c) => c.id === choice) ?? null : null), [choice, election]);
  const accent = election?.committee === 'coexistence' ? styles.themeCoexistence : styles.themeCopasst;
  const logo = companyLogoSrc(election?.company);
  const stepIndex = STEPS.findIndex((s) => s.key === step);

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

  /** Shared computer or tablet: let the next person start (the server still blocks whoever already voted). */
  function nextPerson() {
    setReceipt(null);
    setFirstName('');
    setError(null);
    setStep('identify');
  }

  async function identify(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const doc = document.replace(/\D/g, '');
    if (doc.length < 5) return setError('Escriba su número de cédula completo.');
    if (fullName.trim().split(/\s+/).length < 2) return setError('Escriba su nombre y su apellido.');
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError('El correo no es válido o déjelo vacío.');
    setBusy(true);
    try {
      const r = await fetch(`/api/public/sst-elections/${encodeURIComponent(code)}/identify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ document: doc, fullName }),
      });
      const j = await r.json().catch(() => null);
      if (j?.alreadyVoted) return closeForVoter(null);
      if (!r.ok) return setError(j?.error || 'No se pudo validar su identidad.');
      setToken(j.token);
      setFirstName(j.firstName || '');
      setStep('ballot');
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
      <main className={`${styles.page} ${styles.themeCopasst}`}>
        <Aurora />
        <section className={`${styles.card} ${styles.stateCard}`}>
          <div className={styles.stateIcon} aria-hidden>
            ?
          </div>
          <h1 className={styles.title}>Elección no disponible</h1>
          <p className={styles.lead}>{loadError}</p>
        </section>
      </main>
    );
  }

  if (!election) {
    return (
      <main className={`${styles.page} ${styles.themeCopasst}`} aria-busy="true">
        <Aurora />
        <section className={styles.card}>
          <div className={styles.skeletonLine} style={{ width: '40%' }} />
          <div className={styles.skeletonTitle} />
          <div className={styles.skeletonLine} style={{ width: '90%' }} />
          <div className={styles.skeletonLine} style={{ width: '70%' }} />
          <span className="sr-only">Cargando la elección…</span>
        </section>
      </main>
    );
  }

  const notYet = election.status === 'open' && !election.votingOpen && election.opensAt && new Date(election.opensAt).getTime() > Date.now() + offset;

  return (
    <main className={`${styles.page} ${accent}`}>
      <Aurora />
      <div className={styles.shell}>
        <header className={styles.brand}>
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- local brand asset
            <img className={styles.logo} src={logo} alt={election.company} height={36} />
          ) : (
            <span className={styles.companyName}>{election.company}</span>
          )}
          <span className={styles.committeeChip}>{election.committeeShort}</span>
        </header>

        {step !== 'welcome' && step !== 'done' && step !== 'voted' ? (
          <ol className={styles.stepper} aria-label="Pasos para votar">
            {STEPS.slice(0, 3).map((s, i) => (
              <li key={s.key} className={`${styles.stepDot} ${i < stepIndex ? styles.stepDone : ''} ${i === stepIndex ? styles.stepNow : ''}`} aria-current={i === stepIndex ? 'step' : undefined}>
                <span className={styles.stepNum}>{i < stepIndex ? '✓' : i + 1}</span>
                <span className={styles.stepLabel}>{s.label}</span>
              </li>
            ))}
          </ol>
        ) : null}

        {step === 'welcome' ? (
          <section className={`${styles.card} ${styles.enter}`} aria-labelledby="welcome-title">
            <p className={styles.kicker}>Elecciones {election.periodLabel ? `· periodo ${election.periodLabel}` : ''}</p>
            <h1 id="welcome-title" ref={headingRef} tabIndex={-1} className={styles.title}>
              {election.title}
            </h1>
            <p className={styles.lead}>{election.description || `Elige a quien te representará en el ${election.committeeLabel}. ${election.committeeDescription}`}</p>

            <ul className={styles.promises}>
              <li>
                <span className={styles.promiseIcon} aria-hidden>
                  🔒
                </span>
                <span>
                  <strong>Tu voto es secreto.</strong> Nadie, ni siquiera SST, puede ver por quién votaste.
                </span>
              </li>
              <li>
                <span className={styles.promiseIcon} aria-hidden>
                  ☝️
                </span>
                <span>
                  <strong>Un solo voto</strong> por persona habilitada.
                </span>
              </li>
              <li>
                <span className={styles.promiseIcon} aria-hidden>
                  ⏱️
                </span>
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
                <span aria-hidden className={styles.arrow}>
                  →
                </span>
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

            {election.candidates.length > 0 ? (
              <div className={styles.peek} aria-label="Candidatos">
                <div className={styles.peekFaces}>
                  {election.candidates.slice(0, 6).map((c) => (
                    <Avatar key={c.id} c={c} />
                  ))}
                </div>
                <span>
                  {election.candidates.length} candidato{election.candidates.length === 1 ? '' : 's'} · se eligen {election.seats} principal
                  {election.seats === 1 ? '' : 'es'} y {election.seats} suplente{election.seats === 1 ? '' : 's'}
                </span>
              </div>
            ) : null}
          </section>
        ) : null}

        {step === 'identify' ? (
          <section className={`${styles.card} ${styles.enter}`} aria-labelledby="identify-title">
            <h1 id="identify-title" ref={headingRef} tabIndex={-1} className={styles.titleSm}>
              Primero, confirmemos que estás habilitado
            </h1>
            <p className={styles.lead}>Usamos tus datos solo para comprobar que estás en el listado de votantes. Tu voto se guarda por separado y no queda ligado a ti.</p>
            <form className={styles.form} onSubmit={identify} noValidate>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Número de cédula</span>
                <input
                  className={styles.input}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="Ej. 1.023.456.789"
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
                  placeholder="Nombre y apellido, como aparecen en la empresa"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value.slice(0, 150))}
                  required
                />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  Correo <span className={styles.optional}>(opcional)</span>
                </span>
                <input className={styles.input} type="email" inputMode="email" autoComplete="email" placeholder="tucorreo@empresa.com" value={email} onChange={(e) => setEmail(e.target.value.slice(0, 254))} />
                <span className={styles.hint}>Queda junto a tu constancia de participación, nunca junto a tu voto.</span>
              </label>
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
          </section>
        ) : null}

        {step === 'ballot' ? (
          <section className={`${styles.enter} ${styles.ballotWrap}`} aria-labelledby="ballot-title">
            <div className={styles.ballotHead}>
              <h1 id="ballot-title" ref={headingRef} tabIndex={-1} className={styles.titleSm}>
                {firstName ? `${firstName}, ` : ''}¿quién te representa?
              </h1>
              <p className={styles.lead}>Toca la tarjeta de tu candidato. Puedes cambiar de opinión antes de confirmar.</p>
            </div>
            <div className={styles.grid} role="radiogroup" aria-labelledby="ballot-title">
              {election.candidates.map((c, i) => {
                const selected = choice === c.id;
                return (
                  <div key={c.id} className={styles.cardSlot} style={{ animationDelay: `${Math.min(i, 10) * 45}ms` }}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`${styles.candidate} ${selected ? styles.candidateOn : ''} ${choice !== null && !selected ? styles.candidateDim : ''}`}
                      onClick={() => setChoice(c.id)}
                    >
                      <span className={styles.check} aria-hidden>
                        ✓
                      </span>
                      <Avatar c={c} />
                      <span className={styles.candidateName}>{c.fullName}</span>
                      {c.position || c.area ? <span className={styles.candidateMeta}>{[c.position, c.area].filter(Boolean).join(' · ')}</span> : null}
                    </button>
                    {c.proposal ? (
                      <button type="button" className={styles.proposalBtn} aria-expanded={openProposal === c.id} onClick={() => setOpenProposal(openProposal === c.id ? null : c.id)}>
                        {openProposal === c.id ? 'Ocultar propuesta' : 'Ver propuesta'}
                      </button>
                    ) : null}
                    {c.proposal && openProposal === c.id ? <p className={styles.proposal}>{c.proposal}</p> : null}
                  </div>
                );
              })}
              <div className={styles.cardSlot} style={{ animationDelay: `${Math.min(election.candidates.length, 10) * 45}ms` }}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={choice === BLANK}
                  className={`${styles.candidate} ${styles.blank} ${choice === BLANK ? styles.candidateOn : ''} ${choice !== null && choice !== BLANK ? styles.candidateDim : ''}`}
                  onClick={() => setChoice(BLANK)}
                >
                  <span className={styles.check} aria-hidden>
                    ✓
                  </span>
                  <span className={`${styles.avatar} ${styles.blankIcon}`} aria-hidden>
                    ○
                  </span>
                  <span className={styles.candidateName}>Voto en blanco</span>
                  <span className={styles.candidateMeta}>No elijo a ningún candidato</span>
                </button>
              </div>
            </div>
            <div className={`${styles.dock} ${choice !== null ? styles.dockOn : ''}`}>
              <span className={styles.dockText}>{choice === BLANK ? 'Voto en blanco' : chosen ? chosen.fullName : 'Elige una opción'}</span>
              <button type="button" className={styles.primary} disabled={choice === null} onClick={() => setStep('confirm')}>
                Continuar
                <span aria-hidden className={styles.arrow}>
                  →
                </span>
              </button>
            </div>
          </section>
        ) : null}

        {step === 'confirm' ? (
          <section className={`${styles.card} ${styles.enter} ${styles.center}`} aria-labelledby="confirm-title">
            <h1 id="confirm-title" ref={headingRef} tabIndex={-1} className={styles.titleSm}>
              Confirma tu voto
            </h1>
            <div className={styles.finalChoice}>
              {chosen ? <Avatar c={chosen} size="lg" /> : <span className={`${styles.avatarLg} ${styles.blankIcon}`}>○</span>}
              <strong className={styles.finalName}>{chosen ? chosen.fullName : 'Voto en blanco'}</strong>
              {chosen && (chosen.position || chosen.area) ? <span className={styles.candidateMeta}>{[chosen.position, chosen.area].filter(Boolean).join(' · ')}</span> : null}
            </div>
            <p id="hold-help" className={styles.hint}>
              Mantén presionado el botón hasta que se llene. Con el teclado, mantén presionada la barra espaciadora. Después de confirmar no se puede cambiar.
            </p>
            {error ? (
              <p className={styles.error} role="alert">
                {error}
              </p>
            ) : null}
            <HoldButton onDone={vote} disabled={busy} label={busy ? 'Registrando…' : 'Mantén presionado para votar'} />
            <button type="button" className={styles.ghost} onClick={() => setStep('ballot')} disabled={busy}>
              Cambiar mi elección
            </button>
          </section>
        ) : null}

        {step === 'done' && receipt ? (
          <section className={`${styles.card} ${styles.enter} ${styles.center} ${styles.doneCard}`} aria-labelledby="done-title">
            <Confetti />
            <div className={styles.doneIcon} aria-hidden>
              <svg viewBox="0 0 52 52">
                <circle cx="26" cy="26" r="24" />
                <path d="M15 27.5l7.5 7.5L37.5 19" />
              </svg>
            </div>
            <h1 id="done-title" ref={headingRef} tabIndex={-1} className={styles.title}>
              ¡Tu voto quedó registrado!
            </h1>
            <p className={styles.lead}>Gracias por participar{firstName ? `, ${firstName}` : ''}. Tu voto es secreto: nadie puede saber por quién votaste.</p>
            <div className={styles.receipt}>
              <span className={styles.receiptLabel}>Constancia de participación</span>
              <span className={styles.receiptCode}>{receipt.code}</span>
              <span className={styles.receiptMeta}>
                {election.committeeShort} · {election.company} · {fmtDate(receipt.at)}
              </span>
            </div>
            <button type="button" className={styles.ghost} onClick={() => window.print()}>
              Guardar constancia
            </button>
          </section>
        ) : null}

        {step === 'voted' ? (
          <section className={`${styles.card} ${styles.enter} ${styles.center}`} aria-labelledby="voted-title">
            <div className={styles.stateIcon} aria-hidden>
              🔒
            </div>
            <h1 id="voted-title" ref={headingRef} tabIndex={-1} className={styles.titleSm}>
              Ya registraste tu voto
            </h1>
            <p className={styles.lead}>
              Este formulario quedó cerrado para ti: cada persona vota una sola vez y el voto no se puede cambiar. Tu voto es secreto.
            </p>
            {receipt ? (
              <div className={styles.receipt}>
                <span className={styles.receiptLabel}>Constancia de participación</span>
                <span className={styles.receiptCode}>{receipt.code}</span>
                <span className={styles.receiptMeta}>
                  {election.committeeShort} · {election.company} · {fmtDate(receipt.at)}
                </span>
              </div>
            ) : (
              <p className={styles.hint}>Si crees que es un error, comunícate con el equipo de SST de tu empresa.</p>
            )}
            {election.votingOpen ? (
              <button type="button" className={styles.linkBtn} onClick={nextPerson}>
                ¿Otra persona va a votar en este equipo?
              </button>
            ) : null}
          </section>
        ) : null}

        <footer className={styles.footer}>SynerLink · Group Shared Services</footer>
      </div>
    </main>
  );
}

function Aurora() {
  return (
    <div className={styles.aurora} aria-hidden>
      <span />
      <span />
      <span />
    </div>
  );
}

function Confetti() {
  return (
    <div className={styles.confetti} aria-hidden>
      {Array.from({ length: 24 }, (_, i) => (
        <span key={i} style={{ ['--i' as string]: String(i) }} />
      ))}
    </div>
  );
}
