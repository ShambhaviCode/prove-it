export function total(prices) {
  const unused = 0;
  let sum = 0;
  for (const price of prices) sum += price;
  return sum;
}

export function quantity(text) {
  return parseInt(text, 10);
}
