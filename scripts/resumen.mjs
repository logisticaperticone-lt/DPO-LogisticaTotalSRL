// Resumen DPO cada 2 lunes.
// Lo corre la GitHub Action (.github/workflows/resumen-quincenal.yml) todos los lunes; si no pasaron
// 13 días desde el último envío, no hace nada. Así queda "cada 2 lunes" aunque GitHub no tenga ese cron.
//
// Variables de entorno (se cargan como "secrets" en GitHub):
//   FIREBASE_SA     JSON de la cuenta de servicio de Firebase (Configuración > Cuentas de servicio > Generar clave)
//   GMAIL_USER      mail de Gmail que envía (ej. dpo.logisticatotal@gmail.com)
//   GMAIL_APP_PASS  contraseña de aplicación de esa cuenta (16 letras)
//   APP_URL         dirección de la página (GitHub Pages)
//   FORZAR=true     manda aunque no hayan pasado 14 días · PRUEBA=true manda todo solo a GMAIL_USER
//
// Prueba local sin Firebase ni mails:  node resumen.mjs --demo ../contenido_dpo.json  (deja los HTML en ./salida)

import fs from "node:fs";

const ARGS = process.argv.slice(2);
const DEMO = ARGS.includes("--demo") ? ARGS[ARGS.indexOf("--demo") + 1] : null;
const FORZAR = process.env.FORZAR === "true";
const SOLO = (process.env.SOLO || "").trim().toLowerCase();       // mandar solo a esta persona (mail o parte del nombre), de verdad
const PRUEBA = process.env.PRUEBA === "true" && !SOLO;
const APP_URL = process.env.APP_URL || "";
const DIAS = 14;

// ---------------------------------------------------------------- fechas (hora Argentina)
const hoyAR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const dAdd = (s, n) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const fD = s => s ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : "—";
const pct = v => v == null || !isFinite(v) ? "—" : (v * 100).toFixed(1).replace(".", ",") + "%";
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const FREQ = {diaria: 1, semanal: 7, quincenal: 15, mensual: 30, bimestral: 61, trimestral: 91, semestral: 182, anual: 365};
const STL = {ok: "Cumple", par: "Parcial", no: "No cumple", na: "Sin relevar", nap: "No aplica"};

// ---------------------------------------------------------------- datos
async function leerFirebase() {
  const {initializeApp, cert} = await import("firebase-admin/app");
  const {getFirestore} = await import("firebase-admin/firestore");
  initializeApp({credential: cert(JSON.parse(process.env.FIREBASE_SA))});
  const db = getFirestore();
  const col = async n => (await db.collection(n).get()).docs.map(d => ({id: d.id, ...d.data()}));
  const [personas, pilares, puntos, seg, pdas, rutinas, usuarios, snapshots] = await Promise.all(
    ["personas", "pilares", "puntos", "seg", "pdas", "rutinas", "usuarios", "snapshots"].map(col));
  const cfg = (await db.doc("config/general").get()).data() || {};
  return {db, personas, pilares, puntos, seg, pdas, rutinas, usuarios, snapshots, cfg};
}
function leerDemo(f) {
  const C = JSON.parse(fs.readFileSync(f, "utf8"));
  const h = hoyAR();
  return {db: null, personas: C.personas, pilares: C.pilares, puntos: C.puntos, seg: C.seg,
    pdas: [{id: "a", punto: "ALM-3.4", pilar: "ALM", req: "R3.4.2", txt: "Registro de pérdidas en bultos y $", resp: ["karina"], fecha: dAdd(h, -3), estado: "abierto", creado: dAdd(h, -10)},
           {id: "b", punto: "ALM-1.1", pilar: "ALM", req: "R1.1.5", txt: "Medir adherencia ABC semanal", resp: ["belen"], fecha: dAdd(h, 5), estado: "hecho", cerrado: dAdd(h, -1), creado: dAdd(h, -12)}],
    rutinas: C.rutinas.map((r, i) => ({id: "r" + i, ...r, ultima: i % 3 ? dAdd(h, -20) : dAdd(h, -2)})),
    usuarios: [{id: "u1", email: "ivo@demo", rol: "admin", personaId: "ivo"}, {id: "u2", email: "belen@demo", rol: "usuario", personaId: "belen"}, {id: "u3", email: "jorge@demo", rol: "direccion", personaId: "jorge"}],
    snapshots: [], cfg: {}};
}

