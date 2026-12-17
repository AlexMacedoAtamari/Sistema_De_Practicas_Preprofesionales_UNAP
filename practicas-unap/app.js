/* =====================================================================
   SISTEMA DE REGISTRO Y SEGUIMIENTO DE PRÁCTICAS PREPROFESIONALES
   UNA Puno – Escuela Profesional de Ingeniería de Sistemas

   El código sigue la arquitectura en capas del documento (sección 5.1):
     1. INFRAESTRUCTURA  persistencia, almacén de evidencias, hash, reportes
     2. DOMINIO          estados, reglas RB-01..RB-06, duplicados, cálculos
     3. APLICACIÓN       servicios por caso de uso, con autorización por rol
     4. PRESENTACIÓN     router, vistas y eventos

   >>> SIMULACIÓN: todo lo de la capa 1 usa localStorage / IndexedDB.
   En un sistema real se reemplaza por un backend con base de datos
   relacional, sesiones seguras, hash con bcrypt/Argon2 y almacén de
   archivos con antivirus. Las validaciones y permisos de las capas 2 y 3
   deben repetirse en el servidor: el código de cliente es manipulable.
   ===================================================================== */
'use strict';

/* =====================================================================
   1. INFRAESTRUCTURA (simulada)
   ===================================================================== */
const Repo = {
  KEY: 'unap_practicas_v1',
  SESSION: 'unap_practicas_sesion',
  db: null,
  load() {
    try { this.db = JSON.parse(localStorage.getItem(this.KEY)); } catch { this.db = null; }
    return !!this.db;
  },
  seed(data) {
    const req = ['Usuario', 'PlanPractica', 'Actividad', 'Evidencia', 'HistorialEstado', 'Parametro'];
    if (!data || !req.every(k => Array.isArray(data[k]))) throw new Error('El archivo no tiene la estructura de data.json.');
    this.commit(data);
  },
  /** Escritura atómica: si falla el guardado, la memoria no cambia (CU-01, A5). */
  commit(next) {
    try { localStorage.setItem(this.KEY, JSON.stringify(next)); }
    catch { throw new Error('No se pudo completar la operación: el almacenamiento del navegador falló o está lleno.'); }
    this.db = next;
  },
  tx(fn) {
    const copy = JSON.parse(JSON.stringify(this.db));
    const out = fn(copy);
    this.commit(copy);
    return out;
  },
  nextId: list => list.reduce((m, x) => Math.max(m, x.id), 0) + 1,
};

const FileStore = {
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('unap_practicas_evidencias', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('archivos');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  },
  async run(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const t = db.transaction('archivos', mode);
      const req = fn(t.objectStore('archivos'));
      t.oncomplete = () => { db.close(); res(req && req.result); };
      t.onerror = t.onabort = () => { db.close(); rej(t.error); };
    });
  },
  put(key, blob) { return this.run('readwrite', s => s.put(blob, key)); },
  get(key) { return this.run('readonly', s => s.get(key)); },
  del(key) { return this.run('readwrite', s => s.delete(key)); },
  clear() { return this.run('readwrite', s => s.clear()); },
};

