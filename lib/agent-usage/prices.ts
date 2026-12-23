/**
 * Equivalent consumption of the AI agents.
 *
 * Not all tokens weigh the same: an output token weighs 5 times a new input token and a token
 * read from cache weighs 20 times less. To add them up, every token is weighted with the public
 * list price of its model. ONE POINT = 1 million NEW INPUT tokens of Claude Opus 5.6.
 *
 * The same prices give the API-equivalent estimate in USD. It is a REFERENCE: the agents run on
 * fixed-fee subscriptions, so it is not money that anyone pays.
 */
export const PRICE_SOURCE = {
  url: 'https://platform.claude.com/docs/en/about-claude/pricing',
  checkedAt: '2026-12-23',
};

export type ModelPrice = { pattern: RegExp; input: number; write5m: number; write1h: number; read: number; output: number };

const price = (pattern: RegExp, input: number, read: number): ModelPrice => ({
  pattern,
  input,
  write5m: input * 1.25,
  write1h: input * 2,
  read,
  output: input * 5,
});

/** USD per million tokens. The first match wins, so specific versions go before their family. */
export const MODEL_PRICES: ModelPrice[] = [
  price(/(fable|mythos)-5-2/, 8, 0.2),
  price(/(fable|mythos)-5-1/, 10, 0.25),
  price(/fable|mythos/, 10, 1),
  price(/opus-5-[56]/, 4, 0.2),
  price(/opus/, 5, 0.5),
  price(/sonnet-5-[56]/, 2, 0.1),
  price(/sonnet-5/, 2, 0.2),
  price(/sonnet/, 3, 0.3),
  price(/haiku-5/, 0.1, 0.01),
  price(/haiku/, 1, 0.1),
];

/** USD of one point: the input price of the reference model. */
export const POINT_USD = 4;

export type TokenCounts = { input: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number; output: number };

export function priceOf(model: string): ModelPrice | null {
  const name = model.toLowerCase();
  return MODEL_PRICES.find((p) => p.pattern.test(name)) ?? null;
}

/** API-equivalent value in USD; null when the model has no price in the table (not a Claude model). */
export function estimatedUsd(model: string, t: TokenCounts): number | null {
  const p = priceOf(model);
  if (!p) return null;
  return (
    (t.input * p.input + t.cacheRead * p.read + t.cacheWrite5m * p.write5m + t.cacheWrite1h * p.write1h + t.output * p.output) /
    1_000_000
  );
}

export function pointsOf(model: string, t: TokenCounts): number {
  return (estimatedUsd(model, t) ?? 0) / POINT_USD;
}
