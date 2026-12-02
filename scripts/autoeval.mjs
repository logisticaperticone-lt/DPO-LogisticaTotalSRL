// Lee las autoevaluaciones DPO de la carpeta de Google Drive y las guarda en Firestore (config/autoeval).
// Cada archivo tiene que tener el mes en el nombre: 2026_12, 2027_01, 2027-02...
// La carpeta tiene que estar compartida (Lector) con el mail de la cuenta de servicio (client_email del FIREBASE_SA).
import admin from "firebase-admin";
import {JWT} from "google-auth-library";
import * as XLSX from "xlsx";

const FOLDER = process.env.DRIVE_FOLDER || "1wKVEeznH1IJUyWoKRZtfgJ_NCazFE63C";
const FORZAR = process.env.FORZAR === "true";
const sa = JSON.parse(process.env.FIREBASE_SA || "{}");
if (!sa.client_email) { console.error("Falta el secreto FIREBASE_SA"); process.exit(1); }
admin.initializeApp({credential: admin.credential.cert(sa)});
const db = admin.firestore();

// ---------------------------------------------------------------- lector (mismo que la página)
const HOJAS = {seguridad: "SEG", gente: "GEN", "gestión": "GES", gestion: "GES", entrega: "ENT", flota: "FLO", "almacén": "ALM", almacen: "ALM", planeamiento: "PLA"};
const num = v => { if (typeof v === "number") return v; const n = parseFloat(String(v ?? "").replace(",", ".")); return isNaN(n) ? null : n; };
export function leerAutoeval(wb) {
  const puntos = {}, pilares = {};
  for (const name of wb.SheetNames) {
    const pid = HOJAS[name.trim().toLowerCase()]; if (!pid) continue;
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], {header: 1, raw: true, defval: null});
    const loc = {};
    for (const r of rows.slice(1)) {
      const m = String(r[2] ?? "").trim().match(/^(\d{1,2})\s*[.,]\s*(\d{1,2})$/); if (!m || !r[3]) continue;
      let s = null; for (const i of [11, 14, 12, 15]) { const v = num(r[i]); if (v != null && [0, 1, 3, 5].includes(v)) { s = v; break; } }
      loc[`${pid}-${+m[1]}.${+m[2]}`] = {s, w: num(r[5]) || 1};
    }
    const vals = Object.values(loc);
    if (!vals.length) continue;
    if (vals.every(x => !x.s)) continue;              // pilar sin autoevaluar (todo en 0)
    let n = 0, d = 0;
    for (const [k, x] of Object.entries(loc)) { puntos[k] = x.s; if (x.s != null) { n += x.s * x.w; d += 5 * x.w; } }
    pilares[pid] = d ? n / d : null;
  }
  return {puntos, pilares};
}
const mesDe = nombre => { const m = String(nombre).match(/(20\d\d)\s*[_.\- ]\s*(0[1-9]|1[0-2])(?!\d)/); return m ? `${m[1]}_${m[2]}` : null; };

// ---------------------------------------------------------------- Drive
const jwt = new JWT({email: sa.client_email, key: sa.private_key, scopes: ["https://www.googleapis.com/auth/drive.readonly"]});
async function drive(path, bin) {
  const {token} = await jwt.getAccessToken();
  const r = await fetch("https://www.googleapis.com/drive/v3/" + path, {headers: {Authorization: "Bearer " + token}});
  if (!r.ok) { const t = await r.text(); const e = new Error(`Drive ${r.status}: ${t.slice(0, 300)}`); e.status = r.status; throw e; }
  return bin ? Buffer.from(await r.arrayBuffer()) : r.json();
}
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", GSHEET = "application/vnd.google-apps.spreadsheet";

async function main() {
  let files;
  try {
    const q = encodeURIComponent(`'${FOLDER}' in parents and trashed = false`);
    files = (await drive(`files?q=${q}&fields=files(id,name,mimeType,modifiedTime)&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true`)).files || [];
  } catch (e) {
    console.error(e.message);
    if (/has not been used|disabled|SERVICE_DISABLED/i.test(e.message)) console.error("→ Hay que habilitar la Google Drive API en el proyecto de Google Cloud (ver README).");
    console.error(`→ Compartí la carpeta del Drive (Lector) con: ${sa.client_email}`);
    process.exit(1);
  }
  console.log(`Carpeta: ${files.length} archivos. Cuenta: ${sa.client_email}`);
  if (!files.length) console.log(`(Si la carpeta tiene archivos, compartila como Lector con ${sa.client_email})`);
  const porMes = {};
  for (const f of files) {
    if (![XLSX_MIME, GSHEET].includes(f.mimeType) && !/\.xls[xm]$/i.test(f.name)) continue;
    const k = mesDe(f.name); if (!k) { console.log(`  ignorado (sin mes en el nombre): ${f.name}`); continue; }
    if (!porMes[k] || f.modifiedTime > porMes[k].modifiedTime) porMes[k] = f;
  }
  const ref = db.doc("config/autoeval");
  const actual = (await ref.get()).data()?.meses || {};
  const nuevos = {};
  for (const [k, f] of Object.entries(porMes).sort()) {
    const ya = actual[k];
    if (!FORZAR && ya && ya.fileId === f.id && ya.modificado === f.modifiedTime) { console.log(`  ${k}: sin cambios`); continue; }
    const buf = f.mimeType === GSHEET ? await drive(`files/${f.id}/export?mimeType=${encodeURIComponent(XLSX_MIME)}`, true) : await drive(`files/${f.id}?alt=media&supportsAllDrives=true`, true);
    const {puntos, pilares} = leerAutoeval(XLSX.read(buf, {type: "buffer"}));
    const n = Object.keys(puntos).length;
    if (!n) { console.log(`  ${k}: ${f.name} no tiene el formato de la autoevaluación, se saltea`); continue; }
    nuevos[k] = {archivo: f.name, fileId: f.id, modificado: f.modifiedTime, cargado: new Date().toISOString(), origen: "drive", puntos, pilares};
    console.log(`  ${k}: ${f.name} → ${n} puntos · ` + Object.entries(pilares).map(([p, v]) => `${p} ${v == null ? "—" : (v * 100).toFixed(1) + "%"}`).join(" "));
  }
  if (Object.keys(nuevos).length) await ref.set({meses: nuevos, actualizado: new Date().toISOString()}, {merge: true});
  console.log(`Listo: ${Object.keys(nuevos).length} meses cargados o actualizados.`);
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) main().catch(e => { console.error(e); process.exit(1); });