async function sha256(text) {
  if (!crypto.subtle) throw new Error('Abre el sistema en http://localhost o con doble clic para poder verificar contraseñas.');
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function newSalt() {
  return [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* ---------- Generador de reportes: PDF (sin librerías) ---------- */
const PdfReport = {
  build({ title, subtitle, summary, headers, widths, rows }) {
    const W = 842, H = 595, M = 36, pages = [];
    const clean = s => String(s).replace(/[–—]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
    const esc = s => clean(s).replace(/([\\()])/g, '\\$1');
    const fit = (s, w, size) => { const max = Math.floor(w / (size * 0.52)); s = String(s); return s.length > max ? s.slice(0, max - 2) + '..' : s; };
    let out, y;
    const text = (x, yy, s, size = 8, bold = false, color = '0.11 0.16 0.24') =>
      out.push(`BT ${color} rg /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${yy} Td (${esc(s)}) Tj ET`);
    const header = () => {
      let x = M;
      out.push(`0.043 0.122 0.227 rg ${M} ${y - 6} ${W - 2 * M} 20 re f`);
      headers.forEach((h, i) => { text(x + 4, y, fit(h, widths[i] - 4, 7.5), 7.5, true, '1 1 1'); x += widths[i]; });
      y -= 24;
    };
    const page = first => {
      out = []; pages.push(out);
      out.push(`0.788 0.635 0.153 rg 0 ${H - 6} ${W} 6 re f`);
      y = H - 40;
      text(M, y, 'Universidad Nacional del Altiplano - Puno', 9, false, '0.37 0.44 0.52'); y -= 20;
      text(M, y, title, 15, true, '0.043 0.122 0.227'); y -= 16;
      text(M, y, subtitle, 9, false, '0.37 0.44 0.52'); y -= 18;
      if (first) { summary.forEach(l => { text(M, y, l, 9); y -= 13; }); y -= 10; }
      header();
    };
    page(true);
    rows.forEach(r => {
      if (y < 48) page(false);
      let x = M;
      r.forEach((c, i) => { text(x + 4, y, fit(c, widths[i] - 4, 8), 8); x += widths[i]; });
      out.push(`0.88 0.9 0.93 RG 0.5 w ${M} ${y - 6} m ${W - M} ${y - 6} l S`);
      y -= 19;
    });
    pages.forEach((p, i) => { out = p; text(W - M - 70, 22, `Página ${i + 1} de ${pages.length}`, 8); });

    const objs = [
      '<< /Type /Catalog /Pages 2 0 R >>', '',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    ];
    const kids = [];
    pages.forEach(p => {
      const s = p.join('\n'), n = objs.length + 1;
      kids.push(`${n} 0 R`);
      objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${n + 1} 0 R >>`);
      objs.push(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
    });
    objs[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
    let pdf = '%PDF-1.4\n'; const offs = [];
    objs.forEach((o, i) => { offs.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` +
      offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') +
      `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return new Blob([Uint8Array.from(pdf, c => c.charCodeAt(0))], { type: 'application/pdf' });
  },
};

/* ---------- Generador de reportes: Excel .xlsx (sin librerías) ---------- */
const XlsxReport = {
  crc(bytes) {
    let c = ~0;
    for (const b of bytes) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); }
    return ~c >>> 0;
  },
  zip(files) {
    const enc = new TextEncoder(), parts = [], central = [];
    let offset = 0;
    const head = (size, fill) => { const v = new DataView(new ArrayBuffer(size)); fill(v); return new Uint8Array(v.buffer); };
    for (const [name, content] of files) {
      const n = enc.encode(name), d = enc.encode(content), crc = this.crc(d);
      const local = head(30, v => {
        v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(12, 0x21, true);
        v.setUint32(14, crc, true); v.setUint32(18, d.length, true); v.setUint32(22, d.length, true); v.setUint16(26, n.length, true);
      });
      central.push(head(46, v => {
        v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); v.setUint16(6, 20, true); v.setUint16(14, 0x21, true);
        v.setUint32(16, crc, true); v.setUint32(20, d.length, true); v.setUint32(24, d.length, true);
        v.setUint16(28, n.length, true); v.setUint32(42, offset, true);
      }), n);
      parts.push(local, n, d);
      offset += 30 + n.length + d.length;
    }
    const cdSize = central.reduce((s, a) => s + a.length, 0);
    const end = head(22, v => {
      v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true);
      v.setUint32(12, cdSize, true); v.setUint32(16, offset, true);
    });
    return new Blob([...parts, ...central, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  },
  build(sheets) {
    const x = s => String(s).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const col = i => String.fromCharCode(65 + i);
    const sheetXml = ({ rows, widths }) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.map((r, ri) =>
      `<row r="${ri + 1}">${r.map((c, ci) => {
        const ref = `${col(ci)}${ri + 1}`, s = ri === 0 ? ' s="1"' : '';
        return typeof c === 'number' ? `<c r="${ref}"${s}><v>${c}</v></c>` : `<c r="${ref}"${s} t="inlineStr"><is><t>${x(c)}</t></is></c>`;
      }).join('')}</row>`).join('')}</sheetData></worksheet>`;
    const files = [
      ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
      ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${x(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
      ['xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0B1F3A"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs></styleSheet>`],
      ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]),
    ];
    return this.zip(files);
  },
};

/* =====================================================================
   2. DOMINIO: estados y reglas de negocio
   ===================================================================== */
const ROL = { EST: 'Estudiante', SUP: 'Supervisor', COO: 'Coordinador', ADM: 'Administrador' };
const ESTADO = { PEND: 'Pendiente de validación', APRO: 'Aprobada', RECH: 'Rechazada' };

class AppError extends Error {
  constructor(message, fields = {}) { super(message); this.fields = fields; }
}

const pad = n => String(n).padStart(2, '0');
const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fmtFecha = iso => iso.split('-').reverse().join('/');
const fmtFechaHora = iso => new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' });
const round1 = n => Math.round(n * 10) / 10;

const Dominio = {
  // Nunca se aceptan, aunque alguien los añada a los formatos permitidos (RB-06).
  FORMATOS_PELIGROSOS: ['exe', 'bat', 'cmd', 'com', 'msi', 'scr', 'js', 'mjs', 'vbs', 'ps1', 'sh', 'html', 'htm', 'xhtml', 'svg', 'php', 'jar'],
  FIRMAS: {
    pdf: [[0x25, 0x50, 0x44, 0x46]], png: [[0x89, 0x50, 0x4E, 0x47]],
    jpg: [[0xFF, 0xD8, 0xFF]], jpeg: [[0xFF, 0xD8, 0xFF]],
    docx: [[0x50, 0x4B]], xlsx: [[0x50, 0x4B]], pptx: [[0x50, 0x4B]], zip: [[0x50, 0x4B]],
  },
  params(db) {
    const p = Object.fromEntries(db.Parametro.map(x => [x.clave, x.valor]));
    return {
      horasMinimas: Number(p.horas_minimas), maxHorasDia: Number(p.max_horas_dia),
      tipos: p.tipos_evidencia.split(',').filter(Boolean), maxMB: Number(p.tamano_max_mb),
    };
  },
  validarActividad(db, plan, { fecha, horas, descripcion }) {
    const e = {}, p = this.params(db);
    if (!fecha) e.fecha = 'La fecha es obligatoria.';
    else if (fecha > hoyISO()) e.fecha = 'No se permiten fechas futuras.';
    else if (fecha < plan.fecha_inicio || fecha > plan.fecha_fin)
      e.fecha = `La fecha debe estar dentro del periodo autorizado: ${fmtFecha(plan.fecha_inicio)} al ${fmtFecha(plan.fecha_fin)} (RB-02).`;
    const h = Number(horas);
    if (horas === '' || horas == null || !Number.isFinite(h)) e.horas = 'La cantidad de horas es obligatoria.';
    else if (h <= 0) e.horas = 'Las horas deben ser mayores que cero (RB-01).';
    else if (h > p.maxHorasDia) e.horas = `Las horas no pueden superar el máximo diario de ${p.maxHorasDia} h (RB-01).`;
    else if (!e.fecha) {
      // El máximo es por día: se suman las actividades no rechazadas de esa fecha.
      const usadas = db.Actividad.filter(a => a.id_plan === plan.id && a.fecha === fecha && a.estado !== ESTADO.RECH).reduce((s, a) => s + a.horas, 0);
      if (usadas + h > p.maxHorasDia) e.horas = `Ya tienes ${usadas} h registradas ese día. Con ${h} h superarías el máximo diario de ${p.maxHorasDia} h (RB-01).`;
    }
    const d = (descripcion || '').trim();
    if (!d) e.descripcion = 'La descripción es obligatoria.';
    else if (d.length < 10) e.descripcion = 'Describe la actividad con al menos 10 caracteres.';
    return e;
  },
  buscarDuplicado(db, plan, { fecha, descripcion }) {
    const norm = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
    return db.Actividad.find(a => a.id_plan === plan.id && a.fecha === fecha && a.estado !== ESTADO.RECH && norm(a.descripcion) === norm(descripcion));
  },
  async validarArchivo(db, file) {
    const p = this.params(db);
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const info = `Formatos permitidos: ${p.tipos.join(', ')}. Tamaño máximo: ${p.maxMB} MB.`;
    if (this.FORMATOS_PELIGROSOS.includes(ext) || !p.tipos.includes(ext)) return `«${file.name}» tiene un formato no permitido. ${info}`;
    if (file.size === 0) return `«${file.name}» está vacío.`;
    if (file.size > p.maxMB * 1024 * 1024) return `«${file.name}» supera el tamaño máximo. ${info}`;
    const firmas = this.FIRMAS[ext];
    if (firmas) {
      const b = new Uint8Array(await file.slice(0, 8).arrayBuffer());
      if (!firmas.some(f => f.every((x, i) => b[i] === x))) return `«${file.name}» no parece ser un archivo .${ext} real: su contenido no coincide con la extensión (RB-06).`;
    }
    return null;
  },
  minimasDe(db, plan) { return plan.horas_minimas ?? this.params(db).horasMinimas; },
  avance(db, plan) {
    const acts = db.Actividad.filter(a => a.id_plan === plan.id);
    const suma = est => round1(acts.filter(a => a.estado === est).reduce((s, a) => s + a.horas, 0));
    const min = this.minimasDe(db, plan), aprobadas = suma(ESTADO.APRO); // RB-03
    const pct = min > 0 ? Math.min(100, round1(aprobadas * 100 / min)) : 100;
    return {
      min, aprobadas, pendientes: suma(ESTADO.PEND), pct,
      general: aprobadas >= min ? 'Completado' : aprobadas > 0 ? 'En curso' : 'Sin horas aprobadas',
    };
  },
};

/* =====================================================================
   3. APLICACIÓN: servicios por caso de uso + autorización centralizada
   ===================================================================== */
const PERMISOS = {
  [ROL.EST]: ['actividad:registrar', 'evidencia:adjuntar', 'actividad:ver', 'historial:ver'],
  [ROL.SUP]: ['actividad:validar', 'actividad:ver', 'historial:ver'],
  [ROL.COO]: ['seguimiento:ver', 'reporte:generar', 'actividad:ver', 'historial:ver'],
  [ROL.ADM]: ['usuarios:gestionar', 'parametros:editar', 'historial:ver'],
};

const Auth = {
  async login(correo, password) {
    const u = Repo.db.Usuario.find(x => x.correo.toLowerCase() === correo.trim().toLowerCase());
    if (!u || (await sha256(u.salt + password)) !== u.password_hash) throw new AppError('Correo o contraseña incorrectos.');
    if (!u.activo) throw new AppError('Esta cuenta está desactivada. Comunícate con el administrador.');
    localStorage.setItem(Repo.SESSION, JSON.stringify({ id: u.id, h: u.password_hash }));
    return u;
  },
  logout() { localStorage.removeItem(Repo.SESSION); },
  /** El rol se lee siempre de los datos, nunca de la sesión ni de la interfaz. */
  user() {
    try {
      const s = JSON.parse(localStorage.getItem(Repo.SESSION));
      return Repo.db.Usuario.find(u => u.id === s.id && u.activo && u.password_hash === s.h) || null;
    } catch { return null; }
  },
  require(permiso) {
    const u = this.user();
    if (!u) throw new AppError('Tu sesión no es válida. Vuelve a iniciar sesión.');
    if (!PERMISOS[u.rol]?.includes(permiso)) throw new AppError('Acceso denegado: tu rol no tiene permiso para esta operación.');
    return u;
  },
};

/** Ámbito de datos de cada rol (RNF-02, PR-06). */
function planesVisibles(u) {
  const P = Repo.db.PlanPractica;
  switch (u.rol) {
    case ROL.EST: return P.filter(p => p.id_estudiante === u.id);
    case ROL.SUP: return P.filter(p => p.id_supervisor === u.id);
    case ROL.COO: return P.filter(p => p.id_coordinador === u.id);
    case ROL.ADM: return P;
    default: return [];
  }
}
const usuarioPorId = id => Repo.db.Usuario.find(u => u.id === id);

function addHistorial(db, id_actividad, anterior, nuevo, responsable, observacion) {
  db.HistorialEstado.push({
    id: Repo.nextId(db.HistorialEstado), id_actividad,
    estado_anterior: anterior, estado_nuevo: nuevo,
    fecha_hora: new Date().toISOString(), id_responsable: responsable, observacion,
  });
}

const Actividades = {          // CU-01, CU-02
  miPlan() {
    const u = Auth.require('actividad:registrar');
    return Repo.db.PlanPractica.find(p => p.id_estudiante === u.id && p.estado === 'Activo');
  },
  async registrar(datos, archivos, { permitirDuplicado = false } = {}) {
    Auth.require('actividad:registrar');
    const plan = this.miPlan();
    if (!plan) throw new AppError('No tienes un plan de prácticas activo.');
    const sup = usuarioPorId(plan.id_supervisor);
    if (!sup || sup.rol !== ROL.SUP) throw new AppError('Tu plan no tiene un supervisor asignado.');
    const errores = Dominio.validarActividad(Repo.db, plan, datos);
    for (const f of archivos) { const m = await Dominio.validarArchivo(Repo.db, f); if (m) { errores.evidencia = m; break; } }
    if (Object.keys(errores).length) throw new AppError('Revisa los campos marcados.', errores);
    const dup = Dominio.buscarDuplicado(Repo.db, plan, datos);
    if (dup && !permitirDuplicado) { const e = new AppError('Posible duplicado'); e.duplicado = dup; throw e; }

    const u = Auth.user(), guardados = [];
    try {
      for (const f of archivos) {
        const key = `ev-${Date.now()}-${newSalt()}`;
        await FileStore.put(key, f);
        guardados.push({ key, f });
      }
      return Repo.tx(db => {
        const id = Repo.nextId(db.Actividad);
        db.Actividad.push({ id, id_plan: plan.id, fecha: datos.fecha, horas: Number(datos.horas), descripcion: datos.descripcion.trim(), estado: ESTADO.PEND, observacion: '' });
        guardados.forEach(g => db.Evidencia.push(this.registroEvidencia(db, id, g)));
        addHistorial(db, id, '—', ESTADO.PEND, u.id, dup ? 'Registro de la actividad (posible duplicado confirmado por el estudiante)' : 'Registro de la actividad');
        return id;
      });
    } catch (e) {
      guardados.forEach(g => FileStore.del(g.key).catch(() => {}));
      throw new AppError('No se pudo guardar la actividad. ' + (e?.message || 'Falló el almacenamiento.'));
    }
  },
  registroEvidencia(db, id_actividad, { key, f }) {
    const nombre = f.name.replace(/[\\/:*?"<>|]/g, '_');
    return { id: Repo.nextId(db.Evidencia), id_actividad, nombre_archivo: nombre, formato: nombre.split('.').pop().toLowerCase(), tamano_kb: Math.max(1, Math.round(f.size / 1024)), ruta: 'idb:' + key };
  },
  async adjuntar(idActividad, file) {
    const u = Auth.require('evidencia:adjuntar');
    const a = Repo.db.Actividad.find(x => x.id === idActividad);
    if (!a || !planesVisibles(u).some(p => p.id === a.id_plan)) throw new AppError('Acceso denegado a esta actividad.');
    if (a.estado !== ESTADO.PEND) throw new AppError('Solo se pueden adjuntar evidencias a actividades pendientes.');
    const m = await Dominio.validarArchivo(Repo.db, file);
    if (m) throw new AppError(m);
    const key = `ev-${Date.now()}-${newSalt()}`;
    await FileStore.put(key, file);
    Repo.tx(db => { db.Evidencia.push(this.registroEvidencia(db, a.id, { key, f: file })); });
  },
  async archivo(idEvidencia) {
    const u = Auth.require('actividad:ver');
    const ev = Repo.db.Evidencia.find(x => x.id === idEvidencia);
    const a = ev && Repo.db.Actividad.find(x => x.id === ev.id_actividad);
    if (!a || !planesVisibles(u).some(p => p.id === a.id_plan)) throw new AppError('Acceso denegado a esta evidencia.');
    const blob = ev.ruta.startsWith('idb:') ? await FileStore.get(ev.ruta.slice(4)) : await (await fetch(ev.ruta)).blob();
    if (!blob) throw new AppError('El archivo ya no está disponible en este navegador.');
    return { ev, blob };
  },
};

const Validacion = {           // CU-04, CU-05
  cambiar(idActividad, nuevo, observacion) {
    const u = Auth.require('actividad:validar');
    Repo.tx(db => {
      const a = db.Actividad.find(x => x.id === idActividad);
      const plan = a && db.PlanPractica.find(p => p.id === a.id_plan);
      if (!plan || plan.id_supervisor !== u.id) throw new AppError('Acceso denegado: la actividad no pertenece a un estudiante asignado a ti.');
      if (a.estado !== ESTADO.PEND) throw new AppError(`La actividad ya fue procesada (${a.estado}).`);
      addHistorial(db, a.id, a.estado, nuevo, u.id, observacion);
      a.estado = nuevo;
      a.observacion = observacion;
    });
  },
  aprobar(id) { this.cambiar(id, ESTADO.APRO, ''); },
  rechazar(id, motivo) {
    Auth.require('actividad:validar');
    motivo = (motivo || '').trim();
    if (!motivo) throw new AppError('Debes ingresar el motivo u observación del rechazo (RB-04).');
    this.cambiar(id, ESTADO.RECH, motivo);
  },
};

const Reportes = {             // CU-06, CU-07
  practicantes() {
    const u = Auth.require('seguimiento:ver');
    return planesVisibles(u).map(p => {
      const e = usuarioPorId(p.id_estudiante), s = usuarioPorId(p.id_supervisor);
      return { plan: p, codigo: e.codigo, nombre: e.nombre, empresa: p.empresa, supervisor: s ? s.nombre : 'Sin asignar', ...Dominio.avance(Repo.db, p) };
    });
  },
  totales(filas) {
    const ids = new Set(filas.map(f => f.plan.id));
    const acts = Repo.db.Actividad.filter(a => ids.has(a.id_plan));
    const n = e => acts.filter(a => a.estado === e).length;
    const minTotal = filas.reduce((s, f) => s + f.min, 0);
    const validas = filas.reduce((s, f) => s + Math.min(f.aprobadas, f.min), 0);
    return { acts, total: acts.length, apro: n(ESTADO.APRO), pend: n(ESTADO.PEND), rech: n(ESTADO.RECH), pct: minTotal ? round1(validas * 100 / minTotal) : 0 };
  },
  exportar(tipo, filas) {
    const u = Auth.require('reporte:generar');
    const propios = new Set(planesVisibles(u).map(p => p.id));
    filas = filas.filter(f => propios.has(f.plan.id));
    if (!filas.length) throw new AppError('No hay practicantes para incluir en el reporte.');
    const t = this.totales(filas);
    const head = ['Código', 'Estudiante', 'Empresa', 'Supervisor', 'H. mínimas', 'H. aprobadas', 'H. pendientes', 'Avance (%)', 'Estado general'];
    const rows = filas.map(f => [f.codigo, f.nombre, f.empresa, f.supervisor, f.min, f.aprobadas, f.pendientes, f.pct, f.general]);
    const nombre = `Reporte_practicas_${hoyISO()}`;
    if (tipo === 'pdf') {
      downloadBlob(PdfReport.build({
        title: 'Reporte consolidado de prácticas preprofesionales',
        subtitle: `Coordinador: ${u.nombre}   |   Generado: ${new Date().toLocaleString('es-PE')}`,
        summary: [`Practicantes: ${filas.length}     Avance general: ${t.pct} %`, `Actividades: ${t.total}   (aprobadas: ${t.apro},  pendientes: ${t.pend},  rechazadas: ${t.rech})`],
        headers: head, widths: [48, 150, 122, 130, 58, 66, 68, 50, 78],
        rows: rows.map(r => r.map(String)),
      }), nombre + '.pdf');
    } else {
      const est = Object.fromEntries(filas.map(f => [f.plan.id, f.nombre]));
      downloadBlob(XlsxReport.build([
        { name: 'Practicantes', widths: [12, 32, 28, 28, 12, 14, 14, 12, 20], rows: [head, ...rows] },
        { name: 'Actividades', widths: [8, 32, 13, 9, 60, 24, 60], rows: [['ID', 'Estudiante', 'Fecha', 'Horas', 'Descripción', 'Estado', 'Observación'], ...t.acts.map(a => [a.id, est[a.id_plan], fmtFecha(a.fecha), a.horas, a.descripcion, a.estado, a.observacion])] },
      ]), nombre + '.xlsx');
    }
  },
};

const Admin = {                // CU-09
  async guardarUsuario(id, d) {
    const yo = Auth.require('usuarios:gestionar');
    const e = {}, db0 = Repo.db;
    const previo = id ? usuarioPorId(id) : null;
    const nombre = d.nombre.trim(), correo = d.correo.trim().toLowerCase();
    if (!nombre) e.nombre = 'El nombre es obligatorio.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) e.correo = 'Ingresa un correo válido.';
    else if (db0.Usuario.some(u => u.correo.toLowerCase() === correo && u.id !== id)) e.correo = 'Ya existe una cuenta con este correo.';
    if (!Object.values(ROL).includes(d.rol)) e.rol = 'Selecciona un rol.';
    if (!previo && !d.password) e.password = 'La contraseña es obligatoria.';
    if (d.password && d.password.length < 8) e.password = 'La contraseña debe tener al menos 8 caracteres.';
    if (previo && previo.rol !== d.rol) {
      if (previo.id === yo.id) e.rol = 'No puedes cambiar tu propio rol.';
      else if (db0.PlanPractica.some(p => [p.id_estudiante, p.id_supervisor, p.id_coordinador].includes(id))) e.rol = 'Este usuario está vinculado a planes de prácticas; no se puede cambiar su rol.';
    }
    if (d.rol === ROL.EST) {
      if (!d.codigo.trim()) e.codigo = 'El código universitario es obligatorio.';
      else if (db0.Usuario.some(u => u.codigo === d.codigo.trim() && u.id !== id)) e.codigo = 'Ese código ya está registrado.';
      if (!d.carrera.trim()) e.carrera = 'La carrera es obligatoria.';
      if (!d.empresa.trim()) e.empresa = 'La empresa o institución es obligatoria.';
      const vinculado = (uid, rol) => db0.Usuario.some(u => u.id === uid && u.rol === rol);
      if (!vinculado(+d.id_supervisor, ROL.SUP)) e.id_supervisor = 'Selecciona un supervisor.';
      if (!vinculado(+d.id_coordinador, ROL.COO)) e.id_coordinador = 'Selecciona un coordinador.';
      if (!d.fecha_inicio) e.fecha_inicio = 'Indica la fecha de inicio.';
      if (!d.fecha_fin) e.fecha_fin = 'Indica la fecha de fin.';
      else if (d.fecha_inicio && d.fecha_fin < d.fecha_inicio) e.fecha_fin = 'La fecha de fin no puede ser anterior al inicio.';
    }
    if (Object.keys(e).length) throw new AppError('Revisa los campos marcados.', e);
    let cred = {};
    if (d.password) { const salt = newSalt(); cred = { salt, password_hash: await sha256(salt + d.password) }; }
    Repo.tx(db => {
      let u = db.Usuario.find(x => x.id === id);
      if (!u) { u = { id: Repo.nextId(db.Usuario), activo: true }; db.Usuario.push(u); }
      const est = d.rol === ROL.EST;
      Object.assign(u, { nombre, correo, rol: d.rol, codigo: est ? d.codigo.trim() : '', carrera: est ? d.carrera.trim() : '', empresa: est || d.rol === ROL.SUP ? d.empresa.trim() : '' }, cred);
      if (est) {
        let p = db.PlanPractica.find(x => x.id_estudiante === u.id);
        if (!p) { p = { id: Repo.nextId(db.PlanPractica), id_estudiante: u.id, horas_minimas: null, estado: 'Activo' }; db.PlanPractica.push(p); }
        Object.assign(p, { id_supervisor: +d.id_supervisor, id_coordinador: +d.id_coordinador, empresa: d.empresa.trim(), fecha_inicio: d.fecha_inicio, fecha_fin: d.fecha_fin });
      }
    });
    // Si el admin cambió su propia contraseña, se renueva su sesión.
    if (id === yo.id && cred.password_hash) localStorage.setItem(Repo.SESSION, JSON.stringify({ id, h: cred.password_hash }));
  },
  alternarCuenta(id) {
    const yo = Auth.require('usuarios:gestionar');
    if (id === yo.id) throw new AppError('No puedes desactivar tu propia cuenta.');
    Repo.tx(db => { const u = db.Usuario.find(x => x.id === id); u.activo = !u.activo; });
  },
  guardarParametros(d) {
    Auth.require('parametros:editar');
    const e = {};
    const min = Number(d.horas_minimas), max = Number(d.max_horas_dia), mb = Number(d.tamano_max_mb);
    const tipos = [...new Set(d.tipos.map(t => t.trim().toLowerCase().replace(/^\./, '')).filter(Boolean))];
    if (!Number.isInteger(min) || min < 1) e.horas_minimas = 'Ingresa un número entero mayor que cero.';
    if (!(max > 0 && max <= 24)) e.max_horas_dia = 'Ingresa un valor mayor que 0 y hasta 24.';
    if (!(mb > 0 && mb <= 100)) e.tamano_max_mb = 'Ingresa un valor mayor que 0 y hasta 100 MB.';
    const malos = tipos.filter(t => Dominio.FORMATOS_PELIGROSOS.includes(t) || !/^[a-z0-9]+$/.test(t));
    if (!tipos.length) e.tipos = 'Permite al menos un formato.';
    else if (malos.length) e.tipos = `Formato no permitido por seguridad o mal escrito: ${malos.join(', ')}.`;
    if (Object.keys(e).length) throw new AppError('Revisa los campos marcados.', e);
    Repo.tx(db => {
      db.Parametro = [
        { clave: 'horas_minimas', valor: String(min) }, { clave: 'max_horas_dia', valor: String(max) },
        { clave: 'tipos_evidencia', valor: tipos.join(',') }, { clave: 'tamano_max_mb', valor: String(mb) },
      ];
    });
  },
};

/* =====================================================================
   4. PRESENTACIÓN
   ===================================================================== */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ICONS = {
  home: 'M3 11l9-8 9 8M5 10v10h14V10M10 20v-6h4v6',
  plus: 'M12 5v14M5 12h14',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2',
  check: 'M20 6L9 17l-5-5',
  x: 'M18 6L6 18M6 6l12 12',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  chart: 'M3 3v18h18M8 17v-6M13 17V7M18 17v-9',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5',
  settings: 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  menu: 'M3 6h18M3 12h18M3 18h18',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  target: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
};
const icon = n => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[n]}"/></svg>`;

function toast(msg, tipo = 'ok') {
  const t = document.createElement('div');
  t.className = 'toast' + (tipo === 'error' ? ' error' : '');
  t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), 4500);
}

function modal(titulo, html) {
  const m = $('#modal');
  m.innerHTML = `<div class="modal-head"><h3>${esc(titulo)}</h3><button class="icon-btn" data-close aria-label="Cerrar">${icon('x')}</button></div><div class="modal-body">${html}</div>`;
  m.querySelectorAll('[data-close]').forEach(b => b.onclick = () => m.close());
  if (!m.open) m.showModal();
  return m;
}
function confirmar(titulo, html, textoOk, clase = 'primary') {
  return new Promise(res => {
    const m = modal(titulo, `${html}<div class="form-actions"><button class="btn" data-close>Cancelar</button><button class="btn ${clase}" id="ok">${esc(textoOk)}</button></div>`);
    m.onclose = () => { m.onclose = null; res(m.returnValue === 'ok'); };
    m.returnValue = '';
    m.querySelector('#ok').onclick = () => m.close('ok');
  });
}

function marcarErrores(form, fields) {
  form.querySelectorAll('.err').forEach(x => x.textContent = '');
  form.querySelectorAll('.invalid').forEach(x => x.classList.remove('invalid'));
  for (const [k, msg] of Object.entries(fields)) {
    const slot = form.querySelector(`[data-err="${k}"]`);
    if (slot) slot.textContent = msg;
    form.querySelector(`[name="${k}"]`)?.classList.add('invalid');
  }
}

const badge = e => `<span class="badge ${{ [ESTADO.PEND]: 'pend', [ESTADO.APRO]: 'apro', [ESTADO.RECH]: 'rech' }[e] || 'neutral'}">${esc(e)}</span>`;
const stat = (ico, valor, label, clase = '') => `<div class="stat ${clase}"><i>${icon(ico)}</i><div><b>${valor}</b><span>${label}</span></div></div>`;
const head = (t, sub, extra = '') => `<div class="page-head"><div><h1>${esc(t)}</h1><p>${esc(sub)}</p></div>${extra}</div>`;
const miniBar = pct => `<div class="mini"><div class="progress"><div class="a" style="width:${pct}%"></div></div><span>${pct}%</span></div>`;
const opciones = (lista, todos) => `<option value="">${todos}</option>` + lista.map(x => `<option>${esc(x)}</option>`).join('');
const sinTildes = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/* ---------- Detalle de actividad (compartido; respeta el ámbito) ---------- */
function verActividad(id) {
  let u;
  try { u = Auth.require('actividad:ver'); } catch (e) { return toast(e.message, 'error'); }
  const db = Repo.db, a = db.Actividad.find(x => x.id === id);
  const plan = a && planesVisibles(u).find(p => p.id === a.id_plan);
  if (!plan) return toast('Acceso denegado a esta actividad.', 'error');
  const evs = db.Evidencia.filter(x => x.id_actividad === id);
  const hist = db.HistorialEstado.filter(x => x.id_actividad === id);
  const puedeValidar = u.rol === ROL.SUP && a.estado === ESTADO.PEND;
  const puedeAdjuntar = u.rol === ROL.EST && a.estado === ESTADO.PEND;
  const m = modal(`Actividad #${id}`, `
    <dl class="info-grid">
      <div><dt>Estudiante</dt><dd>${esc(usuarioPorId(plan.id_estudiante).nombre)}</dd></div>
      <div><dt>Estado</dt><dd>${badge(a.estado)}</dd></div>
      <div><dt>Fecha</dt><dd>${fmtFecha(a.fecha)}</dd></div>
      <div><dt>Horas</dt><dd>${a.horas} h</dd></div>
    </dl>
    <h3 style="font-size:14px;margin-top:18px">Descripción</h3><p>${esc(a.descripcion)}</p>
    ${a.observacion ? `<div class="alert error"><b>Observación del supervisor:</b> ${esc(a.observacion)}</div>` : ''}
    <h3 style="font-size:14px;margin-top:18px">Evidencias</h3>
    ${evs.length ? `<ul class="file-list">${evs.map(e => `<li>${icon('file')}<span>${esc(e.nombre_archivo)} <span class="muted">(${e.tamano_kb} KB)</span></span>
      ${['pdf', 'png', 'jpg', 'jpeg'].includes(e.formato) ? `<button class="btn sm" data-prev="${e.id}">Vista previa</button>` : ''}
      <button class="btn sm" data-dl="${e.id}">Descargar</button></li>`).join('')}</ul>` : '<p class="muted small">Sin evidencias adjuntas.</p>'}
    <div class="preview" id="preview"></div>
    ${puedeAdjuntar ? '<label class="field"><span>Adjuntar evidencia</span><input type="file" id="adjuntar"></label>' : ''}
    <h3 style="font-size:14px;margin-top:18px">Historial de estados</h3>
    <ul class="timeline">${hist.map(h => `<li>${esc(h.estado_anterior)} → <b>${esc(h.estado_nuevo)}</b><br><span class="muted">${fmtFechaHora(h.fecha_hora)} · ${esc(usuarioPorId(h.id_responsable)?.nombre)}</span>${h.observacion ? '<br>' + esc(h.observacion) : ''}</li>`).join('')}</ul>
    ${puedeValidar ? `<div class="form-actions"><button class="btn danger" id="rechazar">Rechazar</button><button class="btn success" id="aprobar">Aprobar</button></div>` : ''}
  `);
  m.onclick = async ev => {
    const b = ev.target.closest('[data-prev],[data-dl]');
    if (!b) return;
    try {
      const { ev: e, blob } = await Actividades.archivo(+(b.dataset.prev || b.dataset.dl));
      if (b.dataset.dl) return downloadBlob(blob, e.nombre_archivo);
      const mime = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' }[e.formato];
      const url = URL.createObjectURL(new Blob([blob], { type: mime }));
      $('#preview').innerHTML = e.formato === 'pdf' ? `<iframe src="${url}" title="Vista previa"></iframe>` : `<img src="${url}" alt="Vista previa de la evidencia">`;
    } catch (err) { toast(err.message, 'error'); }
  };
  const inp = m.querySelector('#adjuntar');
  if (inp) inp.onchange = async () => {
    try { await Actividades.adjuntar(id, inp.files[0]); toast('Evidencia adjuntada.'); verActividad(id); render(); }
    catch (err) { inp.value = ''; toast(err.message, 'error'); }
  };
  if (puedeValidar) {
    m.querySelector('#aprobar').onclick = () => flujoAprobar(id);
    m.querySelector('#rechazar').onclick = () => flujoRechazar(id);
  }
}

async function flujoAprobar(id) {
  const a = Repo.db.Actividad.find(x => x.id === id);
  if ($('#modal').open) { $('#modal').close(); await new Promise(r => setTimeout(r)); }
  if (!await confirmar('Aprobar actividad', `<p>¿Confirmas la aprobación de la actividad <b>#${id}</b> (${fmtFecha(a.fecha)}, ${a.horas} h)?</p><p class="muted small">Sus horas se contabilizarán como aprobadas y quedará registrado tu nombre con la fecha y hora.</p>`, 'Sí, aprobar', 'success')) return;
  try { Validacion.aprobar(id); toast(`Actividad #${id} aprobada.`); } catch (e) { toast(e.message, 'error'); }
  render();
}
function flujoRechazar(id) {
  const m = modal(`Rechazar actividad #${id}`, `
    <form id="f-rechazo" novalidate>
      <label class="field"><span>Motivo u observación *</span>
        <textarea name="motivo" placeholder="Explica qué debe corregir el estudiante."></textarea>
        <small class="err" data-err="motivo"></small></label>
      <div class="form-actions"><button type="button" class="btn" id="cancelar">Cancelar</button><button class="btn danger">Rechazar actividad</button></div>
    </form>`);
  m.querySelector('#cancelar').onclick = () => m.close();
  m.querySelector('#f-rechazo').onsubmit = ev => {
    ev.preventDefault();
    try { Validacion.rechazar(id, ev.target.motivo.value); m.close(); toast(`Actividad #${id} rechazada.`); render(); }
    catch (e) { marcarErrores(ev.target, { motivo: e.message }); }
  };
}

/* ---------- Tabla de actividades con filtros (estudiante y supervisor) ---------- */
function tablaActividades(el, u, { estadoInicial = '', conEstudiante = false } = {}) {
  const planes = planesVisibles(u);
  const nombreDe = Object.fromEntries(planes.map(p => [p.id, usuarioPorId(p.id_estudiante).nombre]));
  el.innerHTML = `
    <div class="filters">
      ${conEstudiante ? `<label>Estudiante<select data-f="estudiante">${opciones(Object.values(nombreDe).sort(), 'Todos')}</select></label>` : ''}
      <label>Estado<select data-f="estado">${opciones(Object.values(ESTADO), 'Todos')}</select></label>
      <label>Desde<input type="date" data-f="desde"></label>
      <label>Hasta<input type="date" data-f="hasta"></label>
      <label>Buscar<input type="search" data-f="q" placeholder="Descripción u observación"></label>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>ID</th>${conEstudiante ? '<th>Estudiante</th>' : ''}<th>Fecha</th><th>Descripción</th><th>Horas</th><th>Estado</th><th>Observaciones</th><th>Acciones</th></tr></thead>
      <tbody></tbody></table></div>`;
  const f = k => el.querySelector(`[data-f="${k}"]`);
  f('estado').value = estadoInicial;
  const pintar = () => {
    const q = sinTildes(f('q').value);
    const filas = Repo.db.Actividad.filter(a => nombreDe[a.id_plan] !== undefined
      && (!f('estado').value || a.estado === f('estado').value)
      && (!f('desde').value || a.fecha >= f('desde').value)
      && (!f('hasta').value || a.fecha <= f('hasta').value)
      && (!conEstudiante || !f('estudiante').value || nombreDe[a.id_plan] === f('estudiante').value)
      && (!q || sinTildes(a.descripcion + ' ' + a.observacion).includes(q))
    ).sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id);
    el.querySelector('tbody').innerHTML = filas.length ? filas.map(a => `<tr>
      <td class="num">#${a.id}</td>${conEstudiante ? `<td>${esc(nombreDe[a.id_plan])}</td>` : ''}
      <td class="nowrap">${fmtFecha(a.fecha)}</td><td class="desc">${esc(a.descripcion)}</td><td class="num">${a.horas}</td>
      <td>${badge(a.estado)}</td><td class="${conEstudiante ? '' : 'desc'}">${esc(a.observacion) || '<span class="muted">—</span>'}</td>
      <td class="actions"><button class="btn sm" data-ver="${a.id}">Ver detalle</button>${u.rol === ROL.SUP && a.estado === ESTADO.PEND
        ? `<button class="btn sm success" data-aprobar="${a.id}">Aprobar</button><button class="btn sm danger" data-rechazar="${a.id}">Rechazar</button>` : ''}${u.rol === ROL.EST && a.estado === ESTADO.RECH
        ? `<button class="btn sm primary" data-corregir="${a.id}">Corregir</button>` : ''}</td>
    </tr>`).join('') : `<tr><td colspan="8" class="empty">No hay actividades con estos filtros.</td></tr>`;
  };
  el.addEventListener('input', pintar);
  el.onclick = ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.ver) verActividad(+b.dataset.ver);
    if (b.dataset.aprobar) flujoAprobar(+b.dataset.aprobar);
    if (b.dataset.rechazar) flujoRechazar(+b.dataset.rechazar);
    if (b.dataset.corregir) { borrador = Repo.db.Actividad.find(a => a.id === +b.dataset.corregir); location.hash = '#/registrar'; }
  };
  pintar();
}

/* ---------- Vistas: Estudiante ---------- */
let borrador = null;

function vistaInicioEstudiante(v, u) {
  const plan = planesVisibles(u)[0];
  if (!plan) { v.innerHTML = head('Mi panel', 'Aún no tienes un plan de prácticas asignado.'); return; }
  const av = Dominio.avance(Repo.db, plan), sup = usuarioPorId(plan.id_supervisor);
  const pctPend = Math.min(100 - av.pct, av.min ? av.pendientes * 100 / av.min : 0);
  const recientes = Repo.db.Actividad.filter(a => a.id_plan === plan.id).sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id).slice(0, 6);
  v.innerHTML = head(`Hola, ${u.nombre.split(' ')[0]}`, 'Este es el avance de tus prácticas preprofesionales.',
    `<a class="btn primary" style="text-decoration:none" href="#/registrar">${icon('plus')} Registrar nueva actividad</a>`) + `
    <div class="stats">
      ${stat('target', av.min + ' h', 'Horas mínimas requeridas', 'gold')}
      ${stat('check', av.aprobadas + ' h', 'Horas aprobadas', 'ok')}
      ${stat('clock', av.pendientes + ' h', 'Horas pendientes de validación', 'warn')}
      ${stat('chart', av.pct + ' %', 'Porcentaje de avance')}
    </div>
    <div class="card">
      <div class="progress-head"><h2>Avance de las prácticas</h2><b>${av.pct}%</b></div>
      <div class="progress"><div class="a" style="width:${av.pct}%"></div><div class="p" style="width:${pctPend}%"></div></div>
      <div class="legend"><span><i style="background:var(--ok)"></i>Aprobadas: ${av.aprobadas} h</span><span><i style="background:var(--warn-bar)"></i>Pendientes: ${av.pendientes} h</span><span>Faltan ${round1(Math.max(0, av.min - av.aprobadas))} h aprobadas para el mínimo</span></div>
    </div>
    <div class="card"><h2>Datos de la práctica</h2>
      <dl class="info-grid">
        <div><dt>Estudiante</dt><dd>${esc(u.nombre)}</dd></div>
        <div><dt>Código universitario</dt><dd>${esc(u.codigo)}</dd></div>
        <div><dt>Carrera profesional</dt><dd>${esc(u.carrera)}</dd></div>
        <div><dt>Empresa o institución</dt><dd>${esc(plan.empresa)}</dd></div>
        <div><dt>Supervisor asignado</dt><dd>${esc(sup?.nombre || 'Sin asignar')}</dd></div>
        <div><dt>Periodo de prácticas</dt><dd>${fmtFecha(plan.fecha_inicio)} – ${fmtFecha(plan.fecha_fin)}</dd></div>
      </dl>
    </div>
    <div class="card"><h2>Actividades recientes</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Fecha</th><th>Descripción</th><th>Horas</th><th>Estado</th><th>Observaciones</th></tr></thead>
        <tbody>${recientes.length ? recientes.map(a => `<tr><td class="nowrap">${fmtFecha(a.fecha)}</td><td class="desc">${esc(a.descripcion)}</td><td class="num">${a.horas}</td><td>${badge(a.estado)}</td><td>${esc(a.observacion) || '<span class="muted">—</span>'}</td></tr>`).join('') : '<tr><td colspan="5" class="empty">Todavía no registraste actividades.</td></tr>'}</tbody>
      </table></div>
    </div>`;
}

function vistaRegistrar(v) {
  const plan = Actividades.miPlan();
  if (!plan) { v.innerHTML = head('Registrar nueva actividad', 'No tienes un plan de prácticas activo.'); return; }
  const p = Dominio.params(Repo.db), base = borrador; borrador = null;
  let archivos = [];
  v.innerHTML = head('Registrar nueva actividad', 'La actividad se guardará como «Pendiente de validación» hasta que tu supervisor la revise.') + `
    <div class="grid two">
      <div class="card"><form id="f-act" novalidate>
        ${base ? `<div class="alert warn">Estás corrigiendo la actividad #${base.id}. Observación recibida: ${esc(base.observacion)}<br>Se enviará como una actividad nueva; la rechazada se conserva en el historial.</div>` : ''}
        <div class="form-grid">
          <label class="field"><span>Fecha de realización *</span>
            <input type="date" name="fecha" min="${plan.fecha_inicio}" max="${plan.fecha_fin < hoyISO() ? plan.fecha_fin : hoyISO()}" value="${base ? base.fecha : hoyISO()}">
            <small class="err" data-err="fecha"></small></label>
          <label class="field"><span>Cantidad de horas realizadas *</span>
            <input type="number" name="horas" step="0.5" placeholder="Ej. 6" value="${base ? base.horas : ''}">
            <small class="err" data-err="horas"></small></label>
          <label class="field full"><span>Descripción detallada de la actividad *</span>
            <textarea name="descripcion" placeholder="Qué hiciste, con qué herramientas y qué resultado obtuviste.">${base ? esc(base.descripcion) : ''}</textarea>
            <small class="err" data-err="descripcion"></small></label>
          <label class="field full"><span>Evidencia digital (opcional)</span>
            <input type="file" id="archivos" multiple accept="${p.tipos.map(t => '.' + t).join(',')}">
            <small class="hint">Formatos: ${esc(p.tipos.join(', '))}. Máximo ${p.maxMB} MB por archivo.</small>
            <small class="err" data-err="evidencia"></small></label>
          <ul class="file-list full" id="lista"></ul>
        </div>
        <div class="alert error" id="act-msg" hidden></div>
        <div class="form-actions"><a class="btn" style="text-decoration:none" href="#/inicio">Cancelar</a><button class="btn primary" id="guardar">Guardar actividad</button></div>
      </form></div>
      <div class="card"><h2>Antes de guardar</h2>
        <ul class="rules">
          <li>Periodo autorizado: <b>${fmtFecha(plan.fecha_inicio)} al ${fmtFecha(plan.fecha_fin)}</b>.</li>
          <li>No se aceptan fechas futuras.</li>
          <li>Máximo <b>${p.maxHorasDia} h por día</b>, sumando todas tus actividades no rechazadas de esa fecha.</li>
          <li>Si ya existe una actividad con la misma fecha y descripción, se te pedirá confirmar.</li>
          <li>Solo las horas aprobadas por tu supervisor cuentan para el mínimo.</li>
        </ul>
      </div>
    </div>`;
  const form = $('#f-act'), inp = $('#archivos'), lista = $('#lista');
  const pintar = () => {
    lista.innerHTML = archivos.map((f, i) => `<li>${icon('file')}<span>${esc(f.name)} <span class="muted">(${Math.max(1, Math.round(f.size / 1024))} KB)</span></span><button type="button" class="btn sm" data-quitar="${i}">Quitar</button></li>`).join('');
  };
  inp.onchange = async () => {
    marcarErrores(form, {});
    for (const f of [...inp.files]) {
      const m = await Dominio.validarArchivo(Repo.db, f);
      if (m) marcarErrores(form, { evidencia: m }); else archivos.push(f);
    }
    inp.value = ''; pintar();
  };
  lista.onclick = ev => { const b = ev.target.closest('[data-quitar]'); if (b) { archivos.splice(+b.dataset.quitar, 1); pintar(); } };
  const enviar = async permitirDuplicado => {
    const btn = $('#guardar'); btn.disabled = true;
    $('#act-msg').hidden = true; marcarErrores(form, {});
    try {
      const id = await Actividades.registrar({ fecha: form.fecha.value, horas: form.horas.value, descripcion: form.descripcion.value }, archivos, { permitirDuplicado });
      toast(`Actividad #${id} registrada. Quedó pendiente de validación.`);
      location.hash = '#/inicio';
    } catch (e) {
      btn.disabled = false;
      if (e.duplicado) {
        if (await confirmar('Posible registro duplicado', `<p>Ya existe la actividad <b>#${e.duplicado.id}</b> (${fmtFecha(e.duplicado.fecha)}, ${e.duplicado.horas} h) con la misma fecha y descripción.</p><p>¿Deseas registrarla de todos modos o prefieres corregirla?</p>`, 'Registrar de todos modos')) enviar(true);
        return;
      }
      marcarErrores(form, e.fields || {});
      $('#act-msg').textContent = e.message; $('#act-msg').hidden = false;
    }
  };
  form.onsubmit = ev => { ev.preventDefault(); enviar(false); };
}

