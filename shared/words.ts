const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

/** Whole number in words, using the Indian system (thousand, lakh, crore). */
function words(n: number): string {
  if (n === 0) return '';
  if (n < 20) return ONES[n];
  if (n < 100) return `${TENS[Math.floor(n / 10)]}${n % 10 ? ' ' + ONES[n % 10] : ''}`;
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' + words(n % 100) : ''}`;
  for (const [div, name] of [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand']] as const) {
    if (n >= div) return `${words(Math.floor(n / div))} ${name}${n % div ? ' ' + words(n % div) : ''}`;
  }
  return '';
}

/** 118000 paise → "Rupees One Thousand One Hundred Eighty Only". */
export function rupeesInWords(paise: number): string {
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const ps = abs % 100;
  if (abs === 0) return 'Rupees Zero Only';
  const parts = [rupees ? `Rupees ${words(rupees)}` : '', ps ? `${rupees ? 'and ' : ''}${words(ps)} Paise` : ''].filter(Boolean).join(' ');
  return `${paise < 0 ? 'Minus ' : ''}${parts} Only`;
}
