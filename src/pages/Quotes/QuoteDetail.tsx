import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { triggerWaAutomation } from '../../lib/waAutomation';
import {
    Quote,
    QuoteItem,
    QuoteStatus,
    QUOTE_STATUS_LABELS,
    QUOTE_STATUS_COLORS,
    RISK_LABELS,
    formatCurrency,
    numberToWords,
    DEFAULT_POLICIES,
    calculateQuoteTotals,
} from '../../types/quotes';
import CashReceiptModal from '../../components/CashReceiptModal';

export default function QuoteDetail() {
    const { id } = useParams<{ id: string }>();
    const navigate = useNavigate();
    const location = useLocation();
    const [quote, setQuote] = useState<Quote | null>(null);
    const [items, setItems] = useState<QuoteItem[]>([]);
    const [versions, setVersions] = useState<Quote[]>([]);
    const [loading, setLoading] = useState(true);

    const [showSendModal, setShowSendModal] = useState(false);
    const [showCashReceipt, setShowCashReceipt] = useState(false);
    const [sendChannels, setSendChannels] = useState({ whatsapp: true, email: true });
    const [sendingInProgress, setSendingInProgress] = useState(false);
    const [sendResultMsgs, setSendResultMsgs] = useState<string[]>([]);

    // Payment Flow States
    const [quoteInvoice, setQuoteInvoice] = useState<any>(null);
    const [totalPaid, setTotalPaid] = useState(0);
    const [showPaymentForm, setShowPaymentForm] = useState(false);
    const [paymentForm, setPaymentForm] = useState({ amount: '', payment_method: 'transfer' });

    const fetchQuote = useCallback(async () => {
        if (!id) return;
        setLoading(true);
        const { data, error } = await supabase
            .from('quotes')
            .select('*, client:clients(id, company_name, contact_name, email, phone)')
            .eq('id', id)
            .single();

        if (error || !data) { navigate('/quotes'); return; }

        // ── Fallback: si el JOIN no trajo datos completos del cliente, hacer fetch directo ──
        if (data.client_id && (!data.client || !data.client.phone || !data.client.email)) {
            const { data: clientData } = await supabase
                .from('clients')
                .select('id, company_name, contact_name, email, phone')
                .eq('id', data.client_id)
                .single();
            if (clientData) {
                data.client = clientData;
            }
        }

        setQuote(data as Quote);

        if (new URLSearchParams(location.search).get('send') === '1' && data.status === 'draft') {
            setShowSendModal(true);
            navigate(`/quotes/${id}`, { replace: true });
        }

        // Fetch items
        const { data: itemsData } = await supabase.from('quote_items').select('*').eq('quote_id', id).order('sort_order');
        setItems(itemsData || []);

        // Fetch versions (quotes with same parent or this as parent)
        if (data.parent_quote_id) {
            const { data: vers } = await supabase.from('quotes').select('id, quote_number, version, status, total, created_at')
                .or(`id.eq.${data.parent_quote_id},parent_quote_id.eq.${data.parent_quote_id}`)
                .order('version');
            setVersions((vers as Quote[]) || []);
        } else {
            const { data: vers } = await supabase.from('quotes').select('id, quote_number, version, status, total, created_at')
                .eq('parent_quote_id', id)
                .order('version');
            setVersions((vers as Quote[]) || []);
        }

        // Fetch related invoice (generated when approved)
        if (data.status === 'approved') {
            const invNum = `F-${data.quote_number.replace('COT-', '')}`;
            const { data: invData } = await supabase.from('invoices').select('*').eq('invoice_number', invNum).maybeSingle();
            setQuoteInvoice(invData);
            if (invData) {
                const { data: paymentsData } = await supabase.from('payments').select('amount').eq('invoice_id', invData.id);
                const paid = (paymentsData || []).reduce((acc: number, p: any) => acc + Number(p.amount), 0);
                setTotalPaid(paid);
            }
        }

        setLoading(false);
    }, [id, navigate]);

    useEffect(() => { fetchQuote(); }, [fetchQuote]);

    const handleStatusChange = async (newStatus: QuoteStatus) => {
        if (!quote) return;
        const updates: Record<string, unknown> = { status: newStatus };
        if (newStatus === 'approved') {
            updates.approved_at = new Date().toISOString();
            updates.approved_by = 'Admin';
        }
        await supabase.from('quotes').update(updates).eq('id', quote.id);

        // → Pipeline Sync: Mapear status de cotización a etapa del pipeline
        const statusToPipelineStage: Record<string, string> = {
            sent: 'quoting',
            negotiation: 'negotiation',
            approved: 'closed_won',
            rejected: 'closed_lost',
        };
        const pipelineStage = statusToPipelineStage[newStatus];
        const probabilityMap: Record<string, number> = {
            sent: 40, negotiation: 60, approved: 100, rejected: 0,
        };

        if (pipelineStage && quote.client_id) {
            // Try to find linked opportunity (by opportunity_id or by client)
            let oppId = quote.opportunity_id;
            if (!oppId) {
                const { data: existingOpp } = await supabase.from('sales_opportunities')
                    .select('id').eq('client_id', quote.client_id)
                    .not('stage', 'in', '("closed_won","closed_lost")')
                    .order('created_at', { ascending: false }).limit(1).maybeSingle();
                oppId = existingOpp?.id || null;
            }

            if (oppId) {
                await supabase.from('sales_opportunities').update({
                    stage: pipelineStage,
                    probability: probabilityMap[newStatus] ?? 50,
                    estimated_value: quote.total,
                }).eq('id', oppId);
                // Link if not already linked
                if (!quote.opportunity_id) {
                    await supabase.from('quotes').update({ opportunity_id: oppId }).eq('id', quote.id);
                }
            } else {
                // Create new opportunity
                const { data: newOpp } = await supabase.from('sales_opportunities').insert({
                    client_id: quote.client_id,
                    title: quote.title,
                    estimated_value: quote.total,
                    probability: probabilityMap[newStatus] ?? 50,
                    stage: pipelineStage,
                }).select().single();
                if (newOpp) {
                    await supabase.from('quotes').update({ opportunity_id: newOpp.id }).eq('id', quote.id);
                }
            }
        }

        if (newStatus === 'approved') {
            // → M8: Notify Sales Team Space
            const { data: spaces } = await supabase.from('spaces')
                .select('id').ilike('name', '%venta%').limit(1);
            if (spaces && spaces.length > 0) {
                await supabase.from('messages').insert({
                    space_id: spaces[0].id,
                    sender_id: '12345678-1234-1234-1234-123456789012', // System or Admin
                    content: `✅ ¡La cotización **${quote.quote_number}** para **${quote.client?.company_name || 'Cliente'}** ha sido **APROBADA** por ${formatCurrency(quote.total)}!`,
                    message_type: 'text'
                });
            }
            // → M6: Create Draft Invoice
            const { data: invoice } = await supabase.from('invoices').insert({
                client_id: quote.client_id,
                project_id: null, // Not yet a project
                invoice_number: `F-${quote.quote_number.replace('COT-', '')}`,
                issue_date: new Date().toISOString().split('T')[0],
                due_date: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
                subtotal: quote.subtotal + quote.margin_amount - quote.discount_amount,
                tax_amount: quote.tax_amount,
                total: quote.total,
                amount_paid: 0,
                balance: quote.total,
                status: 'draft',
                currency: 'MXN',
                notes: `Factura generada automáticamente desde cotización ${quote.quote_number}`
            }).select().single();
            if (invoice) {
                alert(`Generada factura en borrador: ${invoice.invoice_number} (Módulo M6)`);
            }

            // → Trigger WA Automation: Cotización Aprobada / Proyecto Ganado
            triggerWaAutomation({
                module: 'quotes',
                event: 'approved',
                record: {
                    quote_number: quote.quote_number,
                    client_name: quote.client?.company_name || '',
                    total_amount: formatCurrency(quote.total),
                    title: quote.title,
                },
                referenceId: quote.id,
            });
        }

        fetchQuote();
    };

    const handleNewVersion = async () => {
        if (!quote) return;
        const parentId = quote.parent_quote_id || quote.id;

        // Get parent's base quote number
        const { data: parentData } = await supabase.from('quotes')
            .select('quote_number')
            .eq('id', parentId)
            .maybeSingle();

        if (!parentData) {
            alert('No se pudo encontrar la cotización original');
            return;
        }

        // Strip any existing -vN suffix to get the clean base number
        const baseNumber = parentData.quote_number.split('-v')[0];

        // Fetch ALL quote_numbers in this version family to find true max
        const { data: familyQuotes } = await supabase.from('quotes')
            .select('quote_number')
            .or(`id.eq.${parentId},parent_quote_id.eq.${parentId}`);

        // Parse version numbers from quote_numbers like COT-2026-0012-v3
        let maxVersion = 1;
        const versionRegex = new RegExp(`^${baseNumber.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-v(\\d+)$`);
        if (familyQuotes) {
            for (const q of familyQuotes) {
                const m = q.quote_number.match(versionRegex);
                if (m) {
                    const v = parseInt(m[1], 10);
                    if (v > maxVersion) maxVersion = v;
                }
            }
        }
        const newVersion = maxVersion + 1;
        const quoteNumber = `${baseNumber}-v${newVersion}`;

        const { data: newQ, error } = await supabase.from('quotes').insert({
            ...Object.fromEntries(Object.entries(quote).filter(([k]) =>
                !['id', 'created_at', 'updated_at', 'client', 'items', 'versions', 'quote_number', 'version', 'parent_quote_id', 'status', 'approved_by', 'approved_at'].includes(k)
            )),
            quote_number: quoteNumber,
            version: newVersion,
            parent_quote_id: parentId,
            status: 'draft',
        }).select().single();

        if (error || !newQ) { alert('Error: ' + (error?.message || '')); return; }

        // Copy items
        if (items.length > 0) {
            await supabase.from('quote_items').insert(
                items.map(item => ({
                    quote_id: newQ.id,
                    service_id: item.service_id,
                    product_id: item.product_id,
                    description: item.description,
                    quantity: item.quantity,
                    unit: item.unit,
                    unit_price: item.unit_price,
                    subtotal: item.subtotal,
                    sort_order: item.sort_order,
                }))
            );
        }

        navigate(`/quotes/${newQ.id}`);
    };

    const handleAddPayment = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!quote || !quoteInvoice) return;

        const amount = parseFloat(paymentForm.amount);
        if (isNaN(amount) || amount <= 0) { alert('Monto inválido'); return; }

        try {
            // 1. Insert Payment
            const { data: payment, error: payErr } = await supabase.from('payments').insert({
                invoice_id: quoteInvoice.id,
                amount,
                payment_method: paymentForm.payment_method,
                payment_date: new Date().toISOString().split('T')[0],
                notes: `Anticipo registrado desde cotización ${quote.quote_number}`,
            }).select().single();
            if (payErr) throw payErr;

            // 2. Update Invoice balance and status
            const newPaid = totalPaid + amount;
            const newBalance = quoteInvoice.total - newPaid;
            const newStatus = newBalance <= 0 ? 'paid' : 'partial';

            const { error: invErr } = await supabase.from('invoices').update({
                amount_paid: newPaid,
                balance: newBalance,
                status: newStatus
            }).eq('id', quoteInvoice.id);
            if (invErr) throw invErr;

            // 3. Auto-convert to project
            alert('¡Anticipo registrado con éxito! Creando el proyecto...');
            
            // ─── START AUTOMATION: WhatsApp Notificación de Anticipo ───
            triggerWaAutomation({
                module: 'quotes',
                event: 'payment_received',
                record: {
                    quote_number: quote.quote_number,
                    client_name: quote.client?.company_name || 'Cliente',
                    amount: formatCurrency(quote.total),
                    payment_amount: formatCurrency(amount),
                    title: quote.title,
                },
                referenceId: quote.id,
            });
            // ─── END AUTOMATION ───
            
            await handleConvertToProject(true); // Pass flag to indicate paid

        } catch (err: any) {
            console.error('Error adding payment:', err);
            alert('Error al registrar pago: ' + err.message);
        }
    };

    const handleConvertToProject = async (hasPayment = false) => {
        if (!quote) return;

        // Generate Project Number — find highest existing number to avoid duplicates
        const year = new Date().getFullYear();
        const yearPrefix = `PRY-${year}-`;
        const { data: existingProjects } = await supabase
            .from('projects')
            .select('project_number')
            .like('project_number', `${yearPrefix}%`)
            .order('project_number', { ascending: false })
            .limit(1);
        
        let nextNum = 1;
        if (existingProjects && existingProjects.length > 0) {
            const lastNum = parseInt(existingProjects[0].project_number.replace(yearPrefix, ''), 10);
            if (!isNaN(lastNum)) nextNum = lastNum + 1;
        }
        const projectNumber = `${yearPrefix}${String(nextNum).padStart(4, '0')}`;

        // → M3: Auto-create Project
        const { data: project, error: projErr } = await supabase.from('projects').insert({
            project_number: projectNumber,
            client_id: quote.client_id,
            quote_id: quote.id,
            title: `Proyecto: ${quote.title}`,
            description: quote.description || `Proyecto derivado de la cotización ${quote.quote_number}`,
            status: hasPayment ? 'preparation' : 'pending',
            priority: 'normal',
            start_date: new Date().toISOString().split('T')[0],
            estimated_days: quote.estimated_days || 30,
            quoted_amount: quote.total,
            project_manager: 'Admin',
        }).select().single();

        if (projErr) {
            console.error('Error creating project:', projErr);
            alert('Error al crear el proyecto: ' + projErr.message);
            return;
        }

        // update quote status to converted and link to project
        await supabase.from('quotes').update({ status: 'converted', converted_project_id: project?.id }).eq('id', quote.id);

        // Also link to opportunity if exists
        if (quote.opportunity_id) {
            await supabase.from('sales_opportunities').update({ stage: 'closed_won' }).eq('id', quote.opportunity_id);
        }

        // Link invoice to the project
        if (quoteInvoice) {
            await supabase.from('invoices').update({ project_id: project.id }).eq('id', quoteInvoice.id);
        }

        // → M8: Auto-create Space for the Project
        if (project && quote.client) {
            await supabase.from('spaces').insert({
                name: `${quote.client.company_name} - ${quote.title.substring(0, 20)}`,
                description: `Espacio de coordinación para el proyecto ${projectNumber} (${quote.client.company_name})`,
                space_type: 'project',
                icon: 'engineering',
                project_id: project.id,
                created_by: 'Sistema' // Or current user UUID
            });

            // → M8: Checklist como tareas asignadas desde Plantillas Automáticas
            const { data: stmts } = await supabase.from('system_settings').select('value').eq('key', 'task_templates').single();
            const templates: any[] = stmts?.value || [];
            const activeTemplate = templates.find((t: any) => t.project_type === quote.work_type);

            let tasksToInsert: any[] = [];
            
            if (activeTemplate && activeTemplate.tasks && activeTemplate.tasks.length > 0) {
                // Fetch assigned users to get phone numbers for WhatsApp
                const userIds = Array.from(new Set(activeTemplate.tasks.map((t: any) => t.assigned_to_id)));
                const { data: usersData } = await supabase.from('app_users').select('id, phone').in('id', userIds as string[]);
                const usersMap = new Map(usersData?.map((u: any) => [u.id, u.phone]) || []);

                activeTemplate.tasks.forEach((t: any) => {
                    const dueDate = new Date();
                    dueDate.setDate(dueDate.getDate() + (t.days_to_due || 0));
                    
                    tasksToInsert.push({
                        title: `${t.title}`,
                        description: `Tarea automática para el proyecto ${projectNumber}. (Derivado de la cotización ${quote.quote_number})`,
                        assigned_to: t.assigned_to_name || 'Admin', // Nota: team_tasks usa string. Si usa uuid en el futuro cambiar a t.assigned_to_id
                        due_date: dueDate.toISOString().split('T')[0],
                        project_id: project.id,
                        priority: 'normal',
                        status: 'pending' // Asumimos estado pendiente
                    });

                    // Notificación silenciosa a WhatsApp (Fire and Forget)
                    const phone = usersMap.get(t.assigned_to_id);
                    if (phone) {
                        fetch('/api/whatsapp-send', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                to: phone,
                                type: 'text',
                                text: `🔔 *Nueva Tarea Asignada*\n\nHola ${t.assigned_to_name},\nSe te ha asignado una nueva tarea para el proyecto *${projectNumber}*:\n📌 *${t.title}*\n⏳ Límite: ${dueDate.toISOString().split('T')[0]}\n\nIngresa al Sistema NDI para más detalles y marcarla como completada.`
                            })
                        }).catch(e => console.error('Error enviando WA a', t.assigned_to_name, e));
                    }
                });
            } else {
                // Fallback default tasks Si no existe plantilla
                const dueDate = new Date();
                dueDate.setDate(dueDate.getDate() + 3);
                const formattedDueDate = dueDate.toISOString().split('T')[0];

                tasksToInsert = [
                    {
                        title: `Checklist M3: Administrativo/Facturación para ${projectNumber}`,
                        description: 'Validar anticipos, contratos y trámites administrativos antes de iniciar obra.',
                        assigned_to: 'Admin',
                        due_date: formattedDueDate,
                        project_id: project.id,
                        priority: 'high',
                    },
                    {
                        title: `Checklist M4: Materiales y Almacén para ${projectNumber}`,
                        description: 'Preparar y apartar materiales en inventario (M4).',
                        assigned_to: 'Admin',
                        due_date: formattedDueDate,
                        project_id: project.id,
                        priority: 'high',
                    }
                ];
            }

            if (tasksToInsert.length > 0) {
                await supabase.from('team_tasks').insert(tasksToInsert);
            }
        }

        // → Trigger WA Automation: Proyecto creado desde cotización
        if (project) {
            triggerWaAutomation({
                module: 'projects',
                event: 'created',
                record: {
                    title: `Proyecto: ${quote.title}`,
                    project_number: projectNumber,
                    client_name: quote.client?.company_name || '',
                    status_label: 'Planeación',
                    project_manager: 'Admin',
                },
                referenceId: project.id,
            });
        }

        alert('¡Cotización convertida a proyecto exitosamente! (M3 y M8 actualizados con tareas generadas)');
        navigate('/projects');
    };

    const generatePDFDocument = async () => {
        if (!quote) return null;
        try {
            const { default: jsPDF } = await import('jspdf');
            const { default: autoTable } = await import('jspdf-autotable');

            const doc = new jsPDF();
            const pageWidth = doc.internal.pageSize.getWidth();
            const pageHeight = doc.internal.pageSize.getHeight();
            const marginL = 14;
            const marginR = pageWidth - 14;
            const contentWidth = marginR - marginL;

            // ─── HEADER: Logo + Company Name ───
            // Load logo
            let logoImg: HTMLImageElement | null = null;
            try {
                logoImg = await new Promise((resolve, reject) => {
                    const img = new window.Image();
                    img.src = '/logo.png';
                    img.onload = () => resolve(img);
                    img.onerror = () => reject();
                });
            } catch (e) { 
                console.warn('Logo no encontrado'); 
            }

            let y = 10;
            if (logoImg) {
                const ratio = logoImg.height / logoImg.width;
                const logoW = 40;
                const logoH = logoW * ratio;
                doc.addImage(logoImg, 'PNG', marginL, y, logoW, Math.min(logoH, 30));
                y = Math.max(y + logoH + 5, 45);
            } else {
                doc.setFontSize(18);
                doc.setFont('helvetica', 'bold');
                doc.setTextColor(19, 60, 90);
                doc.text('NÚCLEO DE INGENIERÍA', marginL, 25);
                y = 35;
            }

            // ─── CLIENT INFO (matching Excel format) ───
            doc.setFontSize(10);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(30, 30, 30);

            const clientName = quote.client?.company_name || 'N/A';
            const contactName = quote.client?.contact_name || '';
            const address = quote.client_address || 'CONOCIDO';
            const propertyName = quote.property_name || '';

            doc.text(`Empresa: ${clientName}`, marginL, y); y += 6;
            doc.text(`Atención a: ${contactName}`, marginL, y); y += 6;
            doc.text(`Domicilio: ${address}`, marginL, y); y += 6;
            if (propertyName) {
                doc.text(`Nombre del predio: ${propertyName}`, marginL, y); y += 6;
            }

            // Date
            doc.setFont('helvetica', 'normal');
            const dateStr = new Date(quote.created_at).toLocaleDateString('es-MX', { 
                day: '2-digit', month: 'long', year: 'numeric' 
            }).toUpperCase();
            doc.text(dateStr, marginL, y); y += 4;

            // "P r e s e n t e"
            doc.setFont('helvetica', 'italic');
            doc.setFontSize(9);
            doc.text('P r e s e n t e', marginL, y); y += 6;

            // Intro text
            if (quote.intro_text) {
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(9);
                const introLines = doc.splitTextToSize(quote.intro_text, contentWidth);
                doc.text(introLines, marginL, y);
                y += introLines.length * 4.5 + 4;
            }

            // ─── ITEMS TABLE (Cant. | Descripción | Precio Unitario | Importe Total) ───
            const itemsSuma = items.reduce((sum, item) => sum + item.subtotal, 0);
            
            // Distribute margin + operational costs proportionally across each item
            // sumaValue = what the client pays before IVA (includes margin & operational costs)
            // Note: quote.subtotal already includes quote.margin_amount
            const sumaValue = quote.subtotal - quote.discount_amount;
            // multiplier to scale each item's price to include the prorrated margin
            const prorateMultiplier = itemsSuma > 0 ? sumaValue / itemsSuma : 1;

            const tableBody: any[] = items.map(item => {
                const clientUnitPrice = item.unit_price * prorateMultiplier;
                const clientSubtotal = item.subtotal * prorateMultiplier;
                return [
                    item.quantity.toString(),
                    item.description,
                    formatCurrency(clientUnitPrice),
                    formatCurrency(clientSubtotal),
                ];
            });

            autoTable(doc, {
                startY: y,
                head: [['Cant.', 'Descripción', 'Precio Unitario', 'Importe Total']],
                body: tableBody,
                headStyles: { 
                    fillColor: [19, 60, 90], 
                    textColor: [255, 255, 255], 
                    fontStyle: 'bold', 
                    fontSize: 9,
                    halign: 'center',
                },
                bodyStyles: { fontSize: 8.5, cellPadding: 3 },
                columnStyles: {
                    0: { cellWidth: 15, halign: 'center' },
                    1: { cellWidth: 'auto' },
                    2: { cellWidth: 30, halign: 'right' },
                    3: { cellWidth: 32, halign: 'right', fontStyle: 'bold' },
                },
                alternateRowStyles: { fillColor: [248, 250, 252] },
                margin: { left: marginL, right: 14 },
            });

            let tableEndY = (doc as any).lastAutoTable?.finalY || y + 30;

            // ─── TOTALS: Suma → IVA 16% → Total (matching Excel exactly) ───
            const taxRate = quote.tax_percent || 16;
            const ivaAmount = quote.tax_amount;
            const totalFinal = quote.total;

            let ty = tableEndY + 4;
            const totalsX = marginR - 80;

            // Check page break for totals
            if (ty + 35 > pageHeight - 60) {
                doc.addPage();
                ty = 20;
            }

            doc.setFontSize(10);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(30, 30, 30);

            // Suma
            doc.text('Suma:', totalsX, ty);
            doc.text(formatCurrency(sumaValue), marginR, ty, { align: 'right' });
            ty += 7;

            // IVA
            doc.text(`Iva ${taxRate}%:`, totalsX, ty);
            doc.text(formatCurrency(ivaAmount), marginR, ty, { align: 'right' });
            ty += 7;

            // Total line
            doc.setDrawColor(19, 60, 90);
            doc.setLineWidth(0.8);
            doc.line(totalsX, ty - 2, marginR, ty - 2);
            doc.setFontSize(12);
            doc.text('Total:', totalsX, ty + 4);
            doc.setTextColor(19, 60, 90);
            doc.text(formatCurrency(totalFinal), marginR, ty + 4, { align: 'right' });
            ty += 12;

            // ─── MONTO EN LETRA ───
            doc.setFontSize(8);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(80, 80, 80);
            const montoLetra = numberToWords(totalFinal);
            const letraLines = doc.splitTextToSize(montoLetra, contentWidth);
            doc.text(letraLines, marginL, ty);
            ty += letraLines.length * 4 + 6;

            // ─── POLÍTICAS (matching Excel sections) ───
            const addPolicySection = (title: string, lines: string[]) => {
                if (ty + 8 + lines.length * 4 > pageHeight - 15) {
                    doc.addPage();
                    ty = 20;
                }
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(9);
                doc.setTextColor(30, 30, 30);
                doc.text(title, marginL, ty);
                ty += 5;
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(8);
                doc.setTextColor(60, 60, 60);
                lines.forEach(line => {
                    const wrapped = doc.splitTextToSize(line, contentWidth);
                    if (ty + wrapped.length * 3.5 > pageHeight - 15) {
                        doc.addPage();
                        ty = 20;
                    }
                    doc.text(wrapped, marginL, ty);
                    ty += wrapped.length * 3.5 + 1;
                });
                ty += 3;
            };

            // Políticas de Precio
            const tcText = quote.exchange_rate ? ` T.C. ${quote.exchange_rate.toFixed(2)}` : '';
            const priceLines = [
                `Precios sujetos a cambio sin previo aviso.${tcText}`,
                `La presente cotización tiene una vigencia de ${quote.valid_until ? new Date(quote.valid_until).toLocaleDateString('es-MX') : '10 días naturales'}.`,
                'Los modelos y características pueden variar.',
            ];
            addPolicySection('Políticas de Precio y Restricciones:', priceLines);

            // Políticas de Garantía
            const warrantyLines = quote.warranty_text 
                ? [quote.warranty_text]
                : DEFAULT_POLICIES.warranty;
            addPolicySection('Políticas de Garantía:', warrantyLines);

            // Políticas de Entrega
            const deliveryLines = [
                `Tiempo de entrega del sistema: De ${quote.delivery_days || '10 DIAS HABILES'} salvo previa venta, una vez dado el pago.`,
                'Tiempo de instalación: no definida, previa calendarización de la misma.',
            ];
            addPolicySection('Políticas de Entrega e Instalación:', deliveryLines);

            // Políticas de Pago
            const paymentLines = [
                `Forma de Pago: ${quote.payment_terms || '70% AL CONTRATAR 30% AL FINALIZAR'}`,
                ...DEFAULT_POLICIES.payment,
            ];
            addPolicySection('Políticas y Medios de Pago:', paymentLines);

            // Closing text
            if (ty + 12 > pageHeight - 15) {
                doc.addPage();
                ty = 20;
            }
            doc.setFont('helvetica', 'italic');
            doc.setFontSize(8);
            doc.setTextColor(60, 60, 60);
            const closingLines = doc.splitTextToSize(DEFAULT_POLICIES.closing, contentWidth);
            doc.text(closingLines, marginL, ty);

            return doc;
        } catch (err) {
            console.error('PDF error:', err);
            return null;
        }
    };

    const handleGeneratePDF = async () => {
        const doc = await generatePDFDocument();
        if (doc) {
            doc.save(`${quote?.title}.pdf`);
        } else {
            alert('Error generando PDF. Verifica que jspdf esté instalado.');
        }
    };

    const handleConfirmSend = async () => {
        if (!quote) return;
        if (!sendChannels.whatsapp && !sendChannels.email) {
            alert('Selecciona al menos un canal de envío.');
            return;
        }

        setSendingInProgress(true);
        setSendResultMsgs([]);

        try {
            const doc = await generatePDFDocument();
            if (!doc) throw new Error('No se pudo construir el PDF en memoria');
            const base64Pdf = doc.output('datauristring');
            const filename = `${quote.title}.pdf`;

            const promises: Promise<string>[] = [];

            if (sendChannels.email && quote.client?.email) {
                promises.push(
                    fetch('/api/send-email', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            to: quote.client.email,
                            subject: `Cotización ${quote.quote_number} - Núcleo de Ingeniería`,
                            html: `<h3>Hola ${quote.client.contact_name || ''},</h3><p>Adjunto encontrarás tu cotización <strong>${quote.quote_number}</strong> por el servicio de <strong>${quote.title}</strong>.</p><p>Saludos cordiales,<br/>Equipo Núcleo de Ingeniería</p>`,
                            attachments: [{ filename, content: base64Pdf }]
                        })
                    }).then(res => res.json()).then(data => data.success ? '✅ Correo enviado con éxito' : `❌ Correo falló: ${data.message}`)
                );
            }

            if (sendChannels.whatsapp && quote.client?.phone) {
                // Usar el total real calculado en la cotización
                const clientTotal = quote.total;

                promises.push(
                    fetch('/api/whatsapp-send-quote', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            to: quote.client.phone,
                            base64Pdf,
                            filename,
                            // Variables de la plantilla "alerta_cotizacion_enviada"
                            client_name: quote.client.contact_name || quote.client.company_name || 'Cliente',
                            quote_number: quote.quote_number,
                            total: formatCurrency(clientTotal),
                            description: quote.title || 'Servicio de ingeniería',
                            estimated_days: quote.estimated_days || 10,
                        })
                    }).then(res => res.json()).then(data => data.success ? '✅ WhatsApp enviado con éxito' : `❌ WhatsApp falló: ${data.message}`)
                );
            }

            const results = await Promise.all(promises);
            setSendResultMsgs(results);

            // Registrar actividad en el CRM
            await supabase.from('client_activities').insert({
                client_id: quote.client_id,
                activity_type: 'quote',
                title: `Cotización ${quote.quote_number} enviada`,
                description: `Enviada a: ${quote.client?.contact_name || 'N/A'}.\nCanales utilizados y status:\n${results.join('\n')}`
            });

            // Automáticamente cambiar estado a enviado y pipeline
            handleStatusChange('sent');

        } catch (error: any) {
            console.error('Error in handleConfirmSend:', error);
            setSendResultMsgs([`❌ Error Crítico: ${error.message}`]);
        } finally {
            setSendingInProgress(false);
        }
    };

    if (loading || !quote) {
        return (
            <div className="flex flex-1 items-center justify-center p-8">
                <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary border-t-transparent" />
            </div>
        );
    }

    return (
        <div className="flex flex-1 flex-col gap-6 p-8">
            {/* Back + Actions */}
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div className="flex items-center gap-4">
                    <button onClick={() => navigate('/quotes')}
                        className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        <span className="material-symbols-outlined text-[20px]">arrow_back</span>
                        Volver
                    </button>
                    <div>
                        <h2 className="text-xl font-bold text-slate-900 dark:text-white">{quote.quote_number}</h2>
                        <p className="text-sm text-slate-500">{quote.title} · v{quote.version}</p>
                    </div>
                    <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${QUOTE_STATUS_COLORS[quote.status].bg} ${QUOTE_STATUS_COLORS[quote.status].text}`}>
                        {QUOTE_STATUS_LABELS[quote.status]}
                    </span>
                </div>
                <div className="flex flex-wrap gap-2">
                    <button onClick={handleGeneratePDF}
                        className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        <span className="material-symbols-outlined text-[18px]">picture_as_pdf</span>
                        Descargar PDF
                    </button>
                    <button onClick={() => setShowCashReceipt(true)}
                        className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-medium text-emerald-700 shadow-sm hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-300">
                        <span className="material-symbols-outlined text-[18px]">receipt_long</span>
                        Recibo Efectivo
                    </button>
                    <button onClick={() => navigate(`/quotes/${quote.id}/edit`)}
                        className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        <span className="material-symbols-outlined text-[18px]">edit</span>
                        Editar
                    </button>
                    <button onClick={handleNewVersion}
                        className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        <span className="material-symbols-outlined text-[18px]">content_copy</span>
                        Nueva Versión
                    </button>
                    {quote.status === 'draft' && (
                        <button onClick={() => setShowSendModal(true)}
                            className="flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-sky-600">
                            <span className="material-symbols-outlined text-[18px]">send</span>
                            Enviar
                        </button>
                    )}
                    {(quote.status === 'sent' || quote.status === 'negotiation') && (
                        <>
                            <button onClick={() => handleStatusChange('negotiation')}
                                className="flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-amber-600">
                                <span className="material-symbols-outlined text-[18px]">handshake</span>
                                Negociación
                            </button>
                            <button onClick={() => handleStatusChange('approved')}
                                className="flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-600">
                                <span className="material-symbols-outlined text-[18px]">check_circle</span>
                                Aprobar
                            </button>
                            <button onClick={() => handleStatusChange('rejected')}
                                className="flex items-center gap-2 rounded-lg bg-red-500 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-red-600">
                                <span className="material-symbols-outlined text-[18px]">cancel</span>
                                Rechazar
                            </button>
                        </>
                    )}
                    {quote.status === 'approved' && !quote.converted_project_id && (
                        <button onClick={() => handleConvertToProject(false)}
                            className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200">
                            <span className="material-symbols-outlined text-[18px]">skip_next</span>
                            Omitir Anticipo (Crédito)
                        </button>
                    )}
                </div>
            </div>

            {/* Bloque de Anticipo Requerido */}
            {quote.status === 'approved' && !quote.converted_project_id && quoteInvoice && (
                <div className="rounded-xl border-2 border-primary bg-primary/5 p-6 shadow-sm dark:border-primary/50 dark:bg-primary/10">
                    <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-6">
                        <div>
                            <div className="flex items-center gap-2 mb-2">
                                <span className="material-symbols-outlined text-primary text-[28px]">payments</span>
                                <h3 className="text-xl font-bold text-slate-900 dark:text-white">Anticipo Requerido</h3>
                            </div>
                            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-xl">
                                La cotización ha sido aprobada y se generó la factura en borrador <strong>{quoteInvoice.invoice_number}</strong>. Para convertir esta cotización en un proyecto operativo y asignar tareas al equipo, registra el anticipo.
                            </p>
                        </div>

                        {!showPaymentForm ? (
                            <button onClick={() => setShowPaymentForm(true)}
                                className="flex items-center justify-center gap-2 rounded-xl bg-primary px-6 py-3 font-bold text-white shadow-lg shadow-primary/30 transition-all hover:-translate-y-0.5 hover:shadow-primary/40 whitespace-nowrap">
                                <span className="material-symbols-outlined">add_card</span>
                                Registrar Pago / Anticipo
                            </button>
                        ) : (
                            <form onSubmit={handleAddPayment} className="flex flex-col gap-3 rounded-lg border border-primary/20 bg-white p-4 shadow-sm dark:bg-slate-900 md:w-80">
                                <div>
                                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Monto del Anticipo</label>
                                    <div className="relative mt-1">
                                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500">$</span>
                                        <input type="number" step="0.01" required value={paymentForm.amount}
                                            onChange={e => setPaymentForm({ ...paymentForm, amount: e.target.value })}
                                            className="w-full rounded-md border border-slate-300 pl-8 pr-3 py-2 text-sm focus:border-primary focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                                            placeholder="0.00" />
                                    </div>
                                </div>
                                <div>
                                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Método de Pago</label>
                                    <select value={paymentForm.payment_method} onChange={e => setPaymentForm({ ...paymentForm, payment_method: e.target.value })}
                                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-primary focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                                        <option value="transfer">Transferencia</option>
                                        <option value="cash">Efectivo</option>
                                        <option value="check">Cheque</option>
                                    </select>
                                </div>
                                <div className="flex gap-2 mt-2">
                                    <button type="button" onClick={() => setShowPaymentForm(false)} className="flex-1 rounded-md border border-slate-300 py-2 text-sm font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">Cancelar</button>
                                    <button type="submit" className="flex-1 rounded-md bg-emerald-500 py-2 text-sm font-medium text-white hover:bg-emerald-600">Guardar Pago</button>
                                </div>
                            </form>
                        )}
                    </div>
                </div>
            )}

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                {/* Main content */}
                <div className="flex flex-col gap-6 lg:col-span-2">
                    {/* Client & General */}
                    <div className="rounded-xl border border-slate-200/60 bg-white/50 p-6 shadow-sm dark:border-slate-800/60 dark:bg-slate-900/50">
                        <h3 className="mb-4 text-sm font-bold text-slate-900 dark:text-white">Información General</h3>
                        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 text-sm">
                            <div><span className="text-xs text-slate-400 block">Cliente</span><span className="font-medium text-slate-900 dark:text-white">{quote.client?.company_name || '—'}</span></div>
                            <div><span className="text-xs text-slate-400 block">Contacto</span><span className="font-medium text-slate-900 dark:text-white">{quote.client?.contact_name || '—'}</span></div>
                            <div><span className="text-xs text-slate-400 block">Domicilio</span><span className="font-medium text-slate-900 dark:text-white">{quote.client_address || '—'}</span></div>
                            {quote.property_name && <div><span className="text-xs text-slate-400 block">Nombre del Predio</span><span className="font-medium text-slate-900 dark:text-white">{quote.property_name}</span></div>}
                            <div><span className="text-xs text-slate-400 block">Tipo de Trabajo</span><span className="font-medium text-slate-900 dark:text-white">{quote.work_type || '—'}</span></div>
                            <div><span className="text-xs text-slate-400 block">Profundidad</span><span className="font-medium text-slate-900 dark:text-white">{quote.well_depth ? `${quote.well_depth}m` : '—'}</span></div>
                            <div><span className="text-xs text-slate-400 block">HP Motor</span><span className="font-medium text-slate-900 dark:text-white">{quote.motor_hp || '—'}</span></div>
                            <div><span className="text-xs text-slate-400 block">Distancia</span><span className="font-medium text-slate-900 dark:text-white">{quote.distance_km ? `${quote.distance_km} km` : '—'}</span></div>
                            <div><span className="text-xs text-slate-400 block">Riesgo</span><span className="font-medium text-slate-900 dark:text-white">{RISK_LABELS[quote.risk_level]}</span></div>
                            <div><span className="text-xs text-slate-400 block">Personal</span><span className="font-medium text-slate-900 dark:text-white">{quote.crew_size}</span></div>
                            <div><span className="text-xs text-slate-400 block">Días Estimados</span><span className="font-medium text-slate-900 dark:text-white">{quote.estimated_days}</span></div>
                            <div><span className="text-xs text-slate-400 block">Vigencia</span><span className="font-medium text-slate-900 dark:text-white">{quote.valid_until ? new Date(quote.valid_until).toLocaleDateString('es-MX') : '—'}</span></div>
                        </div>
                        {/* Condiciones Comerciales */}
                        <div className="mt-4 grid grid-cols-2 gap-4 md:grid-cols-3 text-sm border-t border-slate-200 pt-4 dark:border-slate-700">
                            <div><span className="text-xs text-slate-400 block">Forma de Pago</span><span className="font-medium text-slate-900 dark:text-white">{quote.payment_terms || '70% AL CONTRATAR 30% AL FINALIZAR'}</span></div>
                            <div><span className="text-xs text-slate-400 block">Tiempo de Entrega</span><span className="font-medium text-slate-900 dark:text-white">{quote.delivery_days || '10 DIAS HABILES'}</span></div>
                            {quote.exchange_rate && <div><span className="text-xs text-slate-400 block">Tipo de Cambio</span><span className="font-medium text-slate-900 dark:text-white">T.C. {quote.exchange_rate}</span></div>}
                        </div>
                        {quote.description && <p className="mt-4 text-sm text-slate-600 dark:text-slate-400">{quote.description}</p>}
                    </div>

                    {/* Items Table */}
                    <div className="rounded-xl border border-slate-200/60 bg-white/50 shadow-sm dark:border-slate-800/60 dark:bg-slate-900/50">
                        <div className="p-4 border-b border-slate-200 dark:border-slate-800">
                            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Conceptos</h3>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead className="bg-slate-50/50 dark:bg-slate-800/50">
                                    <tr>
                                        <th className="px-4 py-3 text-left font-semibold text-slate-500">#</th>
                                        <th className="px-4 py-3 text-left font-semibold text-slate-500">Concepto</th>
                                        <th className="px-4 py-3 text-center font-semibold text-slate-500">Cant.</th>
                                        <th className="px-4 py-3 text-center font-semibold text-slate-500">Unidad</th>
                                        <th className="px-4 py-3 text-right font-semibold text-slate-500">P. Unit.</th>
                                        <th className="px-4 py-3 text-right font-semibold text-slate-500">Subtotal</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                    {items.map((item, idx) => (
                                        <tr key={item.id}>
                                            <td className="px-4 py-3 text-slate-400">{idx + 1}</td>
                                            <td className="px-4 py-3 font-medium text-slate-900 dark:text-white">
                                                <div className="flex items-center gap-2">
                                                    {item.description}
                                                    {item.product_id && (
                                                        <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400" title="Producto del inventario">
                                                            <span className="material-symbols-outlined text-[10px]">inventory_2</span>
                                                            INV
                                                        </span>
                                                    )}
                                                </div>
                                            </td>
                                            <td className="px-4 py-3 text-center text-slate-600 dark:text-slate-300">{item.quantity}</td>
                                            <td className="px-4 py-3 text-center capitalize text-slate-600 dark:text-slate-300">{item.unit}</td>
                                            <td className="px-4 py-3 text-right text-slate-600 dark:text-slate-300">{formatCurrency(item.unit_price)}</td>
                                            <td className="px-4 py-3 text-right font-bold text-slate-900 dark:text-white">{formatCurrency(item.subtotal)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    {/* Notes */}
                    {quote.notes && (
                        <div className="rounded-xl border border-slate-200/60 bg-white/50 p-6 shadow-sm dark:border-slate-800/60 dark:bg-slate-900/50">
                            <h3 className="mb-2 text-sm font-bold text-slate-900 dark:text-white">Notas</h3>
                            <p className="text-sm text-slate-600 dark:text-slate-400 whitespace-pre-wrap">{quote.notes}</p>
                        </div>
                    )}
                </div>

                {/* Sidebar: Totals + Versions */}
                <div className="flex flex-col gap-6">
                    {/* Totals - Client View (matching Excel: Suma + IVA + Total) */}
                    <div className="rounded-xl border border-slate-200/60 bg-white/50 p-6 shadow-sm dark:border-slate-800/60 dark:bg-slate-900/50">
                        <h3 className="mb-4 text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                            <span className="material-symbols-outlined text-[18px] text-primary">receipt</span>
                            Vista Cliente (PDF)
                        </h3>
                        <div className="space-y-3 text-sm">
                            <div className="flex justify-between"><span className="text-slate-500">Suma</span><span className="font-medium text-slate-900 dark:text-white">{formatCurrency(quote.subtotal - quote.discount_amount)}</span></div>
                            <div className="flex justify-between"><span className="text-slate-500">IVA ({quote.tax_percent}%)</span><span className="font-medium text-slate-900 dark:text-white">{formatCurrency(quote.tax_amount)}</span></div>
                            <div className="border-t-2 border-primary/30 pt-3 flex justify-between">
                                <span className="text-lg font-bold text-slate-900 dark:text-white">Total</span>
                                <span className="text-2xl font-bold text-primary">{formatCurrency(quote.total)}</span>
                            </div>
                            <p className="text-[10px] text-slate-400 italic">{numberToWords(quote.total)}</p>
                        </div>
                    </div>

                    {/* Internal Financials (not shown to client) */}
                    {(() => {
                        const totals = calculateQuoteTotals({
                            items,
                            distance_km: quote.distance_km || 0,
                            crew_size: quote.crew_size,
                            estimated_days: quote.estimated_days,
                            cost_per_km: quote.cost_per_km,
                            viaticos_per_person: quote.viaticos_per_person,
                            insurance_cost: quote.insurance_cost,
                            vehicle_wear: quote.vehicle_wear,
                            maniobra_cost: quote.maniobra_cost,
                            margin_percent: quote.margin_percent,
                            discount_percent: quote.discount_percent,
                            tax_percent: quote.tax_percent,
                            risk_level: quote.risk_level,
                            well_depth: quote.well_depth || 0,
                            motor_hp: quote.motor_hp || 0,
                        });

                        return (
                            <div className={`rounded-xl border p-6 shadow-sm backdrop-blur-xl ${totals.net_profit_percent >= totals.suggested_min_margin ? 'border-emerald-200/60 bg-emerald-50/30 dark:border-emerald-800/40 dark:bg-emerald-900/10' : totals.net_profit_percent > 0 ? 'border-amber-200/60 bg-amber-50/30 dark:border-amber-800/40 dark:bg-amber-900/10' : 'border-red-200/60 bg-red-50/30 dark:border-red-800/40 dark:bg-red-900/10'}`}>
                                <h3 className="mb-4 text-sm font-bold flex items-center gap-2 text-slate-800 dark:text-slate-200">
                                    <span className="material-symbols-outlined text-[18px]">analytics</span>
                                    Análisis de Utilidad (Interno)
                                </h3>
                                <div className="space-y-3">
                                    <div className="flex items-center justify-between">
                                        <span className="text-sm text-slate-600 dark:text-slate-400">Utilidad Neta</span>
                                        <span className={`text-lg font-bold ${totals.net_profit >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                                            {formatCurrency(totals.net_profit)}
                                        </span>
                                    </div>
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs text-slate-500">% sobre costo total</span>
                                        <span className={`text-sm font-bold ${totals.net_profit_percent >= totals.suggested_min_margin ? 'text-emerald-600' : totals.net_profit_percent > 0 ? 'text-amber-600' : 'text-red-600'}`}>
                                            {totals.net_profit_percent.toFixed(2)}%
                                        </span>
                                    </div>
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs text-slate-500">Costo Total Interno</span>
                                        <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
                                            {formatCurrency(totals.cost_total)}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        );
                    })()}

                    {/* Operational Costs */}
                    <div className="rounded-xl border border-slate-200/60 bg-white/50 p-6 shadow-sm dark:border-slate-800/60 dark:bg-slate-900/50">
                        <h3 className="mb-3 text-sm font-bold text-slate-900 dark:text-white">Costos Operativos</h3>
                        <div className="space-y-2 text-xs">
                            <div className="flex justify-between text-slate-500"><span>Costo/km</span><span>{formatCurrency(quote.cost_per_km)}</span></div>
                            <div className="flex justify-between text-slate-500"><span>Viáticos/persona</span><span>{formatCurrency(quote.viaticos_per_person)}</span></div>
                            {quote.insurance_cost > 0 && <div className="flex justify-between text-slate-500"><span>Seguros</span><span>{formatCurrency(quote.insurance_cost)}</span></div>}
                            {quote.vehicle_wear > 0 && <div className="flex justify-between text-slate-500"><span>Desgaste vehículo</span><span>{formatCurrency(quote.vehicle_wear)}</span></div>}
                            {quote.maniobra_cost > 0 && <div className="flex justify-between text-slate-500"><span>Maniobras</span><span>{formatCurrency(quote.maniobra_cost)}</span></div>}
                        </div>
                    </div>

                    {/* Versions */}
                    {versions.length > 0 && (
                        <div className="rounded-xl border border-slate-200/60 bg-white/50 p-6 shadow-sm dark:border-slate-800/60 dark:bg-slate-900/50">
                            <h3 className="mb-3 text-sm font-bold text-slate-900 dark:text-white">Historial de Versiones</h3>
                            <div className="space-y-2">
                                {versions.map(v => (
                                    <button key={v.id} onClick={() => navigate(`/quotes/${v.id}`)}
                                        className={`w-full flex items-center justify-between rounded-lg border p-3 text-left text-xs transition-all hover:shadow-sm ${v.id === quote.id ? 'border-primary bg-primary/5' : 'border-slate-200 dark:border-slate-700'}`}>
                                        <div>
                                            <span className="font-semibold text-slate-900 dark:text-white">{v.quote_number}</span>
                                            <span className="ml-2 text-slate-400">v{v.version}</span>
                                        </div>
                                        <span className={`rounded-full px-2 py-0.5 font-semibold ${QUOTE_STATUS_COLORS[v.status].bg} ${QUOTE_STATUS_COLORS[v.status].text}`}>
                                            {QUOTE_STATUS_LABELS[v.status]}
                                        </span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Approval info */}
                    {quote.approved_at && (
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 dark:border-emerald-800 dark:bg-emerald-900/20">
                            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                                <span className="material-symbols-outlined text-[18px]">verified</span>
                                Aprobada
                            </div>
                            <p className="mt-1 text-xs text-emerald-600 dark:text-emerald-400">
                                Por: {quote.approved_by} — {new Date(quote.approved_at).toLocaleDateString('es-MX')}
                            </p>
                        </div>
                    )}
                </div>
            </div>

            {/* Modal de Envío Bicanal */}
            <CashReceiptModal
                open={showCashReceipt}
                onClose={() => setShowCashReceipt(false)}
                initial={{
                    payerName: quote.client?.company_name || quote.client?.contact_name || '',
                    amount: Math.max(quote.total - totalPaid, 0) || quote.total,
                    concept: `${quote.title} (Cotización ${quote.quote_number})`,
                }}
            />

            {showSendModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
                    <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900">
                        <div className="mb-4 flex items-center justify-between">
                            <h3 className="text-lg font-bold text-slate-900 dark:text-white">Enviar Cotización</h3>
                            <button onClick={() => { setShowSendModal(false); setSendResultMsgs([]); }} className="text-slate-400 hover:text-slate-600">
                                <span className="material-symbols-outlined">close</span>
                            </button>
                        </div>
                        
                        {!sendResultMsgs.length ? (
                            <>
                                <p className="mb-5 text-sm text-slate-600 dark:text-slate-400">Selecciona los canales para hacer llegar la información a <strong>{quote.client?.contact_name || quote.client?.company_name}</strong>.</p>
                                <div className="space-y-3 mb-6">
                                    <label className="flex items-center justify-between rounded-xl border border-slate-200 p-4 transition-all hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50 cursor-pointer">
                                        <div className="flex items-center gap-3">
                                            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-100 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400">
                                                <span className="material-symbols-outlined">chat</span>
                                            </div>
                                            <div className="flex flex-col">
                                                <span className="text-sm font-bold text-slate-800 dark:text-slate-200">WhatsApp</span>
                                                <span className="text-xs font-mono mt-0.5 text-slate-500">{quote.client?.phone || 'Sin número registrado'}</span>
                                                <span className="text-[10px] mt-0.5 text-emerald-600 dark:text-emerald-400">Plantilla aprobada → Resumen con enlace de descarga del PDF</span>
                                            </div>
                                        </div>
                                        <input type="checkbox" checked={sendChannels.whatsapp} 
                                            onChange={e => setSendChannels({...sendChannels, whatsapp: e.target.checked})} 
                                            disabled={!quote.client?.phone}
                                            className="h-5 w-5 rounded border-slate-300 text-emerald-500 focus:ring-emerald-500 cursor-pointer" />
                                    </label>
                                    
                                    <label className="flex items-center justify-between rounded-xl border border-slate-200 p-4 transition-all hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50 cursor-pointer">
                                        <div className="flex items-center gap-3">
                                            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-sky-100 text-sky-600 dark:bg-sky-900/30 dark:text-sky-400">
                                                <span className="material-symbols-outlined">mail</span>
                                            </div>
                                            <div className="flex flex-col">
                                                <span className="text-sm font-bold text-slate-800 dark:text-slate-200">Correo Electrónico</span>
                                                <span className="text-xs mt-0.5 text-slate-500">{quote.client?.email || 'Sin correo registrado'}</span>
                                            </div>
                                        </div>
                                        <input type="checkbox" checked={sendChannels.email} 
                                            onChange={e => setSendChannels({...sendChannels, email: e.target.checked})} 
                                            disabled={!quote.client?.email}
                                            className="h-5 w-5 rounded border-slate-300 text-sky-500 focus:ring-sky-500 cursor-pointer" />
                                    </label>
                                </div>
                                
                                <button onClick={handleConfirmSend} disabled={sendingInProgress || (!sendChannels.whatsapp && !sendChannels.email)}
                                    className="w-full rounded-xl bg-gradient-to-r from-primary to-sky-600 py-3 text-sm font-semibold text-white shadow-lg shadow-primary/30 transition-all hover:shadow-xl hover:opacity-90 disabled:opacity-50 disabled:shadow-none flex justify-center items-center gap-2">
                                    {sendingInProgress ? <div className="h-5 w-5 animate-spin rounded-full border-2 border-white border-t-transparent" /> : <span className="material-symbols-outlined text-[18px]">rocket_launch</span>}
                                    {sendingInProgress ? 'Generando PDF y enviando...' : 'Confirmar Envío Doble'}
                                </button>
                            </>
                        ) : (
                            <div className="space-y-5 animate-in fade-in slide-in-from-bottom-2 duration-300">
                                <div className="rounded-xl bg-slate-50 p-5 dark:bg-slate-800/50">
                                    <h4 className="font-bold text-slate-900 dark:text-white mb-3 flex relative items-center gap-2">
                                        <span className="material-symbols-outlined text-primary">analytics</span> Resumen de Envío
                                    </h4>
                                    <ul className="space-y-3">
                                        {sendResultMsgs.map((msg, i) => (
                                            <li key={i} className={`flex items-start gap-2 text-sm font-medium ${msg.includes('Error') || msg.includes('falló') ? 'text-red-500' : 'text-emerald-600 dark:text-emerald-400'}`}>
                                                <span className="material-symbols-outlined text-[18px]">{msg.includes('Error') || msg.includes('falló') ? 'error' : 'check_circle'}</span>
                                                <span>{msg}</span>
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                                <button onClick={() => { setShowSendModal(false); setSendResultMsgs([]); }}
                                    className="w-full rounded-xl border-2 border-slate-200 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 transition-all">
                                    Cerrar Ventana
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