function vistaMisActividades(v, u) {
  v.innerHTML = head('Mis actividades', 'Historial de todo lo que has registrado y su estado actual.') + '<div class="card" id="tabla"></div>';
  tablaActividades($('#tabla'), u);
}

/* ---------- Vistas: Supervisor ---------- */
function vistaInicioSupervisor(v, u) {
  const planes = planesVisibles(u), ids = new Set(planes.map(p => p.id));
  const acts = Repo.db.Actividad.filter(a => ids.has(a.id_plan));
  const n = e => acts.filter(a => a.estado === e).length;
  v.innerHTML = head('Panel del supervisor', 'Estudiantes asignados y actividades que esperan tu revisión.',
    `<a class="btn primary" style="text-decoration:none" href="#/revisiones">${icon('list')} Revisar actividades</a>`) + `
    <div class="stats">
      ${stat('users', planes.length, 'Estudiantes asignados')}
      ${stat('clock', n(ESTADO.PEND), 'Pendientes de validación', 'warn')}
      ${stat('check', n(ESTADO.APRO), 'Actividades aprobadas', 'ok')}
      ${stat('x', n(ESTADO.RECH), 'Actividades rechazadas', 'bad')}
    </div>
    <div class="card"><h2>Estudiantes asignados</h2><div class="table-wrap"><table>
      <thead><tr><th>Código</th><th>Estudiante</th><th>Empresa</th><th>Periodo</th><th>Aprobadas</th><th>Pendientes</th><th>Avance</th></tr></thead>
      <tbody>${planes.length ? planes.map(p => { const e = usuarioPorId(p.id_estudiante), a = Dominio.avance(Repo.db, p);
        return `<tr><td>${esc(e.codigo)}</td><td>${esc(e.nombre)}</td><td>${esc(p.empresa)}</td><td class="nowrap">${fmtFecha(p.fecha_inicio)} – ${fmtFecha(p.fecha_fin)}</td><td class="num">${a.aprobadas} / ${a.min} h</td><td class="num">${a.pendientes} h</td><td>${miniBar(a.pct)}</td></tr>`; }).join('') : '<tr><td colspan="7" class="empty">No tienes estudiantes asignados.</td></tr>'}</tbody>
    </table></div></div>`;
}
function vistaRevisiones(v, u) {
  v.innerHTML = head('Validación de actividades', 'Revisa el detalle y la evidencia antes de aprobar o rechazar.') + '<div class="card" id="tabla"></div>';
  tablaActividades($('#tabla'), u, { estadoInicial: ESTADO.PEND, conEstudiante: true });
}

