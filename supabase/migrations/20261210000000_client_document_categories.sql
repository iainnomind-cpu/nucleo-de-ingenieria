-- Carpeta interna de documentos por cliente: categorías (órdenes de compra, curvas de bomba, etc.)
ALTER TABLE public.client_documents ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'otros';
ALTER TABLE public.client_documents ADD COLUMN IF NOT EXISTS notes TEXT;

COMMENT ON COLUMN public.client_documents.category IS 'orden_compra | curva_bomba | cotizacion | factura | contrato | ficha_tecnica | foto | otros';
COMMENT ON COLUMN public.client_documents.notes IS 'Nota corta opcional (p. ej. "OC Silva", "Transformador 75 kVA")';

CREATE INDEX IF NOT EXISTS idx_client_documents_client_category ON public.client_documents(client_id, category);

-- Permitir mover un documento de categoría o editar su nota
DROP POLICY IF EXISTS "Enable update for authenticated users" ON public.client_documents;
CREATE POLICY "Enable update for authenticated users"
ON public.client_documents FOR UPDATE USING (true) WITH CHECK (true);
