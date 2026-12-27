import { describe, it, expect } from 'vitest';
import { GSTIN_REGEX, MOBILE_REGEX } from './constants';
import { registerSchema } from './validation';

describe('validation', () => {
  it('accepts valid GSTIN and rejects invalid', () => {
    expect(GSTIN_REGEX.test('24ABCDE1234F1Z5')).toBe(true);
    expect(GSTIN_REGEX.test('24ABCDE1234F1X5')).toBe(false);
    expect(GSTIN_REGEX.test('ABCDE1234F')).toBe(false);
  });
  it('validates Indian mobile numbers', () => {
    expect(MOBILE_REGEX.test('9876543210')).toBe(true);
    expect(MOBILE_REGEX.test('1234567890')).toBe(false);
    expect(MOBILE_REGEX.test('98765')).toBe(false);
  });
  it('requires a 4-digit shop code and matching passwords', () => {
    const base = {
      ownerName: 'Test Owner', shopCode: '1001', shopName: 'Test Shop', gstin: '24ABCDE1234F1Z5',
      address: '12 Market Road', mobile: '9876543210', email: 'a@b.co',
      password: 'Secret123', confirmPassword: 'Secret123',
    };
    expect(registerSchema.safeParse(base).success).toBe(true);
    expect(registerSchema.safeParse({ ...base, shopCode: '12' }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, confirmPassword: 'nope' }).success).toBe(false);
  });
});

import { creditStatus } from './credit';
import { toPaise } from './money';
import { partyFormSchema, partyFormToPayload, partySchema, productFormSchema, productFormToPayload, productSchema } from './validation';

describe('credit status', () => {
  it('classifies usage of the credit limit', () => {
    expect(creditStatus(0, 5000)).toBe('none');
    expect(creditStatus(10000, 7999)).toBe('ok');
    expect(creditStatus(10000, 8000)).toBe('near');
    expect(creditStatus(10000, 10000)).toBe('exceeded');
  });
});

describe('money parsing', () => {
  it('parses rupee strings exactly', () => {
    expect(toPaise('1500')).toBe(150000);
    expect(toPaise('1500.5')).toBe(150050);
    expect(toPaise('0.07')).toBe(7);
    expect(toPaise('')).toBe(0);
  });
});

describe('party schemas', () => {
  const form = { code: '', shopName: 'Local Store', clientName: '', gstin: '', address: '', mobile: '9876543210', phone: '', email: '', remarks: '', creditLimit: '5000.50', openingBalance: '' };
  it('converts form rupees to paise and validates', () => {
    expect(partyFormSchema.safeParse(form).success).toBe(true);
    const payload = partySchema.parse(partyFormToPayload(partyFormSchema.parse(form)));
    expect(payload.creditLimit).toBe(500050);
    expect(payload.openingBalance).toBe(0);
  });
  it('rejects bad GST, mobile and amounts', () => {
    expect(partyFormSchema.safeParse({ ...form, gstin: 'BAD' }).success).toBe(false);
    expect(partyFormSchema.safeParse({ ...form, mobile: '123' }).success).toBe(false);
    expect(partyFormSchema.safeParse({ ...form, creditLimit: '12.345' }).success).toBe(false);
  });
});

describe('product schemas', () => {
  const form = { productNo: 'sh-001', brand: 'Urban', name: 'Cotton Shirt', category: 'Shirts', color: 'Blue', size: 'M', unit: 'PCS', hsn: '6205', description: '', gstRate: '500', purchasePrice: '450', sellingPrice: '799.00', minStock: '10', openingStock: '2.5' };
  it('converts form values to the API payload', () => {
    const payload = productSchema.parse(productFormToPayload(productFormSchema.parse(form)));
    expect(payload).toMatchObject({ gstRateBp: 500, purchasePrice: 45000, sellingPrice: 79900, minStockMilli: 10000, openingStockMilli: 2500 });
  });
  it('rejects unknown GST slabs and bad HSN', () => {
    expect(productFormSchema.safeParse({ ...form, gstRate: '700' }).success).toBe(false);
    expect(productFormSchema.safeParse({ ...form, hsn: '12' }).success).toBe(false);
  });
});

import { rupeesInWords } from './words';
import { remainingQty, returnLineValue, splitCredit } from './returns';
import { placeOfSupply } from './gst';

describe('amount in words', () => {
  it('uses the Indian system', () => {
    expect(rupeesInWords(118000)).toBe('Rupees One Thousand One Hundred Eighty Only');
    expect(rupeesInWords(10050)).toBe('Rupees One Hundred and Fifty Paise Only'.replace('One Hundred and Fifty Paise', 'One Hundred and Fifty Paise'));
    expect(rupeesInWords(12345678900)).toBe('Rupees Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine Only');
    expect(rupeesInWords(0)).toBe('Rupees Zero Only');
    expect(rupeesInWords(99)).toBe('Ninety Nine Paise Only');
  });
});

describe('place of supply', () => {
  it('prefers the buyer GSTIN, then the chosen state, then the shop state', () => {
    expect(placeOfSupply('24', '27ABCDE1234F1Z5', '06')).toBe('27');
    expect(placeOfSupply('24', undefined, '06')).toBe('06');
    expect(placeOfSupply('24', '', undefined)).toBe('24');
  });
});

describe('returns maths', () => {
  const line = { qtyMilli: 3000, taxable: 10000, cgst: 250, sgst: 250, igst: 0 };
  it('splits a line in proportion and never exceeds it across partial returns', () => {
    const first = returnLineValue(line, 1000);
    expect(first).toMatchObject({ taxable: 3333, cgst: 83, sgst: 83, total: 3333 + 166 });
    const l2 = { ...line, returnedQtyMilli: 1000, returnedTaxable: first.taxable, returnedCgst: first.cgst, returnedSgst: first.sgst, returnedIgst: 0 };
    const second = returnLineValue(l2, 1000);
    const l3 = { ...line, returnedQtyMilli: 2000, returnedTaxable: first.taxable + second.taxable, returnedCgst: first.cgst + second.cgst, returnedSgst: first.sgst + second.sgst, returnedIgst: 0 };
    expect(remainingQty(l3)).toBe(1000);
    const last = returnLineValue(l3, 1000);
    expect(first.taxable + second.taxable + last.taxable).toBe(10000);
    expect(first.cgst + second.cgst + last.cgst).toBe(250);
    expect(first.sgst + second.sgst + last.sgst).toBe(250);
  });
  it('rejects returning more than was sold', () => {
    expect(() => returnLineValue(line, 3001)).toThrow();
    expect(() => returnLineValue(line, 0)).toThrow();
  });
  it('splits a credit note between the unpaid balance and cash back', () => {
    expect(splitCredit(5000, 3000)).toEqual({ adjustedToDoc: 3000, remainder: 2000 });
    expect(splitCredit(5000, 0)).toEqual({ adjustedToDoc: 0, remainder: 5000 });
    expect(splitCredit(2000, 9000)).toEqual({ adjustedToDoc: 2000, remainder: 0 });
  });
});
