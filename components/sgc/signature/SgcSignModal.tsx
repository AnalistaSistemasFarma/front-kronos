'use client';

import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { ActionIcon, Alert, Anchor, Autocomplete, Button, Card, Checkbox, Code, Group, Image, Modal, ScrollArea, SegmentedControl, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { sgcTouchComboboxProps } from '../SgcSelect';
import { IconAlertCircle, IconEye, IconEyeOff, IconLock, IconSignature } from '@tabler/icons-react';
import type { SgcSignatureMeaning } from '../../../lib/sgc/flows/definition';
import { SGC_SIGNATURE_LABELS } from '../../../lib/sgc/flows/definition';
import { sgcFieldNonce, sgcMaskedInputStyle, sgcSignaturePasswordProps, supportsTextSecurity } from '../../../lib/sgc/autofill';
import { sgcStampPreviewOf, type SgcStampPreview } from '../../../lib/sgc/signature/stampPreview';
import { useSgcFetch } from '../useSgcFetch';
import { SGC_SIGNATURE_PASSWORD_AUTH_METHOD_LABEL, type SgcSignaturePasswordStatus } from '../../../lib/sgc/signature/signaturePassword';
import {
  SGC_CHECK_ANSWER_LABELS,
  SGC_SIGNATURE_AUTH_METHOD_LABEL,
  SGC_SIGNATURE_CONSENT,
  SGC_SIGNATURE_REASONS,
  type SgcCheckAnswer,
} from '../../../lib/sgc/signature/consent';
import { looksLikeAutofilledEmail, sgcNoAutofill } from '../../../lib/sgc/autofill';
import SgcDocumentViewerModal from '../SgcDocumentViewerModal';

/**
 * Formulario de FIRMA ELECTRÓNICA PROPIA del SGC (Sprint 3).
 *
 * Copia adaptada del flujo de confirmación de GSS Firma/Orión
 * (SignerIdentityForm + consentimiento legal), sin llamarlo: la identidad es
 * la persona de la SESIÓN, que se REAUTENTICA con su contraseña de SynerLink;
 * se indica el significado (fijo por la tarea) y el motivo, se acepta el
 * consentimiento y se ve exactamente qué contenido se firma (nombre y
 * SHA-256). La contraseña solo vive en este formulario y en el POST; se borra
 * después de cada intento. Si la tarea tiene lista de chequeo de Calidad, se
 * responde aquí mismo.
 */

export interface SgcSignPayload {
  meaning: SgcSignatureMeaning;
  reason: string;
  consentAccepted: boolean;
  password: string;
  comment: string;
  draftRef: string | null;
  draftSha256: string | null;
  checklist?: Record<string, { answer: SgcCheckAnswer; observation: string }>;
}

export interface SgcSignModalProps {
  opened: boolean;
  onClose: () => void;
  title: string;
  meaning: SgcSignatureMeaning;
  draft: { ref: string; name: string; sha256: string } | null;
  draftHref?: string | null;
  checklist?: { key: string; label: string; required: boolean; helpText: string | null }[];
  submitLabel?: string;
  onSign: (payload: SgcSignPayload) => Promise<void>;
  /**
   * S14 (R25): empresa de la solicitud. Con ella el formulario muestra, igual
   * en la tarea y en Autorizaciones, la firma registrada (trazo validado) que
   * se estampará en el documento, o avisa que no tiene una.
   */
  idCompany?: number | null;
  /** S14 (R29): «Capacitó» con reprobados o sin resultado — la justificación se pide aquí mismo (mínimo 10 caracteres). */
  justification?: { required: boolean; summary: string } | null;
  /** S14 (R20): el cupo es la verificación de Calidad (lista de chequeo): no se estampa en el documento. */
  qualityVerification?: boolean;
}

/** S14 (R25): vista de la firma que se estampará (o el aviso de que no hay una). */
function StampPreview({ preview }: { preview: SgcStampPreview }) {
  if (preview.kind === 'none') return null;
  return (
    <Card withBorder radius='md' p='sm' data-testid='sgc-firma-trazo-vista' data-kind={preview.kind}>
      <Text size='xs' c='dimmed'>
        {preview.title}
      </Text>
      {preview.kind === 'trazo' && preview.imagePng ? (
        <Image src={preview.imagePng} alt='Su firma registrada' h={56} w='auto' fit='contain' mt={4} data-testid='sgc-firma-trazo-imagen' />
      ) : null}
      <Text size='xs' c='dimmed' mt={4}>
        {preview.body}
      </Text>
    </Card>
  );
}

export default function SgcSignModal({ opened, onClose, title, meaning, draft, draftHref, checklist = [], submitLabel, onSign, idCompany = null, justification = null, qualityVerification = false }: SgcSignModalProps) {
  const [reason, setReason] = useState('');
  const [comment, setComment] = useState('');
  const [password, setPassword] = useState('');
  const [consent, setConsent] = useState(false);
  const [answers, setAnswers] = useState<Record<string, { answer: SgcCheckAnswer | ''; observation: string }>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 2026-10-05: un adjunto (borrador cargado) se VE en el visor seguro de la app; nunca se descarga ni abre otra pestaña.
  const [viewing, setViewing] = useState(false);
  const draftIsAttachment = Boolean(draftHref && /^\/api\/sgc\/requests\/\d+\/attachments\/\d+$/.test(draftHref));
  const { data: session } = useSession();
  const sessionEmail = session?.user?.email ?? '';
  // La contraseña queda de solo lectura hasta que la persona la toca: el navegador no rellena campos de solo lectura.
  const [passwordUnlocked, setPasswordUnlocked] = useState(false);
  // S14 (R24): campo de texto enmascarado donde el navegador lo soporta (sin type=password, el gestor no lo ve),
  // con un nombre nuevo en cada apertura; se decide en el cliente (null = aún no se sabe: se muestra el respaldo).
  const [textSecurity, setTextSecurity] = useState<boolean | null>(null);
  const [nonce, setNonce] = useState('inicial');
  const [showPassword, setShowPassword] = useState(false);
  // S14 (R25): la firma registrada de la persona (la misma en la tarea y en Autorizaciones).
  const own = useSgcFetch<{ active: { imagePng: string | null } | null; pending: { imagePng: string | null } | null }>(opened && idCompany && !qualityVerification ? `/api/sgc/signature/own?company=${idCompany}` : null);
  // COD-15: who logs in with Microsoft (no SynerLink password) signs with the personal signature password.
  const reauth = useSgcFetch<SgcSignaturePasswordStatus>(opened ? '/api/sgc/signature/password' : null);
  const signaturePasswordMode = reauth.data?.mode === 'firma';
  const signaturePasswordMissing = signaturePasswordMode && !reauth.data?.configured;
  const preview = sgcStampPreviewOf(meaning, qualityVerification, idCompany ? (own.data ? { active: own.data.active, pending: own.data.pending } : null) : null);

  useEffect(() => {
    setTextSecurity(supportsTextSecurity());
  }, []);

  useEffect(() => {
    // Al abrir y al cerrar: la contraseña arranca vacía, oculta y bloqueada (si el navegador alcanzó a rellenarla, se borra).
    setPassword('');
    setPasswordUnlocked(false);
    setShowPassword(false);
    if (opened) setNonce(sgcFieldNonce());
    if (!opened) setError(null);
  }, [opened]);
  // Si el navegador alcanzó a rellenar el motivo con el correo, se limpia: el motivo lo escribe la persona.
  useEffect(() => {
    if (opened && looksLikeAutofilledEmail(reason, sessionEmail)) setReason('');
  }, [opened, reason, sessionEmail]);

  const checklistComplete = checklist.every((c) => {
    const a = answers[c.key];
    if (!a?.answer) return false;
    if (a.answer === 'no_aplica' && c.required) return false;
    if (a.answer === 'no_cumple' && a.observation.trim().length < 5) return false;
    return true;
  });
  const anyNoCumple = checklist.some((c) => answers[c.key]?.answer === 'no_cumple');
  const justificationMissing = Boolean(justification?.required) && comment.trim().length < 10;
  const ready = Boolean(draft) && reason.trim().length >= 5 && !looksLikeAutofilledEmail(reason, sessionEmail) && consent && password.length > 0 && checklistComplete && !anyNoCumple && !justificationMissing && !signaturePasswordMissing;

  const submit = async () => {
    if (!ready || !draft) return;
    setBusy(true);
    setError(null);
    const pw = password;
    setPassword('');
    try {
      await onSign({
        meaning,
        reason: reason.trim(),
        consentAccepted: consent,
        password: pw,
        comment: comment.trim(),
        draftRef: draft.ref,
        draftSha256: draft.sha256,
        checklist: checklist.length
          ? Object.fromEntries(checklist.map((c) => [c.key, { answer: answers[c.key]!.answer as SgcCheckAnswer, observation: answers[c.key]?.observation ?? '' }]))
          : undefined,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
    <Modal opened={opened} onClose={onClose} title={title} centered size='lg' scrollAreaComponent={ScrollArea.Autosize}>
      {/* Formulario propio (sin envío nativo) para que el gestor de contraseñas asocie la contraseña al usuario explícito, no al motivo. */}
      <form autoComplete='off' onSubmit={(e) => e.preventDefault()} data-testid='sgc-firma-form'>
      <Stack gap='sm' data-testid='sgc-firma-modal'>
        <Group gap='xs'>
          <IconSignature size={18} />
          <Text fw={600}>
            Significado de la firma: <span data-testid='sgc-firma-significado'>{SGC_SIGNATURE_LABELS[meaning]}</span>
          </Text>
        </Group>
        <Card withBorder radius='md' p='sm'>
          <Text size='xs' c='dimmed'>
            Contenido que firma
          </Text>
          {draft ? (
            <>
              <Text size='sm' fw={500} data-testid='sgc-firma-contenido'>
                {draftHref && draftIsAttachment ? (
                  <Anchor component='button' type='button' onClick={() => setViewing(true)} data-testid='sgc-firma-ver-documento'>
                    {draft.name}
                  </Anchor>
                ) : draftHref ? (
                  <Anchor href={draftHref}>
                    {draft.name}
                  </Anchor>
                ) : (
                  draft.name
                )}
              </Text>
              <Text size='xs' c='dimmed'>
                SHA-256 <Code>{draft.sha256}</Code>
              </Text>
            </>
          ) : (
            <Text size='sm' c='red'>
              No hay contenido para firmar (borrador, PDF controlado o resultados): no se puede firmar.
            </Text>
          )}
        </Card>

        {checklist.length > 0 && (
          <Card withBorder radius='md' p='sm' data-testid='sgc-chequeo-calidad'>
            <Text fw={600} size='sm' mb={4}>
              Lista de chequeo de estructura documental (Calidad)
            </Text>
            <Stack gap='xs'>
              {checklist.map((c) => {
                const a = answers[c.key] ?? { answer: '', observation: '' };
                const data = (Object.keys(SGC_CHECK_ANSWER_LABELS) as SgcCheckAnswer[])
                  .filter((k) => !(k === 'no_aplica' && c.required))
                  .map((k) => ({ value: k, label: SGC_CHECK_ANSWER_LABELS[k] }));
                return (
                  <div key={c.key} data-testid={`sgc-chequeo-${c.key}`}>
                    <Text size='sm'>
                      {c.label}
                      {c.required ? ' *' : ''}
                    </Text>
                    {c.helpText && (
                      <Text size='xs' c='dimmed'>
                        {c.helpText}
                      </Text>
                    )}
                    <SegmentedControl size='xs' mt={4} data={data} value={a.answer || ''} onChange={(v) => setAnswers((s) => ({ ...s, [c.key]: { ...a, answer: v as SgcCheckAnswer } }))} />
                    {a.answer === 'no_cumple' && (
                      <TextInput size='xs' mt={4} placeholder='Qué no cumple (mínimo 5 caracteres)' {...sgcNoAutofill(`chequeo-observacion-${c.key}`)} value={a.observation} onChange={(e) => setAnswers((s) => ({ ...s, [c.key]: { ...a, observation: e.currentTarget.value } }))} />
                    )}
                  </div>
                );
              })}
            </Stack>
            {anyNoCumple && (
              <Alert color='orange' mt='xs' icon={<IconAlertCircle size={16} />}>
                Con puntos que no cumplen no se aprueba: cierre este formulario y devuelva el documento a elaboración con sus observaciones.
              </Alert>
            )}
          </Card>
        )}

        <Autocomplete comboboxProps={sgcTouchComboboxProps()}
          label='Motivo de la firma'
          placeholder='Escriba o elija el motivo'
          data={SGC_SIGNATURE_REASONS[meaning]}
          value={reason}
          onChange={setReason}
          required
          id='sgc-signature-reason'
          {...sgcNoAutofill('signature-reason')}
          data-testid='sgc-firma-motivo'
        />
        {justification?.required ? (
          <Textarea
            label='Justificación del cierre'
            description={`${justification.summary} Escriba por qué se cierra así (mínimo 10 caracteres); queda en el historial.`}
            required
            autosize
            minRows={2}
            {...sgcNoAutofill('signature-justification')}
            value={comment}
            onChange={(e) => setComment(e.currentTarget.value)}
            error={comment.length > 0 && justificationMissing ? 'Mínimo 10 caracteres.' : undefined}
            data-testid='sgc-firma-justificacion'
          />
        ) : (
          <Textarea label='Comentario para el historial (opcional)' autosize minRows={2} {...sgcNoAutofill('signature-comment')} value={comment} onChange={(e) => setComment(e.currentTarget.value)} data-testid='sgc-firma-comentario' />
        )}

        <StampPreview preview={preview} />

        <Card withBorder radius='md' p='sm' bg='var(--app-surface-raised)'>
          <Text fw={600} size='sm'>
            {SGC_SIGNATURE_CONSENT.title}
          </Text>
          <Text size='xs' c='dimmed' mt={4}>
            {SGC_SIGNATURE_CONSENT.body}
          </Text>
          <Checkbox mt='xs' checked={consent} onChange={(e) => setConsent(e.currentTarget.checked)} label={SGC_SIGNATURE_CONSENT.checkbox} data-testid='sgc-firma-consentimiento' />
        </Card>

        {/* Respaldo (navegador sin texto enmascarado): campo de contraseña clásico con usuario explícito, para que el gestor no tome el «Motivo» como usuario. */}
        {textSecurity === false && (
          <input
            type='email'
            name='username'
            autoComplete='username'
            value={sessionEmail}
            readOnly
            tabIndex={-1}
            aria-label='Usuario que firma'
            data-testid='sgc-firma-usuario'
            style={{ position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0 }}
          />
        )}
        {signaturePasswordMissing && (
          <Alert color='orange' icon={<IconAlertCircle size={16} />} data-testid='sgc-firma-sin-contrasena-firma'>
            Usted ingresa con Microsoft y aún no tiene contraseña de firma. Defínala en{' '}
            <Anchor href='/process/sgc-documental/mi-firma' target='_blank'>
              Mi firma
            </Anchor>{' '}
            y vuelva a firmar.
          </Alert>
        )}
        <TextInput
          label={signaturePasswordMode ? 'Contraseña de firma' : 'Contraseña de SynerLink'}
          description={signaturePasswordMode ? SGC_SIGNATURE_PASSWORD_AUTH_METHOD_LABEL : SGC_SIGNATURE_AUTH_METHOD_LABEL}
          leftSection={<IconLock size={16} />}
          {...sgcSignaturePasswordProps({ nonce, textSecurity: textSecurity !== false })}
          type={textSecurity === false ? (showPassword ? 'text' : 'password') : 'text'}
          styles={{ input: sgcMaskedInputStyle(textSecurity !== false, !showPassword) }}
          rightSection={
            <ActionIcon variant='subtle' color='gray' onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} data-testid='sgc-firma-contrasena-ver'>
              {showPassword ? <IconEyeOff size={16} /> : <IconEye size={16} />}
            </ActionIcon>
          }
          readOnly={!passwordUnlocked}
          onFocus={() => setPasswordUnlocked(true)}
          onPointerDown={() => setPasswordUnlocked(true)}
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
          onCopy={(e) => e.preventDefault()}
          onCut={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void submit();
          }}
          required
          data-testid='sgc-firma-contrasena'
          data-enmascarado={textSecurity === false ? 'contrasena' : 'texto'}
        />
        {error && (
          <Alert color='red' icon={<IconAlertCircle size={16} />} data-testid='sgc-firma-error'>
            {error}
          </Alert>
        )}
        <Group justify='flex-end'>
          <Button variant='default' onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button color='green' leftSection={<IconSignature size={16} />} onClick={submit} disabled={!ready} loading={busy} data-testid='sgc-firma-confirmar'>
            {submitLabel ?? `Firmar (${SGC_SIGNATURE_LABELS[meaning]})`}
          </Button>
        </Group>
      </Stack>
      </form>
    </Modal>
    {draftIsAttachment && <SgcDocumentViewerModal fileUrl={opened && viewing ? draftHref! : null} title={draft?.name ?? 'Documento'} onClose={() => setViewing(false)} />}
    </>
  );
}
