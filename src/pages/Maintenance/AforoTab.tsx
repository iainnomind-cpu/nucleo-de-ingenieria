import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/AuthContext';
import {
    AforoStabilityPoint, buildAforoCurveSvg, buildSpecificCapacitySvg, suggestStabilityPoints, openAforoReport,
    getClientPortalAforoLink, parseAforoNumber, formatAforoNumber,
} from '../../lib/aforoReport';

type AforoDuration = 24 | 48 | 72;
const DURATIONS: AforoDuration[] = [24, 48, 72];

interface AforoRecord {
    id: string;
    folio?: string;
    client_id?: string;
    location?: string;
    duration_hours: AforoDuration;
    pump_brand?: string;
    pump_model?: string;
    pump_diameter?: string;
    impeller_model?: string;
    suction_pipe?: string;
    total_column_length?: string;
    motor_info?: string;
    flow_method?: string;
    well_total_depth?: string;
    well_pipe_diameter?: string;
    well_pipe_use_length?: string;
    well_ademe_length?: string;
    well_annular_length?: string;
    well_gravel_filter_length?: string;
    well_cement_diameter?: string;
    hydrostatic_level?: string;
    drilled_by?: string;
    start_datetime?: string;
    aforo_formula?: string;
    observations?: string;
    recommendations?: string;
    recommended_flow_lps?: number | string | null;
    stability_points?: AforoStabilityPoint[] | null;
    client?: { id: string; company_name: string; phone?: string | null };
    measurements?: AforoMeasurement[];
    created_at?: string;
}

// Puntos de estabilidad en edición (texto para permitir decimales a medio escribir)
interface PointDraft {
    level_m: string;
    flow_lps: string;
    speed: string;
}

interface AforoMeasurement {
    id?: string;
    aforo_id?: string;
    row_index: number;
    day_label?: string;
    hour_label?: string;
    dynamic_level?: string;
    pump_rpm?: string;
    amp_reading?: string;
    flow_lps?: string;
    nozzle?: string;
    ph?: string;
    conductivity?: string;
    hardness?: string;
    observations?: string;
    // Solo en pantalla (no se guardan): fecha/hora puesta por el sistema y lecturas intermedias
    _auto?: boolean;
    _intermediate?: boolean;
}

const READING_FIELDS = ['dynamic_level', 'pump_rpm', 'amp_reading', 'flow_lps', 'ph', 'conductivity', 'hardness', 'nozzle', 'observations'] as const;
const QUALITY_FIELDS = ['ph', 'conductivity', 'hardness'] as const;

