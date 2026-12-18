import { formatCurrency, numberToWords } from '../types/quotes';

export interface CashReceiptData {
    folio: string;
    date: string; // YYYY-MM-DD
    place: string;
    payerName: string;
    amount: number;
    concept: string;
    receivedBy: string;
    notes?: string;
}

const COMPANY = {
    name: 'NÚCLEO DE INGENIERÍA HIDRÁULICA Y ELÉCTRICA',
    sub: 'Equipamiento y rehabilitación de pozos profundos, instalaciones eléctricas en media y baja tensión, mantenimiento hidráulico y eléctrico, aforos, videograbación de pozos, reparación de equipos de bombeo y variadores.',
    phones: 'Tel. 341.137.8262 · 341.137.3268',
    address: 'Periférico Sur No. 336 Col. A.C.F.E. Cd. Guzmán, Zapotlán el Grande, Jalisco',
};

const BRAND: [number, number, number] = [19, 60, 90];

function loadLogo(): Promise<HTMLImageElement | null> {
    return new Promise(resolve => {
        const img = new window.Image();
        img.src = '/logo.png';
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
    });
}

function formatLongDate(iso: string): string {
    const [y, m, d] = iso.split('-').map(Number);
    const date = new Date(y, (m || 1) - 1, d || 1);
    return date.toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
}

export function defaultReceiptFolio(): string {
    const n = new Date();
    const p = (v: number) => String(v).padStart(2, '0');
    return `REC-${n.getFullYear()}${p(n.getMonth() + 1)}${p(n.getDate())}-${p(n.getHours())}${p(n.getMinutes())}`;
}

export function cashReceiptFilename(data: CashReceiptData): string {
    const who = data.payerName.trim().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, '_').slice(0, 40);
    return `Recibo_${data.folio}${who ? '_' + who : ''}.pdf`;
}

export async function buildCashReceiptPdf(data: CashReceiptData) {
    const { default: jsPDF } = await import('jspdf');
    const doc = new jsPDF({ unit: 'mm', format: 'letter' });
    const pageW = doc.internal.pageSize.getWidth();
    const mL = 16;
    const mR = pageW - 16;
    const cw = mR - mL;

    // ─── Encabezado ───
    const logo = await loadLogo();
    let y = 14;
    let textX = mL;
    if (logo) {
        const w = 34;
        const h = Math.min(w * (logo.height / logo.width), 26);
        doc.addImage(logo, 'PNG', mL, y, w, h);
        textX = mL + w + 5;
    }
    doc.setTextColor(...BRAND);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.text(COMPANY.name, textX, y + 5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(90, 90, 90);
    const subLines = doc.splitTextToSize(COMPANY.sub, mR - textX);
    doc.text(subLines, textX, y + 10);
    let sy = y + 10 + subLines.length * 3.2;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(40, 40, 40);
    doc.text(COMPANY.phones, textX, sy + 1);
    sy += 4;

    y = Math.max(y + 28, sy + 2);
    doc.setDrawColor(...BRAND);
    doc.setLineWidth(0.8);
    doc.line(mL, y, mR, y);
    y += 9;

    // ─── Título, folio y "Bueno por" ───
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.setTextColor(...BRAND);
    doc.text('RECIBO DE DINERO EN EFECTIVO', mL, y);

    doc.setFontSize(9);
    doc.setTextColor(60, 60, 60);
    doc.text(`Folio: ${data.folio}`, mR, y - 4, { align: 'right' });

    const boxW = 62;
    const boxH = 11;
    const boxX = mR - boxW;
    const boxY = y - 1;
    doc.setFillColor(240, 246, 250);
    doc.setDrawColor(...BRAND);
    doc.setLineWidth(0.5);
    doc.roundedRect(boxX, boxY, boxW, boxH, 2, 2, 'FD');
    doc.setFontSize(8);
    doc.setTextColor(90, 90, 90);
    doc.text('BUENO POR', boxX + 3, boxY + 6.8);
    doc.setFontSize(13);
    doc.setTextColor(...BRAND);
    doc.text(formatCurrency(data.amount), boxX + boxW - 3, boxY + 7.5, { align: 'right' });

    y = boxY + boxH + 8;

    // ─── Lugar y fecha ───
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(40, 40, 40);
    const placeDate = `${data.place ? data.place + ', a ' : ''}${formatLongDate(data.date)}`;
    doc.text(placeDate, mR, y, { align: 'right' });
    y += 10;

    // ─── Cuerpo ───
    const body = `Recibí de ${data.payerName.trim().toUpperCase()} la cantidad de ${formatCurrency(data.amount)} (${numberToWords(data.amount)}) en efectivo, por concepto de: ${data.concept.trim()}.`;
    doc.setFontSize(11);
    const bodyLines = doc.splitTextToSize(body, cw);
    doc.text(bodyLines, mL, y, { lineHeightFactor: 1.6 });
    y += bodyLines.length * 11 * 0.3528 * 1.6 + 6;

    if (data.notes && data.notes.trim()) {
        doc.setFontSize(9);
        doc.setTextColor(80, 80, 80);
        const noteLines = doc.splitTextToSize(`Observaciones: ${data.notes.trim()}`, cw);
        doc.text(noteLines, mL, y);
        y += noteLines.length * 4.2 + 4;
    }

    // ─── Leyenda sin IVA ───
    doc.setFillColor(250, 248, 240);
    doc.setDrawColor(220, 200, 150);
    doc.setLineWidth(0.3);
    const legend = 'Pago recibido en efectivo. El importe no incluye IVA. Este documento es un comprobante de pago interno y no constituye un comprobante fiscal (CFDI).';
    doc.setFontSize(8.5);
    const legendLines = doc.splitTextToSize(legend, cw - 8);
    const legendH = legendLines.length * 4 + 5;
    doc.rect(mL, y, cw, legendH, 'FD');
    doc.setTextColor(110, 90, 40);
    doc.setFont('helvetica', 'italic');
    doc.text(legendLines, mL + 4, y + 5.5);
    y += legendH + 30;

    // ─── Firmas ───
    const sigW = 70;
    const leftX = mL + 6;
    const rightX = mR - 6 - sigW;
    doc.setDrawColor(60, 60, 60);
    doc.setLineWidth(0.4);
    doc.line(leftX, y, leftX + sigW, y);
    doc.line(rightX, y, rightX + sigW, y);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(40, 40, 40);
    doc.text('RECIBIÓ', leftX + sigW / 2, y + 5, { align: 'center' });
    doc.text('ENTREGÓ', rightX + sigW / 2, y + 5, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    const recLines = doc.splitTextToSize(data.receivedBy.trim() || ' ', sigW);
    doc.text(recLines, leftX + sigW / 2, y + 10, { align: 'center' });
    doc.text('Núcleo de Ingeniería', leftX + sigW / 2, y + 10 + recLines.length * 3.8, { align: 'center' });
    const payLines = doc.splitTextToSize(data.payerName.trim(), sigW);
    doc.text(payLines, rightX + sigW / 2, y + 10, { align: 'center' });
    y += 10 + Math.max(recLines.length + 1, payLines.length) * 3.8 + 10;

    // ─── Pie ───
    doc.setDrawColor(...BRAND);
    doc.setLineWidth(0.4);
    doc.line(mL, y, mR, y);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...BRAND);
    doc.text('10 AÑOS DE EXPERIENCIA AL SERVICIO DE SUS PROYECTOS', pageW / 2, y + 4.5, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(90, 90, 90);
    doc.text(`${COMPANY.address} · ${COMPANY.phones}`, pageW / 2, y + 8.5, { align: 'center' });

    return doc;
}
