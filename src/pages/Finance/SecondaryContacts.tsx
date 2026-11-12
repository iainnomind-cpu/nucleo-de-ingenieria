import { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/AuthContext';
import { ClientSecondaryContact } from '../../types/finance';

interface CrmClient {
    id: string;
    company_name: string;
    contact_name: string | null;
    phone: string | null;
    email: string | null;
}

const EMPTY_FORM = { client_id: '', full_name: '', position: '', area: '', phone: '', email: '', notes: '' };

const AREA_SUGGESTIONS = ['Cuentas por pagar', 'Compras', 'Facturación', 'Dirección', 'Administración', 'Mantenimiento', 'Operaciones'];

export default function SecondaryContacts() {
    const navigate = useNavigate();
    const { user } = useAuth();
    const [searchParams] = useSearchParams();
    const [contacts, setContacts] = useState<ClientSecondaryContact[]>([]);
    const [clients, setClients] = useState<CrmClient[]>([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [clientFilter, setClientFilter] = useState(searchParams.get('client') || '');
    const [showForm, setShowForm] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [form, setForm] = useState(EMPTY_FORM);

    const fetchData = useCallback(async () => {
        setLoading(true);
        const [cRes, cliRes] = await Promise.all([
            supabase.from('client_secondary_contacts')
                .select('*, client:clients(id, company_name, contact_name, phone, email)')
                .eq('is_active', true)
                .order('full_name'),
            supabase.from('clients').select('id, company_name, contact_name, phone, email').order('company_name'),
        ]);
        if (cRes.error) console.error('Error al cargar contactos secundarios:', cRes.error);
        setContacts((cRes.data as ClientSecondaryContact[]) || []);
        setClients((cliRes.data as CrmClient[]) || []);
        setLoading(false);
    }, []);

    useEffect(() => { fetchData(); }, [fetchData]);

    const openNew = () => {
        setEditingId(null);
        setForm({ ...EMPTY_FORM, client_id: clientFilter });
        setShowForm(true);
    };

    const handleEdit = (c: ClientSecondaryContact) => {
        setEditingId(c.id);
        setForm({
            client_id: c.client_id,
            full_name: c.full_name,
            position: c.position || '',
            area: c.area || '',
            phone: c.phone || '',
            email: c.email || '',
            notes: c.notes || '',
        });
        setShowForm(true);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        const payload = {
            client_id: form.client_id,
            full_name: form.full_name.trim(),
            position: form.position.trim() || null,
            area: form.area.trim() || null,
            phone: form.phone.trim() || null,
            email: form.email.trim() || null,
            notes: form.notes.trim() || null,
        };
        const { error } = editingId
            ? await supabase.from('client_secondary_contacts').update({ ...payload, updated_at: new Date().toISOString() }).eq('id', editingId)
            : await supabase.from('client_secondary_contacts').insert({ ...payload, ...(user?.id ? { created_by: user.id } : {}) });
        setSaving(false);
        if (error) {
            alert('Error al guardar el contacto: ' + error.message);
            return;
        }
        setShowForm(false);
        setEditingId(null);
        setForm(EMPTY_FORM);
        fetchData();
    };

    const handleDelete = async (c: ClientSecondaryContact) => {
        if (!window.confirm(`¿Eliminar el contacto ${c.full_name}?`)) return;
        await supabase.from('client_secondary_contacts').update({ is_active: false }).eq('id', c.id);
        fetchData();
    };

    // Agrupar contactos por empresa del CRM
    const groups = useMemo(() => {
        const q = search.trim().toLowerCase();
        const filtered = contacts.filter(c => {
            if (clientFilter && c.client_id !== clientFilter) return false;
            if (!q) return true;
            return [c.full_name, c.position, c.area, c.phone, c.email, c.client?.company_name, c.client?.contact_name]
                .some(v => v?.toLowerCase().includes(q));
        });
        const map = new Map<string, { client: CrmClient | undefined; contacts: ClientSecondaryContact[] }>();
        filtered.forEach(c => {
            if (!map.has(c.client_id)) map.set(c.client_id, { client: c.client || clients.find(x => x.id === c.client_id), contacts: [] });
            map.get(c.client_id)!.contacts.push(c);
        });
        // Mostrar la empresa filtrada aunque todavía no tenga contactos secundarios
        if (clientFilter && !map.has(clientFilter) && !q) {
            map.set(clientFilter, { client: clients.find(x => x.id === clientFilter), contacts: [] });
        }
        return [...map.entries()].sort((a, b) => (a[1].client?.company_name || '').localeCompare(b[1].client?.company_name || ''));
    }, [contacts, clients, search, clientFilter]);

    const selectedClient = clients.find(c => c.id === form.client_id);

    const inputClass = 'w-full rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm outline-none transition-all placeholder:text-slate-400 focus:border-primary focus:ring-2 focus:ring-primary/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white';
    const labelClass = 'block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5';

    return (
        <div className="flex flex-1 flex-col gap-6 p-8 overflow-y-auto h-full">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div className="flex items-center gap-4">
                    <button onClick={() => navigate('/finance')} className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800">
                        <span className="material-symbols-outlined text-[20px]">arrow_back</span>
                    </button>
                    <div>
                        <h2 className="text-2xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-slate-900 to-slate-600 dark:from-white dark:to-slate-400">Contactos Secundarios</h2>
                        <p className="mt-1 text-sm text-slate-500">Personas adicionales de cada cliente registrado en el CRM.</p>
                    </div>
                </div>
                <button onClick={openNew} className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-primary/90 transition-all">
                    <span className="material-symbols-outlined text-[18px]">person_add</span>Nuevo Contacto
                </button>
            </div>

            <div className="flex flex-col gap-3 md:flex-row">
                <div className="relative flex-1 max-w-md">
                    <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">search</span>
                    <input type="text" placeholder="Buscar por nombre, empresa, puesto, correo..." value={search} onChange={e => setSearch(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
                </div>
                <select value={clientFilter} onChange={e => setClientFilter(e.target.value)} className={inputClass + ' md:max-w-xs'}>
                    <option value="">Todas las empresas</option>
                    {clients.map(c => <option key={c.id} value={c.id}>{c.company_name}</option>)}
                </select>
            </div>

            {showForm && (
                <form onSubmit={handleSubmit} className="rounded-xl border border-primary/20 bg-primary/5 p-6 shadow-sm">
                    <div className="flex items-center justify-between mb-4">
                        <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                            <span className="material-symbols-outlined text-primary">{editingId ? 'edit' : 'person_add'}</span>
                            {editingId ? 'Editar Contacto' : 'Nuevo Contacto Secundario'}
                        </h3>
                        <button type="button" onClick={() => setShowForm(false)} className="text-slate-400 hover:text-slate-600"><span className="material-symbols-outlined">close</span></button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="md:col-span-2">
                            <label className={labelClass}>Empresa / Cliente (CRM) *</label>
                            <select required value={form.client_id} onChange={e => setForm({ ...form, client_id: e.target.value })} className={inputClass}>
                                <option value="">Seleccionar cliente...</option>
                                {clients.map(c => <option key={c.id} value={c.id}>{c.company_name}{c.contact_name ? ` — ${c.contact_name}` : ''}</option>)}
                            </select>
                            {selectedClient && (selectedClient.contact_name || selectedClient.phone || selectedClient.email) && (
                                <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                                    <span className="font-semibold uppercase tracking-wider text-slate-400">Contacto principal:</span>
                                    {selectedClient.contact_name && <span className="flex items-center gap-1"><span className="material-symbols-outlined text-[14px]">person</span>{selectedClient.contact_name}</span>}
                                    {selectedClient.phone && <span className="flex items-center gap-1"><span className="material-symbols-outlined text-[14px]">call</span>{selectedClient.phone}</span>}
                                    {selectedClient.email && <span className="flex items-center gap-1"><span className="material-symbols-outlined text-[14px]">mail</span>{selectedClient.email}</span>}
                                </p>
                            )}
                        </div>
                        <div><label className={labelClass}>Nombre completo *</label><input required value={form.full_name} onChange={e => setForm({ ...form, full_name: e.target.value })} className={inputClass} placeholder="Nombre de la persona" /></div>
                        <div><label className={labelClass}>Puesto</label><input value={form.position} onChange={e => setForm({ ...form, position: e.target.value })} className={inputClass} placeholder="Ej. Contador, Jefe de compras" /></div>
                        <div>
                            <label className={labelClass}>Área</label>
                            <input list="secondary-contact-areas" value={form.area} onChange={e => setForm({ ...form, area: e.target.value })} className={inputClass} placeholder="Ej. Cuentas por pagar" />
                            <datalist id="secondary-contact-areas">{AREA_SUGGESTIONS.map(a => <option key={a} value={a} />)}</datalist>
                        </div>
                        <div><label className={labelClass}>Teléfono</label><input type="tel" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} className={inputClass} placeholder="Ej. 3411234567" /></div>
                        <div className="md:col-span-2"><label className={labelClass}>Correo electrónico</label><input type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} className={inputClass} placeholder="correo@empresa.com" /></div>
                        <div className="md:col-span-2"><label className={labelClass}>Notas</label><textarea value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} rows={2} className={inputClass} placeholder="Horario de atención, a quién enviar facturas, etc." /></div>
                    </div>

                    <div className="mt-6 flex justify-end gap-3">
                        <button type="button" onClick={() => setShowForm(false)} className="rounded-lg border border-slate-200 px-5 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">Cancelar</button>
                        <button type="submit" disabled={saving} className="rounded-lg bg-primary px-6 py-2.5 text-sm font-semibold text-white shadow-md hover:bg-primary/90 disabled:opacity-50">{saving ? 'Guardando...' : editingId ? 'Guardar Cambios' : 'Crear Contacto'}</button>
                    </div>
                </form>
            )}

            {loading ? (
                <div className="flex h-32 items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" /></div>
            ) : groups.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 py-12 dark:border-slate-700">
                    <span className="material-symbols-outlined text-4xl text-slate-400">contacts</span>
                    <p className="mt-2 text-sm text-slate-500">No hay contactos secundarios registrados.</p>
                </div>
            ) : (
                <div className="space-y-4">
                    {groups.map(([clientId, group]) => (
                        <div key={clientId} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/50">
                            <div className="flex flex-col gap-2 border-b border-slate-100 pb-3 mb-3 md:flex-row md:items-start md:justify-between dark:border-slate-800">
                                <div>
                                    <button onClick={() => navigate(`/crm/${clientId}`)} className="flex items-center gap-1.5 font-bold text-slate-900 hover:text-primary dark:text-white">
                                        <span className="material-symbols-outlined text-[18px] text-primary">domain</span>
                                        {group.client?.company_name || 'Cliente sin nombre'}
                                    </button>
                                    {(group.client?.contact_name || group.client?.phone || group.client?.email) && (
                                        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                                            <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:bg-sky-900/30 dark:text-sky-400">Principal (CRM)</span>
                                            {group.client?.contact_name && <span>{group.client.contact_name}</span>}
                                            {group.client?.phone && <a href={`tel:${group.client.phone}`} className="hover:text-primary">{group.client.phone}</a>}
                                            {group.client?.email && <a href={`mailto:${group.client.email}`} className="hover:text-primary">{group.client.email}</a>}
                                        </p>
                                    )}
                                </div>
                                <button onClick={() => { setEditingId(null); setForm({ ...EMPTY_FORM, client_id: clientId }); setShowForm(true); }} className="flex items-center gap-1 self-start rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">
                                    <span className="material-symbols-outlined text-[16px]">add</span>Agregar contacto
                                </button>
                            </div>

                            {group.contacts.length === 0 ? (
                                <p className="text-xs text-slate-400">Esta empresa aún no tiene contactos secundarios.</p>
                            ) : (
                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                                    {group.contacts.map(c => (
                                        <div key={c.id} className="group rounded-lg border border-slate-200 p-4 dark:border-slate-700">
                                            <div className="flex items-start justify-between gap-2">
                                                <div className="min-w-0">
                                                    <p className="font-semibold text-sm text-slate-900 dark:text-white truncate">{c.full_name}</p>
                                                    {(c.position || c.area) && <p className="text-xs text-slate-500 truncate">{[c.position, c.area].filter(Boolean).join(' · ')}</p>}
                                                </div>
                                                <div className="flex items-center gap-1 shrink-0">
                                                    <button onClick={() => handleEdit(c)} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-primary dark:hover:bg-slate-800"><span className="material-symbols-outlined text-[18px]">edit</span></button>
                                                    <button onClick={() => handleDelete(c)} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-900/20"><span className="material-symbols-outlined text-[18px]">delete</span></button>
                                                </div>
                                            </div>
                                            {c.phone && (
                                                <p className="mt-2 flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400">
                                                    <span className="material-symbols-outlined text-[16px]">call</span>
                                                    <a href={`tel:${c.phone}`} className="hover:text-primary">{c.phone}</a>
                                                    <a href={`https://wa.me/${c.phone.replace(/\D/g, '')}`} target="_blank" rel="noreferrer" className="text-xs font-semibold text-green-600 hover:underline">WhatsApp</a>
                                                </p>
                                            )}
                                            {c.email && <p className="mt-1 flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400"><span className="material-symbols-outlined text-[16px]">mail</span><a href={`mailto:${c.email}`} className="hover:text-primary truncate">{c.email}</a></p>}
                                            {c.notes && <p className="mt-2 whitespace-pre-line rounded border border-slate-100 bg-slate-50 p-2 text-xs italic text-slate-500 dark:border-slate-700/50 dark:bg-slate-800/50">{c.notes}</p>}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
