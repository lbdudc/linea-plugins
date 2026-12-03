/**
 * What the agents' work cost, in US dollars (the providers' prices are in dollars): `$1.23`, or `<$0.01` for less than a cent.
 * Nothing (null) when it is not known (a model with no price given).
 */
export const costLabel = (usd) => {
  if (usd == null || !Number.isFinite(Number(usd))) return null;
  const n = Number(usd);
  if (n > 0 && n < 0.01) return '<$0.01';
  return `$${n.toFixed(n >= 100 ? 0 : 2)}`;
};