/* ---------- Vistas: Coordinador ---------- */
function donut(t) {
  const partes = [['Aprobadas', t.apro, '#17803d'], ['Pendientes', t.pend, '#e5b300'], ['Rechazadas', t.rech, '#b42318']];
  let acc = 0; const C = 2 * Math.PI * 70;
  const arcos = partes.map(([, n, c]) => {
    const len = t.total ? n / t.total * C : 0;
    const s = `<circle r="70" cx="95" cy="95" fill="none" stroke="${c}" stroke-width="28" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-acc}" transform="rotate(-90 95 95)"/>`;
    acc += len; return s;
  }).join('');
  return `<div class="donut-wrap"><svg class="donut" viewBox="0 0 190 190" role="img" aria-label="Distribución de actividades por estado"><circle r="70" cx="95" cy="95" fill="none" stroke="#f3f5f9" stroke-width="28"/>${arcos}<text x="95" y="98" font-size="34" font-weight="700">${t.total}</text><text x="95" y="118" font-size="11">actividades</text></svg>
    <ul class="donut-legend">${partes.map(([l, n, c]) => `<li><i style="background:${c}"></i>${l}: <b>${n}</b> <span class="muted">(${t.total ? Math.round(n * 100 / t.total) : 0}%)</span></li>`).join('')}</ul></div>`;
}
function vistaInicioCoordinador(v) {
  const filas = Reportes.practicantes(), t = Reportes.totales(filas);
  const maxH = Math.max(1, ...filas.map(f => Math.max(f.aprobadas, f.pendientes)));
  const corto = n => { const p = n.split(' '); return p.length > 3 ? `${p[0]} ${p[p.length - 2]}` : n; };
  v.innerHTML = head('Panel de seguimiento', 'Avance de los practicantes bajo tu responsabilidad.',
    `<a class="btn primary" style="text-decoration:none" href="#/reportes">${icon('file')} Generar reporte consolidado</a>`) + `
    <div class="stats">
      ${stat('users', filas.length, 'Estudiantes practicantes')}
      ${stat('list', t.total, 'Actividades registradas')}
      ${stat('check', t.apro, 'Aprobadas', 'ok')}
      ${stat('clock', t.pend, 'Pendientes', 'warn')}
      ${stat('x', t.rech, 'Rechazadas', 'bad')}
      ${stat('chart', t.pct + ' %', 'Avance general', 'gold')}
    </div>
    <div class="grid two">
      <div class="card"><h2>Distribución de actividades por estado</h2>${donut(t)}</div>
      <div class="card"><h2>Avance de horas por estudiante</h2><div class="bars">${filas.map(f => `
        <div class="bar-row"><span title="${esc(f.nombre)}">${esc(corto(f.nombre))}</span><div class="track"><div class="fill" style="width:${f.pct}%"></div></div><span class="val">${f.pct}%</span></div>`).join('') || '<p class="empty">Sin practicantes.</p>'}</div></div>
    </div>
    <div class="card"><h2>Horas aprobadas vs. pendientes</h2><div class="bars">${filas.map(f => `
        <div class="bar-row"><span title="${esc(f.nombre)}">${esc(corto(f.nombre))}</span><div><div class="fill a" style="width:${f.aprobadas * 100 / maxH}%"></div><div class="fill p" style="width:${f.pendientes * 100 / maxH}%"></div></div><span class="val">${f.aprobadas} / ${f.pendientes} h</span></div>`).join('')}</div>
      <div class="legend"><span><i style="background:var(--ok)"></i>Aprobadas</span><span><i style="background:var(--warn-bar)"></i>Pendientes</span></div>
    </div>`;
}

