import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/AuthContext';
import {
    InventoryProduct,
    ProductCategory,
    Criticality,
    CATEGORY_LABELS,
    CATEGORY_ICONS,
    CRITICALITY_LABELS,
    CRITICALITY_COLORS,
    UNIT_LABELS,
    ProductUnit,
    MovementType,
    MovementReason,
    MOVEMENT_TYPE_LABELS,
    REASON_LABELS,
    getStockStatus,
    STOCK_STATUS_CONFIG,
    formatCurrencyInv,
    InventoryArea,
    AREA_LABELS,
    AREA_ICONS,
    AREA_COLORS,
    getAreaFromCode,
    AforoEquipmentSpecs,
    AforoEquipmentType,
    AFORO_EQUIPMENT_TYPE_LABELS,
    inferAforoEquipmentType,
    summarizeAforoSpecs,
} from '../../types/inventory';
import PhotoUploader, { PhotoGallery } from '../../components/PhotoUploader';
import { PhotoAttachment, normalizePhotos } from '../../types/photos';

export default function InventoryList() {
    const navigate = useNavigate();
    const [products, setProducts] = useState<InventoryProduct[]>([]);
    const [loading, setLoading] = useState(true);
    const [filterCat, setFilterCat] = useState<ProductCategory | 'all' | 'vehiculos'>('all');
    const [filterStock, setFilterStock] = useState<'all' | 'ok' | 'low' | 'out' | 'critical'>('all');
    const [filterArea, setFilterArea] = useState<InventoryArea | 'all'>('all');
    const [search, setSearch] = useState('');
    const [showForm, setShowForm] = useState(false);
    const [editing, setEditing] = useState<InventoryProduct | null>(null);
    const [saving, setSaving] = useState(false);
    const [showMovement, setShowMovement] = useState<InventoryProduct | null>(null);
    const [suppliersDb, setSuppliersDb] = useState<{name: string}[]>([]);
    const { hasPermission, user } = useAuth();
    const [specs, setSpecs] = useState<AforoEquipmentSpecs>({});
    const [photos, setPhotos] = useState<PhotoAttachment[]>([]);
    const [curvePhotos, setCurvePhotos] = useState<PhotoAttachment[]>([]);
    const [viewingSpecs, setViewingSpecs] = useState<InventoryProduct | null>(null);
    const canDelete = hasPermission('inventory', 'delete');

    // Form state
    const [form, setForm] = useState({
        code: '', name: '', category: 'ferreteria' as ProductCategory, subcategory: '', unit: 'pieza' as ProductUnit,
        current_stock: '', min_stock: '', max_stock: '', unit_cost: '', supplier: '', location: '',
        criticality: 'normal' as Criticality, description: '', area: 'oficina' as InventoryArea,
    });

    // Movement form
    const [movForm, setMovForm] = useState({
        movement_type: 'entry' as MovementType, quantity: '', unit_cost: '', reason: 'purchase' as MovementReason,
        reference_number: '', notes: '', performed_by: '',
    });

    const fetchProducts = useCallback(async () => {
        setLoading(true);
        
        // If filter is 'vehiculos', only fetch vehicles - not inventory_products
        if (filterCat === 'vehiculos') {
            const { data: vehData } = await supabase.from('vehicles').select('*').in('status', ['active', 'maintenance']);
            const vehicles = (vehData || []).map(v => ({
                id: v.id,
                code: v.plates,
                name: `${v.brand} ${v.model} ${v.year}`,
                description: v.notes || '',
                category: 'vehiculos' as ProductCategory,
                subcategory: v.vehicle_type,
                unit: 'pieza' as ProductUnit,
                current_stock: 1, min_stock: 1, max_stock: 1,
                unit_cost: v.acquisition_cost || 0,
                last_purchase_price: v.acquisition_cost || 0,
                supplier: null, location: v.assigned_to || '',
                area: 'vehiculo' as any,
                criticality: 'normal', is_active: true,
                created_at: v.created_at, updated_at: v.updated_at
            } as any));
            if (filterStock !== 'all') {
                setProducts(vehicles.filter(p => getStockStatus(p) === filterStock));
            } else {
                setProducts(vehicles);
            }
            setLoading(false);
            return;
        }

        let q = supabase.from('inventory_products').select('*').eq('is_active', true).neq('category', 'vehiculos').order('category').order('name');
        if (filterCat !== 'all' && filterCat !== 'vehiculos') q = q.eq('category', filterCat);
        if (filterArea !== 'all') q = q.eq('area', filterArea);
        if (search.trim()) q = q.or(`name.ilike.%${search}%,code.ilike.%${search}%`);
        
        const [invRes, vehRes, supRes] = await Promise.all([
            q,
            supabase.from('vehicles').select('*').in('status', ['active', 'maintenance']),
            supabase.from('suppliers').select('name').eq('is_active', true).order('name')
        ]);

        if (invRes.error) { console.error(invRes.error); setLoading(false); return; }
        if (supRes.data) setSuppliersDb(supRes.data);
        
        let filtered = (invRes.data as InventoryProduct[]) || [];
        
        // Add vehicles only when showing ALL categories AND ALL areas
        if (filterCat === 'all' && filterArea === 'all') {
            const vehicles = (vehRes.data || []).map(v => ({
                id: v.id,
                code: v.plates,
                name: `${v.brand} ${v.model} ${v.year}`,
                description: v.notes || '',
                category: 'vehiculos' as ProductCategory,
                subcategory: v.vehicle_type,
                unit: 'pieza' as ProductUnit,
                current_stock: 1, min_stock: 1, max_stock: 1,
                unit_cost: Number(v.acquisition_cost) || 0,
                last_purchase_price: Number(v.acquisition_cost) || 0,
                supplier: null, location: v.assigned_to || '',
                area: 'vehiculo' as any,
                criticality: 'normal', is_active: true,
                created_at: v.created_at, updated_at: v.updated_at
            } as any));
            filtered = [...filtered, ...vehicles];
        }

        if (filterStock !== 'all') filtered = filtered.filter(p => getStockStatus(p) === filterStock);
        setProducts(filtered);
        setLoading(false);
    }, [filterCat, filterStock, filterArea, search]);

    useEffect(() => { fetchProducts(); }, [fetchProducts]);

    const openCreateForm = () => {
        setEditing(null);
        setForm({ code: '', name: '', category: 'ferreteria', subcategory: '', unit: 'pieza', current_stock: '0', min_stock: '0', max_stock: '', unit_cost: '0', supplier: '', location: '', criticality: 'normal', description: '', area: filterArea === 'equipos_aforo' ? 'equipos_aforo' : 'oficina' });
        setSpecs({ type: 'motor' });
        setPhotos([]);
        setCurvePhotos([]);
        setShowForm(true);
    };

    const openEditForm = (p: InventoryProduct) => {
        setEditing(p);
        setForm({
            code: p.code, name: p.name, category: p.category, subcategory: p.subcategory || '', unit: p.unit,
            current_stock: p.current_stock.toString(), min_stock: p.min_stock.toString(), max_stock: p.max_stock?.toString() || '',
            unit_cost: p.unit_cost.toString(), supplier: p.supplier || '', location: p.location || '',
            criticality: p.criticality, description: p.description || '', area: p.area || 'oficina',
        });
        setSpecs({ ...(p.equipment_specs || {}), type: p.equipment_specs?.type || inferAforoEquipmentType(p.code, p.name) });
        setPhotos(normalizePhotos(p.photos));
        setCurvePhotos(normalizePhotos(p.curve_photos));
        setShowForm(true);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        try {
            if (form.category === 'vehiculos') {
                if (editing) {
                    const { error } = await supabase.from('vehicles').update({
                        acquisition_cost: Number(form.unit_cost)
                    }).eq('id', editing.id);
                    if (error) throw error;
                }
            } else {
                const productData: Record<string, any> = {
                    code: form.code, name: form.name, category: form.category, subcategory: form.subcategory || null,
                    unit: form.unit, current_stock: Number(form.current_stock), min_stock: Number(form.min_stock),
                    max_stock: form.max_stock ? Number(form.max_stock) : null, unit_cost: Number(form.unit_cost),
                    supplier: form.supplier || null, location: form.location || null, criticality: form.criticality, description: form.description || null, area: form.area
                };
                if (form.area === 'equipos_aforo') {
                    const cleanSpecs: AforoEquipmentSpecs = { type: specs.type || 'otro' };
                    (['hp', 'outer_diameter', 'height', 'nema', 'shaft_diameter', 'model', 'stages'] as const).forEach(k => {
                        const v = (specs[k] || '').trim();
                        if (v) cleanSpecs[k] = v;
                    });
                    productData.equipment_specs = cleanSpecs;
                    productData.photos = photos;
                    productData.curve_photos = curvePhotos;
                }
                if (editing) {
                    const { error } = await supabase.from('inventory_products').update(productData).eq('id', editing.id);
                    if (error) throw error;
                } else {
                    const { data: newProd, error } = await supabase.from('inventory_products').insert([productData]).select().single();
                    if (error) throw error;
                    if (newProd && productData.current_stock > 0) {
                        await supabase.from('inventory_movements').insert({
                            product_id: newProd.id, movement_type: 'entry', quantity: productData.current_stock,
                            unit_cost: productData.unit_cost, total_cost: productData.current_stock * productData.unit_cost,
                            reason: 'purchase', notes: 'Inventario inicial (registro de producto)',
                        });
                    }
                }
            }
            setShowForm(false);
            setEditing(null);
            fetchProducts();
        } catch (error) {
            console.error(error);
            alert('Error al guardar');
        } finally {
            setSaving(false);
        }
    };

    const handleMovement = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!showMovement) return;
        const qty = parseFloat(movForm.quantity) || 0;
        const cost = parseFloat(movForm.unit_cost) || showMovement.unit_cost;
        await supabase.from('inventory_movements').insert({
            product_id: showMovement.id, movement_type: movForm.movement_type, quantity: qty,
            unit_cost: cost, total_cost: qty * cost, reason: movForm.reason,
            reference_number: movForm.reference_number || null, notes: movForm.notes || null,
            performed_by: movForm.performed_by || null,
        });
        const isExit = movForm.movement_type === 'exit';
        const newStock = movForm.movement_type === 'entry'
            ? showMovement.current_stock + qty
            : isExit ? showMovement.current_stock - qty : parseFloat(movForm.quantity);

        const finalStock = Math.max(0, newStock);
        const updates: Record<string, unknown> = { current_stock: finalStock };

        if (movForm.movement_type === 'entry' && movForm.reason === 'purchase') {
            updates.last_purchase_price = cost;
            updates.unit_cost = cost;
        }
        await supabase.from('inventory_products').update(updates).eq('id', showMovement.id);

        if (isExit && showMovement.min_stock !== undefined && finalStock < showMovement.min_stock && showMovement.current_stock >= showMovement.min_stock) {
            const { data: spaces } = await supabase.from('spaces')
                .select('id').ilike('name', '%admin%').limit(1);

            if (spaces && spaces.length > 0) {
                await supabase.from('messages').insert({
                    space_id: spaces[0].id,
                    sender_id: '12345678-1234-1234-1234-123456789012',
                    content: `⚠️ **ALERTA DE INVENTARIO**: El producto **${showMovement.code} - ${showMovement.name}** ha caído por debajo de su stock mínimo (${finalStock} / Mín: ${showMovement.min_stock}).`,
                    message_type: 'text'
                });
            }
        }

        setShowMovement(null);
        setMovForm({ movement_type: 'entry', quantity: '', unit_cost: '', reason: 'purchase', reference_number: '', notes: '', performed_by: '' });
        fetchProducts();
    };

    const handleDelete = async (p: InventoryProduct) => {
        if (!window.confirm(`¿Está seguro de que desea eliminar ${p.name}?`)) return;
        try {
            if (p.category === 'vehiculos') {
                await supabase.from('vehicles').update({ status: 'inactive' }).eq('id', p.id);
            } else {
                await supabase.from('inventory_products').update({ is_active: false }).eq('id', p.id);
            }
            fetchProducts();
        } catch (error) {
            alert('Error al intentar eliminar.');
        }
    };

    const totalProducts = products.length;
    const lowStock = products.filter(p => getStockStatus(p) === 'low').length;
    const outOfStock = products.filter(p => getStockStatus(p) === 'out' || getStockStatus(p) === 'critical').length;
    const totalValue = products.reduce((s, p) => s + ((Number(p.current_stock) || 0) * (Number(p.unit_cost) || 0)), 0);
    const restockCost = products.reduce((s, p) => {
        const deficit = (p.min_stock || 0) - (p.current_stock || 0);
        if (deficit > 0) return s + (deficit * (p.unit_cost || 0));
        return s;
    }, 0);

    const inputClass = 'w-full rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm outline-none transition-all placeholder:text-slate-400 focus:border-primary focus:ring-2 focus:ring-primary/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white';
    const labelClass = 'block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5';

    return (
        <div className="flex flex-1 flex-col gap-6 p-8">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div>
                    <h2 className="text-2xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-slate-900 to-slate-600 dark:from-white dark:to-slate-400">Inventario</h2>
                    <p className="mt-1 text-sm text-slate-500">Control de almacén en tiempo real.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <button onClick={() => navigate('/inventory/monthly-entries')} className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-600 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-400">
                        <span className="material-symbols-outlined text-[18px]">input</span>Entradas del Mes
                    </button>
                    <button onClick={() => navigate('/inventory/monthly-exits')} className="flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm font-medium text-indigo-600 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-900/20 dark:text-indigo-400">
                        <span className="material-symbols-outlined text-[18px]">output</span>Salidas del Mes
                    </button>
                    <button onClick={() => navigate('/inventory/uniforms')} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        <span className="material-symbols-outlined text-[18px]">checkroom</span>Uniformes & EPP
                    </button>
                    <button onClick={() => navigate('/inventory/purchases')} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        <span className="material-symbols-outlined text-[18px]">shopping_cart</span>Compras
                    </button>
                    <button onClick={() => navigate('/inventory/suppliers')} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        <span className="material-symbols-outlined text-[18px]">storefront</span>Proveedores
                    </button>
                    <button onClick={openCreateForm} className="flex items-center gap-2 rounded-lg bg-gradient-to-r from-primary to-primary-dark px-5 py-2.5 text-sm font-semibold text-white shadow-md shadow-primary/20 hover:shadow-lg hover:shadow-primary/30 transition-all">
                        <span className="material-symbols-outlined text-[20px]">add</span>Nuevo Producto
                    </button>
                </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
                {[
                    { label: 'Productos', value: totalProducts.toString(), icon: 'inventory_2', color: 'from-sky-500 to-cyan-500' },
                    { label: 'Stock Bajo', value: lowStock.toString(), icon: 'warning', color: 'from-amber-500 to-orange-500' },
                    { label: 'Agotados', value: outOfStock.toString(), icon: 'error', color: 'from-red-500 to-rose-500' },
                    { label: 'Valor Inventario', value: formatCurrencyInv(totalValue), icon: 'account_balance', color: 'from-emerald-500 to-teal-500' },
                    { label: 'Costo a Resurtir', value: formatCurrencyInv(restockCost), icon: 'request_quote', color: 'from-purple-500 to-fuchsia-500' },
                ].map(k => (
                    <div key={k.label} className="group relative overflow-hidden rounded-xl border border-slate-200/60 bg-white/70 p-5 shadow-sm backdrop-blur-xl dark:border-slate-800/60 dark:bg-slate-900/50">
                        <div className="flex items-center justify-between">
                            <div><p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{k.label}</p><p className="mt-1 text-xl font-bold text-slate-900 dark:text-white">{k.value}</p></div>
                            <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${k.color} shadow-lg`}><span className="material-symbols-outlined text-white text-[20px]">{k.icon}</span></div>
                        </div>
                        <div className={`absolute bottom-0 left-0 h-1 w-full bg-gradient-to-r ${k.color} opacity-60`} />
                    </div>
                ))}
            </div>

            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div className="relative w-full md:max-w-md">
                    <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">search</span>
                    <input type="text" placeholder="Buscar por nombre o código..." value={search} onChange={e => setSearch(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
                </div>
                <div className="flex flex-wrap gap-2">
                    <select value={filterCat} onChange={e => setFilterCat(e.target.value as any)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                        <option value="all">Todas las categorías</option>
                        {(Object.keys(CATEGORY_LABELS) as ProductCategory[]).map(c => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
                    </select>
                    <div className="h-6 w-px bg-slate-200 dark:bg-slate-700 self-center" />
                    {(['all', 'oficina', 'bodega', 'limpieza_pozos', 'equipos_aforo'] as const).map(a => (
                        <button key={a} onClick={() => setFilterArea(a as InventoryArea | 'all')}
                            className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-all ${filterArea === a ? 'bg-primary text-white' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'}`}>
                            <span className="material-symbols-outlined text-[14px]">{a === 'all' ? 'apps' : AREA_ICONS[a]}</span>
                            {a === 'all' ? 'Todas' : AREA_LABELS[a]}
                        </button>
                    ))}
                    <div className="h-6 w-px bg-slate-200 dark:bg-slate-700 self-center" />
                    {(['all', 'ok', 'low', 'out'] as const).map(s => (
                        <button key={s} onClick={() => setFilterStock(s)}
                            className={`flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold transition-all ${filterStock === s ? 'bg-primary text-white' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'}`}>
                            {s !== 'all' && <span>{STOCK_STATUS_CONFIG[s].icon}</span>}
                            {s === 'all' ? 'Todos' : STOCK_STATUS_CONFIG[s].label}
                        </button>
                    ))}
                </div>
            </div>

            {showForm && (
                <form onSubmit={handleSubmit} className="rounded-xl border border-primary/20 bg-primary/5 p-6">
                    <h3 className="mb-4 text-sm font-bold text-slate-900 dark:text-white">{editing ? 'Editar Producto' : 'Nuevo Producto'}</h3>
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                        {form.category === 'vehiculos' ? (
                            <div className="col-span-3 text-sm text-amber-600 bg-amber-50 p-3 rounded-lg flex items-start gap-2">
                                <span className="material-symbols-outlined text-[18px]">info</span>
                                <p>Para los vehículos integrados desde flotilla, solo se permite editar el Costo de Adquisición. Para editar los demás detalles (placas, modelo, asignación), ve al módulo de Flotilla.</p>
                            </div>
                        ) : (
                            <>
                                <div><label className={labelClass}>Código / SKU</label><input required value={form.code} onChange={e => setForm({ ...form, code: e.target.value })} className={inputClass} placeholder="Ej. FER-001" /></div>
                                <div><label className={labelClass}>Nombre del Producto</label><input required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={inputClass} /></div>
                            </>
                        )}
                        <div><label className={labelClass}>Categoría</label><select disabled={!!editing && form.category === 'vehiculos'} value={form.category} onChange={e => setForm({ ...form, category: e.target.value as ProductCategory })} className={inputClass}>{(Object.keys(CATEGORY_LABELS) as ProductCategory[]).map(c => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}</select></div>
                        {form.category !== 'vehiculos' && (
                            <>
                                <div><label className={labelClass}>Subcategoría</label><input value={form.subcategory} onChange={e => setForm({ ...form, subcategory: e.target.value })} className={inputClass} /></div>
                                <div><label className={labelClass}>Unidad de Medida</label><select value={form.unit} onChange={e => setForm({ ...form, unit: e.target.value as ProductUnit })} className={inputClass}>{(Object.keys(UNIT_LABELS) as ProductUnit[]).map(u => <option key={u} value={u}>{UNIT_LABELS[u]}</option>)}</select></div>
                                <div><label className={labelClass}>Área</label>
                                    <select value={form.area} onChange={e => setForm({ ...form, area: e.target.value as InventoryArea })} className={inputClass}>
                                        <option value="oficina">Oficina</option>
                                        <option value="bodega">Bodega (Almacén)</option>
                                        <option value="limpieza_pozos">Limpieza de Pozos</option>
                                        <option value="equipos_aforo">Equipos de Aforo</option>
                                    </select>
                                </div>
                            </>
                        )}
                    </div>
                    <div className="grid grid-cols-1 gap-4 mt-4 md:grid-cols-4">
                        {form.category !== 'vehiculos' && (
                            <>
                                <div><label className={labelClass}>Stock Actual</label><input type="number" step="0.01" required value={form.current_stock} onChange={e => setForm({ ...form, current_stock: e.target.value })} className={inputClass} /></div>
                                <div><label className={labelClass}>Stock Mínimo</label><input type="number" step="0.01" required value={form.min_stock} onChange={e => setForm({ ...form, min_stock: e.target.value })} className={inputClass} /></div>
                                <div><label className={labelClass}>Stock Máximo (Opc)</label><input type="number" step="0.01" value={form.max_stock} onChange={e => setForm({ ...form, max_stock: e.target.value })} className={inputClass} /></div>
                            </>
                        )}
                        <div><label className={labelClass}>{form.category === 'vehiculos' ? 'Costo de Adquisición' : 'Costo Unitario'}</label><input type="number" step="0.01" value={form.unit_cost} onChange={e => setForm({ ...form, unit_cost: e.target.value })} className={inputClass} /></div>
                    </div>
                    {form.category !== 'vehiculos' && (
                        <div className="grid grid-cols-1 gap-4 mt-4 md:grid-cols-3">
                            <div>
                                <label className={labelClass}>Proveedor Sugerido</label>
                                <input list="suppliers-list" value={form.supplier} onChange={e => setForm({ ...form, supplier: e.target.value })} className={inputClass} placeholder="Nombre del proveedor" />
                                <datalist id="suppliers-list">
                                    {suppliersDb.map((s, idx) => <option key={idx} value={s.name} />)}
                                </datalist>
                            </div>
                            <div><label className={labelClass}>Ubicación (Pasillo/Estante)</label><input value={form.location} onChange={e => setForm({ ...form, location: e.target.value })} className={inputClass} placeholder="Ej. Pasillo A, Estante 3" /></div>
                            <div><label className={labelClass}>Descripción o Detalles</label><input value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} className={inputClass} placeholder="Detalles técnicos adicionales" /></div>
                        </div>
                    )}
                    {form.category !== 'vehiculos' && form.area === 'equipos_aforo' && (
                        <div className="mt-6 rounded-xl border border-indigo-200 bg-white/70 p-5 dark:border-indigo-900 dark:bg-slate-900/40">
                            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                                <h4 className="flex items-center gap-2 text-sm font-bold text-indigo-700 dark:text-indigo-300">
                                    <span className="material-symbols-outlined text-[18px]">engineering</span>Ficha Técnica del Equipo de Aforo
                                </h4>
                                <div className="flex gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                                    {(Object.keys(AFORO_EQUIPMENT_TYPE_LABELS) as AforoEquipmentType[]).map(t => (
                                        <button type="button" key={t} onClick={() => setSpecs({ ...specs, type: t })}
                                            className={`rounded-md px-3 py-1 text-xs font-semibold transition-all ${specs.type === t ? 'bg-indigo-600 text-white shadow' : 'text-slate-600 dark:text-slate-300'}`}>
                                            {AFORO_EQUIPMENT_TYPE_LABELS[t]}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
                                <div><label className={labelClass}>Potencia (HP)</label><input value={specs.hp || ''} onChange={e => setSpecs({ ...specs, hp: e.target.value })} className={inputClass} placeholder="Ej. 100" /></div>
                                {specs.type !== 'motor' && (
                                    <div><label className={labelClass}>Modelo</label><input value={specs.model || ''} onChange={e => setSpecs({ ...specs, model: e.target.value })} className={inputClass} placeholder="Ej. 8FA-125" /></div>
                                )}
                                <div><label className={labelClass}>Diámetro Exterior (Ø ext)</label><input value={specs.outer_diameter || ''} onChange={e => setSpecs({ ...specs, outer_diameter: e.target.value })} className={inputClass} placeholder='Ej. 7.5"' /></div>
                                {specs.type !== 'bomba' && (
                                    <>
                                        <div><label className={labelClass}>Altura</label><input value={specs.height || ''} onChange={e => setSpecs({ ...specs, height: e.target.value })} className={inputClass} placeholder="Ej. 1.45 m" /></div>
                                        <div><label className={labelClass}>NEMA</label><input value={specs.nema || ''} onChange={e => setSpecs({ ...specs, nema: e.target.value })} className={inputClass} placeholder='Ej. 8"' /></div>
                                        <div><label className={labelClass}>Diámetro de Flecha</label><input value={specs.shaft_diameter || ''} onChange={e => setSpecs({ ...specs, shaft_diameter: e.target.value })} className={inputClass} placeholder='Ej. 1 1/2"' /></div>
                                    </>
                                )}
                                {specs.type !== 'motor' && (
                                    <div><label className={labelClass}>Núm. de Etapas (Tazones)</label><input type="number" min="0" value={specs.stages || ''} onChange={e => setSpecs({ ...specs, stages: e.target.value })} className={inputClass} placeholder="Ej. 5" /></div>
                                )}
                            </div>
                            <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
                                <div>
                                    <label className={labelClass}>Fotos del Equipo</label>
                                    <PhotoUploader photos={photos} onPhotosChange={setPhotos} folder={`aforo-equipment/${editing?.id || 'new'}/fotos`} uploaderName={user?.full_name || 'Inventario'} compact />
                                </div>
                                <div>
                                    <label className={labelClass}>Curvas (imagen o captura)</label>
                                    <PhotoUploader photos={curvePhotos} onPhotosChange={setCurvePhotos} folder={`aforo-equipment/${editing?.id || 'new'}/curvas`} uploaderName={user?.full_name || 'Inventario'} compact />
                                </div>
                            </div>
                        </div>
                    )}
                    <div className="mt-4 flex gap-2">
                        <button type="submit" disabled={saving} className="rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-white">{saving ? 'Guardando...' : 'Guardar'}</button>
                        <button type="button" onClick={() => setShowForm(false)} className="rounded-lg border border-slate-200 px-5 py-2.5 text-sm text-slate-500 dark:border-slate-700">Cancelar</button>
                    </div>
                </form>
            )}

            {/* Movement Modal */}
            {showMovement && (
                <form onSubmit={handleMovement} className="rounded-xl border border-sky-200 bg-sky-50/50 p-6 dark:border-sky-900 dark:bg-sky-900/10">
                    <div className="mb-4 flex items-center justify-between">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">Registrar Movimiento: <span className="text-primary">{showMovement.name}</span></h3>
                        <span className="text-xs text-slate-500">Stock actual: <strong>{showMovement.current_stock} {UNIT_LABELS[showMovement.unit]}</strong></span>
                    </div>
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
                        <div><label className={labelClass}>Tipo *</label><select value={movForm.movement_type} onChange={e => setMovForm({ ...movForm, movement_type: e.target.value as MovementType })} className={inputClass}>{(Object.keys(MOVEMENT_TYPE_LABELS) as MovementType[]).map(t => <option key={t} value={t}>{MOVEMENT_TYPE_LABELS[t]}</option>)}</select></div>
                        <div><label className={labelClass}>Cantidad *</label><input type="number" step="0.01" value={movForm.quantity} onChange={e => setMovForm({ ...movForm, quantity: e.target.value })} required className={inputClass} placeholder="10" /></div>
                        <div><label className={labelClass}>Costo Unitario</label><input type="number" step="0.01" value={movForm.unit_cost} onChange={e => setMovForm({ ...movForm, unit_cost: e.target.value })} className={inputClass} placeholder={showMovement.unit_cost.toString()} /></div>
                        <div><label className={labelClass}>Razón</label><select value={movForm.reason} onChange={e => setMovForm({ ...movForm, reason: e.target.value as MovementReason })} className={inputClass}>{(Object.keys(REASON_LABELS) as MovementReason[]).map(r => <option key={r} value={r}>{REASON_LABELS[r]}</option>)}</select></div>
                        <div><label className={labelClass}>Referencia</label><input value={movForm.reference_number} onChange={e => setMovForm({ ...movForm, reference_number: e.target.value })} placeholder="PRY-2026-0001" className={inputClass} /></div>
                        <div><label className={labelClass}>Realizado Por</label><input value={movForm.performed_by} onChange={e => setMovForm({ ...movForm, performed_by: e.target.value })} placeholder="Nombre" className={inputClass} /></div>
                        <div className="md:col-span-2"><label className={labelClass}>Notas</label><input value={movForm.notes} onChange={e => setMovForm({ ...movForm, notes: e.target.value })} placeholder="Observaciones" className={inputClass} /></div>
                    </div>
                    <div className="mt-4 flex gap-2">
                        <button type="submit" className="rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-white">Registrar</button>
                        <button type="button" onClick={() => setShowMovement(null)} className="rounded-lg border border-slate-200 px-5 py-2.5 text-sm text-slate-500 dark:border-slate-700">Cancelar</button>
                    </div>
                </form>
            )}

            {/* Ficha técnica (equipos de aforo) */}
            {viewingSpecs && (() => {
                const sp = viewingSpecs.equipment_specs || {};
                const type = sp.type || inferAforoEquipmentType(viewingSpecs.code, viewingSpecs.name);
                const rows: [string, string | undefined][] = [
                    ['Tipo', AFORO_EQUIPMENT_TYPE_LABELS[type]],
                    ['Potencia', sp.hp ? sp.hp + ' HP' : undefined],
                    ['Modelo', sp.model],
                    ['Diámetro exterior', sp.outer_diameter],
                    ['Altura', sp.height],
                    ['NEMA', sp.nema],
                    ['Diámetro de flecha', sp.shaft_diameter],
                    ['Núm. de etapas (tazones)', sp.stages],
                ];
                const shown = rows.filter(r => r[1]);
                return (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setViewingSpecs(null)}>
                        <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900" onClick={e => e.stopPropagation()}>
                            <div className="mb-4 flex items-start justify-between gap-4">
                                <div>
                                    <p className="font-mono text-xs font-bold text-primary">{viewingSpecs.code}</p>
                                    <h3 className="text-lg font-bold text-slate-900 dark:text-white">{viewingSpecs.name}</h3>
                                    {viewingSpecs.description && <p className="mt-1 text-sm text-slate-500">{viewingSpecs.description}</p>}
                                </div>
                                <button onClick={() => setViewingSpecs(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"><span className="material-symbols-outlined">close</span></button>
                            </div>
                            {shown.length > 0 ? (
                                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                                    {shown.map(([k, v]) => (
                                        <div key={k} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
                                            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">{k}</p>
                                            <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white">{v}</p>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <p className="text-sm text-slate-500">Sin ficha técnica capturada. Usa "Editar" para agregarla.</p>
                            )}
                            <div className="mt-5">
                                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Fotos del equipo</h4>
                                {normalizePhotos(viewingSpecs.photos).length > 0 ? <PhotoGallery photos={viewingSpecs.photos || []} /> : <p className="text-sm text-slate-400">Sin fotos.</p>}
                            </div>
                            <div className="mt-5">
                                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Curvas</h4>
                                {normalizePhotos(viewingSpecs.curve_photos).length > 0 ? <PhotoGallery photos={viewingSpecs.curve_photos || []} /> : <p className="text-sm text-slate-400">Sin curvas.</p>}
                            </div>
                            <div className="mt-6 flex justify-end gap-2">
                                <button onClick={() => { const p = viewingSpecs; setViewingSpecs(null); openEditForm(p); }} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white">Editar ficha</button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* Products Table */}
            {loading ? (
                <div className="flex justify-center py-12"><div className="h-10 w-10 animate-spin rounded-full border-4 border-primary border-t-transparent" /></div>
            ) : products.length === 0 ? (
                <div className="flex flex-col items-center gap-3 py-12">
                    <span className="material-symbols-outlined text-[48px] text-slate-300">inventory_2</span>
                    <p className="text-sm text-slate-500">No hay productos.</p>
                </div>
            ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200/60 bg-white/50 shadow-sm dark:border-slate-800/60 dark:bg-slate-900/50">
                    <table className="w-full text-sm">
                        <thead className="bg-slate-50/80 dark:bg-slate-800/50">
                            <tr>
                                <th className="px-4 py-3 text-left font-semibold text-slate-500">Estado</th>
                                <th className="px-4 py-3 text-left font-semibold text-slate-500">Código</th>
                                <th className="px-4 py-3 text-left font-semibold text-slate-500">Producto</th>
                                <th className="px-4 py-3 text-center font-semibold text-slate-500">Categoría</th>
                                <th className="px-4 py-3 text-right font-semibold text-slate-500">Stock</th>
                                <th className="px-4 py-3 text-right font-semibold text-slate-500">Mín.</th>
                                <th className="px-4 py-3 text-right font-semibold text-slate-500">Costo Unit.</th>
                                <th className="px-4 py-3 text-right font-semibold text-slate-500">Valor</th>
                                <th className="px-4 py-3 text-center font-semibold text-slate-500">Criticidad</th>
                                <th className="px-4 py-3 text-right font-semibold text-slate-500">Acciones</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {products.map(p => {
                                const status = getStockStatus(p);
                                const conf = STOCK_STATUS_CONFIG[status] || STOCK_STATUS_CONFIG.ok;
                                const areaConf = AREA_COLORS[p.area as InventoryArea] || AREA_COLORS.oficina;
                                const areaIcon = AREA_ICONS[p.area as InventoryArea] || AREA_ICONS.oficina;
                                const areaLabel = AREA_LABELS[p.area as InventoryArea] || AREA_LABELS.oficina;
                                const catIcon = CATEGORY_ICONS[p.category] || CATEGORY_ICONS.otro;
                                const catLabel = CATEGORY_LABELS[p.category] || CATEGORY_LABELS.otro;
                                const critConf = CRITICALITY_COLORS[p.criticality] || CRITICALITY_COLORS.normal;
                                const critLabel = CRITICALITY_LABELS[p.criticality] || CRITICALITY_LABELS.normal;
                                return (
                                    <tr key={p.id} className="group transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/50">
                                        <td className="px-4 py-3">
                                            <span className="text-lg" title={conf.label}>{conf.icon}</span>
                                        </td>
                                        <td className="px-4 py-3 font-mono text-xs font-bold text-primary">{p.code}</td>
                                        <td className="px-4 py-3">
                                            <p className="font-medium text-slate-900 dark:text-white">{p.name}</p>
                                            <div className="flex items-center gap-2 mt-0.5">
                                                {p.location && <span className="text-xs text-slate-400">📍 {p.location}</span>}
                                                <span className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${areaConf.bg} ${areaConf.text}`}>
                                                    <span className="material-symbols-outlined text-[11px]">{areaIcon}</span>
                                                    {areaLabel}
                                                </span>
                                                {p.area === 'equipos_aforo' && (normalizePhotos(p.photos).length + normalizePhotos(p.curve_photos).length) > 0 && (
                                                    <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-400" title="Fotos y curvas">
                                                        <span className="material-symbols-outlined text-[12px]">photo_camera</span>
                                                        {normalizePhotos(p.photos).length + normalizePhotos(p.curve_photos).length}
                                                    </span>
                                                )}
                                            </div>
                                            {p.area === 'equipos_aforo' && summarizeAforoSpecs(p.equipment_specs).length > 0 && (
                                                <p className="mt-0.5 text-[11px] text-indigo-600 dark:text-indigo-400">{summarizeAforoSpecs(p.equipment_specs).join(' · ')}</p>
                                            )}
                                        </td>
                                        <td className="px-4 py-3 text-center">
                                            <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                                                <span className="material-symbols-outlined text-[14px]">{catIcon}</span>
                                                {catLabel}
                                            </span>
                                        </td>
                                        <td className={`px-4 py-3 text-right font-bold ${conf.color}`}>{p.current_stock} <span className="text-xs font-normal text-slate-400">{UNIT_LABELS[p.unit]}</span></td>
                                        <td className="px-4 py-3 text-right text-slate-400">{p.min_stock}</td>
                                        <td className="px-4 py-3 text-right text-slate-600 dark:text-slate-300">{formatCurrencyInv(p.unit_cost)}</td>
                                        <td className="px-4 py-3 text-right font-semibold text-slate-900 dark:text-white">{formatCurrencyInv(p.current_stock * p.unit_cost)}</td>
                                        <td className="px-4 py-3 text-center">
                                            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${critConf.bg} ${critConf.text}`}>{critLabel}</span>
                                        </td>
                                        <td className="px-4 py-3 text-right">
                                            <div className="flex justify-end gap-1">
                                                {p.area === 'equipos_aforo' && (
                                                    <button onClick={e => { e.stopPropagation(); setViewingSpecs(p); }} title="Ficha técnica, fotos y curvas" className="rounded p-1 text-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-900/20">
                                                        <span className="material-symbols-outlined text-[18px]">engineering</span>
                                                    </button>
                                                )}
                                                <button onClick={e => { e.stopPropagation(); setShowMovement(p); }} title="Movimiento" className="rounded p-1 text-sky-500 hover:bg-sky-50 dark:hover:bg-sky-900/20">
                                                    <span className="material-symbols-outlined text-[18px]">swap_vert</span>
                                                </button>
                                                <button onClick={e => { e.stopPropagation(); openEditForm(p); }} title="Editar" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800">
                                                    <span className="material-symbols-outlined text-[18px]">edit</span>
                                                </button>
                                                {canDelete && (
                                                    <button onClick={e => { e.stopPropagation(); handleDelete(p); }} title="Eliminar" className="rounded p-1 text-red-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/20">
                                                        <span className="material-symbols-outlined text-[18px]">delete</span>
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}
