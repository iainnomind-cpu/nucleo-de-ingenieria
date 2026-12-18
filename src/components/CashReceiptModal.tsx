import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/AuthContext';
import { formatCurrency, numberToWords } from '../types/quotes';
import {
    CashReceiptData,
    buildCashReceiptPdf,
    cashReceiptFilename,
    defaultReceiptFolio,
} from '../lib/cashReceiptPdf';

interface Props {
    open: boolean;
    onClose: () => void;
    initial?: Partial<Pick<CashReceiptData, 'payerName' | 'amount' | 'concept' | 'folio'>>;
}

const todayIso = () => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
};

const inputClass = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white';
const labelClass = 'mb-1 block text-xs font-semibold text-slate-500 dark:text-slate-400';

export default function CashReceiptModal({ open, onClose, initial }: Props) {
    const { user } = useAuth();
    const [clientNames, setClientNames] = useState<string[]>([]);
    const [busy, setBusy] = useState(false);
    const [form, setForm] = useState({
        folio: '', date: todayIso(), place: 'Cd. Guzmán, Jalisco', payerName: '',
        amount: '', concept: '', receivedBy: '', notes: '',
    });

    useEffect(() => {
        if (!open) return;
        setForm({
            folio: initial?.folio || defaultReceiptFolio(),
            date: todayIso(),
            place: 'Cd. Guzmán, Jalisco',
            payerName: initial?.payerName || '',
            amount: initial?.amount ? String(Math.round(initial.amount * 100) / 100) : '',
            concept: initial?.concept || '',
            receivedBy: user?.full_name || '',
            notes: '',
        });
        supabase.from('clients').select('company_name, contact_name').order('company_name').then(({ data }) => {
            const names = new Set<string>();
            (data || []).forEach((c: { company_name: string | null; contact_name: string | null }) => {
                if (c.company_name) names.add(c.company_name);
                if (c.contact_name) names.add(c.contact_name);
            });
            setClientNames([...names]);
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    if (!open) return null;

    const amount = parseFloat(form.amount) || 0;
    const valid = form.payerName.trim() && amount > 0 && form.concept.trim();
    const canShare = typeof navigator !== 'undefined' && typeof navigator.canShare === 'function';

    const toData = (): CashReceiptData => ({ ...form, amount });

    const handleDownload = async () => {
        if (!valid) return;
        setBusy(true);
        try {
            const data = toData();
            const doc = await buildCashReceiptPdf(data);
            doc.save(cashReceiptFilename(data));
        } catch (e) {
            console.error(e);
            alert('No se pudo generar el recibo.');
        } finally {
            setBusy(false);
        }
    };

    const handleShare = async () => {
        if (!valid) return;
        setBusy(true);
        try {
            const data = toData();
            const doc = await buildCashReceiptPdf(data);
            const name = cashReceiptFilename(data);
            const file = new File([doc.output('blob')], name, { type: 'application/pdf' });
            if (navigator.canShare && navigator.canShare({ files: [file] })) {
                await navigator.share({ files: [file], title: `Recibo ${data.folio}` });
            } else {
                doc.save(name);
            }
        } catch (e) {
            if ((e as Error)?.name !== 'AbortError') {
                console.error(e);
                alert('No se pudo compartir el recibo.');
            }
        } finally {
            setBusy(false);
        }
    };

    const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        setForm(f => ({ ...f, [k]: e.target.value }));

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
            <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900" onClick={e => e.stopPropagation()}>
                <div className="mb-4 flex items-start justify-between">
                    <div>
                        <h3 className="flex items-center gap-2 text-lg font-bold text-slate-900 dark:text-white">
                            <span className="material-symbols-outlined text-emerald-500">receipt_long</span>
                            Recibo de dinero en efectivo
                        </h3>
                        <p className="text-xs text-slate-500">Comprobante en PDF para pagos en efectivo (sin IVA).</p>
                    </div>
                    <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800">
                        <span className="material-symbols-outlined">close</span>
                    </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                    <div className="col-span-2">
                        <label className={labelClass}>Recibí de *</label>
                        <input list="cash-receipt-clients" value={form.payerName} onChange={set('payerName')} placeholder="Nombre del cliente o empresa" className={inputClass} />
                        <datalist id="cash-receipt-clients">
                            {clientNames.map(n => <option key={n} value={n} />)}
                        </datalist>
                    </div>
                    <div>
                        <label className={labelClass}>Cantidad (MXN) *</label>
                        <input type="number" min="0" step="0.01" inputMode="decimal" value={form.amount} onChange={set('amount')} placeholder="0.00" className={inputClass} />
                    </div>
                    <div>
                        <label className={labelClass}>Fecha</label>
                        <input type="date" value={form.date} onChange={set('date')} className={inputClass} />
                    </div>
                    {amount > 0 && (
                        <p className="col-span-2 -mt-1 text-[11px] italic text-slate-500">{formatCurrency(amount)} — {numberToWords(amount)}</p>
                    )}
                    <div className="col-span-2">
                        <label className={labelClass}>Por concepto de *</label>
                        <textarea rows={2} value={form.concept} onChange={set('concept')} placeholder="Ej. Anticipo por reparación de bomba sumergible" className={inputClass} />
                    </div>
                    <div>
                        <label className={labelClass}>Recibió (firma Núcleo)</label>
                        <input value={form.receivedBy} onChange={set('receivedBy')} className={inputClass} />
                    </div>
                    <div>
                        <label className={labelClass}>Folio</label>
                        <input value={form.folio} onChange={set('folio')} className={inputClass} />
                    </div>
                    <div className="col-span-2">
                        <label className={labelClass}>Lugar</label>
                        <input value={form.place} onChange={set('place')} className={inputClass} />
                    </div>
                    <div className="col-span-2">
                        <label className={labelClass}>Observaciones (opcional)</label>
                        <input value={form.notes} onChange={set('notes')} className={inputClass} />
                    </div>
                </div>

                <div className="mt-6 flex flex-wrap justify-end gap-2">
                    <button onClick={onClose} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300">
                        Cancelar
                    </button>
                    {canShare && (
                        <button onClick={handleShare} disabled={!valid || busy}
                            className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700 disabled:opacity-50 dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-300">
                            <span className="material-symbols-outlined text-[18px]">share</span>
                            Compartir
                        </button>
                    )}
                    <button onClick={handleDownload} disabled={!valid || busy}
                        className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50">
                        <span className="material-symbols-outlined text-[18px]">picture_as_pdf</span>
                        {busy ? 'Generando…' : 'Descargar PDF'}
                    </button>
                </div>
            </div>
        </div>
    );
}