function filtrosPracticantes(el, alCambiar) {
  const todas = Reportes.practicantes();
  const uniq = k => [...new Set(todas.map(f => f[k]))].sort();
  el.innerHTML = `
    <label>Buscar<input type="search" data-f="q" placeholder="Nombre o código"></label>
    <label>Empresa<select data-f="empresa">${opciones(uniq('empresa'), 'Todas')}</select></label>
    <label>Supervisor<select data-f="supervisor">${opciones(uniq('supervisor'), 'Todos')}</select></label>
    <label>Estado general<select data-f="general">${opciones(['Completado', 'En curso', 'Sin horas aprobadas'], 'Todos')}</select></label>`;
  const f = k => el.querySelector(`[data-f="${k}"]`).value;
  const run = () => alCambiar(Reportes.practicantes().filter(x =>
    (!f('q') || sinTildes(x.nombre + ' ' + x.codigo).includes(sinTildes(f('q')))) &&
    ['empresa', 'supervisor', 'general'].every(k => !f(k) || x[k] === f(k))));
  el.oninput = run;
  run();
}

function vistaPracticantes(v) {
  const cols = [['codigo', 'Código'], ['nombre', 'Estudiante'], ['empresa', 'Empresa'], ['supervisor', 'Supervisor'], ['min', 'H. mínimas'], ['aprobadas', 'H. aprobadas'], ['pendientes', 'H. pendientes'], ['pct', 'Avance'], ['general', 'Estado general']];
  let orden = { k: 'nombre', dir: 1 }, filas = [];
  v.innerHTML = head('Practicantes', 'Busca, filtra y ordena haciendo clic en el encabezado de cada columna.') + `
    <div class="card"><div class="filters" id="filtros"></div>
    <div class="table-wrap"><table><thead><tr></tr></thead><tbody></tbody></table></div></div>
    <div id="detalle"></div>`;
  const pintar = () => {
    v.querySelector('thead tr').innerHTML = cols.map(([k, l]) => `<th data-sort="${k}">${l} ${orden.k === k ? (orden.dir > 0 ? '▲' : '▼') : ''}</th>`).join('') + '<th></th>';
    const s = [...filas].sort((a, b) => (typeof a[orden.k] === 'number' ? a[orden.k] - b[orden.k] : a[orden.k].localeCompare(b[orden.k], 'es')) * orden.dir);
    v.querySelector('tbody').innerHTML = s.length ? s.map(f => `<tr>
      <td>${esc(f.codigo)}</td><td>${esc(f.nombre)}</td><td>${esc(f.empresa)}</td><td>${esc(f.supervisor)}</td>
      <td class="num">${f.min}</td><td class="num">${f.aprobadas}</td><td class="num">${f.pendientes}</td>
      <td>${miniBar(f.pct)}</td><td><span class="badge neutral">${f.general}</span></td>
      <td><button class="btn sm" data-plan="${f.plan.id}">Ver avance</button></td></tr>`).join('') : '<tr><td colspan="10" class="empty">No hay practicantes con estos filtros.</td></tr>';
  };
  filtrosPracticantes($('#filtros'), r => { filas = r; pintar(); });
  v.querySelector('.card').onclick = ev => {
    const th = ev.target.closest('[data-sort]');
    if (th) { orden = { k: th.dataset.sort, dir: orden.k === th.dataset.sort ? -orden.dir : 1 }; return pintar(); }
    const b = ev.target.closest('[data-plan]');
    if (!b) return;
    const f = filas.find(x => x.plan.id === +b.dataset.plan);
    const acts = Repo.db.Actividad.filter(a => a.id_plan === f.plan.id).sort((a, b) => b.fecha.localeCompare(a.fecha));
    const m = modal(f.nombre, `
      <p class="muted">${esc(f.codigo)} · ${esc(f.empresa)}<br>Periodo: ${fmtFecha(f.plan.fecha_inicio)} – ${fmtFecha(f.plan.fecha_fin)}</p>
      <div class="progress-head"><span>${f.aprobadas} h aprobadas de ${f.min} h · ${f.pendientes} h pendientes</span><b>${f.pct}%</b></div>
      <div class="progress"><div class="a" style="width:${f.pct}%"></div></div>
      <div class="table-wrap" style="margin-top:16px"><table><thead><tr><th>Fecha</th><th>Descripción</th><th>Horas</th><th>Estado</th><th></th></tr></thead>
      <tbody>${acts.map(a => `<tr><td>${fmtFecha(a.fecha)}</td><td>${esc(a.descripcion)}</td><td>${a.horas}</td><td>${badge(a.estado)}</td><td><button class="btn sm" data-ver="${a.id}">Ver</button></td></tr>`).join('') || '<tr><td colspan="5" class="empty">Sin actividades.</td></tr>'}</tbody></table></div>`);
    m.onclick = e => { const x = e.target.closest('[data-ver]'); if (x) verActividad(+x.dataset.ver); };
  };
}

