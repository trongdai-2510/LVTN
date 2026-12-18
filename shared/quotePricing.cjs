// VND. Round once per line. Saved quotes without a basis already include VAT.
function lineAmounts({ price, quantity, rate = 0, price_basis }) {
  const amount = price * quantity;
  if (price_basis === 'net') {
    const tax = Math.round((amount * rate) / 100);
    return { net: amount, tax, gross: amount + tax };
  }
  const net = Math.round((amount * 100) / (100 + rate));
  return { net, tax: amount - net, gross: amount };
}

module.exports = { lineAmounts };
