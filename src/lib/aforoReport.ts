// Curva de aforo y reporte de aforo para el cliente (ERP y portal del cliente)

export interface AforoStabilityPoint {
    level_m: number | null;   // Nivel dinámico (m)
    flow_lps: number | null;  // Caudal (L/s)
    speed?: string | null;    // Frecuencia (Hz) o velocidad (RPM) con la que se estabilizó
}

export interface AforoReportMeasurement {
    row_index?: number | null;
    day_label?: string | null;
    hour_label?: string | null;
    dynamic_level?: string | null;
    pump_rpm?: string | null;
    amp_reading?: string | null;
    flow_lps?: string | null;
    nozzle?: string | null;
    ph?: string | null;
    conductivity?: string | null;
    hardness?: string | null;
    observations?: string | null;
}

export interface AforoReportData {
    folio?: string | null;
    location?: string | null;
    duration_hours?: number | null;
    pump_brand?: string | null;
    pump_model?: string | null;
    pump_diameter?: string | null;
    impeller_model?: string | null;
    suction_pipe?: string | null;
    total_column_length?: string | null;
    motor_info?: string | null;
    flow_method?: string | null;
    well_total_depth?: string | null;
    well_pipe_diameter?: string | null;
    well_pipe_use_length?: string | null;
    well_ademe_length?: string | null;
    well_annular_length?: string | null;
    well_gravel_filter_length?: string | null;
    well_cement_diameter?: string | null;
    hydrostatic_level?: string | null;
    drilled_by?: string | null;
    start_datetime?: string | null;
    aforo_formula?: string | null;
    observations?: string | null;
    recommendations?: string | null;
    recommended_flow_lps?: number | string | null;
    stability_points?: AforoStabilityPoint[] | null;
    measurements?: AforoReportMeasurement[] | null;
    created_at?: string | null;
}

const BRAND = {
    primary: '#13b6ec',
    primaryDark: '#0e8db8',
    navy: '#0b3b5c',
    ink: '#0f172a',
    muted: '#64748b',
    line: '#e2e8f0',
    soft: '#f0f9ff',
    accent: '#f59e0b',
};

const COMPANY_NAME = 'NÚCLEO DE INGENIERÍA HIDRÁULICA Y ELÉCTRICA';
const COMPANY_SERVICES = 'Equipamiento y rehabilitación de pozos profundos, instalaciones eléctricas en media tensión y baja tensión, mantenimiento hidráulico y eléctrico, asesoría de proyectos hidráulicos y eléctricos, aforos, videograbación de pozos, reparación de equipos de bombeo y variadores, maniobras.';
const COMPANY_PHONES = '341.137.8262 · 341.137.3268';

export function parseAforoNumber(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    const match = String(value).replace(',', '.').match(/-?\d+(\.\d+)?/);
    return match ? Number(match[0]) : null;
}

export function formatAforoNumber(n: number | null | undefined): string {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—';
    return n.toLocaleString('es-MX', { maximumFractionDigits: 2 });
}

function esc(value: unknown): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function escMultiline(value: unknown): string {
    return esc(value).replace(/\n/g, '<br/>');
}

/** Puntos válidos ordenados por nivel dinámico */
export function getValidStabilityPoints(points: AforoStabilityPoint[] | null | undefined) {
    return (points || [])
        .map(p => ({ level_m: parseAforoNumber(p.level_m), flow_lps: parseAforoNumber(p.flow_lps), speed: p.speed || null }))
        .filter((p): p is { level_m: number; flow_lps: number; speed: string | null } => p.level_m !== null && p.flow_lps !== null)
        .sort((a, b) => a.level_m - b.level_m || a.flow_lps - b.flow_lps);
}

/**
 * Sugiere puntos de estabilidad: lecturas consecutivas donde el nivel dinámico
 * y el caudal se mantuvieron iguales al menos dos veces seguidas.
 */
export function suggestStabilityPoints(measurements: AforoReportMeasurement[] | null | undefined): AforoStabilityPoint[] {
    const rows = [...(measurements || [])]
        .sort((a, b) => (a.row_index || 0) - (b.row_index || 0))
        .map(m => ({ level: parseAforoNumber(m.dynamic_level), flow: parseAforoNumber(m.flow_lps), speed: m.pump_rpm?.trim() || null }))
        .filter(r => r.level !== null && r.flow !== null) as { level: number; flow: number; speed: string | null }[];

    const result: AforoStabilityPoint[] = [];
    let runStart = 0;
    for (let i = 1; i <= rows.length; i++) {
        const same = i < rows.length && rows[i].level === rows[runStart].level && rows[i].flow === rows[runStart].flow;
        if (same) continue;
        if (i - runStart >= 2) {
            const run = rows.slice(runStart, i);
            const speed = [...run].reverse().find(r => r.speed)?.speed || null;
            const existing = result.findIndex(p => p.level_m === run[0].level && p.flow_lps === run[0].flow);
            const point = { level_m: run[0].level, flow_lps: run[0].flow, speed };
            if (existing >= 0) result[existing] = point; else result.push(point);
        }
        runStart = i;
    }
    return result.sort((a, b) => (a.level_m || 0) - (b.level_m || 0));
}

