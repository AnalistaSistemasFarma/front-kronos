'use client';

import { memo, useMemo } from 'react';
import dynamic from 'next/dynamic';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Box, Text } from '@mantine/core';
import CopiarBoton from './CopiarBoton';
import {
  ALLOWED_MARKDOWN_ELEMENTS,
  prepareChatMarkdown,
  sanitizeChatUrl,
} from '../../lib/chat/markdown';
import { hasOpenUiBlock, splitOpenUiSegments } from '../../lib/chat/openui/segments';

// OpenUI blocks (```openui) are drawn with SynerLink components. The parser and
// renderer load only when a message actually contains one (2026-12-10 pilot).
const ChatUiBlock = dynamic(() => import('./openui/ChatUiBlock'), {
  ssr: false,
  loading: () => (
    <Text size='xs' c='dimmed'>
      Cargando contenido…
    </Text>
  ),
});

/**
 * Render del Markdown de un mensaje del chat de agentes.
 *
 * La política de seguridad completa (y por qué) está en lib/chat/markdown.ts.
 * En resumen, aquí se cumple:
 *
 *   - `remarkGfm` para tablas, tachado y listas — nada más.
 *   - SIN `rehype-raw`: el HTML embebido en el Markdown queda como TEXTO.
 *   - SIN Mermaid: un fence ```mermaid se pinta como bloque de código. La
 *     versión anterior lo renderizaba con `securityLevel: 'loose'` + innerHTML,
 *     que en un chat alimentado por un modelo es ejecución de código en el
 *     navegador de quien lee.
 *   - `allowedElements` cerrado + `urlTransform` con lista blanca de esquemas.
 *   - Enlaces siempre con `rel='noreferrer noopener'`.
 *
 * Los estilos salen de los tokens --app-* (app/globals.css), así que el mismo
 * componente se ve bien en claro y en oscuro sin colores en duro.
 */

/** Enlace saneado. Sin href admisible se degrada a texto plano. */
function MarkdownLink({
  href,
  children,
}: {
  href?: string;
  children?: React.ReactNode;
}) {
  const safe = sanitizeChatUrl(href);
  if (!safe) return <span>{children}</span>;
  return (
    <span className='chat-md__link-wrap'>
      <a href={safe} target='_blank' rel='noreferrer noopener' className='chat-md__link'>
        {children}
      </a>
      {/* Se copia la DIRECCIÓN, no el texto del enlace: si el mensaje dice
          "ver el informe" y apunta a una URL larga, lo que hace falta es la
          URL. */}
      <CopiarBoton
        texto={safe}
        etiqueta='Copiar el enlace'
        className='chat-copiar--enlace'
        size={18}
      />
    </span>
  );
}

/**
 * Bloque de código con su botón de copiar arriba a la derecha.
 *
 * El texto se saca de los hijos y NO del DOM: leerlo del elemento renderizado
 * arrastraría el propio botón y cualquier adorno. Así se copia exactamente lo
 * que el agente escribió.
 */
function textoDeLosHijos(nodo: React.ReactNode): string {
  if (nodo === null || nodo === undefined || typeof nodo === 'boolean') return '';
  if (typeof nodo === 'string' || typeof nodo === 'number') return String(nodo);
  if (Array.isArray(nodo)) return nodo.map(textoDeLosHijos).join('');
  if (typeof nodo === 'object' && 'props' in (nodo as { props?: unknown })) {
    const props = (nodo as { props?: { children?: React.ReactNode } }).props;
    return textoDeLosHijos(props?.children);
  }
  return '';
}

function BloqueDeCodigo({ children }: { children?: React.ReactNode }) {
  const texto = textoDeLosHijos(children);
  return (
    <div className='chat-md__pre-wrap'>
      <pre className='chat-md__pre'>{children}</pre>
      {texto.trim().length > 0 && (
        <CopiarBoton texto={texto} etiqueta='Copiar el código' className='chat-copiar--codigo' />
      )}
    </div>
  );
}

const components: Components = {
  a: ({ href, children }) => <MarkdownLink href={href}>{children}</MarkdownLink>,
  p: ({ children }) => <p className='chat-md__p'>{children}</p>,
  ul: ({ children }) => <ul className='chat-md__ul'>{children}</ul>,
  ol: ({ children }) => <ol className='chat-md__ol'>{children}</ol>,
  li: ({ children }) => <li className='chat-md__li'>{children}</li>,
  blockquote: ({ children }) => <blockquote className='chat-md__quote'>{children}</blockquote>,
  h1: ({ children }) => <h1 className='chat-md__h chat-md__h1'>{children}</h1>,
  h2: ({ children }) => <h2 className='chat-md__h chat-md__h2'>{children}</h2>,
  h3: ({ children }) => <h3 className='chat-md__h chat-md__h3'>{children}</h3>,
  hr: () => <hr className='chat-md__hr' />,
  pre: ({ children }) => <BloqueDeCodigo>{children}</BloqueDeCodigo>,
  code: ({ className, children }) => {
    // react-markdown pasa `className='language-xxx'` solo en los bloques
    // cercados; sin clase es código en línea.
    const isBlock = Boolean(className);
    // A `text` block has prose, not code: its long lines wrap.
    const wraps = className === 'language-text' ? ' chat-md__code-block--wrap' : '';
    return (
      <code className={isBlock ? `chat-md__code-block${wraps}` : 'chat-md__code-inline'}>
        {children}
      </code>
    );
  },
  // Una tabla ancha desplaza toda la burbuja: se encierra en su propio
  // contenedor con scroll horizontal.
  table: ({ children }) => (
    <div className='chat-md__table-wrap'>
      <table className='chat-md__table'>{children}</table>
    </div>
  ),
  th: ({ children }) => <th className='chat-md__th'>{children}</th>,
  td: ({ children }) => <td className='chat-md__td'>{children}</td>,
};

function MarkdownBody({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      // Closed allowlist. `unwrapDisallowed` keeps the text of a disallowed
      // element instead of dropping it: the formatting is lost, not the content.
      allowedElements={[...ALLOWED_MARKDOWN_ELEMENTS]}
      unwrapDisallowed
      urlTransform={(url) => sanitizeChatUrl(url)}
      components={components}
    >
      {text}
    </ReactMarkdown>
  );
}

function ChatMarkdownInner({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  const { text, truncated } = useMemo(() => prepareChatMarkdown(content), [content]);
  // Only messages with an openui block are split; the rest render as before.
  const segments = useMemo(() => (hasOpenUiBlock(text) ? splitOpenUiSegments(text) : null), [text]);

  if (!text) {
    return (
      <Text size='sm' c='dimmed'>
        …
      </Text>
    );
  }

  return (
    <Box className={['chat-md', className].filter(Boolean).join(' ')}>
      {segments
        ? segments.map((segment, i) =>
            segment.kind === 'markdown' ? (
              <MarkdownBody key={i} text={segment.text} />
            ) : (
              <ChatUiBlock key={i} source={segment.source} closed={segment.closed} />
            )
          )
        : <MarkdownBody text={text} />}
      {truncated && (
        <Text size='xs' c='dimmed' mt={4}>
          El mensaje era muy largo y se muestra recortado.
        </Text>
      )}
    </Box>
  );
}

const ChatMarkdown = memo(ChatMarkdownInner);
export default ChatMarkdown;
