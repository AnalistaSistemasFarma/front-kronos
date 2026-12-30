'use client';

import React, { useState, useRef, useCallback, useEffect } from 'react';
import {
  Group,
  Button,
  Text,
  Stack,
  Card,
  Progress,
  ActionIcon,
  Alert,
  Badge,
  Box,
  Flex,
} from '@mantine/core';
import {
  IconX,
  IconFile,
  IconFileText,
  IconFileSpreadsheet,
  IconPaperclip,
  IconPhoto,
  IconAlertCircle,
  IconCheck,
  IconCloudUpload,
} from '@tabler/icons-react';
import toast from 'react-hot-toast';
import css from './fileUploadRow.module.css';
import {
  MAX_UPLOAD_REQUEST_BYTES,
  REQUEST_ATTACHMENT_ACCEPT,
  formatUploadMb,
  isAllowedRequestAttachment,
  proxyUploadErrorMessage,
} from '@/lib/attachments/uploadRules';

export interface UploadedFile {
  id: string;
  file: File;
  status: 'uploading' | 'success' | 'error';
  progress: number;
  error?: string;
  url?: string;
  /** Item OneDrive devuelto por el API de subida (si aplica). */
  graphItem?: {
    id: string;
    name: string;
    size?: number;
    webUrl?: string;
    lastModifiedDateTime?: string;
    '@microsoft.graph.downloadUrl'?: string;
  };
}

interface FileUploadProps {
  ticketId: number;
  onFilesChange?: (files: UploadedFile[]) => void;
  /** Se llama tras cada archivo subido con éxito (para refrescar la tabla de adjuntos). */
  onUploadComplete?: (file: UploadedFile) => void;
  maxFiles?: number;
  disabled?: boolean;
  storagePath?: string;
  entityType?: string;
  autoUpload?: boolean;
  /** One row with this title instead of the drop area (phones, where nothing is dragged). */
  compact?: { title: string; hint: string; error?: string };
}

// Tipos y tope: lib/attachments/uploadRules.ts. Se valida por EXTENSIÓN o MIME (en Android y
// en Windows sin Office `file.type` llega vacío) y el tope es el que deja pasar IIS por petición.
const MAX_FILE_SIZE = MAX_UPLOAD_REQUEST_BYTES;

