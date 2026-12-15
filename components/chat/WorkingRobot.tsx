/**
 * Small working robot (2026-12-04, Nicolás msg 47334): line drawing in the style of the agent
 * avatars, drawn with currentColor. It bobs, blinks and its antenna light pulses while the agent
 * works; with prefers-reduced-motion it stays still (CSS in app/globals.css, .working-robot).
 */
export default function WorkingRobot({ size = 18 }: { size?: number }) {
  return (
    <svg
      className='working-robot'
      width={size}
      height={size}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth={1.6}
      strokeLinecap='round'
      strokeLinejoin='round'
      aria-hidden
      focusable='false'
    >
      <g className='working-robot__body'>
        <line x1='12' y1='3.2' x2='12' y2='6' />
        <circle className='working-robot__light' cx='12' cy='2.6' r='1.1' fill='currentColor' stroke='none' />
        <rect x='5' y='6' width='14' height='11' rx='3.5' />
        <g className='working-robot__eyes'>
          <circle cx='9.5' cy='11' r='1.1' fill='currentColor' stroke='none' />
          <circle cx='14.5' cy='11' r='1.1' fill='currentColor' stroke='none' />
        </g>
        <path d='M9.5 14.2h5' />
        <path d='M3 10.5v3M21 10.5v3' />
        <path d='M9 17v2.5M15 17v2.5' />
      </g>
    </svg>
  );
}