function niceStep(range: number, targetTicks: number) {
    const raw = range / Math.max(1, targetTicks);
    const power = Math.pow(10, Math.floor(Math.log10(raw)));
    const fraction = raw / power;
    const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
    return nice * power;
}

function niceDomain(min: number, max: number, targetTicks: number, minPad: number) {
    const pad = Math.max(minPad, (max - min) * 0.15);
    const lo = min - pad;
    const hi = max + pad;
    const step = niceStep(hi - lo, targetTicks);
    const start = Math.floor(lo / step) * step;
    const end = Math.ceil(hi / step) * step;
    const ticks: number[] = [];
    for (let v = start; v <= end + step / 2; v += step) ticks.push(Number(v.toFixed(6)));
    return { start, end, ticks };
}

/** Trazo suave que no se sale de los puntos (interpolación cúbica monótona) */
function monotonePath(xs: number[], ys: number[], sx: (v: number) => number, sy: (v: number) => number) {
    const n = xs.length;
    if (n === 1) return '';
    const strictlyIncreasing = xs.every((x, i) => i === 0 || x > xs[i - 1]);
    if (n === 2 || !strictlyIncreasing) {
        return xs.map((x, i) => `${i === 0 ? 'M' : 'L'}${sx(x).toFixed(1)},${sy(ys[i]).toFixed(1)}`).join(' ');
    }
    const dx = xs.slice(1).map((x, i) => x - xs[i]);
    const m = ys.slice(1).map((y, i) => (y - ys[i]) / dx[i]);
    const t = xs.map((_, i) => {
        if (i === 0) return m[0];
        if (i === n - 1) return m[n - 2];
        return m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
    });
    for (let i = 0; i < n - 1; i++) {
        if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
        const a = t[i] / m[i];
        const b = t[i + 1] / m[i];
        const s = a * a + b * b;
        if (s > 9) {
            const tau = 3 / Math.sqrt(s);
            t[i] = tau * a * m[i];
            t[i + 1] = tau * b * m[i];
        }
    }
    let d = `M${sx(xs[0]).toFixed(1)},${sy(ys[0]).toFixed(1)}`;
    for (let i = 0; i < n - 1; i++) {
        const h = dx[i] / 3;
        d += ` C${sx(xs[i] + h).toFixed(1)},${sy(ys[i] + t[i] * h).toFixed(1)} ${sx(xs[i + 1] - h).toFixed(1)},${sy(ys[i + 1] - t[i + 1] * h).toFixed(1)} ${sx(xs[i + 1]).toFixed(1)},${sy(ys[i + 1]).toFixed(1)}`;
    }
    return d;
}

let svgCounter = 0;

/**
 * Gráfica de la curva de aforo: caudal (L/s) en el eje X y nivel dinámico (m) en el eje Y.
 * El eje Y va hacia abajo (profundidad), así la curva desciende conforme aumenta el gasto.
 */
