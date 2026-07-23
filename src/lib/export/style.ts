/**
 * Gaya bersama seluruh laporan HTML (per sesi maupun per ruas).
 *
 * Disatukan di sini agar laporan gabungan ruas dan laporan sesi tampil sebagai
 * satu keluarga dokumen — pembaca tak perlu belajar dua tata letak — dan agar
 * perbaikan tampilan cetak cukup dilakukan sekali.
 */

export const REPORT_CSS = String.raw`
:root{--ink:#0f171b;--muted:#6b7a81;--line:#e1e5e7;--bg:#fff;--panel:#f6f8f9}
*{box-sizing:border-box}
body{font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:var(--ink);margin:0;background:var(--bg)}
.wrap{max-width:60rem;margin:0 auto;padding:2rem 1.4rem}
h1{font-size:1.5rem;margin:0 0 .2rem}h2{font-size:1.05rem;margin:1.8rem 0 .7rem;padding-bottom:.3rem;border-bottom:2px solid var(--line)}
.sub{color:var(--muted);margin:0 0 1.2rem}
.note{color:var(--muted);font-size:.8rem;margin:.1rem 0 .7rem;line-height:1.5}
.plate{display:inline-block;border:1px solid var(--line);border-radius:5px;padding:.25rem .5rem;font:600 .68rem/1 monospace;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
.kpi{display:grid;grid-template-columns:repeat(auto-fit,minmax(8rem,1fr));gap:.7rem;margin:1rem 0}
.kpi>div{border:1px solid var(--line);border-radius:8px;padding:.7rem .9rem;background:var(--panel)}
.kpi b{display:block;font-size:1.5rem;line-height:1.1}.kpi .u{color:var(--muted);font-size:.7rem;text-transform:uppercase;letter-spacing:.06em}
.two{display:grid;grid-template-columns:1fr 1fr;gap:1rem}
.card{border:1px solid var(--line);border-radius:8px;padding:.7rem;background:var(--bg)}
.card h3{margin:0 0 .5rem;font-size:.72rem;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}
.inputs{display:grid;grid-template-columns:1fr 1fr;gap:.3rem 1.2rem;font-size:.9rem}
.inputs .k{color:var(--muted)}
.qrow{display:flex;align-items:center;gap:.5rem;font-size:.9rem;padding:.15rem 0}.qrow b{margin-left:auto}.qrow .muted{color:var(--muted);width:3rem;text-align:right}
.sw{width:11px;height:11px;border-radius:2px;display:inline-block}
table{border-collapse:collapse;width:100%;font-size:12.5px}th,td{border:1px solid var(--line);padding:5px 9px;text-align:left}th{background:var(--panel)}
.n{text-align:right;font-variant-numeric:tabular-nums}
.muted{color:var(--muted)}
.concern{border:1px solid var(--line);border-radius:8px;padding:.7rem;margin:.7rem 0;break-inside:avoid}
.chead{font-size:.95rem}.cmeta{color:#d23b2e;font-size:.85rem;margin:.2rem 0 .5rem}
.cbody{display:grid;grid-template-columns:1fr 1fr;gap:.7rem;align-items:center}
.cbody3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:.7rem;align-items:start}
.cell{margin:0}.cell figcaption{font:600 .66rem/1.4 monospace;color:var(--muted);margin-bottom:.25rem;text-transform:uppercase;letter-spacing:.05em}
.concern.urgent{border-color:#ec008c;box-shadow:0 0 0 2px #ec008c22}
.cphoto{width:100%;border-radius:6px;max-height:230px;object-fit:cover}
.mapimg{width:100%;border-radius:6px;display:block;border:1px solid var(--line)}
.legend{display:flex;flex-wrap:wrap;gap:.6rem;font-size:.74rem;color:var(--muted);margin-top:.5rem}
.legend span{display:inline-flex;align-items:center;gap:.3rem}.legend i{width:12px;height:12px;border-radius:3px;display:inline-block}
.fml{font-family:ui-monospace,monospace;font-size:13px;background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:.5rem .7rem;overflow-x:auto;line-height:1.7}
.cphoto.noimg{display:grid;place-items:center;background:var(--panel);color:var(--muted);height:120px}
.kmgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(9rem,1fr));gap:.6rem}
.kmgrid figure{margin:0}.kmgrid img{width:100%;border-radius:6px;display:block}.kmgrid figcaption{font:600 .7rem/1.4 monospace;color:var(--muted);margin-top:.2rem}
.foot{margin-top:2rem;padding-top:1rem;border-top:1px solid var(--line);color:var(--muted);font-size:.78rem}
@media print{.wrap{max-width:none}.concern{break-inside:avoid}}
@media (max-width:640px){.two,.cbody,.cbody3{grid-template-columns:1fr}}

/* ---- poles keterbacaan & hasil cetak PDF ---- */
body{font-size:14.5px;counter-reset:sec}
.wrap{max-width:62rem}
h2{margin:2.1rem 0 .8rem;font-size:1.1rem;display:flex;align-items:center;gap:.55rem;border-bottom:2px solid var(--line);padding-bottom:.35rem}
h2::before{content:counter(sec);counter-increment:sec;background:var(--ink);color:#fff;font:700 .7rem/1 monospace;min-width:1.45rem;height:1.45rem;display:inline-grid;place-items:center;border-radius:5px;flex:none}
table{margin-top:.2rem}
table tbody tr:nth-child(odd){background:#fafbfc}
th,td{padding:6px 10px}
thead th{position:relative;font-size:.72rem;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.kpi>div{display:flex;flex-direction:column;justify-content:center;min-height:4.6rem}
.kmpair{display:grid;grid-template-columns:1fr 1fr;gap:.5rem;border:1px solid var(--line);border-radius:8px;padding:.6rem;margin:.6rem 0;break-inside:avoid}
.kmpair h4{grid-column:1/-1;margin:0 0 .2rem;font-size:.8rem;color:var(--muted);text-transform:uppercase;letter-spacing:.06em}
.kmpair figure{margin:0}.kmpair img{width:100%;border-radius:6px;display:block}
.kmpair figcaption{font:600 .68rem/1.4 monospace;color:var(--muted);margin-top:.25rem}
@media print{
  @page{margin:14mm}
  .card,.concern,figure,table,.kmpair,.cbody3{break-inside:avoid}
  h2{break-after:avoid}
  a{color:inherit;text-decoration:none}
}
`;
