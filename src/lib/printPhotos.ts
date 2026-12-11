// Utilidades compartidas para los formatos impresos (ventanas con document.write).

type PrintPhoto = { url?: string; filename?: string } | string;

const photoUrl = (p: PrintPhoto) => (typeof p === 'string' ? p : p?.url || '');

/** Sección "Fotografías" lista para imprimir. Devuelve '' si no hay fotos. */
export function printPhotosHtml(photos: unknown, title = 'Fotografías'): string {
    const list = (Array.isArray(photos) ? photos : []).map(p => photoUrl(p as PrintPhoto)).filter(Boolean);
    if (list.length === 0) return '';
    return `
<div style="margin-top:14px;page-break-inside:avoid;break-inside:avoid;">
  <div style="font-size:11px;font-weight:bold;background:#e2e8f0;padding:4px 8px;margin-bottom:6px;text-transform:uppercase;-webkit-print-color-adjust:exact;print-color-adjust:exact;">${title}</div>
  <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;">
    ${list.map(u => `<img src="${u}" style="width:100%;height:120px;object-fit:cover;border:1px solid #cbd5e1;border-radius:4px;page-break-inside:avoid;break-inside:avoid;" />`).join('')}
  </div>
</div>`;
}

/**
 * Script que espera a que carguen todas las imágenes (máx. 10 s) antes de abrir el diálogo de impresión.
 * Sustituye a `window.onload=()=>window.print()` y a `setTimeout(print, 500)`, que imprimían sin fotos
 * cuando la conexión era lenta.
 */
export const PRINT_WHEN_IMAGES_READY_SCRIPT = `<script>
(function(){
  var done=false;
  function go(){ if(done) return; done=true; setTimeout(function(){ window.focus(); window.print(); }, 150); }
  function check(){
    var imgs=Array.prototype.slice.call(document.images);
    var pending=imgs.filter(function(i){ return !i.complete; });
    if(pending.length===0) return go();
    var left=pending.length;
    pending.forEach(function(i){
      var f=function(){ left--; if(left<=0) go(); };
      i.addEventListener('load', f); i.addEventListener('error', f);
    });
    setTimeout(go, 10000);
  }
  if(document.readyState==='complete') check(); else window.addEventListener('load', check);
})();
</script>`;
