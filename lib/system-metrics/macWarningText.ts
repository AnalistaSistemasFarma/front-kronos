import type { EarlyWarning, WarningRule } from './earlyWarnings';

type WarningText = Pick<EarlyWarning, 'why' | 'risk' | 'action'>;

/**
 * Early warnings of a server that is a Mac. The general texts name tools that a Mac does not have
 * (pm2, the Windows event viewer). Only the explanation changes: the rule, the severity, the key,
 * the title and the figures are the same.
 */
const MAC_TEXT: Partial<Record<WarningRule, WarningText>> = {
  duplicados: {
    why: 'Pasa cuando alguien arranca la aplicación a mano mientras el servicio del sistema (launchd) también la levanta, o cuando una versión anterior no se detuvo después de una instalación.',
    risk: 'Dos copias duplican el consumo de memoria y las tareas programadas pueden ejecutarse dos veces.',
    action: 'En el servidor: revisar qué versión está activa y si la anterior sigue corriendo. Detener solo la copia que sobra, por su número de proceso.',
  },
  congelamiento: {
    why: 'Cuando varios procesos se congelan a la vez el problema no es Kronos sino la máquina: un trabajo pesado ocupó el equipo, la memoria se agotó y macOS está usando el disco, o el equipo entró en reposo.',
    risk: 'Es la señal previa a un congelamiento total de la máquina, que tumba todos los servicios. Si se repite seguido, el riesgo es alto.',
    action: 'En el servidor: Monitor de Actividad → Memoria, ver la presión de memoria y qué trabajo corría a esa hora. Avisar a infraestructura con la hora exacta.',
  },
  memoria: {
    why: 'La memoria la comparten todas las aplicaciones y los agentes que corren en el equipo. Suele subir por una compilación, una copia de archivos grande o una aplicación duplicada.',
    risk: 'Cuando se llena, macOS comprime la memoria y usa el disco: todo se vuelve lento y los procesos pueden cerrarse.',
    action: 'En el servidor: Monitor de Actividad → Memoria, ver la presión de memoria y ordenar por memoria para saber qué proceso creció.',
  },
  cpu: {
    why: 'Una CPU alta y sostenida casi siempre es una compilación, una aplicación que se reinicia en bucle, un respaldo o un proceso pesado.',
    risk: 'Todo responde lento y las peticiones empiezan a vencerse.',
    action: 'En el servidor: Monitor de Actividad → CPU, ordenar por % de CPU y ver qué proceso la ocupa.',
  },
  reinicios: {
    why: 'El servicio del sistema (launchd) vuelve a arrancar Kronos cuando se cae (falta de memoria o error no controlado). También pasa con varias instalaciones seguidas.',
    risk: 'Cada reinicio corta lo que la gente estaba haciendo. Si sigue, Kronos puede quedar en un bucle de reinicios.',
    action: 'Confirmar si hubo instalaciones a esas horas. Si no, revisar el registro de errores de Kronos en el servidor.',
  },
  'reinicio-total': {
    why: 'O alguien hizo un despliegue, o Kronos se cayó y el servicio del sistema (launchd) lo volvió a arrancar, o se reinició la máquina.',
    risk: 'El reinicio corta lo que la gente estaba haciendo. Si se repite sin despliegues, Kronos está inestable.',
    action: 'Confirmar si hubo despliegue. Si no, revisar el registro de errores de Kronos y si el equipo se reinició a esa hora.',
  },
  'sin-datos': {
    why: 'O la máquina estaba congelada, en reposo o reiniciándose, o Kronos estaba detenido, o no podía escribir en la base de datos.',
    risk: 'Durante ese tiempo es posible que nadie pudiera usar Kronos. Si la máquina se reinició sola, puede volver a pasar.',
    action: 'En el servidor: revisar si el equipo se reinició o entró en reposo a esa hora, y el registro de errores de Kronos.',
  },
  'proceso-bloqueado': {
    why: 'Algo pesado está ocupando ese proceso: generar un PDF o un Excel grande, leer un archivo enorme o un cálculo en bucle.',
    risk: 'Las personas atendidas por ese proceso ven pantallas que no cargan.',
    action: 'En el monitor, revisar "Rutas más pesadas" en la última hora para ver qué estaba corriendo.',
  },
  'memoria-kronos': {
    why: 'Puede ser una carga muy grande (un reporte o archivo enorme) o una fuga de memoria que crece hasta el siguiente reinicio.',
    risk: 'Si sigue creciendo, Node se queda sin memoria y el proceso se cae, o le quita memoria a las demás aplicaciones del servidor.',
    action: 'Ver en el monitor la gráfica de memoria por proceso. Si solo crece, reiniciar Kronos en un momento tranquilo y reportarlo.',
  },
};

export function withMacText(warning: EarlyWarning): EarlyWarning {
  return { ...warning, ...MAC_TEXT[warning.rule] };
}
