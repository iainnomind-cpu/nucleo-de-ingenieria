-- Ficha técnica de equipos de aforo (motores y bombas) con fotos y curvas
ALTER TABLE inventory_products ADD COLUMN IF NOT EXISTS equipment_specs JSONB DEFAULT '{}'::jsonb;
ALTER TABLE inventory_products ADD COLUMN IF NOT EXISTS photos JSONB DEFAULT '[]'::jsonb;
ALTER TABLE inventory_products ADD COLUMN IF NOT EXISTS curve_photos JSONB DEFAULT '[]'::jsonb;

COMMENT ON COLUMN inventory_products.equipment_specs IS 'Equipos de aforo: { type: motor|bomba|otro, hp, outer_diameter, height, nema, shaft_diameter, model, stages }';
COMMENT ON COLUMN inventory_products.photos IS 'Fotos del equipo (PhotoAttachment[])';
COMMENT ON COLUMN inventory_products.curve_photos IS 'Curvas de la bomba / motor (PhotoAttachment[])';