// ---------------------------------------------------------------- cálculo (mismo criterio que la página)
function armar(D) {
  const PM = new Map(D.personas.map(p => [p.id, p])), PIL = new Map(D.pilares.map(p => [p.id, p]));
  const SEG = Object.fromEntries(D.seg.map(s => [s.id, s]));
  const hijos = id => D.personas.filter(p => p.reportaA === id).map(p => p.id);
  const desc = id => { const o = new Set(), q = [...hijos(id)]; while (q.length) { const x = q.shift(); if (o.has(x)) continue; o.add(x); q.push(...hijos(x)); } return o; };
  const st = (p, r) => SEG[p.id]?.reqs?.[r]?.st || "na";
  const sinRel = p => p.reqs.filter(r => st(p, r.id) === "na").length;
  const calc = p => {   // regla propia de cada punto (niveles 5/3/1)
    const met = id => ["ok", "nap"].includes(st(p, id)), R = p.reqs.map(r => r.id), N = p.niveles || {}, cond = SEG[p.id]?.cond || {};
    for (const v of ["5", "3", "1"]) {
      const L = N[v]; if (!L) continue;
      const req = L.r === "all" ? R : (L.r || []).map(i => R[i - 1]).filter(Boolean);
      if (!req.every(met)) continue;
      if (L.falta != null && R.filter(id => !req.includes(id) && !met(id)).length > L.falta) continue;
      if (L.min != null && R.filter(met).length < L.min) continue;
      if (L.c && !cond[v]) continue;
      return +v;
    }
    return 0;
  };
  const rel = p => { if (p.niveles && !sinRel(p)) return calc(p); const e = SEG[p.id]?.estimado; return e == null ? p.aud : e; };
  const pilPct = (pid, fn) => { let n = 0, d = 0; for (const p of D.puntos) { if (p.pilar !== pid) continue; const v = fn(p); if (v == null) continue; n += v * (p.w || 1); d += 5 * (p.w || 1); } return d ? n / d : null; };
  const abiertos = p => p.reqs.filter(r => !["ok", "nap"].includes(st(p, r.id))).length;
  const rEstado = r => { if (!r.ultima) return "none"; const nx = dAdd(r.ultima, FREQ[r.freq] || 30); return nx < hoyAR() ? "over" : "ok"; };
  return {PM, PIL, SEG, desc, rel, pilPct, abiertos, rEstado, st};
}

// ---------------------------------------------------------------- mail
const CSS = {
  h: "font-family:Segoe UI,Arial,sans-serif;color:#1f2328;font-size:14px;line-height:1.45",
  th: "background:#2b2f36;color:#fff;font-size:12px;text-align:left;padding:6px 9px;border-bottom:2px solid #f07f1d",
  td: "padding:6px 9px;border-bottom:1px solid #eee;font-size:13px;vertical-align:top",
  h3: "font-size:15px;margin:22px 0 8px;color:#2b2f36",
};
const COLSC = {0: "#b91c1c", 1: "#ea580c", 3: "#ca8a04", 5: "#15803d"};
const sc = v => v == null ? "–" : `<span style="display:inline-block;min-width:20px;text-align:center;border-radius:5px;color:#fff;font-weight:700;padding:1px 5px;background:${COLSC[v]}">${v}</span>`;
const tabla = (cab, filas) => `<table style="border-collapse:collapse;width:100%">${"<tr>" + cab.map(c => `<th style="${CSS.th}">${c}</th>`).join("") + "</tr>"}${filas.map(f => "<tr>" + f.map(c => `<td style="${CSS.td}">${c}</td>`).join("") + "</tr>").join("")}</table>`;
const flecha = (a, b) => a == null || b == null || a === b ? "" : b > a ? ' <span style="color:#11663a">▲</span>' : ' <span style="color:#9b1c1c">▼</span>';

