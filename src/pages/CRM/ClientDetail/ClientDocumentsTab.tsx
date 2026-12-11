import { useMemo, useRef, useState } from 'react';
import { supabase } from '../../../lib/supabase';
import { uploadMultiplePhotos, deletePhoto, formatFileSize } from '../../../lib/storage';
import { ACCEPTED_DOCUMENT_TYPES } from '../../../types/photos';
import { ClientDocument, ClientDocumentCategory, CLIENT_DOCUMENT_CATEGORIES } from '../../../types/crm';
import { getDocumentIcon, getDocumentColor } from '../../../components/DocumentUploader';

interface Props {
    clientId: string;
    uploaderName: string;
    documents: ClientDocument[];
    onChanged: () => void;
}

type Filter = 'all' | ClientDocumentCategory;

const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp'];
const isImage = (name: string) => IMAGE_EXT.includes(name.split('.').pop()?.toLowerCase() || '');
const categoryOf = (d: ClientDocument): ClientDocumentCategory => d.category || 'otros';
const categoryMeta = (key: ClientDocumentCategory) =>
    CLIENT_DOCUMENT_CATEGORIES.find(c => c.key === key) || CLIENT_DOCUMENT_CATEGORIES[CLIENT_DOCUMENT_CATEGORIES.length - 1];

// Si la migración de categorías aún no se aplica, la columna no existe: avisamos en lugar de fallar en silencio.
const isMissingColumn = (msg?: string) => !!msg && /category|notes/i.test(msg) && /column|schema cache/i.test(msg);