function vistaReportes(v) {
  let filas = [];
  v.innerHTML = head('Generar reporte consolidado', 'Elige qué practicantes incluir y descarga el reporte en PDF o Excel.') + `
    <div class="card"><div class="filters" id="filtros"></div>
      <div class="table-wrap"><table><thead><tr><th>Código</th><th>Estudiante</th><th>Empresa</th><th>Aprobadas</th><th>Pendientes</th><th>Avance</th></tr></thead><tbody></tbody></table></div>
      <div class="form-actions"><span class="muted" id="cuenta" style="margin-right:auto;align-self:center"></span>
        <button class="btn" data-exp="xlsx">${icon('file')} Exportar Excel</button>
        <button class="btn primary" data-exp="pdf">${icon('file')} Exportar PDF</button></div>
    </div>`;
  filtrosPracticantes($('#filtros'), r => {
    filas = r;
    v.querySelector('tbody').innerHTML = r.length ? r.map(f => `<tr><td>${esc(f.codigo)}</td><td>${esc(f.nombre)}</td><td>${esc(f.empresa)}</td><td class="num">${f.aprobadas} h</td><td class="num">${f.pendientes} h</td><td>${miniBar(f.pct)}</td></tr>`).join('') : '<tr><td colspan="6" class="empty">No hay practicantes con estos filtros.</td></tr>';
    $('#cuenta').textContent = `${r.length} practicante(s) en el reporte`;
  });
  v.querySelectorAll('[data-exp]').forEach(b => b.onclick = () => {
    try { Reportes.exportar(b.dataset.exp, filas); toast('Reporte generado.'); } catch (e) { toast(e.message, 'error'); }
  });
}