function mailPara(u, D, X, ant, desde, hasta) {
  const dir = ["admin", "direccion"].includes(u.rol);
  const me = u.personaId, sub = me ? X.desc(me) : new Set(), ac = new Set(me ? (X.PM.get(me)?.acompana || []) : []);
  const rolDe = p => { const r = p.resp || []; return r.includes(me) ? "Trabajar" : r.some(x => sub.has(x)) ? "Supervisar" : r.some(x => ac.has(x)) ? "Acompañar" : dir ? "Dirección" : null; };
  const mis = D.puntos.filter(p => rolDe(p) && rolDe(p) !== "Dirección");
  const misIds = new Set(mis.map(p => p.id));
  const alcance = new Set([me, ...sub, ...ac]);
  const enAlc = x => dir || misIds.has(x.punto);
  const pdas = D.pdas.filter(enAlc);
  const cerrados = pdas.filter(x => x.estado === "hecho" && x.cerrado >= desde);
  const nuevos = pdas.filter(x => (x.creado || "").slice(0, 10) >= desde);
  const vencidos = pdas.filter(x => x.estado !== "hecho" && x.fecha && x.fecha < hasta);
  const proximos = pdas.filter(x => x.estado !== "hecho" && x.fecha && x.fecha >= hasta && x.fecha <= dAdd(hasta, 14));
  const ruts = D.rutinas.filter(r => dir || (r.resp || []).some(x => alcance.has(x)));
  const rVen = ruts.filter(r => X.rEstado(r) === "over"), rSin = ruts.filter(r => X.rEstado(r) === "none");
  const cambios = [];
  for (const p of (dir ? D.puntos : mis)) for (const [rid, r] of Object.entries(X.SEG[p.id]?.reqs || {})) if ((r.upd || "").slice(0, 10) >= desde) cambios.push({p, rid, r});
  if (!dir && !mis.length && !pdas.length) return null;      // nada para contarle
  const nom = p => X.PM.get(p)?.nombre || p;
  const pil = p => X.PIL.get(p.pilar)?.nombre || p.pilar;
  const link = APP_URL ? `<p><a href="${esc(APP_URL)}" style="display:inline-block;background:#f07f1d;color:#fff;text-decoration:none;padding:9px 16px;border-radius:6px;font-weight:700">Abrir el seguimiento</a></p>` : "";
  let h = `<div style="${CSS.h}"><div style="background:#1a1d22;color:#fff;padding:14px 18px;border-bottom:3px solid #f07f1d"><b style="font-size:17px">SEGUIMIENTO DPO</b><br><span style="opacity:.75">Logística Total · resumen del ${fD(desde)} al ${fD(hasta)}</span></div>
    <div style="padding:6px 18px 18px"><p>Hola ${esc((nom(me) || u.email).split(" ")[0])}, así vienen los puntos DPO${dir ? " de toda la empresa" : " que tenés a cargo"} en las últimas dos semanas.</p>`;
  h += `<p style="background:#f3f4f6;border-left:4px solid #f07f1d;padding:8px 12px">📋 PDAs: <b>${cerrados.length}</b> cerrados · <b>${nuevos.length}</b> nuevos · <b style="color:${vencidos.length ? "#9b1c1c" : "#11663a"}">${vencidos.length} vencidos</b>
    &nbsp;|&nbsp; ✅ Requisitos actualizados: <b>${cambios.length}</b> &nbsp;|&nbsp; 🔁 Rutinas vencidas: <b style="color:${rVen.length ? "#9b1c1c" : "#11663a"}">${rVen.length}</b> de ${ruts.length}</p>`;
  if (dir) h += `<h3 style="${CSS.h3}">🏛 Todos los pilares</h3>` + tabla(["Pilar", "Auditoría", "Seguimiento hace 2 sem.", "Seguimiento hoy", "Meta", "PDAs abiertos", "Vencidos"],
    D.pilares.map(pl => { const a = ant?.pilares?.[pl.id]?.rel, b = X.pilPct(pl.id, X.rel); const pd = D.pdas.filter(x => x.pilar === pl.id && x.estado !== "hecho");
      return [`<b>${esc(pl.nombre)}</b>`, pct(X.pilPct(pl.id, p => p.aud)), pct(a), `<b>${pct(b)}</b>${flecha(a, b)}`, pct(pl.meta), pd.length, pd.filter(x => x.fecha && x.fecha < hasta).length]; }));
  if (mis.length) h += `<h3 style="${CSS.h3}">🎯 Tus puntos</h3>` + tabla(["Punto", "Tu rol", "Auditoría", "Hace 2 sem.", "Hoy", "Req. abiertos"],
    mis.sort((a, b) => (b.mand - a.mand) || ((a.aud ?? 9) - (b.aud ?? 9))).slice(0, 30).map(p => { const a = ant?.puntos?.[p.id], b = X.rel(p);
      return [`<b>${esc(pil(p))} ${p.n}</b> ${esc(p.nombre)}${p.mand ? ' <span style="color:#9b1c1c;font-weight:700">M</span>' : ""}`, rolDe(p), sc(p.aud), sc(a), sc(b) + flecha(a, b), X.abiertos(p)]; }));
  if (vencidos.length) h += `<h3 style="${CSS.h3}">⏰ PDAs vencidos</h3>` + tabla(["Punto", "Plan de acción", "Responsable", "Venció"],
    vencidos.sort((a, b) => a.fecha.localeCompare(b.fecha)).slice(0, 25).map(x => { const p = D.puntos.find(q => q.id === x.punto); return [`${esc(pil(p))} ${p.n}`, esc(x.txt), esc((x.resp || []).map(nom).join(", ")), `<span style="color:#9b1c1c;font-weight:700">${fD(x.fecha)}</span>`]; }));
  if (proximos.length) h += `<h3 style="${CSS.h3}">📅 PDAs que vencen en los próximos 14 días</h3>` + tabla(["Punto", "Plan de acción", "Responsable", "Fecha"],
    proximos.sort((a, b) => a.fecha.localeCompare(b.fecha)).slice(0, 25).map(x => { const p = D.puntos.find(q => q.id === x.punto); return [`${esc(pil(p))} ${p.n}`, esc(x.txt), esc((x.resp || []).map(nom).join(", ")), fD(x.fecha)]; }));
  if (cerrados.length) h += `<h3 style="${CSS.h3}">🎉 PDAs cerrados</h3>` + tabla(["Punto", "Plan de acción", "Responsable", "Cerrado"],
    cerrados.slice(0, 25).map(x => { const p = D.puntos.find(q => q.id === x.punto); return [`${esc(pil(p))} ${p.n}`, esc(x.txt), esc((x.resp || []).map(nom).join(", ")), fD(x.cerrado)]; }));
  if (cambios.length) h += `<h3 style="${CSS.h3}">✏️ Requisitos actualizados</h3>` + tabla(["Requisito", "Estado", "Quién", "Cuándo"],
    cambios.sort((a, b) => (b.r.upd || "").localeCompare(a.r.upd || "")).slice(0, 25).map(c => [`${esc(pil(c.p))} ${c.rid}`, STL[c.r.st] || "", esc(c.r.por || ""), fD((c.r.upd || "").slice(0, 10))]));
  if (rVen.length || rSin.length) h += `<h3 style="${CSS.h3}">🔁 Rutinas para ponerse al día</h3>` + tabla(["Rutina", "Frecuencia", "Responsables", "Última"],
    [...rVen, ...rSin].slice(0, 25).map(r => [esc(r.nombre), r.freq, esc((r.resp || []).map(nom).join(", ")), r.ultima ? `<span style="color:#9b1c1c">${fD(r.ultima)}</span>` : "sin registros"]));
  h += link + `<p style="color:#667085;font-size:12px">Te llega porque tenés usuario en el seguimiento DPO. Lo podés desactivar en “Mi configuración”.</p></div></div>`;
  return {asunto: `DPO · resumen del ${fD(desde)} al ${fD(hasta)}${vencidos.length ? ` · ${vencidos.length} PDAs vencidos` : ""}`, html: h};
}

