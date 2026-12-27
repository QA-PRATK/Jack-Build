import { useEffect, useMemo, useState } from 'react';
import { istDay } from '../../../shared/dates';
import { PAYMENT_MODES } from '../../../shared/validation';
import { api, errorMessage } from '../../api/client';
import { Field } from '../../components/Field';
import { Modal } from '../../components/Modal';
import { Picker } from '../../components/Picker';
import { fmtDate, formatINR, toPaise, toRupees } from '../../lib/format';
import { useToast } from '../../store/toast';
import { MODE_LABEL } from '../purchases/shared';

export type Side = 'customer' | 'supplier';
interface Party { _id: string; shopName: string; code: string; outstanding?: number }
interface OpenDoc { _id: string; docNo: string; date: string; grandTotal: number; balance: number }

export const SIDE = {
  customer: { api: '/payments/customers', party: '/buyers', title: 'Receive payment', who: 'customer', doc: 'invoice', verb: 'Received from', owed: 'owes you' },
  supplier: { api: '/payments/suppliers', party: '/sellers', title: 'Pay supplier', who: 'supplier', doc: 'purchase', verb: 'Paid to', owed: 'you owe' },
} as const;

export function RecordPaymentModal({ side, preset, onClose, onDone }: { side: Side; preset?: { party: Party; docId?: string }; onClose: () => void; onDone: () => void }) {
  const cfg = SIDE[side];
  const push = useToast((s) => s.push);
  const [party, setParty] = useState<Party | undefined>(preset?.party);
  const [docs, setDocs] = useState<OpenDoc[]>([]);
  const [outstanding, setOutstanding] = useState<number>();
  const [docId, setDocId] = useState(preset?.docId ?? '');
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<string>('cash');
  const [date, setDate] = useState(istDay());
  const [reference, setReference] = useState('');
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!party) { setDocs([]); setOutstanding(undefined); return; }
    api.get(`${cfg.api}/open/${party._id}`).then((r) => { setDocs(r.data.documents); setOutstanding(r.data.party.outstanding); }).catch((e) => setError(errorMessage(e)));
  }, [party, cfg.api]);

  const amt = amount && amount !== '.' ? toPaise(amount) : 0;
  const chosen = docs.find((d) => d._id === docId);
  const totalOpen = docs.reduce((a, d) => a + d.balance, 0);

  // Shows what the payment will settle before it is saved (the server applies the same rule)
  const plan = useMemo(() => {
    let left = amt;
    const lines: { docNo: string; take: number; full: boolean }[] = [];
    for (const d of chosen ? [chosen] : docs) {
      if (left <= 0) break;
      const take = Math.min(left, d.balance);
      lines.push({ docNo: d.docNo, take, full: take === d.balance });
      left -= take;
    }
    return { lines, advance: chosen ? 0 : left };
  }, [amt, chosen, docs]);

  const tooMuch = !!chosen && amt > chosen.balance;

  const save = async () => {
    setError(''); setSaving(true);
    try {
      const { data } = await api.post(cfg.api, { partyId: party!._id, date, amount: amt, mode, docId: docId || undefined, reference, remarks });
      push(`Payment ${data.receiptNo} recorded`);
      onDone();
    } catch (e) { setError(errorMessage(e)); } finally { setSaving(false); }
  };

  return (
    <Modal size="lg" title={cfg.title} onClose={onClose}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label={side === 'customer' ? 'Customer' : 'Supplier'}>
            <Picker<Party> initial={preset?.party.shopName ?? ''} disabled={!!preset} placeholder={`Search ${cfg.who}`} autoFocus={!preset} ariaLabel={cfg.who}
              fetcher={(q) => api.get(cfg.party, { params: { q: q || undefined, status: 'all', limit: 8 } }).then((r) => r.data.items)} label={(p) => p.shopName}
              renderItem={(p) => <div><div className="font-medium">{p.shopName}</div><div className="text-xs text-slate-500">ID {p.code}</div></div>}
              onPick={(p) => { setParty(p); setDocId(''); }} onClear={() => { setParty(undefined); setDocId(''); }} />
          </Field>
          {party && outstanding !== undefined && (
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
              {outstanding >= 0 ? <>This {cfg.who} {cfg.owed} <strong>{formatINR(outstanding)}</strong></> : <>You hold an advance of <strong>{formatINR(-outstanding)}</strong> for this {cfg.who}</>}
            </p>
          )}
        </div>

        {party && (
          <div className="sm:col-span-2">
            <Field label={`Apply to`} hint={docs.length === 0 ? `No unpaid ${cfg.doc}s. The amount will be kept as an advance.` : undefined}>
              <select className="input" value={docId} onChange={(e) => setDocId(e.target.value)}>
                <option value="">Oldest unpaid {cfg.doc}s first (automatic)</option>
                {docs.map((d) => <option key={d._id} value={d._id}>{d.docNo} · {fmtDate(d.date)} · due {formatINR(d.balance)}</option>)}
              </select>
            </Field>
            {docs.length > 0 && <button className="btn-ghost btn-sm mt-1" onClick={() => setAmount(toRupees(chosen ? chosen.balance : totalOpen))}>Fill full {chosen ? `${cfg.doc} balance` : 'amount due'}</button>}
          </div>
        )}

        <Field label="Amount (₹)"><input className="input" inputMode="decimal" value={amount} onChange={(e) => /^\d*(\.\d{0,2})?$/.test(e.target.value) && setAmount(e.target.value)} /></Field>
        <Field label="Paid by"><select className="input" value={mode} onChange={(e) => setMode(e.target.value)}>{PAYMENT_MODES.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}</select></Field>
        <Field label="Date"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Reference (cheque / UTR no.)"><input className="input" value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
        <div className="sm:col-span-2"><Field label="Remarks"><input className="input" value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Field></div>

        {amt > 0 && party && (
          <div className="rounded-md bg-slate-50 px-3 py-2 text-sm dark:bg-ink-700 sm:col-span-2">
            {plan.lines.map((l) => <div key={l.docNo}>{l.full ? 'Settles' : 'Part-pays'} <strong>{l.docNo}</strong>: {formatINR(l.take)}</div>)}
            {plan.advance > 0 && <div className="text-amber-700 dark:text-amber-300">{formatINR(plan.advance)} is more than what is due and will be kept as an advance.</div>}
            {tooMuch && <div className="text-red-600">This is more than the balance of that {cfg.doc}.</div>}
          </div>
        )}
        {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{error}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={save} disabled={saving || !party || amt <= 0 || tooMuch}>{saving ? 'Saving…' : 'Record payment'}</button>
        </div>
      </div>
    </Modal>
  );
}