export function buildAforoCurveSvg(
    rawPoints: AforoStabilityPoint[] | null | undefined,
    options: { recommendedFlow?: number | null; staticLevel?: number | string | null; width?: number; height?: number } = {},
): string {
    const points = getValidStabilityPoints(rawPoints)
        .sort((a, b) => a.flow_lps - b.flow_lps || a.level_m - b.level_m);
    if (points.length === 0) return '';

    const width = options.width || 720;
    const height = options.height || 400;
    const margin = { top: 28, right: 28, bottom: 56, left: 72 };
    const plotW = width - margin.left - margin.right;
    const plotH = height - margin.top - margin.bottom;
    const recommended = parseAforoNumber(options.recommendedFlow);
    const staticLevel = parseAforoNumber(options.staticLevel);
    const gradientId = `aforoArea${++svgCounter}`;

    const flows = points.map(p => p.flow_lps);
    const levels = points.map(p => p.level_m);
    const xValues = recommended !== null ? [...flows, recommended] : flows;
    const yValues = staticLevel !== null ? [...levels, staticLevel] : levels;
    const xDomain = niceDomain(Math.min(...xValues), Math.max(...xValues), 6, 1);
    const yDomain = niceDomain(Math.min(...yValues), Math.max(...yValues), 6, 2);

    const sx = (v: number) => margin.left + ((v - xDomain.start) / (xDomain.end - xDomain.start)) * plotW;
    // Profundidad: valores mayores (más profundo) hacia abajo
    const sy = (v: number) => margin.top + ((v - yDomain.start) / (yDomain.end - yDomain.start)) * plotH;
    const bottom = margin.top + plotH;

    const grid = [
        ...xDomain.ticks.map(t => `<line x1="${sx(t).toFixed(1)}" y1="${margin.top}" x2="${sx(t).toFixed(1)}" y2="${bottom}" stroke="${BRAND.line}" stroke-width="1"/>
            <text x="${sx(t).toFixed(1)}" y="${bottom + 18}" text-anchor="middle" font-size="11" fill="${BRAND.muted}">${formatAforoNumber(t)}</text>`),
        ...yDomain.ticks.map(t => `<line x1="${margin.left}" y1="${sy(t).toFixed(1)}" x2="${margin.left + plotW}" y2="${sy(t).toFixed(1)}" stroke="${BRAND.line}" stroke-width="1"/>
            <text x="${margin.left - 10}" y="${(sy(t) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="${BRAND.muted}">${formatAforoNumber(t)}</text>`),
    ].join('');

    const linePath = monotonePath(flows, levels, sx, sy);
    // Área entre la curva y la parte superior (abatimiento)
    const areaPath = linePath
        ? `${linePath} L${sx(flows[flows.length - 1]).toFixed(1)},${margin.top} L${sx(flows[0]).toFixed(1)},${margin.top} Z`
        : '';

    // Gasto recomendado: línea vertical
    let recommendedLine = '';
    if (recommended !== null) {
        const x = sx(recommended);
        const label = `Recomendado: ${formatAforoNumber(recommended)} L/s`;
        const labelW = label.length * 6.2 + 14;
        const lx = Math.min(Math.max(x - labelW / 2, margin.left + 2), margin.left + plotW - labelW - 2);
        recommendedLine = `<line x1="${x.toFixed(1)}" y1="${margin.top}" x2="${x.toFixed(1)}" y2="${bottom}" stroke="${BRAND.accent}" stroke-width="1.5" stroke-dasharray="6 4"/>
            <rect x="${lx.toFixed(1)}" y="${bottom - 26}" width="${labelW.toFixed(1)}" height="20" rx="10" fill="#fffbeb" stroke="${BRAND.accent}" stroke-width="1"/>
            <text x="${(lx + labelW / 2).toFixed(1)}" y="${bottom - 12}" text-anchor="middle" font-size="11" font-weight="700" fill="#b45309">${esc(label)}</text>`;
    }

    // Nivel estático: línea horizontal (profundidad del agua con el pozo en reposo)
    let staticLine = '';
    if (staticLevel !== null) {
        const y = sy(staticLevel);
        const label = `Nivel estático: ${formatAforoNumber(staticLevel)} m`;
        const labelW = label.length * 6.2 + 14;
        const ly = y + 26 < bottom ? y + 4 : y - 24;
        staticLine = `<line x1="${margin.left}" y1="${y.toFixed(1)}" x2="${margin.left + plotW}" y2="${y.toFixed(1)}" stroke="#0d9488" stroke-width="2" stroke-dasharray="6 4"/>
            <rect x="${(margin.left + plotW - labelW - 4).toFixed(1)}" y="${ly.toFixed(1)}" width="${labelW.toFixed(1)}" height="20" rx="10" fill="#ccfbf1" stroke="#0d9488" stroke-width="1"/>
            <text x="${(margin.left + plotW - labelW / 2 - 4).toFixed(1)}" y="${(ly + 14).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#0f766e">${esc(label)}</text>`;
    }

    const markers = points.map(p => {
        const cx = sx(p.flow_lps);
        const cy = sy(p.level_m);
        const label = `${formatAforoNumber(p.flow_lps)} L/s · ${formatAforoNumber(p.level_m)} m`;
        const labelW = label.length * 6.2 + 14;
        const below = cy + 34 < bottom;
        const ly = below ? cy + 12 : cy - 30;
        const lx = Math.min(Math.max(cx - labelW / 2, margin.left + 2), margin.left + plotW - labelW - 2);
        return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6" fill="#ffffff" stroke="${BRAND.primaryDark}" stroke-width="3"/>
            <rect x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" width="${labelW.toFixed(1)}" height="20" rx="10" fill="${BRAND.navy}"/>
            <text x="${(lx + labelW / 2).toFixed(1)}" y="${(ly + 14).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#ffffff">${esc(label)}</text>`;
    }).join('');

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Curva de aforo: nivel dinámico contra caudal" style="display:block;max-width:100%;height:auto;font-family:'Segoe UI',Arial,sans-serif">
        <defs>
            <linearGradient id="${gradientId}" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="${BRAND.primary}" stop-opacity="0.02"/>
                <stop offset="100%" stop-color="${BRAND.primary}" stop-opacity="0.24"/>
            </linearGradient>
        </defs>
        <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>
        ${grid}
        <line x1="${margin.left}" y1="${bottom}" x2="${margin.left + plotW}" y2="${bottom}" stroke="${BRAND.muted}" stroke-width="1.2"/>
        <line x1="${margin.left}" y1="${margin.top}" x2="${margin.left}" y2="${bottom}" stroke="${BRAND.muted}" stroke-width="1.2"/>
        ${areaPath ? `<path d="${areaPath}" fill="url(#${gradientId})"/>` : ''}
        ${linePath ? `<path d="${linePath}" fill="none" stroke="${BRAND.primaryDark}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
        ${staticLine}
        ${recommendedLine}
        ${markers}
        <text x="${margin.left + plotW / 2}" y="${height - 12}" text-anchor="middle" font-size="12" font-weight="700" fill="${BRAND.navy}">Caudal (L/s)</text>
        <text transform="translate(18 ${margin.top + plotH / 2}) rotate(-90)" text-anchor="middle" font-size="12" font-weight="700" fill="${BRAND.navy}">Nivel dinámico (m) — profundidad</text>
    </svg>`;
}

/** Gasto específico (L/s por metro de abatimiento) de los puntos estabilizados */
export function getSpecificCapacityPoints(
    rawPoints: AforoStabilityPoint[] | null | undefined,
    staticLevelRaw: number | string | null | undefined,
) {
    const staticLevel = parseAforoNumber(staticLevelRaw);
    if (staticLevel === null) return [];
    return getValidStabilityPoints(rawPoints)
        .map(p => ({ ...p, drawdown: p.level_m - staticLevel }))
        .filter(p => p.drawdown > 0)
        .map(p => ({ ...p, specific: p.flow_lps / p.drawdown }))
        .sort((a, b) => a.flow_lps - b.flow_lps || a.level_m - b.level_m);
}

/** Segunda gráfica: gasto específico (L/s/m) contra caudal de los puntos estabilizados */
export function buildSpecificCapacitySvg(
    rawPoints: AforoStabilityPoint[] | null | undefined,
    staticLevelRaw: number | string | null | undefined,
    options: { width?: number; height?: number } = {},
): string {
    const points = getSpecificCapacityPoints(rawPoints, staticLevelRaw);
    if (points.length === 0) return '';

    const width = options.width || 720;
    const height = options.height || 340;
    const margin = { top: 28, right: 28, bottom: 56, left: 64 };
    const plotW = width - margin.left - margin.right;
    const plotH = height - margin.top - margin.bottom;
    const gradientId = `aforoSpec${++svgCounter}`;

    const xs = points.map(p => p.flow_lps);
    const ys = points.map(p => p.specific);
    const xDomain = niceDomain(Math.min(...xs), Math.max(...xs), 6, 1);
    const yMax = Math.max(...ys);
    const yDomain = niceDomain(0, yMax, 5, yMax * 0.1 || 0.1);
    const yStart = Math.max(0, yDomain.start);
    const yTicks = yDomain.ticks.filter(t => t >= yStart);

    const sx = (v: number) => margin.left + ((v - xDomain.start) / (xDomain.end - xDomain.start)) * plotW;
    const sy = (v: number) => margin.top + plotH - ((v - yStart) / (yDomain.end - yStart)) * plotH;
    const bottom = margin.top + plotH;

    const grid = [
        ...xDomain.ticks.map(t => `<line x1="${sx(t).toFixed(1)}" y1="${margin.top}" x2="${sx(t).toFixed(1)}" y2="${bottom}" stroke="${BRAND.line}" stroke-width="1"/>
            <text x="${sx(t).toFixed(1)}" y="${bottom + 18}" text-anchor="middle" font-size="11" fill="${BRAND.muted}">${formatAforoNumber(t)}</text>`),
        ...yTicks.map(t => `<line x1="${margin.left}" y1="${sy(t).toFixed(1)}" x2="${margin.left + plotW}" y2="${sy(t).toFixed(1)}" stroke="${BRAND.line}" stroke-width="1"/>
            <text x="${margin.left - 10}" y="${(sy(t) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="${BRAND.muted}">${formatAforoNumber(t)}</text>`),
    ].join('');

    const uniqueX = xs.every((x, i) => i === 0 || x > xs[i - 1]);
    const linePath = uniqueX ? monotonePath(xs, ys, sx, sy) : xs.map((x, i) => `${i === 0 ? 'M' : 'L'}${sx(x).toFixed(1)},${sy(ys[i]).toFixed(1)}`).join(' ');
    const areaPath = linePath && points.length > 1
        ? `${linePath} L${sx(xs[xs.length - 1]).toFixed(1)},${bottom} L${sx(xs[0]).toFixed(1)},${bottom} Z`
        : '';

    const color = '#7c3aed';
    const markers = points.map(p => {
        const cx = sx(p.flow_lps);
        const cy = sy(p.specific);
        const label = `${formatAforoNumber(p.specific)} L/s/m`;
        const labelW = label.length * 6.2 + 14;
        const above = cy - 34 > margin.top;
        const ly = above ? cy - 30 : cy + 12;
        const lx = Math.min(Math.max(cx - labelW / 2, margin.left + 2), margin.left + plotW - labelW - 2);
        return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6" fill="#ffffff" stroke="${color}" stroke-width="3"/>
            <rect x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" width="${labelW.toFixed(1)}" height="20" rx="10" fill="#4c1d95"/>
            <text x="${(lx + labelW / 2).toFixed(1)}" y="${(ly + 14).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#ffffff">${esc(label)}</text>`;
    }).join('');

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Gasto específico de los puntos estabilizados" style="display:block;max-width:100%;height:auto;font-family:'Segoe UI',Arial,sans-serif">
        <defs>
            <linearGradient id="${gradientId}" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="${color}" stop-opacity="0.22"/>
                <stop offset="100%" stop-color="${color}" stop-opacity="0.02"/>
            </linearGradient>
        </defs>
        <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>
        ${grid}
        <line x1="${margin.left}" y1="${bottom}" x2="${margin.left + plotW}" y2="${bottom}" stroke="${BRAND.muted}" stroke-width="1.2"/>
        <line x1="${margin.left}" y1="${margin.top}" x2="${margin.left}" y2="${bottom}" stroke="${BRAND.muted}" stroke-width="1.2"/>
        ${areaPath ? `<path d="${areaPath}" fill="url(#${gradientId})"/>` : ''}
        ${linePath && points.length > 1 ? `<path d="${linePath}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
        ${markers}
        <text x="${margin.left + plotW / 2}" y="${height - 12}" text-anchor="middle" font-size="12" font-weight="700" fill="${BRAND.navy}">Caudal (L/s)</text>
        <text transform="translate(18 ${margin.top + plotH / 2}) rotate(-90)" text-anchor="middle" font-size="12" font-weight="700" fill="${BRAND.navy}">Gasto específico (L/s/m)</text>
    </svg>`;
}

function formatDate(value?: string | null) {
    if (!value) return '';
    const date = new Date(value.length <= 10 ? value + 'T12:00:00' : value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
}

function field(label: string, value: unknown) {
    return `<div class="field"><div class="field-label">${esc(label)}</div><div class="field-value">${esc(value) || '—'}</div></div>`;
}

function pageHeader(title: string, folio?: string | null) {
    return `<div class="page-header">
        <div class="ph-brand"><img src="${window.location.origin}/logo.png" alt=""/><div><div class="ph-company">${COMPANY_NAME}</div><div class="ph-title">${esc(title)}</div></div></div>
        ${folio ? `<div class="ph-folio">${esc(folio.startsWith('Folio') ? folio : `Folio ${folio}`)}</div>` : ''}
    </div>`;
}

/** Documento HTML completo del reporte de aforo listo para imprimir o guardar como PDF */
export function buildAforoReportHtml(rec: AforoReportData, clientName?: string | null): string {
    const points = getValidStabilityPoints(rec.stability_points);
    const recommended = parseAforoNumber(rec.recommended_flow_lps);
    const staticLevel = parseAforoNumber(rec.hydrostatic_level);
    const curveSvg = buildAforoCurveSvg(rec.stability_points, { recommendedFlow: recommended, staticLevel });
    const specificSvg = buildSpecificCapacitySvg(rec.stability_points, staticLevel);
    const measurements = [...(rec.measurements || [])].sort((a, b) => (a.row_index || 0) - (b.row_index || 0));
    const reportDate = formatDate(rec.start_datetime || rec.created_at);
    const duration = rec.duration_hours ? `${rec.duration_hours} horas` : '';
    const maxFlow = points.length ? Math.max(...points.map(p => p.flow_lps)) : null;
    const maxLevel = points.length ? Math.max(...points.map(p => p.level_m)) : null;

    const readingsRows = measurements.map((m, i) => `<tr>
        <td>${i + 1}</td><td class="nowrap">${esc(m.day_label)}</td><td class="nowrap">${esc(m.hour_label)}</td><td>${esc(m.dynamic_level)}</td>
        <td>${esc(m.pump_rpm)}</td><td>${esc(m.amp_reading)}</td><td>${esc(m.flow_lps)}</td><td>${esc(m.ph)}</td><td>${esc(m.conductivity)}</td><td>${esc(m.hardness)}</td><td>${esc(m.nozzle)}</td>
        <td class="left">${esc(m.observations)}</td></tr>`).join('');

    const pointsRows = points.map((p, i) => `<tr>
        <td>${i + 1}</td><td><strong>${formatAforoNumber(p.level_m)}</strong></td><td><strong>${formatAforoNumber(p.flow_lps)}</strong></td><td>${esc(p.speed) || '—'}</td>${staticLevel !== null ? `<td>${formatAforoNumber(p.level_m - staticLevel)}</td><td>${p.level_m - staticLevel > 0 ? formatAforoNumber(p.flow_lps / (p.level_m - staticLevel)) : '—'}</td>` : ''}</tr>`).join('');

    return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"/>
<title>Reporte de Aforo ${esc(rec.folio || '')} ${esc(rec.location || '')}</title>
<style>
  @page { size: letter; margin: 14mm 14mm 16mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Segoe UI', Arial, sans-serif; color: ${BRAND.ink}; font-size: 11px; line-height: 1.45; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .page { page-break-after: always; break-after: page; }
  .page:last-child { page-break-after: auto; break-after: auto; }

  /* Portada */
  .cover { min-height: 246mm; display: flex; flex-direction: column; }
  .cover-band { background: linear-gradient(135deg, ${BRAND.navy} 0%, ${BRAND.primaryDark} 70%, ${BRAND.primary} 100%); color: #fff; border-radius: 14px; padding: 28px 30px; display: flex; align-items: center; gap: 22px; }
  .cover-logo { background: #fff; border-radius: 14px; padding: 10px; width: 108px; height: 108px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
  .cover-logo img { max-width: 100%; max-height: 100%; }
  .cover-company { font-size: 19px; font-weight: 800; letter-spacing: .5px; }
  .cover-services { font-size: 9.5px; opacity: .9; margin-top: 6px; max-width: 470px; }
  .cover-main { flex: 1; display: flex; flex-direction: column; justify-content: center; padding: 34px 6px; }
  .cover-kicker { font-size: 12px; font-weight: 700; letter-spacing: 3px; color: ${BRAND.primaryDark}; text-transform: uppercase; }
  .cover-title { font-size: 38px; font-weight: 800; color: ${BRAND.navy}; line-height: 1.1; margin-top: 8px; }
  .cover-well { font-size: 20px; font-weight: 600; color: ${BRAND.ink}; margin-top: 12px; }
  .cover-rule { width: 90px; height: 5px; border-radius: 3px; background: ${BRAND.primary}; margin: 22px 0; }
  .cover-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .cover-item { border: 1px solid ${BRAND.line}; border-left: 4px solid ${BRAND.primary}; border-radius: 10px; padding: 10px 14px; background: #fff; }
  .cover-item .k { font-size: 9px; font-weight: 700; color: ${BRAND.muted}; text-transform: uppercase; letter-spacing: 1px; }
  .cover-item .v { font-size: 14px; font-weight: 700; color: ${BRAND.ink}; margin-top: 2px; }
  .cover-highlight { margin-top: 18px; display: flex; gap: 12px; }
  .stat { flex: 1; background: ${BRAND.soft}; border-radius: 10px; padding: 12px 14px; }
  .stat .k { font-size: 9px; font-weight: 700; color: ${BRAND.primaryDark}; text-transform: uppercase; letter-spacing: 1px; }
  .stat .v { font-size: 22px; font-weight: 800; color: ${BRAND.navy}; }
  .stat.rec { background: #fffbeb; }
  .stat.rec .k { color: #b45309; }
  .stat.rec .v { color: #92400e; }
  .cover-footer { border-top: 2px solid ${BRAND.primary}; padding-top: 10px; display: flex; justify-content: space-between; font-size: 10px; color: ${BRAND.muted}; }

  /* Encabezado de páginas interiores */
  .page-header { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid ${BRAND.primary}; padding-bottom: 8px; margin-bottom: 16px; }
  .ph-brand { display: flex; align-items: center; gap: 10px; }
  .ph-brand img { height: 42px; }
  .ph-company { font-size: 12px; font-weight: 800; color: ${BRAND.navy}; }
  .ph-title { font-size: 10px; font-weight: 700; color: ${BRAND.primaryDark}; text-transform: uppercase; letter-spacing: 1px; }
  .ph-folio { font-size: 11px; font-weight: 700; color: ${BRAND.primaryDark}; background: ${BRAND.soft}; border: 1px solid #bae6fd; border-radius: 999px; padding: 3px 12px; }

  h2 { font-size: 12px; font-weight: 800; color: ${BRAND.navy}; text-transform: uppercase; letter-spacing: 1px; margin: 16px 0 8px; display: flex; align-items: center; gap: 8px; }
  h2::before { content: ''; width: 4px; height: 14px; border-radius: 2px; background: ${BRAND.primary}; }
  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 18px; }
  .grid-3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px 18px; }
  .field { border-bottom: 1px solid ${BRAND.line}; padding: 4px 0; }
  .field-label { font-size: 8.5px; font-weight: 700; color: ${BRAND.muted}; text-transform: uppercase; letter-spacing: .5px; }
  .field-value { font-size: 11px; font-weight: 600; min-height: 15px; }
  .card { border: 1px solid ${BRAND.line}; border-radius: 10px; padding: 12px 14px; }

  table { width: 100%; border-collapse: collapse; font-size: 10px; }
  thead { display: table-header-group; }
  th { background: ${BRAND.navy}; color: #fff; padding: 6px 5px; font-weight: 700; font-size: 9.5px; }
  td { border-bottom: 1px solid ${BRAND.line}; padding: 5px; text-align: center; }
  td.left { text-align: left; }
  td.nowrap { white-space: nowrap; }
  table.readings th, table.readings td { padding: 1.5px 4px; line-height: 1.25; }
  tbody tr:nth-child(even) td { background: #f8fafc; }
  tr { page-break-inside: avoid; }

  .curve-layout { display: grid; grid-template-columns: 1fr; gap: 12px; }
  .curve-layout table { max-width: 380px; }
  .chart-box { border: 1px solid ${BRAND.line}; border-radius: 10px; padding: 8px; page-break-inside: avoid; break-inside: avoid; }
  .chart-title { text-align: center; font-size: 11px; font-weight: 800; color: ${BRAND.navy}; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 4px; }
  .text-block { border: 1px solid ${BRAND.line}; border-radius: 10px; padding: 12px 14px; font-size: 11.5px; text-align: justify; }
  .rec-block { background: #fffbeb; border: 1px solid #fde68a; border-left: 4px solid ${BRAND.accent}; border-radius: 10px; padding: 12px 14px; font-size: 11.5px; }
  .rec-flow { font-size: 14px; font-weight: 800; color: #b45309; margin-bottom: 4px; }
  .empty { color: ${BRAND.muted}; font-style: italic; }
  .signatures { display: grid; grid-template-columns: repeat(3, 1fr); gap: 26px; margin-top: 46px; text-align: center; page-break-inside: avoid; }
  .sig { border-top: 1px solid ${BRAND.ink}; padding-top: 5px; font-size: 9.5px; font-weight: 700; text-transform: uppercase; }
  .doc-footer { margin-top: 18px; text-align: center; font-size: 9px; color: ${BRAND.muted}; }
  @media screen { body { background: #e2e8f0; } .page { background: #fff; width: 216mm; min-height: 279mm; margin: 16px auto; padding: 14mm; box-shadow: 0 4px 20px rgba(15,23,42,.15); } }
</style></head><body>

<section class="page">
  <div class="cover">
    <div class="cover-band">
      <div class="cover-logo"><img src="${window.location.origin}/logo.png" alt="Núcleo de Ingeniería"/></div>
      <div><div class="cover-company">${COMPANY_NAME}</div><div class="cover-services">${COMPANY_SERVICES}</div></div>
    </div>
    <div class="cover-main">
      <div class="cover-kicker">Reporte técnico</div>
      <div class="cover-title">Aforo de pozo profundo<br/>y curva de comportamiento hidráulico</div>
      ${rec.location ? `<div class="cover-well">${esc(rec.location)}</div>` : ''}
      <div class="cover-rule"></div>
      <div class="cover-grid">
        <div class="cover-item"><div class="k">Cliente</div><div class="v">${esc(clientName) || '—'}</div></div>
        <div class="cover-item"><div class="k">Folio</div><div class="v">${esc(rec.folio) || '—'}</div></div>
        <div class="cover-item"><div class="k">Fecha del aforo</div><div class="v">${esc(reportDate) || '—'}</div></div>
        <div class="cover-item"><div class="k">Duración</div><div class="v">${esc(duration) || '—'}</div></div>
      </div>
      ${points.length || recommended !== null ? `<div class="cover-highlight">
        ${maxFlow !== null ? `<div class="stat"><div class="k">Caudal máximo estable</div><div class="v">${formatAforoNumber(maxFlow)} L/s</div></div>` : ''}
        ${staticLevel !== null ? `<div class="stat"><div class="k">Nivel estático</div><div class="v">${formatAforoNumber(staticLevel)} m</div></div>` : ''}
        ${maxLevel !== null ? `<div class="stat"><div class="k">Nivel dinámico máximo</div><div class="v">${formatAforoNumber(maxLevel)} m</div></div>` : ''}
        ${recommended !== null ? `<div class="stat rec"><div class="k">Gasto recomendado</div><div class="v">${formatAforoNumber(recommended)} L/s</div></div>` : ''}
      </div>` : ''}
    </div>
    <div class="cover-footer"><span>Tel. ${COMPANY_PHONES}</span><span>Documento generado el ${formatDate(new Date().toISOString())}</span></div>
  </div>
</section>

<section class="page">
  ${pageHeader('Datos del aforo', rec.folio)}
  <h2>Información general</h2>
  <div class="grid-3">
    ${field('Cliente', clientName)}
    ${field('Pozo / Ubicación', rec.location)}
    ${field('Perforó', rec.drilled_by)}
    ${field('Inicio del aforo', rec.start_datetime ? new Date(rec.start_datetime).toLocaleString('es-MX') : '')}
    ${field('Duración', duration)}
    ${field('Fórmula de gasto', rec.aforo_formula)}
  </div>
  <div class="grid-2" style="margin-top:6px">
    <div>
      <h2>Características del equipo</h2>
      <div class="grid-2">
        ${field('Bomba (marca)', rec.pump_brand)}
        ${field('Modelo', rec.pump_model)}
        ${field('Diámetro', rec.pump_diameter)}
        ${field('Modelo de impulsores', rec.impeller_model)}
        ${field('Tubo de succión', rec.suction_pipe)}
        ${field('Long. total de columna', rec.total_column_length)}
        ${field('Motor', rec.motor_info)}
        ${field('Método de aforo', rec.flow_method)}
      </div>
    </div>
    <div>
      <h2>Características del pozo</h2>
      <div class="grid-2">
        ${field('Profundidad total', rec.well_total_depth)}
        ${field('Diámetro del tubo', rec.well_pipe_diameter)}
        ${field('Long. tubo liso', rec.well_pipe_use_length)}
        ${field('Long. de ademe', rec.well_ademe_length)}
        ${field('Long. tubo ranurado', rec.well_annular_length)}
        ${field('Long. filtro de grava', rec.well_gravel_filter_length)}
        ${field('Diám. filtro cementación', rec.well_cement_diameter)}
        ${field('Nivel hidrostático', rec.hydrostatic_level)}
      </div>
    </div>
  </div>
  <h2>Registro de lecturas</h2>
  <table class="readings">
    <thead><tr><th>#</th><th>Día</th><th>Hora</th><th>Nivel dinámico</th><th>Vel. bomba / Hz</th><th>Amp.</th><th>Gasto L/s</th><th>pH</th><th>Conduct.</th><th>Dureza</th><th>Boquilla</th><th>Observaciones</th></tr></thead>
    <tbody>${readingsRows || '<tr><td colspan="12" class="empty">Sin lecturas registradas</td></tr>'}</tbody>
  </table>
</section>

<section class="page">
  ${pageHeader('Curva de aforo', rec.folio)}
  <h2>Puntos de estabilidad y curva de comportamiento hidráulico</h2>
  ${points.length ? `<div class="curve-layout">
    <table>
      <thead><tr><th>#</th><th>Metros</th><th>L/s</th><th>Hz / RPM</th>${staticLevel !== null ? '<th>Abatimiento (m)</th><th>Gasto esp. (L/s/m)</th>' : ''}</tr></thead>
      <tbody>${pointsRows}</tbody>
    </table>
    <div class="chart-box"><div class="chart-title">Curva de comportamiento hidráulico</div>${curveSvg}</div>
    ${specificSvg ? `<div class="chart-box"><div class="chart-title">Gasto específico de los puntos estabilizados</div>${specificSvg}</div>` : ''}
  </div>` : '<p class="empty">No se registraron puntos de estabilidad para este aforo.</p>'}

  <h2>Análisis hidráulico y observaciones</h2>
  <div class="text-block">${rec.observations ? escMultiline(rec.observations) : '<span class="empty">Sin observaciones.</span>'}</div>

  <h2>Recomendaciones</h2>
  <div class="rec-block">
    ${recommended !== null ? `<div class="rec-flow">Tasa de extracción recomendada: ${formatAforoNumber(recommended)} L/s</div>` : ''}
    ${rec.recommendations ? escMultiline(rec.recommendations) : (recommended === null ? '<span class="empty">Sin recomendaciones.</span>' : '')}
  </div>

  <div class="signatures">
    <div class="sig">Elaboró</div><div class="sig">Revisó</div><div class="sig">Recibió (Cliente)</div>
  </div>
  <div class="doc-footer">${COMPANY_NAME} · Tel. ${COMPANY_PHONES}</div>
</section>
</body></html>`;
}

/** Abre el reporte en una ventana nueva y lanza la impresión (Guardar como PDF) */
export function openAforoReport(rec: AforoReportData, clientName?: string | null) {
    const pw = window.open('', '_blank');
    if (!pw) {
        alert('Permite las ventanas emergentes para generar el reporte.');
        return;
    }
    const html = buildAforoReportHtml(rec, clientName)
        .replace('</body>', '<script>window.onload = () => setTimeout(() => window.print(), 300);</script></body>');
    pw.document.write(html);
    pw.document.close();
    pw.focus();
}

export function getClientPortalAforoLink(clientId: string) {
    return `${window.location.origin}/client-portal/${clientId}?tab=aforos`;
}
