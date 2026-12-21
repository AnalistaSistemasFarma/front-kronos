import { describe, expect, it } from 'vitest';
import { markdownAHtml, markdownATexto } from '../markdown';

describe('Correo · Markdown de las respuestas', () => {
  it('negrita, cursiva, tachado y código; respeta los saltos de línea', () => {
    expect(markdownAHtml('Hola **Laura**, *gracias*.\nSegunda línea')).toBe('<div style="font-family:Aptos,Calibri,Arial,sans-serif;font-size:11pt;line-height:1.35"><p style="margin:0 0 12px 0">Hola <strong>Laura</strong>, <em>gracias</em>.<br>Segunda línea</p></div>');
    expect(markdownAHtml('__fuerte__ y _suave_ ~~no~~ `co*de*`')).toBe('<div style="font-family:Aptos,Calibri,Arial,sans-serif;font-size:11pt;line-height:1.35"><p style="margin:0 0 12px 0"><strong>fuerte</strong> y <em>suave</em> <del>no</del> <code>co*de*</code></p></div>');
  });

  it('no confunde guiones bajos dentro de palabras ni asteriscos sueltos', () => {
    expect(markdownAHtml('archivo_final_v2.pdf y 3 * 4')).toBe('<div style="font-family:Aptos,Calibri,Arial,sans-serif;font-size:11pt;line-height:1.35"><p style="margin:0 0 12px 0">archivo_final_v2.pdf y 3 * 4</p></div>');
  });

  it('listas con viñetas y numeradas, párrafos, citas, títulos y separador', () => {
    expect(markdownAHtml('- uno\n- **dos**\n\n1. a\n2. b')).toBe('<div style="font-family:Aptos,Calibri,Arial,sans-serif;font-size:11pt;line-height:1.35"><ul style="margin:0 0 12px 24px;padding:0"><li>uno</li><li><strong>dos</strong></li></ul><ol style="margin:0 0 12px 24px;padding:0"><li>a</li><li>b</li></ol></div>');
    expect(markdownAHtml('Párrafo 1\n\nPárrafo 2')).toBe('<div style="font-family:Aptos,Calibri,Arial,sans-serif;font-size:11pt;line-height:1.35"><p style="margin:0 0 12px 0">Párrafo 1</p><p style="margin:0 0 12px 0">Párrafo 2</p></div>');
    expect(markdownAHtml('> cita\n> dos\n\n---\n# Título')).toBe('<div style="font-family:Aptos,Calibri,Arial,sans-serif;font-size:11pt;line-height:1.35"><blockquote style="margin:0 0 12px 0;padding:0 0 0 12px;border-left:3px solid #d0d7de;color:#57606a">cita<br>dos</blockquote><hr><h2 style="margin:16px 0 8px 0">Título</h2></div>');
  });

  it('enlaces [texto](url) y sueltos, siempre en otra pestaña; sin la puntuación final', () => {
    const html = markdownAHtml('ver [portal](https://www.invima.gov.co/?a=1&b=2) y https://x.com/a.');
    expect(html).toContain('<a href="https://www.invima.gov.co/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer nofollow">portal</a>');
    expect(html).toContain('<a href="https://x.com/a" target="_blank" rel="noopener noreferrer nofollow">https://x.com/a</a>.');
    expect(markdownAHtml('[correo](mailto:x@y.com)')).toContain('href="mailto:x@y.com"');
  });

  it('el HTML escrito queda como texto y los esquemas peligrosos no se enlazan', () => {
    const html = markdownAHtml('<script>alert(1)</script> <img src=x onerror=alert(1)> [x](javascript:alert(1)) [y](data:text/html,1)');
    expect(html).not.toMatch(/<script|<img|href=/i);
    expect(html).toContain('&lt;script&gt;');
    expect(markdownAHtml('```\n<b>x</b>\n```')).toBe('<div style="font-family:Aptos,Calibri,Arial,sans-serif;font-size:11pt;line-height:1.35"><pre style="margin:0 0 12px 0"><code>&lt;b&gt;x&lt;/b&gt;</code></pre></div>');
    expect(markdownAHtml('[a" onclick="x](https://y.com/" onclick=")')).not.toMatch(/onclick="/);
  });

  it('outlook spacing: every block keeps a bottom margin and the whole body carries the email font', () => {
    const html = markdownAHtml('Uno\n\nDos\n\n- a\n- b\n\nTres\n\nNicolás Rivera\nGSS');
    expect(html.startsWith('<div style="font-family:Aptos,Calibri,Arial,sans-serif;font-size:11pt;line-height:1.35">')).toBe(true);
    expect(html.endsWith('</div>')).toBe(true);
    expect(html.match(/<p style="margin:0 0 12px 0">/g)).toHaveLength(4);
    expect(html).toContain('<ul style="margin:0 0 12px 24px;padding:0"><li>a</li><li>b</li></ul>');
    expect(html).not.toMatch(/<p>/);
  });

  it('vacío → cadena vacía', () => {
    expect(markdownAHtml('   \n ')).toBe('');
  });

  it('texto plano legible para la nota de la solicitud', () => {
    expect(markdownATexto('Hola **Laura**\n- uno\n- *dos*\n[portal](https://p.co) `x`')).toBe('Hola Laura\n• uno\n• dos\nportal (https://p.co) x');
    expect(markdownATexto('archivo_final_v2 y 3 * 4')).toBe('archivo_final_v2 y 3 * 4');
  });
});