/* ---------- Vistas: Administrador ---------- */
function vistaInicioAdmin(v) {
  const U = Repo.db.Usuario, p = Dominio.params(Repo.db);
  v.innerHTML = head('Panel de administración', 'Cuentas, roles y parámetros institucionales.') + `
    <div class="stats">
      ${stat('users', U.length, 'Usuarios registrados')}
      ${stat('check', U.filter(u => u.activo).length, 'Cuentas activas', 'ok')}
      ${stat('x', U.filter(u => !u.activo).length, 'Cuentas desactivadas', 'bad')}
      ${stat('file', Repo.db.PlanPractica.length, 'Planes de prácticas', 'gold')}
    </div>
    <div class="grid two">
      <div class="card"><h2>Usuarios por rol</h2><div class="bars">${Object.values(ROL).map(r => { const n = U.filter(u => u.rol === r).length;
        return `<div class="bar-row"><span>${r}</span><div class="track"><div class="fill" style="width:${U.length ? n * 100 / U.length : 0}%"></div></div><span class="val">${n}</span></div>`; }).join('')}</div>
        <div class="form-actions"><a class="btn" style="text-decoration:none" href="#/usuarios">Gestionar usuarios</a></div></div>
      <div class="card"><h2>Parámetros vigentes</h2>
        <dl class="info-grid">
          <div><dt>Horas mínimas</dt><dd>${p.horasMinimas} h</dd></div>
          <div><dt>Máximo diario</dt><dd>${p.maxHorasDia} h</dd></div>
          <div><dt>Formatos de evidencia</dt><dd>${esc(p.tipos.join(', '))}</dd></div>
          <div><dt>Tamaño máximo</dt><dd>${p.maxMB} MB</dd></div>
        </dl>
        <div class="form-actions"><a class="btn primary" style="text-decoration:none" href="#/parametros">Configurar</a></div></div>
    </div>`;
}

function formUsuario(id) {
  const u = id ? usuarioPorId(id) : null;
  const p = id && Repo.db.PlanPractica.find(x => x.id_estudiante === id);
  const porRol = (rol, sel) => '<option value="">Seleccionar…</option>' + Repo.db.Usuario.filter(x => x.rol === rol && (x.activo || x.id === sel)).map(x => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('');
  const campo = (name, label, control, clase = '') => `<label class="field ${clase}"><span>${label}</span>${control}<small class="err" data-err="${name}"></small></label>`;
  const m = modal(u ? 'Editar usuario' : 'Registrar nuevo usuario', `
    <form id="f-user" novalidate>
      <div class="form-grid">
        ${campo('nombre', 'Nombre completo *', `<input name="nombre" value="${esc(u?.nombre)}">`, 'full')}
        ${campo('correo', 'Correo electrónico *', `<input name="correo" type="email" value="${esc(u?.correo)}">`, 'full')}
        ${campo('rol', 'Rol *', `<select name="rol">${Object.values(ROL).map(r => `<option ${u?.rol === r ? 'selected' : ''}>${r}</option>`).join('')}</select>`)}
        ${campo('password', u ? 'Nueva contraseña (opcional)' : 'Contraseña *', `<input name="password" type="password" autocomplete="new-password" placeholder="${u ? 'Dejar en blanco para no cambiar' : 'Mínimo 8 caracteres'}">`)}
      </div>
      <div class="form-grid" data-solo="${ROL.EST} ${ROL.SUP}">
        ${campo('empresa', 'Empresa o institución', `<input name="empresa" value="${esc(p?.empresa || u?.empresa)}">`, 'full')}
      </div>
      <div class="form-grid" data-solo="${ROL.EST}">
        ${campo('codigo', 'Código universitario *', `<input name="codigo" value="${esc(u?.codigo)}">`)}
        ${campo('carrera', 'Carrera profesional *', `<input name="carrera" value="${esc(u?.carrera || 'Ingeniería de Sistemas')}">`)}
        ${campo('id_supervisor', 'Supervisor asignado *', `<select name="id_supervisor">${porRol(ROL.SUP, p?.id_supervisor)}</select>`, 'full')}
        ${campo('id_coordinador', 'Coordinador responsable *', `<select name="id_coordinador">${porRol(ROL.COO, p?.id_coordinador)}</select>`, 'full')}
        ${campo('fecha_inicio', 'Inicio de prácticas *', `<input type="date" name="fecha_inicio" value="${p?.fecha_inicio || ''}">`)}
        ${campo('fecha_fin', 'Fin de prácticas *', `<input type="date" name="fecha_fin" value="${p?.fecha_fin || ''}">`)}
      </div>
      <div class="form-actions"><button type="button" class="btn" id="cancelar">Cancelar</button><button class="btn primary">${u ? 'Guardar cambios' : 'Registrar usuario'}</button></div>
    </form>`);
  m.onclick = null;
  const form = m.querySelector('#f-user');
  const ver = () => form.querySelectorAll('[data-solo]').forEach(s => s.hidden = !s.dataset.solo.split(' ').includes(form.rol.value));
  form.rol.onchange = ver; ver();
  m.querySelector('#cancelar').onclick = () => m.close();
  form.onsubmit = async ev => {
    ev.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    try { await Admin.guardarUsuario(id || null, d); m.close(); toast(u ? 'Usuario actualizado.' : 'Usuario registrado.'); render(); }
    catch (e) { marcarErrores(form, e.fields || {}); if (!e.fields || !Object.keys(e.fields).length) toast(e.message, 'error'); }
  };
}

function vistaUsuarios(v) {
  const yo = Auth.require('usuarios:gestionar');
  v.innerHTML = head('Gestión de usuarios', 'Registra, edita, asigna roles y activa o desactiva cuentas.',
    `<button class="btn primary" id="nuevo">${icon('plus')} Registrar nuevo usuario</button>`) + `
    <div class="card">
      <div class="filters">
        <label>Buscar<input type="search" data-f="q" placeholder="Nombre, correo o código"></label>
        <label>Rol<select data-f="rol">${opciones(Object.values(ROL), 'Todos')}</select></label>
        <label>Cuenta<select data-f="cuenta">${opciones(['Activa', 'Desactivada'], 'Todas')}</select></label>
      </div>
      <div class="table-wrap"><table><thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th><th>Cuenta</th><th>Acciones</th></tr></thead><tbody></tbody></table></div>
    </div>`;
  const card = v.querySelector('.card'), f = k => card.querySelector(`[data-f="${k}"]`).value;
  const pintar = () => {
    const filas = Repo.db.Usuario.filter(u => (!f('q') || sinTildes(`${u.nombre} ${u.correo} ${u.codigo}`).includes(sinTildes(f('q'))))
      && (!f('rol') || u.rol === f('rol')) && (!f('cuenta') || u.activo === (f('cuenta') === 'Activa')));
    card.querySelector('tbody').innerHTML = filas.length ? filas.map(u => `<tr>
      <td>${esc(u.nombre)}</td><td>${esc(u.correo)}</td><td>${esc(u.rol)}</td>
      <td><span class="badge ${u.activo ? 'apro' : 'rech'}">${u.activo ? 'Activa' : 'Desactivada'}</span></td>
      <td class="actions"><button class="btn sm" data-editar="${u.id}">Editar</button>${u.id === yo.id ? '' : `<button class="btn sm ${u.activo ? 'danger' : 'success'}" data-cuenta="${u.id}">${u.activo ? 'Desactivar' : 'Activar'}</button>`}</td>
    </tr>`).join('') : '<tr><td colspan="5" class="empty">No hay usuarios con estos filtros.</td></tr>';
  };
  card.oninput = pintar; pintar();
  $('#nuevo').onclick = () => formUsuario(null);
  card.onclick = async ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.editar) formUsuario(+b.dataset.editar);
    if (b.dataset.cuenta) {
      const u = usuarioPorId(+b.dataset.cuenta);
      if (!await confirmar(u.activo ? 'Desactivar cuenta' : 'Activar cuenta', `<p>¿Confirmas que deseas ${u.activo ? 'desactivar' : 'activar'} la cuenta de <b>${esc(u.nombre)}</b>?</p>`, u.activo ? 'Desactivar' : 'Activar', u.activo ? 'danger' : 'success')) return;
      try { Admin.alternarCuenta(u.id); toast('Cuenta actualizada.'); } catch (e) { toast(e.message, 'error'); }
      pintar();
    }
  };
}

function vistaParametros(v) {
  const p = Dominio.params(Repo.db);
  const comunes = ['pdf', 'jpg', 'jpeg', 'png', 'docx', 'xlsx', 'pptx', 'zip'];
  const otros = p.tipos.filter(t => !comunes.includes(t));
  v.innerHTML = head('Parámetros institucionales', 'Los cambios se aplican de inmediato a las validaciones y al cálculo de avance.') + `
    <div class="card" style="max-width:720px"><form id="f-param" novalidate>
      <div class="form-grid">
        <label class="field"><span>Horas mínimas requeridas *</span><input type="number" name="horas_minimas" value="${p.horasMinimas}"><small class="err" data-err="horas_minimas"></small></label>
        <label class="field"><span>Máximo de horas diarias *</span><input type="number" step="0.5" name="max_horas_dia" value="${p.maxHorasDia}"><small class="err" data-err="max_horas_dia"></small></label>
        <label class="field"><span>Tamaño máximo por archivo (MB) *</span><input type="number" step="0.5" name="tamano_max_mb" value="${p.maxMB}"><small class="err" data-err="tamano_max_mb"></small></label>
        <div class="field full"><span>Formatos de evidencia permitidos *</span>
          <div class="checks">${comunes.map(t => `<label><input type="checkbox" value="${t}" ${p.tipos.includes(t) ? 'checked' : ''}>.${t}</label>`).join('')}</div>
          <label class="field"><span>Otros formatos (separados por comas)</span><input name="otros" value="${esc(otros.join(', '))}" placeholder="Ej. txt, odt"></label>
          <small class="err" data-err="tipos"></small></div>
      </div>
      <div class="form-actions"><button class="btn primary">Guardar parámetros</button></div>
    </form></div>`;
  const form = $('#f-param');
  form.onsubmit = ev => {
    ev.preventDefault();
    const tipos = [...form.querySelectorAll('.checks input:checked')].map(x => x.value).concat(form.otros.value.split(','));
    try {
      Admin.guardarParametros({ horas_minimas: form.horas_minimas.value, max_horas_dia: form.max_horas_dia.value, tamano_max_mb: form.tamano_max_mb.value, tipos });
      toast('Parámetros actualizados.'); render();
    } catch (e) { marcarErrores(form, e.fields || {}); toast(e.message, 'error'); }
  };
}