export default function ClientDocumentsTab({ clientId, uploaderName, documents, onChanged }: Props) {
    const [filter, setFilter] = useState<Filter>('all');
    const [search, setSearch] = useState('');
    const [uploadCategory, setUploadCategory] = useState<ClientDocumentCategory>('orden_compra');
    const [uploadNote, setUploadNote] = useState('');
    const [uploading, setUploading] = useState(false);
    const [progress, setProgress] = useState({ completed: 0, total: 0 });
    const [errors, setErrors] = useState<string[]>([]);
    const [dragOver, setDragOver] = useState(false);
    const [busyId, setBusyId] = useState<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const cameraInputRef = useRef<HTMLInputElement>(null);

    const counts = useMemo(() => {
        const c: Record<string, number> = {};
        documents.forEach(d => { const k = categoryOf(d); c[k] = (c[k] || 0) + 1; });
        return c;
    }, [documents]);

    const visible = useMemo(() => {
        const q = search.trim().toLowerCase();
        return documents.filter(d =>
            (filter === 'all' || categoryOf(d) === filter) &&
            (!q || d.filename.toLowerCase().includes(q) || (d.notes || '').toLowerCase().includes(q))
        );
    }, [documents, filter, search]);

    const grouped = useMemo(() =>
        CLIENT_DOCUMENT_CATEGORIES
            .map(cat => ({ cat, docs: visible.filter(d => categoryOf(d) === cat.key) }))
            .filter(g => g.docs.length > 0),
        [visible]);

    const selectFilter = (f: Filter) => {
        setFilter(f);
        if (f !== 'all') setUploadCategory(f);
    };

    const handleFiles = async (files: FileList | File[]) => {
        const list = Array.from(files);
        if (list.length === 0) return;
        setUploading(true);
        setErrors([]);
        setProgress({ completed: 0, total: list.length });

        const { photos, errors: uploadErrors } = await uploadMultiplePhotos(
            list,
            `client-documents/${clientId}/${uploadCategory}`,
            uploaderName,
            (completed, total) => setProgress({ completed, total }),
            ACCEPTED_DOCUMENT_TYPES,
            'client-documents'
        );
        const errs = [...uploadErrors];

        if (photos.length > 0) {
            const note = uploadNote.trim() || null;
            const rows = photos.map(p => ({
                client_id: clientId,
                file_url: p.url,
                filename: p.filename,
                file_type: p.filename.split('.').pop()?.toLowerCase() || null,
                size_bytes: p.size_bytes,
                uploaded_by: p.uploaded_by,
                category: uploadCategory,
                notes: note,
            }));
            const { error } = await supabase.from('client_documents').insert(rows);
            if (error) {
                if (isMissingColumn(error.message)) {
                    // Guardar de todos modos sin categoría para no perder los archivos subidos
                    const fallback = rows.map(r => ({
                        client_id: r.client_id, file_url: r.file_url, filename: r.filename,
                        file_type: r.file_type, size_bytes: r.size_bytes, uploaded_by: r.uploaded_by,
                    }));
                    const { error: e2 } = await supabase.from('client_documents').insert(fallback);
                    errs.push(e2
                        ? `No se pudieron registrar los archivos: ${e2.message}`
                        : 'Falta aplicar la migración de categorías en la base de datos: los archivos se guardaron en "Otros".');
                } else {
                    errs.push(`No se pudieron registrar los archivos: ${error.message}`);
                }
            } else {
                setUploadNote('');
            }
        }

        setErrors(errs);
        setUploading(false);
        onChanged();
    };

    const handleMove = async (doc: ClientDocument, category: ClientDocumentCategory) => {
        setBusyId(doc.id);
        const { error } = await supabase.from('client_documents').update({ category }).eq('id', doc.id);
        if (error) setErrors([isMissingColumn(error.message)
            ? 'Falta aplicar la migración de categorías en la base de datos.'
            : `No se pudo mover "${doc.filename}": ${error.message}`]);
        setBusyId(null);
        onChanged();
    };

    const handleDelete = async (doc: ClientDocument) => {
        if (!confirm(`¿Eliminar "${doc.filename}" de la carpeta del cliente?`)) return;
        setBusyId(doc.id);
        const { error } = await supabase.from('client_documents').delete().eq('id', doc.id);
        if (error) {
            setErrors([`No se pudo eliminar "${doc.filename}": ${error.message}`]);
        } else if (doc.file_url) {
            await deletePhoto(doc.file_url);
        }
        setBusyId(null);
        onChanged();
    };

    const chip = (key: Filter, label: string, icon: string, count: number) => (
        <button
            key={key}
            type="button"
            onClick={() => selectFilter(key)}
            className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-all ${filter === key
                ? 'border-primary bg-primary text-white'
                : 'border-slate-200 bg-white text-slate-600 hover:border-primary/50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'}`}
        >
            <span className="material-symbols-outlined text-[16px]">{icon}</span>
            {label}
            <span className={`rounded-full px-1.5 text-[10px] ${filter === key ? 'bg-white/20' : 'bg-slate-100 dark:bg-slate-700'}`}>{count}</span>
        </button>
    );

    const renderDoc = (doc: ClientDocument) => (
        <div key={doc.id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3 shadow-sm dark:border-slate-700 dark:bg-slate-800">
            <a href={doc.file_url} target="_blank" rel="noopener noreferrer" className="flex min-w-0 flex-1 items-center gap-3">
                {isImage(doc.filename) ? (
                    <img src={doc.file_url} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" loading="lazy" />
                ) : (
                    <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${getDocumentColor(doc.filename)}`}>
                        <span className="material-symbols-outlined text-[20px]">{getDocumentIcon(doc.filename)}</span>
                    </div>
                )}
                <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900 hover:text-primary dark:text-white" title={doc.filename}>{doc.filename}</p>
                    {doc.notes && <p className="truncate text-xs text-slate-600 dark:text-slate-300">{doc.notes}</p>}
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                        {doc.uploaded_by || 'Sistema'} · {new Date(doc.created_at).toLocaleDateString('es-MX')} · {formatFileSize(doc.size_bytes || 0)}
                    </p>
                </div>
            </a>
            <div className="flex shrink-0 items-center gap-1">
                <select
                    value={categoryOf(doc)}
                    disabled={busyId === doc.id}
                    onChange={e => handleMove(doc, e.target.value as ClientDocumentCategory)}
                    title="Mover a otra categoría"
                    className="hidden max-w-[150px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600 sm:block dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                    {CLIENT_DOCUMENT_CATEGORIES.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
                <a
                    href={doc.file_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-primary dark:hover:bg-slate-700"
                    title="Ver / descargar"
                >
                    <span className="material-symbols-outlined text-[18px]">open_in_new</span>
                </a>
                <button
                    type="button"
                    disabled={busyId === doc.id}
                    onClick={() => handleDelete(doc)}
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-500 disabled:opacity-40 dark:hover:bg-red-900/20"
                    title="Eliminar"
                >
                    <span className="material-symbols-outlined text-[18px]">delete</span>
                </button>
            </div>
        </div>
    );

    return (
        <div className="p-6 space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white">Carpeta del Cliente</h3>
                    <p className="text-sm text-slate-500 dark:text-slate-400">
                        Archivo interno: órdenes de compra, curvas de bomba, facturas, fotos… El cliente no ve esta carpeta.
                    </p>
                </div>
                <div className="relative">
                    <span className="material-symbols-outlined pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[18px] text-slate-400">search</span>
                    <input
                        value={search}
                        onChange={e => setSearch(e.target.value)}
                        placeholder="Buscar archivo o nota"
                        className="w-56 rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-3 text-sm outline-none focus:border-primary dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                </div>
            </div>

            {/* Category filter */}
            <div className="flex flex-wrap gap-2">
                {chip('all', 'Todos', 'folder_open', documents.length)}
                {CLIENT_DOCUMENT_CATEGORIES.map(c => chip(c.key, c.label, c.icon, counts[c.key] || 0))}
            </div>

            {/* Upload panel */}
            <div
                onDragOver={e => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={e => { e.preventDefault(); setDragOver(false); if (!uploading && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files); }}
                className={`rounded-xl border-2 border-dashed p-4 transition-all ${dragOver ? 'border-primary bg-primary/5' : 'border-slate-300 dark:border-slate-700'}`}
            >
                <input ref={fileInputRef} type="file" multiple accept={ACCEPTED_DOCUMENT_TYPES} className="hidden"
                    onChange={e => { if (e.target.files) handleFiles(e.target.files); e.target.value = ''; }} />
                <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" className="hidden"
                    onChange={e => { if (e.target.files) handleFiles(e.target.files); e.target.value = ''; }} />

                <div className="grid gap-3 sm:grid-cols-[200px_1fr_auto] sm:items-end">
                    <label className="block">
                        <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Guardar en</span>
                        <select
                            value={uploadCategory}
                            onChange={e => setUploadCategory(e.target.value as ClientDocumentCategory)}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        >
                            {CLIENT_DOCUMENT_CATEGORIES.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
                        </select>
                    </label>
                    <label className="block">
                        <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Nota (opcional)</span>
                        <input
                            value={uploadNote}
                            onChange={e => setUploadNote(e.target.value)}
                            placeholder='Ej. "OC Silva", "Transformador"'
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                    </label>
                    <div className="flex gap-2">
                        <button
                            type="button"
                            disabled={uploading}
                            onClick={() => fileInputRef.current?.click()}
                            className="flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary/90 disabled:opacity-50"
                        >
                            <span className="material-symbols-outlined text-[18px]">upload_file</span>
                            Subir archivos
                        </button>
                        <button
                            type="button"
                            disabled={uploading}
                            onClick={() => cameraInputRef.current?.click()}
                            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            title="Tomar foto con la cámara"
                        >
                            <span className="material-symbols-outlined text-[18px]">photo_camera</span>
                        </button>
                    </div>
                </div>
                <p className="mt-2 text-[11px] text-slate-400">
                    O arrastra archivos aquí · PDF, fotos, Word, Excel · máx 20 MB por archivo
                </p>
            </div>

            {uploading && (
                <div className="flex items-center gap-3 rounded-lg bg-sky-50 px-4 py-3 text-xs font-semibold text-sky-700 dark:bg-sky-900/20 dark:text-sky-300">
                    <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                    Subiendo {progress.completed}/{progress.total} a "{categoryMeta(uploadCategory).label}"…
                </div>
            )}

            {errors.length > 0 && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-900/40 dark:bg-red-900/10">
                    {errors.map((err, i) => (
                        <p key={i} className="flex items-center gap-1 text-xs text-red-600 dark:text-red-400">
                            <span className="material-symbols-outlined text-[14px]">error</span>{err}
                        </p>
                    ))}
                </div>
            )}

            {/* Documents */}
            {visible.length === 0 ? (
                <div className="rounded-xl border border-slate-200 py-10 text-center text-sm text-slate-400 dark:border-slate-800">
                    {documents.length === 0 ? 'Esta carpeta está vacía.' : 'No hay documentos con este filtro.'}
                </div>
            ) : (
                <div className="space-y-5">
                    {grouped.map(({ cat, docs }) => (
                        <div key={cat.key}>
                            {filter === 'all' && (
                                <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                    <span className="material-symbols-outlined text-[16px]">{cat.icon}</span>
                                    {cat.label} <span className="font-normal">({docs.length})</span>
                                </h4>
                            )}
                            <div className="flex flex-col gap-2">{docs.map(renderDoc)}</div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
