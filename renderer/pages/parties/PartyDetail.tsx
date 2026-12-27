import { ReactNode, useEffect, useState } from 'react';
import { api, errorMessage } from '../../api/client';
import { Tabs } from '../../components/Tabs';
import { fmtDate, formatINR } from '../../lib/format';
import { Kind, PARTY, Party } from './config';
import { CreditBadge } from './CreditBadge';

type Tab = 'details' | 'documents' | 'payments' | 'ledger';

function Table({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty: string }) {
  if (!rows.length) return <p className="py-6 text-center text-sm text-slate-500">{empty}</p>;
  return (
    <div className="max-h-96 overflow-auto">
      <table className="w-full">
        <thead className="sticky top-0 bg-white dark:bg-ink-800"><tr>{head.map((h, i) => <th key={h} className={`th ${i > 1 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-slate-100 dark:border-ink-700">{r.map((c, j) => <td key={j} className={`td ${j > 1 ? 'text-right' : ''}`}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function PartyDetail({ kind, party }: { kind: Kind; party: Party }) {
  const cfg = PARTY[kind];
  const [tab, setTab] = useState<Tab>('details');
  const [data, setData] = useState<any>();
  const [error, setError] = useState('');

  useEffect(() => {
    if (tab === 'details') return;
    setData(undefined); setError('');
    api.get(`${cfg.api}/${party._id}/${tab === 'documents' ? 'documents' : tab}`).then((r) => setData(r.data)).catch((e) => setError(errorMessage(e)));
  }, [tab, party._id, cfg.api]);

  const row = (label: string, value?: ReactNode) => value ? <><dt className="text-slate-500">{label}</dt><dd>{value}</dd></> : null;

  return (
    <div>
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[
        { id: 'details', label: 'Details' }, { id: 'documents', label: cfg.docs },
        { id: 'payments', label: 'Payments' }, { id: 'ledger', label: 'Ledger' },
      ]} />
      {tab === 'details' && (
        <dl className="grid grid-cols-[10rem_1fr] gap-y-2 text-sm">
          {row('ID', party.code)}{row('Shop name', party.shopName)}{row('Client name', party.clientName)}
          {row('GST number', party.gstin)}{row('Address', party.address)}{row('Mobile', party.mobile)}
          {row('Phone', party.phone)}{row('Email', party.email)}
          {row('Credit limit', party.creditLimit ? formatINR(party.creditLimit) : 'No limit')}
          {row('Opening balance', formatINR(party.openingBalance))}
          {row('Outstanding', <span className="flex items-center gap-2">{formatINR(party.outstanding)} <CreditBadge status={party.creditStatus} /></span>)}
          {row('Remarks', party.remarks)}
        </dl>
      )}
      {tab !== 'details' && error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {tab !== 'details' && !error && !data && <p className="py-6 text-center text-sm text-slate-500">Loading…</p>}
      {tab === 'documents' && data && (
        <Table empty={`No ${cfg.docs.toLowerCase()} yet`} head={['Date', 'Number', 'Total', 'Paid', 'Balance', 'Status']}
          rows={data.map((d: any) => [fmtDate(d.date), d[cfg.docRef], formatINR(d.grandTotal), formatINR(d.paid), formatINR(d.balance), d.status === 'cancelled' ? 'Cancelled' : 'Active'])} />
      )}
      {tab === 'payments' && data && (
        <Table empty="No payments yet" head={['Date', 'Mode', 'Amount', 'Reference']}
          rows={data.map((p: any) => [fmtDate(p.date), p.mode.toUpperCase(), formatINR(p.amount), p.reference ?? ''])} />
      )}
      {tab === 'ledger' && data && (
        <>
          <p className="mb-2 text-sm text-slate-500">Opening balance {formatINR(data.openingBalance)}</p>
          <Table empty="No transactions yet" head={['Date', 'Entry', 'Added', 'Settled', 'Balance']}
            rows={data.entries.map((e: any) => [fmtDate(e.date), `${e.type}${e.ref ? ` ${e.ref}` : ''}${e.note ? ` (${e.note})` : ''}`, e.charge ? formatINR(e.charge) : '', e.settled ? formatINR(e.settled) : '', formatINR(e.balance)])} />
          <p className="mt-2 text-right text-sm font-medium">Closing balance {formatINR(data.closingBalance)}</p>
        </>
      )}
    </div>
  );
}