/* ---------- Historial y trazabilidad (solo lectura, RNF-03) ---------- */
function vistaHistorial(v, u) {
  v.innerHTML = head('Historial y trazabilidad', 'Registro de todos los cambios de estado. Es de solo lectura: no se puede editar ni eliminar.') + `
    <div class="card">
      <div class="filters">
        <label>ID de actividad<input type="search" data-f="id" placeholder="Ej. 12"></label>
        <label>Estado nuevo<select data-f="estado">${opciones(Object.values(ESTADO), 'Todos')}</select></label>
        <label>Responsable u observación<input type="search" data-f="q" placeholder="Buscar"></label>
      </div>
      <div class="table-wrap"><table><thead><tr><th>Actividad</th><th>Estado anterior</th><th>Estado nuevo</th><th>Responsable</th><th>Fecha y hora</th><th>Observación</th></tr></thead><tbody></tbody></table></div>
    </div>`;
  const card = v.querySelector('.card'), f = k => card.querySelector(`[data-f="${k}"]`).value.trim();
  const pintar = () => {
    const planes = new Set(planesVisibles(u).map(p => p.id));
    const acts = new Set(Repo.db.Actividad.filter(a => planes.has(a.id_plan)).map(a => a.id));
    const filas = Repo.db.HistorialEstado.filter(h => acts.has(h.id_actividad)
      && (!f('id') || String(h.id_actividad) === f('id').replace('#', ''))
      && (!f('estado') || h.estado_nuevo === f('estado'))
      && (!f('q') || sinTildes(`${usuarioPorId(h.id_responsable)?.nombre} ${h.observacion}`).includes(sinTildes(f('q'))))
    ).sort((a, b) => new Date(b.fecha_hora) - new Date(a.fecha_hora) || b.id - a.id);
    card.querySelector('tbody').innerHTML = filas.length ? filas.map(h => `<tr>
      <td class="num">#${h.id_actividad}</td><td>${h.estado_anterior === '—' ? '—' : badge(h.estado_anterior)}</td><td>${badge(h.estado_nuevo)}</td>
      <td>${esc(usuarioPorId(h.id_responsable)?.nombre)}</td><td class="nowrap">${fmtFechaHora(h.fecha_hora)}</td><td>${esc(h.observacion) || '<span class="muted">—</span>'}</td></tr>`).join('') : '<tr><td colspan="6" class="empty">No hay registros con estos filtros.</td></tr>';
  };
  card.oninput = pintar; pintar();
}

/* ---------- Router con control de acceso ---------- */
const HIST = { ruta: 'historial', label: 'Historial', icon: 'history', permiso: 'historial:ver', vista: vistaHistorial };
const RUTAS = {
  [ROL.EST]: [
    { ruta: 'inicio', label: 'Mi panel', icon: 'home', permiso: 'actividad:ver', vista: vistaInicioEstudiante },
    { ruta: 'registrar', label: 'Registrar actividad', icon: 'plus', permiso: 'actividad:registrar', vista: vistaRegistrar },
    { ruta: 'actividades', label: 'Mis actividades', icon: 'list', permiso: 'actividad:ver', vista: vistaMisActividades },
    HIST,
  ],
  [ROL.SUP]: [
    { ruta: 'inicio', label: 'Mi panel', icon: 'home', permiso: 'actividad:validar', vista: vistaInicioSupervisor },
    { ruta: 'revisiones', label: 'Validar actividades', icon: 'check', permiso: 'actividad:validar', vista: vistaRevisiones },
    HIST,
  ],
  [ROL.COO]: [
    { ruta: 'inicio', label: 'Seguimiento', icon: 'chart', permiso: 'seguimiento:ver', vista: vistaInicioCoordinador },
    { ruta: 'practicantes', label: 'Practicantes', icon: 'users', permiso: 'seguimiento:ver', vista: vistaPracticantes },
    { ruta: 'reportes', label: 'Reportes', icon: 'file', permiso: 'reporte:generar', vista: vistaReportes },
    HIST,
  ],
  [ROL.ADM]: [
    { ruta: 'inicio', label: 'Administración', icon: 'home', permiso: 'usuarios:gestionar', vista: vistaInicioAdmin },
    { ruta: 'usuarios', label: 'Usuarios y roles', icon: 'users', permiso: 'usuarios:gestionar', vista: vistaUsuarios },
    { ruta: 'parametros', label: 'Parámetros', icon: 'settings', permiso: 'parametros:editar', vista: vistaParametros },
    HIST,
  ],
};

function notificaciones(u) {
  if (u.rol === ROL.ADM) return [];
  const ids = new Set(planesVisibles(u).map(p => p.id));
  const acts = Repo.db.Actividad.filter(a => ids.has(a.id_plan));
  if (u.rol === ROL.EST) return acts.filter(a => a.estado === ESTADO.RECH).slice(-8).map(a => ({ t: `Actividad #${a.id} rechazada: ${a.observacion}`, h: '#/actividades' }));
  const ruta = u.rol === ROL.SUP ? '#/revisiones' : '#/practicantes';
  return acts.filter(a => a.estado === ESTADO.PEND).slice(-8).reverse().map(a => ({ t: `Actividad #${a.id} de ${usuarioPorId(Repo.db.PlanPractica.find(p => p.id === a.id_plan).id_estudiante).nombre} está pendiente de validación`, h: ruta }));
}

function render() {
  const u = Auth.user();
  $('#loader').hidden = true;
  $('#login').hidden = !!u;
  $('#app').hidden = !u;
  if (!u) { $('#view').innerHTML = ''; if ($('#modal').open) $('#modal').close(); return; }
  const rutas = RUTAS[u.rol];
  const nombre = location.hash.replace('#/', '') || 'inicio';
  let r = rutas.find(x => x.ruta === nombre);
  if (!r) {
    if (Object.values(RUTAS).flat().some(x => x.ruta === nombre)) toast('Acceso denegado: esa sección no corresponde a tu rol.', 'error');
    r = rutas[0]; history.replaceState(null, '', '#/inicio');
  }
  Auth.require(r.permiso);
  $('#nav').innerHTML = rutas.map(x => `<a href="#/${x.ruta}" class="${x === r ? 'active' : ''}">${icon(x.icon)}${x.label}</a>`).join('');
  $('#user-name').textContent = u.nombre;
  $('#user-role').textContent = u.rol;
  $('#avatar').textContent = u.nombre.replace(/^(Ing|Dr|Dra)\.\s*/, '').split(' ').slice(0, 2).map(w => w[0]).join('');
  const n = notificaciones(u);
  $('#btn-notif').innerHTML = icon('bell') + (n.length ? `<span class="badge-count">${n.length}</span>` : '');
  $('#notif-menu').innerHTML = '<h4>Notificaciones</h4>' + (n.length ? n.map(x => `<a href="${x.h}">${esc(x.t)}</a>`).join('') : '<p class="muted small" style="margin:8px">No tienes notificaciones.</p>');
  $('#app').classList.remove('menu-open');
  $('#notif-menu').hidden = true;
  const v = document.createElement('div'); // contenedor nuevo: descarta listeners de la vista anterior
  $('#view').replaceChildren(v);
  r.vista(v, u);
}

/* ---------- Arranque ---------- */
function montarLogin() {
  $('#demo-list').innerHTML = [
    ['Estudiante practicante', 'estudiante@unap.edu.pe', 'Estudiante123'],
    ['Supervisor de empresa', 'supervisor@unap.edu.pe', 'Supervisor123'],
    ['Coordinador académico', 'coordinador@unap.edu.pe', 'Coordinador123'],
    ['Administrador del sistema', 'admin@unap.edu.pe', 'Admin123'],
  ].map(([r, c, p]) => `<button type="button" class="demo-item" data-c="${c}" data-p="${p}"><b>${r}</b><span>${c}</span><code>${p}</code></button>`).join('');
  $('#demo-list').onclick = ev => {
    const b = ev.target.closest('.demo-item'); if (!b) return;
    $('#login-correo').value = b.dataset.c; $('#login-pass').value = b.dataset.p;
  };
  $('#login-form').onsubmit = async ev => {
    ev.preventDefault();
    const correo = $('#login-correo').value.trim(), pass = $('#login-pass').value, e = {};
    if (!correo) e.correo = 'Ingresa tu correo electrónico.';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) e.correo = 'El formato del correo no es válido.';
    if (!pass) e.password = 'Ingresa tu contraseña.';
    marcarErrores(ev.target, e);
    $('#login-msg').hidden = true;
    if (Object.keys(e).length) return;
    try {
      const u = await Auth.login(correo, pass);
      ev.target.reset();
      history.replaceState(null, '', '#/inicio');
      render();
      toast(`Sesión iniciada como ${u.rol}.`);
    } catch (err) { $('#login-msg').textContent = err.message; $('#login-msg').hidden = false; }
  };
  $('#btn-reset').onclick = async () => {
    if (!await confirmar('Restablecer datos', '<p>Se borrarán todos los cambios hechos en este navegador y se volverán a cargar los datos de <code>data.json</code>.</p>', 'Restablecer', 'danger')) return;
    localStorage.removeItem(Repo.KEY); Auth.logout();
    await FileStore.clear().catch(() => {});
    location.reload();
  };
  $('#btn-logout').innerHTML = icon('logout') + ' Cerrar sesión';
  $('#btn-logout').onclick = () => { Auth.logout(); history.replaceState(null, '', location.pathname + location.search); render(); toast('Sesión cerrada.'); };
  $('#btn-menu').innerHTML = icon('menu');
  $('#btn-menu').onclick = () => $('#app').classList.add('menu-open');
  $('#backdrop').onclick = () => $('#app').classList.remove('menu-open');
  $('#btn-notif').onclick = ev => { ev.stopPropagation(); $('#notif-menu').hidden = !$('#notif-menu').hidden; };
  document.addEventListener('click', ev => { if (!ev.target.closest('#notif-menu')) $('#notif-menu').hidden = true; });
}

async function iniciar() {
  montarLogin();
  if (!Repo.load()) {
    try {
      const res = await fetch('data.json');
      if (!res.ok) throw new Error();
      Repo.seed(await res.json());
    } catch {
      $('#loader').hidden = false;
      $('#json-file').onchange = async ev => {
        try { Repo.seed(JSON.parse(await ev.target.files[0].text())); render(); }
        catch (e) { $('#loader-msg').textContent = 'No se pudo cargar: ' + e.message; $('#loader-msg').hidden = false; }
      };
      return;
    }
  }
  render();
}

window.addEventListener('hashchange', () => { if (Repo.db) { if ($('#modal').open) $('#modal').close(); render(); } });
iniciar();