const pad2 = (n: number) => String(n).padStart(2, '0');
const formatDayLabel = (d: Date) => `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
const formatHourLabel = (d: Date) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

/** Interpreta "dd/mm/aaaa" + la hora de una fila ("14:00", "2 p.m.", "12 a.m.", "13 p.m."); null si no se puede */
function parseRowDate(day?: string, hour?: string): Date | null {
    const dm = (day || '').trim().match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
    const hm = (hour || '').trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(?:([ap])\.?\s*m\.?|h(?:rs?)?\.?)?$/i);
    if (!dm || !hm) return null;
    const meridiem = hm[3]?.toLowerCase();
    let hours = Number(hm[1]);
    if (meridiem === 'p' && hours < 12) hours += 12;
    if (meridiem === 'a' && hours === 12) hours = 0;
    const minutes = Number(hm[2] || 0);
    if (hours > 23 || minutes > 59) return null;
    const year = dm[3].length === 2 ? 2000 + Number(dm[3]) : Number(dm[3]);
    const date = new Date(year, Number(dm[2]) - 1, Number(dm[1]), hours, minutes);
    return Number.isNaN(date.getTime()) ? null : date;
}

const rowHasReading = (m: AforoMeasurement) => READING_FIELDS.some(f => (m[f] || '').toString().trim() !== '');

/**
 * Llena fecha y hora de las lecturas a partir del inicio del aforo (una lectura por hora).
 * Solo toca filas vacías o que el sistema llenó; lo escrito a mano y las lecturas intermedias se respetan.
 */
function applyAutoTimes(rows: AforoMeasurement[], startLocal?: string): AforoMeasurement[] {
    const start = startLocal ? new Date(startLocal) : null;
    if (!start || Number.isNaN(start.getTime())) return rows;
    let hourIdx = 0;
    return rows.map(row => {
        if (row._intermediate) return row;
        const t = new Date(start.getTime() + hourIdx * 3600_000);
        hourIdx++;
        if (row._auto || (!row.day_label && !row.hour_label)) {
            return { ...row, day_label: formatDayLabel(t), hour_label: formatHourLabel(t), _auto: true };
        }
        return row;
    });
}

const EMPTY_FORM: Omit<AforoRecord, 'id'> = {
    folio: '',
    client_id: '',
    location: '',
    duration_hours: 24,
    pump_brand: '',
    pump_model: '',
    pump_diameter: '',
    impeller_model: '',
    suction_pipe: '',
    total_column_length: '',
    motor_info: '',
    flow_method: '',
    well_total_depth: '',
    well_pipe_diameter: '',
    well_pipe_use_length: '',
    well_ademe_length: '',
    well_annular_length: '',
    well_gravel_filter_length: '',
    well_cement_diameter: '',
    hydrostatic_level: '',
    drilled_by: '',
    start_datetime: '',
    aforo_formula: '',
    observations: '',
    recommendations: '',
    recommended_flow_lps: '',
};

// El campo datetime-local usa "YYYY-MM-DDTHH:mm" en hora local; la BD guarda timestamp con zona horaria
function isoToLocalInput(value?: string | null): string {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function localInputToIso(value?: string | null): string | null {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toPointDrafts(points: AforoStabilityPoint[] | null | undefined): PointDraft[] {
    return (points || []).map(p => ({
        level_m: p.level_m != null ? String(p.level_m) : '',
        flow_lps: p.flow_lps != null ? String(p.flow_lps) : '',
        speed: p.speed || '',
    }));
}

function toStabilityPoints(drafts: PointDraft[]): AforoStabilityPoint[] {
    return drafts
        .map(d => ({ level_m: parseAforoNumber(d.level_m), flow_lps: parseAforoNumber(d.flow_lps), speed: d.speed.trim() || null }))
        .filter(p => p.level_m !== null && p.flow_lps !== null)
        .sort((a, b) => (a.level_m as number) - (b.level_m as number));
}

function emptyRow(i: number): AforoMeasurement {
    return {
        row_index: i,
        day_label: '', hour_label: '', dynamic_level: '',
        pump_rpm: '', amp_reading: '', flow_lps: '', ph: '', conductivity: '', hardness: '', nozzle: '', observations: '',
    };
}

function makeEmptyMeasurements(count: number): AforoMeasurement[] {
    return Array.from({ length: count }, (_, i) => emptyRow(i));
}

function nowLocalInput(): string {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export default function AforoTab() {
    const { user } = useAuth();
    const [records, setRecords] = useState<AforoRecord[]>([]);
    const [clients, setClients] = useState<{ id: string; company_name: string; phone?: string | null }[]>([]);
    const [loading, setLoading] = useState(true);
    const [showForm, setShowForm] = useState(false);
    const [saving, setSaving] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [form, setForm] = useState<Omit<AforoRecord, 'id'>>(EMPTY_FORM);
    const [measurements, setMeasurements] = useState<AforoMeasurement[]>(makeEmptyMeasurements(24));
    const [points, setPoints] = useState<PointDraft[]>([]);

    const fetchData = useCallback(async () => {
        setLoading(true);
        const [recRes, cliRes] = await Promise.all([
            supabase.from('aforo_records').select('*, client:clients(id, company_name, phone), measurements:aforo_measurements(*)').order('created_at', { ascending: false }),
            supabase.from('clients').select('id, company_name, phone').order('company_name'),
        ]);
        setRecords((recRes.data as AforoRecord[]) || []);
        setClients(cliRes.data || []);
        setLoading(false);
    }, []);

    useEffect(() => { fetchData(); }, [fetchData]);

    const handleDurationChange = (hours: AforoDuration) => {
        setForm(f => ({ ...f, duration_hours: hours }));
        setMeasurements(prev => {
            const hourly = prev.filter(m => !m._intermediate).length;
            let next = [...prev];
            if (hourly < hours) {
                next = [...next, ...Array.from({ length: hours - hourly }, (_, i) => emptyRow(prev.length + i))];
            } else if (hourly > hours) {
                // Quita filas horarias vacías del final, nunca lecturas capturadas
                let toRemove = hourly - hours;
                for (let i = next.length - 1; i >= 0 && toRemove > 0; i--) {
                    if (!next[i]._intermediate && !rowHasReading(next[i])) { next.splice(i, 1); toRemove--; }
                }
            }
            return applyAutoTimes(next, form.start_datetime);
        });
    };

    const handleStartChange = (value: string) => {
        setForm(f => ({ ...f, start_datetime: value }));
        setMeasurements(prev => applyAutoTimes(prev, value));
    };

    const updateMeasurement = (index: number, field: keyof AforoMeasurement, value: string) => {
        setMeasurements(prev => {
            const next = [...prev];
            const row = { ...next[index], [field]: value };
            if (field === 'day_label' || field === 'hour_label') {
                row._auto = false; // corrección manual: el sistema ya no la sobrescribe
            } else if (value.trim() && !row.day_label && !row.hour_label) {
                // Lectura sin fecha/hora: se registra el momento de captura
                const now = new Date();
                row.day_label = formatDayLabel(now);
                row.hour_label = formatHourLabel(now);
                row._auto = false;
            }
            next[index] = row;
            return next;
        });
    };

    /** Inserta una lectura intermedia después de la fila indicada, a la mitad del intervalo */
    const insertIntermediate = (index: number) => {
        setMeasurements(prev => {
            const cur = prev[index];
            const nextRow = prev[index + 1];
            const t1 = parseRowDate(cur?.day_label, cur?.hour_label);
            const t2 = parseRowDate(nextRow?.day_label, nextRow?.hour_label);
            let t: Date;
            if (t1 && t2 && t2 > t1) t = new Date(t1.getTime() + (t2.getTime() - t1.getTime()) / 2);
            else if (t1) t = new Date(t1.getTime() + 30 * 60_000);
            else t = new Date();
            const row: AforoMeasurement = { ...emptyRow(0), day_label: formatDayLabel(t), hour_label: formatHourLabel(t), _intermediate: true };
            const next = [...prev];
            next.splice(index + 1, 0, row);
            return next;
        });
    };

    /** Agrega una lectura al final con la fecha y hora actuales */
    const addReadingNow = () => {
        const now = new Date();
        setMeasurements(prev => [...prev, { ...emptyRow(0), day_label: formatDayLabel(now), hour_label: formatHourLabel(now), _intermediate: true }]);
    };

    const removeRow = (index: number) => {
        const row = measurements[index];
        if (rowHasReading(row) && !window.confirm('¿Quitar esta lectura?')) return;
        setMeasurements(prev => applyAutoTimes(prev.filter((_, i) => i !== index), form.start_datetime));
    };

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        try {
            let recordId = editingId;
            const { created_by: _cb, client: _cl, measurements: _ms, ...cleanForm } = form as any;
            const payload = {
                ...cleanForm,
                client_id: form.client_id || null,
                start_datetime: localInputToIso(form.start_datetime),
                stability_points: toStabilityPoints(points),
                recommended_flow_lps: parseAforoNumber(form.recommended_flow_lps),
                recommendations: form.recommendations || null,
            };

            if (editingId) {
                const { error } = await supabase.from('aforo_records').update(payload).eq('id', editingId);
                if (error) throw error;
                await supabase.from('aforo_measurements').delete().eq('aforo_id', editingId);
            } else {
                const { data, error } = await supabase.from('aforo_records').insert([payload]).select().single();
                if (error) throw error;
                recordId = data.id;
            }

            const now = new Date().toISOString();
            // Se guardan las filas con alguna lectura (o con fecha/hora escrita a mano)
            const measToInsert = measurements
                .filter(m => rowHasReading(m) || (!m._auto && (m.day_label || m.hour_label)))
                .map((m, idx) => {
                    const { id: _id, _auto, _intermediate, ...rest } = m;
                    return { ...rest, row_index: idx, aforo_id: recordId, created_at: now };
                });
            if (measToInsert.length > 0) {
                const { error: measErr } = await supabase.from('aforo_measurements').insert(measToInsert);
                if (measErr) {
                    // Si la base aún no tiene las columnas de calidad del agua, guarda el resto y avisa
                    const missingQuality = /ph|conductivity|hardness/i.test(measErr.message || '');
                    if (!missingQuality) throw measErr;
                    const fallback = measToInsert.map(m => {
                        const { ph: _ph, conductivity: _c, hardness: _h, ...rest } = m;
                        return rest;
                    });
                    const { error: retryErr } = await supabase.from('aforo_measurements').insert(fallback);
                    if (retryErr) throw retryErr;
                    alert('El aforo se guardó, pero pH, conductividad y dureza no: falta aplicar la actualización de la base de datos (migración 20261218 de aforos).');
                }
            }

            setShowForm(false);
            setEditingId(null);
            setForm(EMPTY_FORM);
            setMeasurements(makeEmptyMeasurements(24));
            setPoints([]);
            fetchData();
        } catch (err: any) {
            alert('Error al guardar aforo: ' + err.message);
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async (id: string) => {
        if (!window.confirm('¿Eliminar este registro de aforo?')) return;
        await supabase.from('aforo_measurements').delete().eq('aforo_id', id);
        await supabase.from('aforo_records').delete().eq('id', id);
        fetchData();
    };

    const handleEditClick = (rec: AforoRecord, goToCurve = false) => {
        setEditingId(rec.id);
        setForm({
            ...EMPTY_FORM,
            ...rec,
            client_id: rec.client_id || '',
            start_datetime: isoToLocalInput(rec.start_datetime),
            recommendations: rec.recommendations || '',
            recommended_flow_lps: rec.recommended_flow_lps != null ? String(rec.recommended_flow_lps) : '',
        });
        setPoints(toPointDrafts(rec.stability_points));
        const saved = [...(rec.measurements || [])]
            .sort((a, b) => a.row_index - b.row_index)
            .map(m => ({ ...emptyRow(m.row_index), ...m }));
        const hours = rec.duration_hours || 24;
        const base = saved.length < hours
            ? [...saved, ...Array.from({ length: hours - saved.length }, (_, i) => emptyRow(saved.length + i))]
            : saved;
        setMeasurements(applyAutoTimes(base, isoToLocalInput(rec.start_datetime)));
        setShowForm(true);
        if (goToCurve) {
            setTimeout(() => document.getElementById('aforo-curve-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
        }
    };

    const getClientName = (rec: AforoRecord) =>
        rec.client?.company_name || clients.find(c => c.id === rec.client_id)?.company_name || '';

    const handlePrint = (rec: AforoRecord) => {
        openAforoReport(rec, getClientName(rec));
    };

    const handleCopyLink = async (rec: AforoRecord) => {
        if (!rec.client_id) { alert('Asigna un cliente al aforo para generar su liga.'); return; }
        const link = getClientPortalAforoLink(rec.client_id);
        try {
            await navigator.clipboard.writeText(link);
            alert(`Liga del portal del cliente copiada:\n${link}`);
        } catch {
            window.prompt('Copia la liga del portal del cliente:', link);
        }
    };

    const getWhatsAppLink = (rec: AforoRecord) => {
        const phone = rec.client?.phone || clients.find(c => c.id === rec.client_id)?.phone;
        if (!rec.client_id || !phone) return null;
        const msg = `Hola ${getClientName(rec)}, le compartimos el reporte de aforo${rec.location ? ` del pozo ${rec.location}` : ''}${rec.folio ? ` (${rec.folio})` : ''}. Puede consultarlo y descargarlo en su portal de cliente: ${getClientPortalAforoLink(rec.client_id)}`;
        return `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(msg)}`;
    };

    const handleSuggestPoints = () => {
        const suggested = suggestStabilityPoints(measurements);
        if (suggested.length === 0) {
            alert('No se encontraron lecturas estables (mismo nivel dinámico y caudal en al menos dos lecturas seguidas). Agrega los puntos manualmente.');
            return;
        }
        if (points.some(p => p.level_m || p.flow_lps) && !window.confirm('¿Reemplazar los puntos capturados por los sugeridos desde las lecturas?')) return;
        setPoints(toPointDrafts(suggested));
    };

    const updatePoint = (index: number, key: keyof PointDraft, value: string) => {
        setPoints(prev => prev.map((p, i) => i === index ? { ...p, [key]: value } : p));
    };

    const curvePreview = buildAforoCurveSvg(toStabilityPoints(points), { recommendedFlow: parseAforoNumber(form.recommended_flow_lps), staticLevel: form.hydrostatic_level });
    const specificPreview = buildSpecificCapacitySvg(toStabilityPoints(points), form.hydrostatic_level);
    const staticLevelNum = parseAforoNumber(form.hydrostatic_level);

    const inputClass = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary dark:border-slate-700 dark:bg-slate-900 dark:text-white";
    const labelClass = "mb-1 block text-xs font-semibold text-slate-500 uppercase tracking-wider";
    const tdInput = "w-full border-0 bg-transparent text-center text-xs py-1 px-1 focus:outline-none focus:ring-1 focus:ring-primary/40 rounded dark:text-white";

    return (
        <div className="space-y-6">
            <div className="flex items-center justify-between">
                <div>
                    <h2 className="text-xl font-bold text-slate-900 dark:text-white">Formato de Aforo</h2>
                    <p className="text-sm text-slate-500">Registro de aforos de pozos — 24, 48 y 72 horas.</p>
                </div>
                <button onClick={() => { 
                    const start = nowLocalInput();
                    setForm({ ...EMPTY_FORM, folio: `No. ${(records.length + 1).toString().padStart(4, '0')}`, start_datetime: start });
                    setMeasurements(applyAutoTimes(makeEmptyMeasurements(24), start));
                    setPoints([]);
                    setEditingId(null);
                    setShowForm(true); 
                }}
                    className="flex items-center gap-2 rounded-lg bg-cyan-600 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-700">
                    <span className="material-symbols-outlined text-[20px]">add</span>
                    Nuevo Aforo
                </button>
            </div>

            {loading ? (
                <div className="py-12 text-center text-slate-500">Cargando aforos...</div>
            ) : records.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-12 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <span className="material-symbols-outlined mb-3 text-4xl text-slate-300">water_pump</span>
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white">Sin Aforos</h3>
                    <p className="mt-1 text-sm text-slate-500">No hay registros de aforo aún.</p>
                </div>
            ) : (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    {records.map(rec => {
                        const waLink = getWhatsAppLink(rec);
                        const recommendedFlow = parseAforoNumber(rec.recommended_flow_lps);
                        return (
                        <div key={rec.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                            <div className="flex items-start justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
                                <div>
                                    <h3 className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
                                        <span className="text-cyan-600">{rec.folio || 'Sin folio'}</span>
                                        <span>- {rec.client?.company_name || 'Sin Cliente'}</span>
                                    </h3>
                                    <p className="text-sm text-slate-500">{rec.location}</p>
                                </div>
                                <div className="flex items-center gap-1">
                                    <span className={`rounded-full px-3 py-1 text-xs font-bold ${rec.duration_hours === 72 ? 'bg-rose-100 text-rose-700' : rec.duration_hours === 48 ? 'bg-violet-100 text-violet-700' : 'bg-cyan-100 text-cyan-700'}`}>
                                        {rec.duration_hours}h
                                    </span>
                                    <button onClick={() => handleEditClick(rec, true)} className="flex items-center gap-1 rounded-lg bg-cyan-50 px-2 py-1 text-xs font-semibold text-cyan-700 hover:bg-cyan-100 dark:bg-cyan-900/20 dark:text-cyan-400" title="Capturar puntos de la curva de aforo">
                                        <span className="material-symbols-outlined text-[16px]">show_chart</span>Curva
                                    </button>
                                    <button onClick={() => handlePrint(rec)} className="rounded-lg p-1.5 text-slate-400 hover:bg-amber-50 hover:text-amber-600" title="Reporte de aforo (PDF)">
                                        <span className="material-symbols-outlined text-[18px]">picture_as_pdf</span>
                                    </button>
                                    <button onClick={() => handleCopyLink(rec)} className="rounded-lg p-1.5 text-slate-400 hover:bg-sky-50 hover:text-sky-600" title="Copiar liga del portal del cliente">
                                        <span className="material-symbols-outlined text-[18px]">link</span>
                                    </button>
                                    {waLink && (
                                        <a href={waLink} target="_blank" rel="noreferrer" className="rounded-lg p-1.5 text-slate-400 hover:bg-green-50 hover:text-green-600" title="Enviar al cliente por WhatsApp">
                                            <span className="material-symbols-outlined text-[18px]">send</span>
                                        </a>
                                    )}
                                    <button onClick={() => handleEditClick(rec)} className="rounded-lg p-1.5 text-slate-400 hover:bg-primary/10 hover:text-primary" title="Editar">
                                        <span className="material-symbols-outlined text-[18px]">edit</span>
                                    </button>
                                    <button onClick={() => handleDelete(rec.id)} className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-500" title="Eliminar">
                                        <span className="material-symbols-outlined text-[18px]">delete</span>
                                    </button>
                                </div>
                            </div>
                            <div className="mt-3 grid grid-cols-3 gap-3 text-xs">
                                <div><p className="text-slate-400">Perforó</p><p className="font-medium text-slate-700 dark:text-slate-300">{rec.drilled_by || '-'}</p></div>
                                <div><p className="text-slate-400">Mediciones</p><p className="font-medium text-slate-700 dark:text-slate-300">{rec.measurements?.length || 0} filas</p></div>
                                <div><p className="text-slate-400">Inicio</p><p className="font-medium text-slate-700 dark:text-slate-300">{rec.start_datetime ? new Date(rec.start_datetime).toLocaleDateString('es-MX') : '-'}</p></div>
                                <div><p className="text-slate-400">Puntos de curva</p><p className="font-medium text-slate-700 dark:text-slate-300">{rec.stability_points?.length || 0}</p></div>
                                <div className="col-span-2"><p className="text-slate-400">Gasto recomendado</p><p className="font-semibold text-amber-600">{recommendedFlow !== null ? `${formatAforoNumber(recommendedFlow)} L/s` : '-'}</p></div>
                            </div>
                        </div>
                        );
                    })}
                </div>
            )}

            {/* Modal */}
            {showForm && (
                <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/60 p-4 backdrop-blur-sm overflow-y-auto">
                    <div className="w-full max-w-6xl rounded-xl bg-white shadow-2xl dark:bg-slate-900 my-4">
                        <div className="flex items-center justify-between border-b border-slate-100 p-5 dark:border-slate-800 sticky top-0 bg-white dark:bg-slate-900 z-10">
                            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                                <span className="material-symbols-outlined text-cyan-600">water_pump</span>
                                {editingId ? 'Editar Aforo' : 'Nuevo Formato de Aforo'}
                            </h2>
                            <div className="flex items-center gap-3">
                                {/* Selector 24h / 48h / 72h */}
                                <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                                    {DURATIONS.map(h => (
                                        <button key={h} type="button" onClick={() => handleDurationChange(h)}
                                            className={`rounded-md px-4 py-1.5 text-sm font-bold transition-all ${form.duration_hours === h ? 'bg-cyan-600 text-white shadow' : 'text-slate-500 hover:text-slate-800'}`}>
                                            {h}h
                                        </button>
                                    ))}
                                </div>
                                <button onClick={() => setShowForm(false)} className="rounded-full p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800">
                                    <span className="material-symbols-outlined text-[20px]">close</span>
                                </button>
                            </div>
                        </div>

                        <form onSubmit={handleSave} className="p-5">
                            {/* Header */}
                            <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-4">
                                <div><label className={labelClass}>Folio</label><input type="text" value={form.folio || ''} onChange={e => setForm(f => ({ ...f, folio: e.target.value }))} className={inputClass} /></div>
                                <div className="sm:col-span-2"><label className={labelClass}>Lugar / Nombre del Pozo</label><input type="text" value={form.location || ''} onChange={e => setForm(f => ({ ...f, location: e.target.value }))} className={inputClass} required /></div>
                                <div><label className={labelClass}>Cliente</label>
                                    <select value={form.client_id || ''} onChange={e => setForm(f => ({ ...f, client_id: e.target.value }))} className={inputClass}>
                                        <option value="">— Cliente —</option>
                                        {clients.map(c => <option key={c.id} value={c.id}>{c.company_name}</option>)}
                                    </select>
                                </div>
                                <div><label className={labelClass}>Perforó</label><input type="text" value={form.drilled_by || ''} onChange={e => setForm(f => ({ ...f, drilled_by: e.target.value }))} className={inputClass} /></div>
                                <div><label className={labelClass}>Fecha y Hora de Inicio</label><input type="datetime-local" value={form.start_datetime || ''} onChange={e => handleStartChange(e.target.value)} className={inputClass} /></div>
                                <div><label className={labelClass}>Fórmula de Gasto</label><input type="text" value={form.aforo_formula || ''} onChange={e => setForm(f => ({ ...f, aforo_formula: e.target.value }))} className={inputClass} placeholder="Q = A x V" /></div>
                            </div>

                            {/* Two column: Equipo / PC */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 border-t border-slate-100 pt-5 dark:border-slate-800">
                                <div>
                                    <h3 className="mb-3 text-sm font-bold text-slate-700 dark:text-slate-200 flex items-center gap-2">
                                        <span className="material-symbols-outlined text-cyan-600 text-[18px]">settings</span>
                                        Características del Equipo
                                    </h3>
                                    <div className="grid grid-cols-2 gap-3">
                                        {[
                                            ['pump_brand', 'Bomba (Marca)'],
                                            ['pump_model', 'Modelo'],
                                            ['pump_diameter', 'Diámetro'],
                                            ['impeller_model', 'Modelo Impulsores'],
                                            ['suction_pipe', 'Tubo de Succión'],
                                            ['total_column_length', 'Long. Total Columna'],
                                            ['motor_info', 'Motor'],
                                            ['flow_method', 'Método de Aforo'],
                                        ].map(([field, label]) => (
                                            <div key={field}>
                                                <label className={labelClass}>{label}</label>
                                                <input type="text" value={(form as any)[field] || ''} onChange={e => setForm(f => ({ ...f, [field]: e.target.value }))} className={inputClass} />
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                <div>
                                    <h3 className="mb-3 text-sm font-bold text-slate-700 dark:text-slate-200 flex items-center gap-2">
                                        <span className="material-symbols-outlined text-cyan-600 text-[18px]">water</span>
                                        Características del PC (Pozo)
                                    </h3>
                                    <div className="grid grid-cols-2 gap-3">
                                        {[
                                            ['well_total_depth', 'Profundidad Total'],
                                            ['well_pipe_diameter', 'Diámetro del Tubo'],
                                            ['well_pipe_use_length', 'Long. Tubo Liso'],
                                            ['well_ademe_length', 'Long. de Ademe'],
                                            ['well_annular_length', 'Long. Tubo Ranurado'],
                                            ['well_gravel_filter_length', 'Long. Filtro de Grava'],
                                            ['well_cement_diameter', 'Diám. Filtro Cementación'],
                                            ['hydrostatic_level', 'Nivel Hidrostático'],
                                        ].map(([field, label]) => (
                                            <div key={field}>
                                                <label className={labelClass}>{label}</label>
                                                <input type="text" value={(form as any)[field] || ''} onChange={e => setForm(f => ({ ...f, [field]: e.target.value }))} className={inputClass} />
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>

                            {/* Curva de aforo: puntos de estabilidad, gráfica, análisis y recomendaciones */}
                            <div id="aforo-curve-section" className="mt-6 rounded-xl border-2 border-cyan-200 bg-cyan-50/30 p-4 dark:border-cyan-900 dark:bg-cyan-950/10">
                                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                                    <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200 flex items-center gap-2">
                                        <span className="material-symbols-outlined text-cyan-600 text-[18px]">show_chart</span>
                                        Curva de Aforo — Puntos de Estabilidad
                                    </h3>
                                    <div className="flex gap-2">
                                        <button type="button" onClick={handleSuggestPoints} className="flex items-center gap-1 rounded-lg border border-cyan-200 bg-cyan-50 px-3 py-1.5 text-xs font-semibold text-cyan-700 hover:bg-cyan-100 dark:border-cyan-800 dark:bg-cyan-900/20 dark:text-cyan-400">
                                            <span className="material-symbols-outlined text-[16px]">auto_awesome</span>Sugerir desde lecturas
                                        </button>
                                        <button type="button" onClick={() => setPoints(prev => [...prev, { level_m: '', flow_lps: '', speed: '' }])} className="flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">
                                            <span className="material-symbols-outlined text-[16px]">add</span>Agregar punto
                                        </button>
                                    </div>
                                </div>
                                <p className="mb-3 text-xs text-slate-500">Registra el nivel dinámico y el caudal donde el pozo se estabilizó. Estos puntos forman la curva del reporte. El nivel estático se toma de "Nivel Hidrostático" en las características del pozo{parseAforoNumber(form.hydrostatic_level) !== null ? ` (${formatAforoNumber(parseAforoNumber(form.hydrostatic_level))} m)` : ', que aún está vacío'}.</p>

                                <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
                                    <div className="lg:col-span-2">
                                        <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700">
                                            <table className="w-full text-sm">
                                                <thead>
                                                    <tr className="bg-cyan-700 text-white text-[11px]">
                                                        <th className="px-2 py-2 w-8">#</th>
                                                        <th className="px-2 py-2">Metros (N.D.)</th>
                                                        <th className="px-2 py-2">Litros/seg</th>
                                                        <th className="px-2 py-2">Hz / RPM</th>
                                                        <th className="px-2 py-2" title="Gasto específico = L/s ÷ abatimiento">L/s/m</th>
                                                        <th className="px-2 py-2 w-8"></th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {points.length === 0 ? (
                                                        <tr><td colSpan={6} className="px-3 py-6 text-center text-xs text-slate-400">Sin puntos. Agrégalos o súgerelos desde las lecturas.</td></tr>
                                                    ) : points.map((p, i) => (
                                                        <tr key={i} className={i % 2 === 0 ? 'bg-white dark:bg-slate-900' : 'bg-cyan-50/40 dark:bg-cyan-900/10'}>
                                                            <td className="px-2 py-1 text-center text-xs text-slate-400">{i + 1}</td>
                                                            <td className="border-l border-slate-100 dark:border-slate-800 px-1"><input inputMode="decimal" value={p.level_m} onChange={e => updatePoint(i, 'level_m', e.target.value)} className={tdInput} placeholder="111" /></td>
                                                            <td className="border-l border-slate-100 dark:border-slate-800 px-1"><input inputMode="decimal" value={p.flow_lps} onChange={e => updatePoint(i, 'flow_lps', e.target.value)} className={tdInput} placeholder="8" /></td>
                                                            <td className="border-l border-slate-100 dark:border-slate-800 px-1"><input value={p.speed} onChange={e => updatePoint(i, 'speed', e.target.value)} className={tdInput} placeholder="45 Hz" /></td>
                                                            <td className="border-l border-slate-100 dark:border-slate-800 px-1 text-center text-xs font-semibold text-violet-700 dark:text-violet-400">{(() => {
                                                                const lvl = parseAforoNumber(p.level_m); const q = parseAforoNumber(p.flow_lps);
                                                                if (lvl === null || q === null || staticLevelNum === null || lvl - staticLevelNum <= 0) return '—';
                                                                return formatAforoNumber(q / (lvl - staticLevelNum));
                                                            })()}</td>
                                                            <td className="px-1 text-center">
                                                                <button type="button" onClick={() => setPoints(prev => prev.filter((_, idx) => idx !== i))} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-500" title="Quitar punto">
                                                                    <span className="material-symbols-outlined text-[16px]">close</span>
                                                                </button>
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                        <div className="mt-4">
                                            <label className={labelClass}>Gasto de extracción recomendado (L/s)</label>
                                            <input inputMode="decimal" value={form.recommended_flow_lps ?? ''} onChange={e => setForm(f => ({ ...f, recommended_flow_lps: e.target.value }))} className={inputClass} placeholder="Ej. 8" />
                                        </div>
                                    </div>
                                    <div className="lg:col-span-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700">
                                        <p className="mb-1 text-center text-xs font-bold uppercase tracking-wider text-slate-500">Vista previa de la curva</p>
                                        {curvePreview ? (
                                            <div dangerouslySetInnerHTML={{ __html: curvePreview }} />
                                        ) : (
                                            <div className="flex h-48 items-center justify-center text-xs text-slate-400">Captura al menos un punto con metros y litros para ver la curva.</div>
                                        )}
                                        <p className="mb-1 mt-4 border-t border-slate-100 pt-3 text-center text-xs font-bold uppercase tracking-wider text-slate-500 dark:border-slate-800">Gasto específico — puntos estabilizados</p>
                                        {specificPreview ? (
                                            <div dangerouslySetInnerHTML={{ __html: specificPreview }} />
                                        ) : (
                                            <div className="flex h-32 items-center justify-center text-center text-xs text-slate-400">Se calcula con el nivel hidrostático y los puntos estabilizados (L/s ÷ abatimiento). Captura ambos para verla.</div>
                                        )}
                                    </div>
                                </div>

                                <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
                                    <div>
                                        <label className={labelClass}>Análisis hidráulico / Observaciones</label>
                                        <textarea value={form.observations || ''} onChange={e => setForm(f => ({ ...f, observations: e.target.value }))} className={inputClass} rows={6} placeholder="Comportamiento del pozo durante el aforo, frecuencias, abatimiento del nivel dinámico..."></textarea>
                                    </div>
                                    <div>
                                        <label className={labelClass}>Recomendaciones</label>
                                        <textarea value={form.recommendations || ''} onChange={e => setForm(f => ({ ...f, recommendations: e.target.value }))} className={inputClass} rows={6} placeholder="Tasa de extracción recomendada y motivo, cuidados del equipo..."></textarea>
                                    </div>
                                </div>
                                <p className="mt-2 text-xs text-slate-400">El análisis y las recomendaciones aparecen en el reporte y en el portal del cliente.</p>
                            </div>

                            {/* Tabla de mediciones */}
                            <div className="mt-6 border-t border-slate-100 pt-5 dark:border-slate-800">
                                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                                    <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200 flex items-center gap-2">
                                        <span className="material-symbols-outlined text-cyan-600 text-[18px]">table_chart</span>
                                        Tabla de Mediciones — {form.duration_hours}h ({measurements.length} filas)
                                    </h3>
                                    <button type="button" onClick={addReadingNow} className="flex items-center gap-1 rounded-lg border border-cyan-200 bg-cyan-50 px-3 py-1.5 text-xs font-semibold text-cyan-700 hover:bg-cyan-100 dark:border-cyan-800 dark:bg-cyan-900/20 dark:text-cyan-400">
                                        <span className="material-symbols-outlined text-[16px]">more_time</span>Agregar lectura ahora
                                    </button>
                                </div>
                                <p className="mb-2 text-xs text-slate-500">La fecha y la hora se llenan solas cada hora desde el inicio del aforo y se pueden corregir. Usa <span className="material-symbols-outlined align-middle text-[14px]">add_circle</span> para meter una lectura intermedia entre dos horas.</p>
                                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
                                    <table className="w-full min-w-[1260px]">
                                        <thead>
                                            <tr className="bg-cyan-700 text-white text-[11px]">
                                                <th className="px-2 py-2 text-center w-14">#</th>
                                                <th className="px-2 py-2 w-28 min-w-[7rem]">Día</th>
                                                <th className="px-2 py-2 w-28 min-w-[7rem]">Hora</th>
                                                <th className="px-2 py-2">Dinámico</th>
                                                <th className="px-2 py-2">Vel. Bomba R.P.M.</th>
                                                <th className="px-2 py-2">Lectura Amp.</th>
                                                <th className="px-2 py-2">Gasto L.P.S.</th>
                                                <th className="px-2 py-2 bg-teal-700">pH</th>
                                                <th className="px-2 py-2 bg-teal-700">Conductividad (µS/cm)</th>
                                                <th className="px-2 py-2 bg-teal-700">Dureza (mg/L)</th>
                                                <th className="px-2 py-2">Boquilla</th>
                                                <th className="px-2 py-2">Observaciones</th>
                                                <th className="px-2 py-2 w-8"></th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {measurements.map((m, i) => (
                                                <tr key={i} className={m._intermediate ? 'bg-amber-50/70 dark:bg-amber-900/10' : i % 2 === 0 ? 'bg-white dark:bg-slate-900' : 'bg-cyan-50/40 dark:bg-cyan-900/10'}>
                                                    <td className="px-1 py-1 text-center text-xs text-slate-400 whitespace-nowrap">
                                                        <span title={m._intermediate ? 'Lectura intermedia' : undefined}>{i + 1}{m._intermediate ? '*' : ''}</span>
                                                        <button type="button" onClick={() => insertIntermediate(i)} className="ml-1 rounded align-middle text-slate-300 hover:text-cyan-600" title="Insertar lectura intermedia debajo">
                                                            <span className="material-symbols-outlined text-[15px]">add_circle</span>
                                                        </button>
                                                    </td>
                                                    {(['day_label', 'hour_label', 'dynamic_level', 'pump_rpm', 'amp_reading', 'flow_lps', 'ph', 'conductivity', 'hardness', 'nozzle', 'observations'] as const).map(field => (
                                                        <td key={field} className={`border-l border-slate-100 dark:border-slate-800 px-1 py-0.5 ${(QUALITY_FIELDS as readonly string[]).includes(field) ? 'bg-teal-50/50 dark:bg-teal-900/10' : ''}`}>
                                                            <input type="text" inputMode={field === 'day_label' || field === 'hour_label' || field === 'observations' || field === 'nozzle' ? undefined : 'decimal'}
                                                                value={m[field] || ''} onChange={e => updateMeasurement(i, field, e.target.value)}
                                                                className={`${tdInput} ${(field === 'day_label' || field === 'hour_label') && m._auto ? 'text-slate-400' : ''}`}
                                                                placeholder={field === 'day_label' ? 'dd/mm/aaaa' : field === 'hour_label' ? 'hh:mm' : ''} />
                                                        </td>
                                                    ))}
                                                    <td className="px-1 text-center">
                                                        <button type="button" onClick={() => removeRow(i)} className="rounded p-0.5 text-slate-300 hover:bg-red-50 hover:text-red-500" title="Quitar fila">
                                                            <span className="material-symbols-outlined text-[15px]">close</span>
                                                        </button>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>

                            <div className="mt-6 flex justify-end gap-3 border-t border-slate-100 pt-5 dark:border-slate-800">
                                <button type="button" onClick={() => setShowForm(false)} className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">Cancelar</button>
                                <button type="submit" disabled={saving} className="rounded-lg bg-cyan-600 px-6 py-2 text-sm font-semibold text-white shadow-md hover:bg-cyan-700">
                                    {saving ? 'Guardando...' : (editingId ? 'Guardar Cambios' : 'Guardar Aforo')}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}