const FileUpload: React.FC<FileUploadProps> = ({
  ticketId,
  onFilesChange,
  onUploadComplete,
  maxFiles = Number.MAX_SAFE_INTEGER, // Sin límite de archivos
  disabled = false,
  storagePath = 'MA',
  entityType = 'Ticket',
  autoUpload = true,
  compact,
}) => {
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const onFilesChangeRef = useRef(onFilesChange);
  const onUploadCompleteRef = useRef(onUploadComplete);

  useEffect(() => {
    onFilesChangeRef.current = onFilesChange;
  }, [onFilesChange]);

  useEffect(() => {
    onUploadCompleteRef.current = onUploadComplete;
  }, [onUploadComplete]);

  useEffect(() => {
    onFilesChangeRef.current?.(files);
  }, [files]);

  const getFileIcon = (type: string) => {
    if (type.includes('pdf')) return <IconFileText size={20} />;
    if (type.includes('word') || type.includes('document') || type.includes('text/plain'))
      return <IconFileText size={20} />;
    if (type.includes('excel') || type.includes('spreadsheet'))
      return <IconFileSpreadsheet size={20} />;
    if (type.includes('image')) return <IconPhoto size={20} />;
    return <IconFile size={20} />;
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const validateFile = (file: File): string | null => {
    if (!isAllowedRequestAttachment(file)) {
      return `Tipo de archivo no permitido. Solo se permiten: PDF, DOC, DOCX, XLS, XLSX, PNG, JPG, JPEG, TXT`;
    }
    if (file.size <= 0) {
      return 'El archivo está vacío.';
    }
    if (file.size > MAX_FILE_SIZE) {
      return `Pesa ${formatUploadMb(file.size)} y el máximo por archivo es ${formatUploadMb(MAX_FILE_SIZE)}.`;
    }
    return null;
  };

  const uploadFile = async (file: File, fileId: string) => {
    const progressInterval = setInterval(() => {
      setFiles((prev) =>
        prev.map((f) =>
          f.id === fileId && f.status === 'uploading'
            ? { ...f, progress: Math.min(f.progress + 10, 90) }
            : f
        )
      );
    }, 200);

    try {
      setFiles((prev) =>
        prev.map((f) => (f.id === fileId ? { ...f, status: 'uploading', progress: 0 } : f))
      );

      // Siempre por el servidor: el token de Graph nunca llega al navegador.
      const form = new FormData();
      form.append('requestId', String(ticketId));
      form.append('storagePath', storagePath);
      form.append('entityType', entityType);
      form.append('files', file, file.name);

      const res = await fetch('/api/requests-general/upload-attachments', {
        method: 'POST',
        body: form,
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        uploaded?: UploadedFile['graphItem'][];
      };
      if (!res.ok) {
        // Un 413/502 de IIS llega en HTML (sin JSON): se traduce a un mensaje entendible.
        throw new Error(
          data.error ||
            proxyUploadErrorMessage(res.status) ||
            `Error al subir el archivo (HTTP ${res.status})`
        );
      }
      const graphItem = data.uploaded?.[0];
      if (!graphItem?.id) {
        throw new Error(data.error || 'El servidor no confirmó el archivo en OneDrive');
      }

      setFiles((prev) =>
        prev.map((f) =>
          f.id === fileId
            ? { ...f, status: 'success' as const, progress: 100, graphItem }
            : f
        )
      );
      const completed: UploadedFile = {
        id: fileId,
        file,
        status: 'success',
        progress: 100,
        graphItem,
      };
      queueMicrotask(() => {
        const onComplete = onUploadCompleteRef.current;
        onComplete?.(completed);
        toast.success(`Documento adjunto: ${file.name}`);
        // Limpiar de la cola de subida tras éxito solo si la pantalla refresca su tabla de
        // adjuntos (onUploadComplete): ahí la tabla es la fuente de verdad. Sin ese refresco,
        // quitarlo de la cola hacía que el archivo "desapareciera" hasta recargar la página.
        if (!onComplete) return;
        window.setTimeout(() => {
          setFiles((prev) => prev.filter((f) => f.id !== fileId || f.status !== 'success'));
        }, 1200);
      });
    } catch (error) {
      console.error('Error uploading file:', error);
      const message =
        error instanceof Error ? error.message : 'Error desconocido al subir el archivo';
      toast.error(message);
      setFiles((prev) =>
        prev.map((f) =>
          f.id === fileId
            ? {
                ...f,
                status: 'error',
                error: message,
              }
            : f
        )
      );
    } finally {
      clearInterval(progressInterval);
    }
  };

  const handleFiles = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || disabled) return;

      const newFiles: File[] = Array.from(fileList);
      const validFiles: File[] = [];
      const errors: string[] = [];

      // Validar archivos
      for (const file of newFiles) {
        const validationError = validateFile(file);
        if (validationError) {
          errors.push(`${file.name}: ${validationError}`);
        } else {
          validFiles.push(file);
        }
      }

      // Verificar límite de archivos
      if (files.length + validFiles.length > maxFiles) {
        errors.push(`No se pueden subir más de ${maxFiles} archivos`);
        validFiles.splice(maxFiles - files.length);
      }

      // Mostrar errores si los hay
      if (errors.length > 0) {
        setError(errors.join('\n'));
      } else {
        setError(null);
      }

      // Agregar archivos válidos
      const uploadedFiles: UploadedFile[] = validFiles.map((file) => ({
        id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        file,
        status: autoUpload ? 'uploading' : 'success', // Si no autoUpload, marcar como success para que se muestre
        progress: autoUpload ? 0 : 100,
      }));

      setFiles((prev) => [...prev, ...uploadedFiles]);

      // Subir archivos solo si autoUpload
      if (autoUpload) {
        for (const uploadedFile of uploadedFiles) {
          await uploadFile(uploadedFile.file, uploadedFile.id);
        }
      }
    },
    [files.length, maxFiles, disabled, autoUpload]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragOver(false);
      handleFiles(e.dataTransfer.files);
    },
    [handleFiles]
  );

  const handleDragOver = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      if (!disabled) {
        setIsDragOver(true);
      }
    },
    [disabled]
  );

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
  }, []);

  const handleFileSelect = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFileInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      handleFiles(e.target.files);
      // Limpiar input para permitir seleccionar el mismo archivo nuevamente
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    },
    [handleFiles]
  );

  const removeFile = useCallback((fileId: string) => {
    setFiles((prev) => prev.filter((f) => f.id !== fileId));
  }, []);

  const retryUpload = useCallback(
    async (fileId: string) => {
      const fileToRetry = files.find((f) => f.id === fileId);
      if (fileToRetry) {
        await uploadFile(fileToRetry.file, fileId);
      }
    },
    [files]
  );

  // Same pattern as the chat composer (2026-09-08): not `display:none`, because several phone browsers do not open
  // the picker with `.click()` on an input that is out of the layout. And `stopPropagation`: the programmatic click
  // bubbles to the card, which called `.click()` again; on Safari iOS that second call cancels the picker.
  const fileInput = (
    <input
      ref={fileInputRef}
      type='file'
      multiple
      accept={REQUEST_ATTACHMENT_ACCEPT}
      onChange={handleFileInputChange}
      onClick={(e) => e.stopPropagation()}
      tabIndex={-1}
      style={{
        position: 'absolute',
        width: 1,
        height: 1,
        padding: 0,
        margin: -1,
        border: 0,
        opacity: 0,
        overflow: 'hidden',
        clip: 'rect(0 0 0 0)',
        pointerEvents: 'none',
      }}
      disabled={disabled}
      aria-label='Seleccionar archivos para subir'
    />
  );

  if (compact) {
    return (
      <div data-testid='file-row' data-title={compact.title} className={css.root}>
        <div className={css.row} data-error={compact.error ? 'true' : undefined}>
          <IconPaperclip size={22} stroke={1.8} aria-hidden />
          <span className={css.text}>
            <span className={css.title}>{compact.title}</span>
            <span className={css.hint} role={compact.error ? 'alert' : undefined}>
              {compact.error ?? compact.hint}
            </span>
          </span>
          <button type='button' className={css.add} onClick={handleFileSelect} disabled={disabled} aria-label={`Adjuntar ${compact.title}`}>
            Adjuntar
          </button>
          {fileInput}
        </div>
        {files.map((f) => (
          <div key={f.id} className={css.file}>
            <span className={css.text}>
              <span className={css.name}>{f.file.name}</span>
              <span className={css.hint} role={f.status === 'error' ? 'alert' : undefined}>
                {f.status === 'uploading' ? 'Subiendo…' : f.status === 'error' ? f.error || 'No se pudo subir' : formatFileSize(f.file.size)}
              </span>
            </span>
            {f.status === 'error' && (
              <button type='button' className={css.add} onClick={() => void retryUpload(f.id)}>
                Reintentar
              </button>
            )}
            <button type='button' className={css.remove} onClick={() => removeFile(f.id)} aria-label={`Quitar ${f.file.name}`}>
              <IconX size={20} aria-hidden />
            </button>
          </div>
        ))}
        {error && (
          <p className={css.error} role='alert'>
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <Stack gap='md'>
      {/* Área de drop */}
      <Card
        withBorder
        style={{
          border: isDragOver ? '2px dashed #228be6' : '2px dashed #ced4da',
          backgroundColor: isDragOver ? '#e7f5ff' : 'transparent',
          cursor: disabled ? 'not-allowed' : 'pointer',
        }}
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onClick={disabled ? undefined : handleFileSelect}
        p='xl'
      >
        <Stack align='center' gap='md'>
          <IconCloudUpload
            size={48}
            color={isDragOver ? '#228be6' : '#868e96'}
            style={{ opacity: disabled ? 0.5 : 1 }}
          />
          <Stack align='center' gap='xs'>
            <Text size='lg' fw='max(500, var(--fw-body, 400))' c={disabled ? 'dimmed' : 'dark'}>
              {isDragOver ? 'Suelta los archivos aquí' : 'Arrastra y suelta archivos aquí'}
            </Text>
            <Text size='sm' c='dimmed'>
              o{' '}
              <Text
                component='span'
                c='blue'
                style={{
                  textDecoration: 'underline',
                  cursor: disabled ? 'not-allowed' : 'pointer',
                }}
              >
                selecciona archivos
              </Text>
            </Text>
            <Text size='xs' c='dimmed'>
              Tipos permitidos: PDF, DOC, DOCX, XLS, XLSX, PNG, JPG, JPEG, TXT (máx.{' '}
              {formatUploadMb(MAX_FILE_SIZE)} por archivo)
            </Text>
          </Stack>
        </Stack>

        {fileInput}
      </Card>

      {/* Mensaje de error */}
      {error && (
        <Alert
          icon={<IconAlertCircle size={16} />}
          title='Error'
          color='red'
          withCloseButton
          onClose={() => setError(null)}
        >
          <Text style={{ whiteSpace: 'pre-line' }}>{error}</Text>
        </Alert>
      )}

      {/* Lista de archivos */}
      {files.length > 0 && (
        <Stack gap='sm'>
          <Text size='sm' fw='max(500, var(--fw-body, 400))'>
            Archivos en cola ({files.length}
            {Number.isFinite(maxFiles) ? `/${maxFiles}` : ''})
          </Text>

          {files.map((uploadedFile) => (
            <Card key={uploadedFile.id} withBorder p='sm'>
              <Flex align='center' gap='sm'>
                <Box c={uploadedFile.status === 'error' ? 'red' : 'blue'}>
                  {getFileIcon(uploadedFile.file.type)}
                </Box>

                <Box style={{ flex: 1 }}>
                  <Text size='sm' fw='max(500, var(--fw-body, 400))' lineClamp={1}>
                    {uploadedFile.file.name}
                  </Text>
                  <Text size='xs' c='dimmed'>
                    {formatFileSize(uploadedFile.file.size)}
                  </Text>

                  {uploadedFile.status === 'uploading' && (
                    <Progress value={uploadedFile.progress} size='sm' mt='xs' color='blue' />
                  )}

                  {uploadedFile.status === 'error' && uploadedFile.error && (
                    <Text size='xs' c='red' mt='xs'>
                      {uploadedFile.error}
                    </Text>
                  )}
                </Box>

                <Group gap='xs'>
                  {uploadedFile.status === 'success' && (
                    <Badge color='green' size='sm' leftSection={<IconCheck size={12} />}>
                      Subido
                    </Badge>
                  )}

                  {uploadedFile.status === 'error' && (
                    <Button
                      size='xs'
                      variant='light'
                      color='blue'
                      onClick={() => retryUpload(uploadedFile.id)}
                    >
                      Reintentar
                    </Button>
                  )}

                  <ActionIcon
                    variant='subtle'
                    color='red'
                    size='sm'
                    onClick={() => removeFile(uploadedFile.id)}
                    aria-label={`Eliminar archivo ${uploadedFile.file.name}`}
                  >
                    <IconX size={16} />
                  </ActionIcon>
                </Group>
              </Flex>
            </Card>
          ))}
        </Stack>
      )}
    </Stack>
  );
};

export default FileUpload;
