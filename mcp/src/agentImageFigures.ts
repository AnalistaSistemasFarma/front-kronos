/**
 * Drawn heads an agent can choose (tool agent_profile_image). Same ids as CABEZAS_FIGURA in the app's
 * lib/avatar/cabezas.ts, which this package cannot import; lib/avatar/__tests__/agent-image-figures.test.ts
 * fails when the two lists differ. No imports here, so that test can load this file.
 */
export const AGENT_IMAGE_FIGURES = [
  // Animals
  'gato', 'perro', 'zorro', 'buho', 'oso', 'conejo', 'panda', 'leon', 'pinguino', 'koala', 'mono', 'pulpo',
  // Planets
  'mercurio', 'venus', 'tierra', 'marte', 'jupiter', 'saturno', 'urano', 'neptuno', 'pluton', 'luna',
  // Constellations
  'orion', 'osa-mayor', 'casiopea', 'escorpio', 'lira', 'can-mayor', 'cruz-del-sur', 'leo', 'cisne', 'osa-menor', 'pleyades', 'geminis',
  // Stars
  'sol', 'estrella', 'destello', 'luna-creciente', 'cometa',
  // Robots
  'clasico', 'pantalla', 'redondo', 'cubo',
] as const;
