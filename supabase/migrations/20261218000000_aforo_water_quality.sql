-- =============================================
-- Aforos: calidad del agua por lectura (pH, conductividad, dureza)
-- y soporte de aforos de 72 horas (duration_hours ya es INTEGER libre)
-- =============================================

ALTER TABLE aforo_measurements
    ADD COLUMN IF NOT EXISTS ph           TEXT,
    ADD COLUMN IF NOT EXISTS conductivity TEXT,
    ADD COLUMN IF NOT EXISTS hardness     TEXT;

COMMENT ON COLUMN aforo_measurements.ph           IS 'pH del agua en la lectura';
COMMENT ON COLUMN aforo_measurements.conductivity IS 'Conductividad eléctrica (µS/cm)';
COMMENT ON COLUMN aforo_measurements.hardness     IS 'Dureza total (mg/L CaCO3)';

NOTIFY pgrst, 'reload schema';
