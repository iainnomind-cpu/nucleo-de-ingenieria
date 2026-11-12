-- =============================================
-- Finanzas: contactos secundarios de clientes
-- Personas adicionales de cada empresa del CRM (cuentas por pagar, compras, etc.)
-- =============================================

CREATE TABLE IF NOT EXISTS client_secondary_contacts (
    id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    client_id   UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    full_name   TEXT NOT NULL,
    position    TEXT,          -- Puesto / cargo
    area        TEXT,          -- Área: Cuentas por pagar, Compras, Dirección...
    phone       TEXT,
    email       TEXT,
    notes       TEXT,
    is_active   BOOLEAN NOT NULL DEFAULT true,
    created_by  UUID REFERENCES app_users(id) ON DELETE SET NULL,
    created_at  TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at  TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_client_secondary_contacts_client ON client_secondary_contacts(client_id);

ALTER TABLE client_secondary_contacts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow all on client_secondary_contacts" ON client_secondary_contacts;
CREATE POLICY "Allow all on client_secondary_contacts" ON client_secondary_contacts FOR ALL USING (true) WITH CHECK (true);

COMMENT ON TABLE client_secondary_contacts IS 'Contactos secundarios de cada cliente del CRM, administrados desde Finanzas';
