'use client';

import { Alert, Button, Group, Modal, Stack, Text, Textarea, ThemeIcon } from '@mantine/core';
import { IconCheck, IconFileText, IconThumbDown, IconThumbUp, IconX } from '@tabler/icons-react';
import styles from '../../app/(hub)/process/authorization/authorization.module.css';
import { QUICK_REJECT_REASONS } from '../../lib/authorization/decision';

/** Confirmations of an authorization. «Autorizaciones» and the detail of a request on phones use the same ones. */
export type DecisionRow = { id: number; id_request_general: number; subject: string; company: string };

type DialogProps = { opened: boolean; onClose: () => void; /** How many are decided at once. */ count: number; rows: DecisionRow[]; loading: boolean; onConfirm: () => void };

export function AuthorizeDialog({ opened, onClose, count, rows, loading, onConfirm, signsDocument = false, closeDisabled = false }: DialogProps & { signsDocument?: boolean; closeDisabled?: boolean }) {
  return (
    <Modal
        opened={opened}
        onClose={onClose}
        title='Confirmar autorización'
        radius='lg'
        centered
    >
        <Stack gap='md'>
        <Group gap='sm' wrap='nowrap'>
            <ThemeIcon variant='light' color='green' size={44} radius='xl'>
            <IconThumbUp size={22} />
            </ThemeIcon>
            <div>
                <Text fw={600} size='md'>
                    ¿Deseas autorizar{' '}
                    {count === 1
                        ? 'esta solicitud'
                        : `${count} solicitudes`}
                    ?
                </Text>
                <Text size='xs' c='dimmed'>
                    La decisión quedará registrada de inmediato en el historial.
                </Text>
            </div>
        </Group>

        {rows.length > 0 && (
            <div className={styles.modalPreviewList}>
                {rows.slice(0, 5).map((r) => (
                    <div key={r.id} className={styles.modalPreviewItem}>
                        <Text size='xs' fw={700} c='blue' style={{ flexShrink: 0 }}>
                            #{r.id_request_general}
                        </Text>
                        <Text size='xs' lineClamp={1} style={{ minWidth: 0 }}>
                            {r.subject}
                        </Text>
                        <Text size='xs' c='dimmed' ml='auto' style={{ flexShrink: 0 }}>
                            {r.company}
                        </Text>
                    </div>
                ))}
                {rows.length > 5 && (
                    <Text size='xs' c='dimmed' ta='center'>
                        y {rows.length - 5} solicitud(es) más…
                    </Text>
                )}
            </div>
        )}

        {signsDocument && (
            <Alert color='violet' variant='light' radius='md' icon={<IconFileText size={16} />}>
                <Text size='xs'>
                    Al autorizar se firma el documento con su firma y sus datos del sello
                    (Mi perfil → Mi firma). Si le falta alguno (cédula, cargo) o el documento
                    exige huella, se le pedirá antes de firmar.
                </Text>
            </Alert>
        )}

        <Group justify='flex-end' mt='xs'>
            <Button
                variant='default'
                radius='xl'
                onClick={onClose}
                disabled={closeDisabled}
            >
            Cancelar
            </Button>
            <Button
                color='green'
                radius='xl'
                leftSection={<IconCheck size={16} />}
                onClick={onConfirm}
                loading={loading}
            >
            {signsDocument ? 'Autorizar y firmar' : 'Autorizar'}
            </Button>
        </Group>
        </Stack>
    </Modal>
  );
}

/** The reason is required: the requester reads it. */
export function RejectDialog({
  opened,
  onClose,
  count,
  rows,
  loading,
  onConfirm,
  reason,
  onReason,
  error,
  onError,
  maxLength,
}: DialogProps & {
  reason: string;
  onReason: (reason: string) => void;
  error: boolean;
  onError: (error: boolean) => void;
  /** Limit of the field that stores the reason, e.g. the SAP field of an invoice. */
  maxLength?: number;
}) {
  return (
    <Modal
        opened={opened}
        onClose={onClose}
        title={`Rechazar ${count} solicitud${count !== 1 ? 'es' : ''}`}
        radius='lg'
        centered
    >
        <Stack gap='md'>
        <Group gap='sm' wrap='nowrap'>
            <ThemeIcon variant='light' color='red' size={44} radius='xl'>
                <IconThumbDown size={22} />
            </ThemeIcon>
            <Text size='sm' c='dimmed'>
                Indica el motivo del rechazo. Esta información será visible para el solicitante.
            </Text>
        </Group>

        {rows.length > 0 && (
            <div className={styles.modalPreviewList}>
                {rows.slice(0, 4).map((r) => (
                    <div key={r.id} className={styles.modalPreviewItem}>
                        <Text size='xs' fw={700} c='red' style={{ flexShrink: 0 }}>
                            #{r.id_request_general}
                        </Text>
                        <Text size='xs' lineClamp={1} style={{ minWidth: 0 }}>
                            {r.subject}
                        </Text>
                    </div>
                ))}
                {rows.length > 4 && (
                    <Text size='xs' c='dimmed' ta='center'>
                        y {rows.length - 4} solicitud(es) más…
                    </Text>
                )}
            </div>
        )}

        <div>
            <Text size='xs' fw={600} c='dimmed' mb={6}>
                Motivos frecuentes
            </Text>
            <div className={styles.reasonChipRow}>
                {QUICK_REJECT_REASONS.map((chip) => (
                    <button
                        key={chip}
                        type='button'
                        className={styles.reasonChip}
                        onClick={() => {
                            onReason(reason.trim() ? `${reason.trim()}. ${chip}` : chip);
                            if (error) onError(false);
                        }}
                    >
                        + {chip}
                    </button>
                ))}
            </div>
        </div>

        <Textarea
            label='Motivo del rechazo'
            placeholder='Escribe el motivo...'
            radius='md'
            required
            minRows={3}
            autosize
            maxLength={maxLength}
            value={reason}
            error={error ? 'El motivo es obligatorio' : undefined}
            onChange={(e) => {
            onReason(e.currentTarget.value);
            if (error) onError(false);
            }}
        />
        <Group justify='flex-end'>
            <Button variant='default' radius='xl' onClick={onClose}>
            Cancelar
            </Button>
            <Button
                color='red'
                radius='xl'
                leftSection={<IconX size={16} />}
                onClick={onConfirm}
                loading={loading}
            >
            Rechazar
            </Button>
        </Group>
        </Stack>
    </Modal>
  );
}
