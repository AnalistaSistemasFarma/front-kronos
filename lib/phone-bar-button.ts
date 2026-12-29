/** Mantine Button props: the text takes a second row when it does not fit, instead of being cut. One row looks as always. */
export const WRAP_LABEL = { h: 'auto', mih: 'var(--button-height)', py: 4, styles: { root: { display: 'inline-flex' }, inner: { flex: 1, height: 'auto' }, label: { whiteSpace: 'normal', textAlign: 'center', lineHeight: 1.15 } } } as const;

/** The same for the action bars fixed at the bottom of a phone screen, with room for a thumb. Pass `false` on wider screens. */
export const phoneBarButton = (phone = true) => (phone ? ({ ...WRAP_LABEL, mih: 52, px: 6 } as const) : {});
