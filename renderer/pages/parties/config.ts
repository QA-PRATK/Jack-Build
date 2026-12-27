export type Kind = 'seller' | 'buyer';

export const PARTY = {
  buyer: { api: '/buyers', title: 'Customers', one: 'customer', add: 'Add customer', docs: 'Invoices', docRef: 'invoiceNo', paymentWord: 'Received', owes: 'Outstanding (they owe you)' },
  seller: { api: '/sellers', title: 'Suppliers', one: 'supplier', add: 'Add supplier', docs: 'Purchases', docRef: 'entryNo', paymentWord: 'Paid', owes: 'Outstanding (you owe them)' },
} as const;

export interface Party {
  _id: string; code: string; shopName: string; clientName?: string; gstin?: string; address?: string;
  mobile?: string; phone?: string; email?: string; creditLimit: number; openingBalance: number;
  outstanding: number; remarks?: string; isActive: boolean; creditStatus: 'none' | 'ok' | 'near' | 'exceeded';
}
