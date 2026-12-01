-- =============================================
-- Aforos: curva de aforo (puntos de estabilidad) y recomendaciones
-- Permite generar el reporte de aforo con gráfica para el cliente
-- =============================================

ALTER TABLE aforo_records
    ADD COLUMN IF NOT EXISTS stability_points     JSONB NOT NULL DEFAULT '[]'::jsonb,  -- [{ level_m, flow_lps, speed }]
    ADD COLUMN IF NOT EXISTS recommended_flow_lps NUMERIC(10,2),                       -- Gasto de extracción recomendado
    ADD COLUMN IF NOT EXISTS recommendations      TEXT;

COMMENT ON COLUMN aforo_records.stability_points     IS 'Puntos de estabilidad de la curva de aforo: nivel dinámico (m), caudal (L/s) y velocidad/frecuencia';
COMMENT ON COLUMN aforo_records.recommended_flow_lps IS 'Gasto de extracción recomendado en L/s';
COMMENT ON COLUMN aforo_records.recommendations      IS 'Recomendaciones del aforo para el cliente';