// ---------------------------------------------------------------- principal
async function main() {
  const D = DEMO ? leerDemo(DEMO) : await leerFirebase();
  const hasta = hoyAR(), desde = dAdd(hasta, -DIAS);
  if (!DEMO && !FORZAR && !PRUEBA && !SOLO) {
    if (D.cfg.mailActivo === false) return console.log("Envío desactivado en ADMIN → Mail.");
    if (D.cfg.ultimoEnvio && D.cfg.ultimoEnvio.slice(0, 10) > dAdd(hasta, -13)) return console.log(`Último envío ${D.cfg.ultimoEnvio}: todavía no pasaron 2 semanas. Nada que hacer.`);
  }
  const X = armar(D);
  // foto anterior: la más cercana a hace 14 días (o la más vieja que haya)
  const snaps = D.snapshots.sort((a, b) => a.id.localeCompare(b.id));
  const ant = [...snaps].reverse().find(s => s.id <= dAdd(hasta, -10)) || snaps[0] || null;
  // foto de hoy
  const foto = {pilares: {}, puntos: {}, creado: new Date().toISOString(), origen: "github"};
  for (const pl of D.pilares) foto.pilares[pl.id] = {aud: X.pilPct(pl.id, p => p.aud), rel: X.pilPct(pl.id, X.rel), pdasAb: D.pdas.filter(x => x.pilar === pl.id && x.estado !== "hecho").length};
  for (const p of D.puntos) foto.puntos[p.id] = X.rel(p);

  const destinos = D.usuarios.filter(u => ["usuario", "direccion", "admin"].includes(u.rol) && u.mail !== false && (u.personaId || ["direccion", "admin"].includes(u.rol)));
  const mails = [];
  for (const u of destinos) { const m = mailPara(u, D, X, ant, desde, hasta); if (m) mails.push({to: u.email, nombre: X.PM.get(u.personaId)?.nombre || u.nombre || "", ...m}); }
  const cc = (D.cfg.mailCC || []).filter(Boolean);
  if (cc.length) { const m = mailPara({rol: "direccion", email: cc[0], personaId: null}, D, X, ant, desde, hasta); for (const to of cc) mails.push({to, ...m}); }
  if (SOLO) {
    const sel = mails.filter(m => m.to.toLowerCase().includes(SOLO) || (m.nombre || "").toLowerCase().includes(SOLO));
    if (!sel.length) return console.log(`No encontré a "${SOLO}" entre los usuarios habilitados: ${mails.map(m => `${m.nombre || "?"} <${m.to}>`).join(", ")}`);
    mails.splice(0, mails.length, ...sel);
    console.log(`SOLO: se manda de verdad solo a ${sel.map(m => `${m.nombre} <${m.to}>`).join(", ")}`);
  }
  console.log(`${mails.length} mails para armar (${desde} → ${hasta}).`);

  if (DEMO) {
    fs.mkdirSync("salida", {recursive: true});
    mails.forEach(m => fs.writeFileSync(`salida/${m.to.replace(/[^a-z0-9]/gi, "_")}.html`, `<meta charset="utf-8"><title>${esc(m.asunto)}</title>${m.html}`));
    return console.log("HTML de prueba en ./salida");
  }
  const nodemailer = (await import("nodemailer")).default;
  const tx = nodemailer.createTransport({service: "gmail", auth: {user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASS}});
  let ok = 0;
  for (const m of mails) {
    const to = PRUEBA ? process.env.GMAIL_USER : m.to;
    try { await tx.sendMail({from: `"Seguimiento DPO" <${process.env.GMAIL_USER}>`, to, subject: (PRUEBA ? `[PRUEBA para ${m.to}] ` : "") + m.asunto, html: m.html}); ok++; }
    catch (e) { console.error("No se pudo mandar a", m.to, e.message); }
  }
  await D.db.doc(`snapshots/${hasta}`).set(foto);
  if (!PRUEBA && !SOLO) await D.db.doc("config/general").set({ultimoEnvio: new Date().toISOString(), ultimoEnvioN: ok}, {merge: true});
  console.log(`Listo: ${ok} de ${mails.length} mails enviados.`);
}
main().catch(e => { console.error(e); process.exit(1); });
