/* Remarques de coordination — application mobile */
'use strict';

const CFG = window.APP_CONFIG;
const $ = id => document.getElementById(id);
const IS_ANDROID = /Android/i.test(navigator.userAgent);

/* ------------------------------------------------------------------ */
/* État                                                                */
/* ------------------------------------------------------------------ */
const S = {
  user: lire('rc_user', null),          // {email, nom, role, code}
  ref: lire('rc_ref', { entreprises: [], utilisateurs: [] }),   // listes partagées (copie locale)
  session: lire('rc_session', null),    // {id, ensemble, bloc, niveau, entreprise, debut}
  zone: { ensemble: null, bloc: null, niveau: null },
  draft: nouveauBrouillon(),
  transcriptionServeur: lire('rc_transcr', false),   // transcription des enregistrements par le serveur (Gemini)
  filtreListe: 'session'
};
function nouveauBrouillon() { return { photos: [], obsAudio: [], actAudio: [], priorite: 'Normale' }; }
function lire(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
function ecrire(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }

/* ------------------------------------------------------------------ */
/* File d'attente hors ligne (IndexedDB)                              */
/* ------------------------------------------------------------------ */
const Q = (() => {
  let dbp;
  const db = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('remarques', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('attente', { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => {
    const d = await db();
    return new Promise((res, rej) => {
      const t = d.transaction('attente', mode);
      const st = t.objectStore('attente');
      const req = fn(st);
      t.oncomplete = () => res(req && req.result);
      t.onerror = () => rej(t.error);
    });
  };
  return {
    put: o => tx('readwrite', s => s.put(o)),
    del: id => tx('readwrite', s => s.delete(id)),
    all: () => tx('readonly', s => s.getAll()),
    count: () => tx('readonly', s => s.count())
  };
})();

/* ------------------------------------------------------------------ */
/* Utilitaires                                                         */
/* ------------------------------------------------------------------ */
function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
let toastT;
function toast(msg, ms) {
  const t = $('toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms || 2600);
}
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  Object.entries(attrs || {}).forEach(([k, v]) => {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  });
  kids.flat().forEach(k => k != null && e.append(k));
  return e;
}
const pad = n => String(n).padStart(2, '0');
const isoJour = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const frDateHeure = d => pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
const joindre = (...p) => p.map(x => (x || '').trim()).filter(Boolean).join(' ');
function libelleZone(z) {
  const e = CFG.ENSEMBLES[z.ensemble];
  return [e ? e.libelle : '', z.bloc ? 'Bloc ' + z.bloc : ''].filter(Boolean).join(' · ');
}
function blobVersB64(b) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1] || '');
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
}
function compresser(file, max, q) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      let w = img.naturalWidth, h = img.naturalHeight;
      const s = Math.min(1, max / Math.max(w, h));
      w = Math.round(w * s); h = Math.round(h * s);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(u);
      c.toBlob(b => b ? res(b) : rej(new Error('compression')), 'image/jpeg', q);
    };
    img.onerror = () => { URL.revokeObjectURL(u); rej(new Error('Image illisible')); };
    img.src = u;
  });
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */
async function api(action, data) {
  if (!CFG.API_URL || CFG.API_URL.indexOf('http') !== 0) throw new Error("URL de l'API non configurée (config.js)");
  const r = await fetch(CFG.API_URL, {
    method: 'POST', redirect: 'follow',
    body: JSON.stringify(Object.assign({ action: action, code: S.user ? S.user.code : '', email: S.user ? S.user.email : '' }, data || {}))
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || 'Erreur serveur');
  return j;
}

/* ------------------------------------------------------------------ */
/* Navigation                                                          */
/* ------------------------------------------------------------------ */
function afficher(v) {
  document.querySelectorAll('.view').forEach(s => s.classList.toggle('on', s.id === v));
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on',
    b.dataset.v === v || (v === 'v-zone' && b.dataset.v === 'v-saisie')));
  if (v === 'v-liste') rendreListe();
  if (v === 'v-rapport') { const k = $('r-ent').value; initRapportEntreprises(); $('r-ent').value = k; }
  window.scrollTo(0, 0);
}
document.querySelectorAll('#nav button').forEach(b => b.addEventListener('click', () => {
  if (!S.user) return afficher('v-reglages');
  let v = b.dataset.v;
  if (v === 'v-saisie' && !S.session) v = 'v-zone';
  afficher(v);
}));

/* ------------------------------------------------------------------ */
/* Réglages                                                            */
/* ------------------------------------------------------------------ */
$('btn-login').addEventListener('click', async () => {
  const email = $('s-email').value.trim().toLowerCase(), code = '';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast('Saisissez une adresse email valide');
  const btn = $('btn-login'); btn.disabled = true;
  const avant = S.user;
  S.user = { email, code, nom: '', role: '' };
  try {
    const r = await api('login');
    S.user.nom = r.utilisateur.nom; S.user.role = r.utilisateur.role;
    S.transcriptionServeur = !!r.transcription; ecrire('rc_transcr', S.transcriptionServeur);
    ecrire('rc_user', S.user);
    await chargerReferentiel();
    rendreReglages();
    toast('Bienvenue ' + S.user.nom);
    afficher(S.session ? 'v-saisie' : 'v-zone');
    synchroniser();
  } catch (e) {
    S.user = avant;
    toast(e.message, 4500);
  } finally { btn.disabled = false; }
});
$('btn-s-test').addEventListener('click', () => ping(true));
$('btn-refresh').addEventListener('click', async () => {
  try { await chargerReferentiel(true); toast('Listes à jour'); } catch (e) { toast(e.message, 4000); }
});
$('btn-logout').addEventListener('click', async () => {
  const n = await Q.count().catch(() => 0);
  if (n && !confirm(n + " observation(s) pas encore envoyée(s). Elles resteront sur l'appareil et partiront au nom de leur auteur. Continuer ?")) return;
  S.user = null; ecrire('rc_user', null);
  S.session = null; ecrire('rc_session', null);
  rendreReglages(); afficher('v-reglages');
});
function rendreReglages() {
  const u = S.user;
  $('s-connexion').hidden = !!u;
  $('s-connecte').hidden = !u;
  if (u) {
    $('s-ident').innerHTML = '';
    $('s-ident').append(el('b', {}, u.nom || u.email), el('br'), el('span', { class: 'muted' }, u.email + ' — ' + (u.role || 'Inspecteur')));
  } else { $('s-email').value = ''; }
  $('admin').hidden = !(u && u.role === 'Admin');
  if (u && u.role === 'Admin') rendreAdmin();
}
async function ping(bavard) {
  if (!S.user) return;
  try {
    const r = await api('ping');
    S.transcriptionServeur = !!r.transcription; ecrire('rc_transcr', S.transcriptionServeur);
    if (r.utilisateur && (r.utilisateur.nom !== S.user.nom || r.utilisateur.role !== S.user.role)) {
      S.user.nom = r.utilisateur.nom; S.user.role = r.utilisateur.role; ecrire('rc_user', S.user); rendreReglages();
    }
    $('s-info').textContent = 'Connexion OK' + (r.transcription ? ' — transcription de secours active' : '');
    if (bavard) toast('Connexion au serveur OK');
  } catch (e) {
    $('s-info').textContent = navigator.onLine ? 'Connexion impossible : ' + e.message : 'Hors ligne : travail en local';
    if (bavard) toast(e.message, 4000);
  }
}

/* ------------------------------------------------------------------ */
/* Listes partagées (entreprises, utilisateurs) — copie locale         */
/* ------------------------------------------------------------------ */
async function chargerReferentiel(bavard) {
  if (!S.user || !navigator.onLine) return;
  try {
    const r = await api('config');
    S.ref = { entreprises: r.entreprises || [], utilisateurs: r.utilisateurs || [] };
    ecrire('rc_ref', S.ref);
    if (r.utilisateur) { S.user.nom = r.utilisateur.nom; S.user.role = r.utilisateur.role; ecrire('rc_user', S.user); }
    majListesEntreprises();
    if (S.user.role === 'Admin') rendreAdmin();
    rendreZone();
  } catch (e) { if (bavard) throw e; }
}
const norm = x => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();
const CLE_ENS = {};
Object.entries(CFG.ENSEMBLES).forEach(([k, e]) => { CLE_ENS[norm(k)] = k; CLE_ENS[norm(e.court)] = k; CLE_ENS[norm(e.libelle)] = k; });
function lireLots(txt) {
  txt = String(txt || '').trim();
  if (!txt || txt === '*') return '*';
  const set = new Set();
  txt.split(';').forEach(t => {
    const n = norm(t);
    const l = CFG.LOTS.find(l => norm(l.code) === n || norm(l.libelle) === n);
    if (l) set.add(l.code);
  });
  return set;
}
function lireZones(txt) {                 // '*' ou { TR1: true | Set(blocs), ... }
  txt = String(txt || '').trim();
  if (!txt || txt === '*') return '*';
  const z = {};
  txt.split(';').forEach(tok => {
    tok = tok.trim(); if (!tok) return;
    if (tok === '*') { z['*'] = true; return; }
    const parts = tok.split(':'), k = CLE_ENS[norm(parts[0])];
    if (!k) return;
    if (!parts[1]) { z[k] = true; return; }
    if (z[k] === true) return;
    const set = z[k] instanceof Set ? z[k] : new Set();
    parts[1].split(',').forEach(x => {
      x = norm(x);
      const m = x.match(/^([A-Z])\s*-\s*([A-Z])$/);
      if (m) for (let c = m[1].charCodeAt(0); c <= m[2].charCodeAt(0); c++) set.add(String.fromCharCode(c));
      else if (/^[A-Z]$/.test(x)) set.add(x);
    });
    z[k] = set;
  });
  return z['*'] ? '*' : z;
}
function compacter(lettres) {             // [A,B,C,E] -> "A-C,E"
  const l = lettres.slice().sort(), out = [];
  for (let i = 0; i < l.length;) {
    let j = i;
    while (j + 1 < l.length && l[j + 1].charCodeAt(0) === l[j].charCodeAt(0) + 1) j++;
    out.push(j - i >= 2 ? l[i] + '-' + l[j] : l.slice(i, j + 1).join(','));
    i = j + 1;
  }
  return out.join(',');
}
// Entreprises et tâcherons susceptibles d'intervenir sur un lot dans une zone, du plus précis au plus général
function candidats(ens, bloc, lot) {
  const out = [];
  (S.ref.entreprises || []).forEach((e, i) => {
    if (!e.actif) return;
    const L = lireLots(e.lots), Z = lireZones(e.zones);
    if (L !== '*' && !L.has(lot)) return;
    let zs = 0;
    if (Z !== '*') {
      const r = Z[ens]; if (!r) return;
      if (r instanceof Set) { if (!bloc || !r.has(bloc)) return; zs = 2; } else zs = 1;
    }
    out.push({ e, sc: (L === '*' ? 0 : 4) + zs, i });
  });
  out.sort((a, b) => (b.sc - a.sc) || ((a.e.type === 'Tâcheron') - (b.e.type === 'Tâcheron')) || (a.i - b.i));
  const vus = new Set();
  return out.filter(c => !vus.has(c.e.nom) && vus.add(c.e.nom)).map(c => c.e);
}
// Entreprise proposée par défaut : l'entreprise titulaire la plus précise
function resoudreEntreprise(ens, bloc, lot) {
  const c = candidats(ens, bloc, lot);
  const tit = c.find(e => e.type !== 'Tâcheron');
  return (tit || c[0] || {}).nom || '';
}
function ficheEntreprise(nom) { return (S.ref.entreprises || []).find(e => e.nom === norm(nom) || e.nom === nom); }
function titulaireDe(nom) { const f = ficheEntreprise(nom); return f && f.type === 'Tâcheron' && f.rattache ? f.rattache : nom; }
function nomsTitulaires() {
  return Array.from(new Set((S.ref.entreprises || []).filter(e => e.actif && e.type !== 'Tâcheron').map(e => e.nom))).sort();
}
function nomsEntreprises() {
  const n = (S.ref.entreprises || []).filter(e => e.actif).map(e => e.nom).concat(Object.values(lire('rc_entlot', {})));
  return Array.from(new Set(n)).sort();
}
function majListesEntreprises() {
  const dl = $('dl-ent'); dl.innerHTML = '';
  nomsEntreprises().forEach(x => dl.append(el('option', { value: x })));
  const k = $('r-ent').value; initRapportEntreprises(); $('r-ent').value = k;
  if (S.user && S.user.role === 'Admin') rendreAdmin();
}

/* ------------------------------------------------------------------ */
/* Choix de la zone                                                    */
/* ------------------------------------------------------------------ */
function rendreZone() {
  const z = S.zone;
  const ens = $('z-ensembles'); ens.innerHTML = '';
  Object.entries(CFG.ENSEMBLES).forEach(([k, e]) => {
    const sous = e.blocs ? 'Blocs ' + e.blocs[0] + ' à ' + e.blocs[e.blocs.length - 1] : (resoudreEntreprise(k, '', e.lotDefaut || 'GO') || '');
    ens.append(el('button', {
      class: 'tile' + (z.ensemble === k ? ' on' : ''),
      onclick: () => { z.ensemble = k; z.bloc = null; if (!niveauxDe(k).includes(z.niveau)) z.niveau = null; rendreZone(); }
    }, e.libelle, el('small', {}, sous)));
  });
  const e = CFG.ENSEMBLES[z.ensemble];
  $('z-blocs-wrap').hidden = !(e && e.blocs);
  const bl = $('z-blocs'); bl.innerHTML = '';
  if (e && e.blocs) e.blocs.forEach(b => bl.append(el('button', {
    class: 'tile' + (z.bloc === b ? ' on' : ''),
    onclick: () => { z.bloc = b; rendreZone(); }
  }, b, el('small', {}, resoudreEntreprise(z.ensemble, b, 'GO') || '—'))));
  $('z-niv-step').textContent = (e && e.blocs ? '3. ' : '2. ') + 'Niveau';
  const nv = $('z-niveaux'); nv.innerHTML = '';
  niveauxDe(z.ensemble).forEach(n => nv.append(el('button', {
    class: 'chip' + (z.niveau === n ? ' on' : ''), onclick: () => { z.niveau = n; rendreZone(); }
  }, n)));
  const pret = z.ensemble && (!e.blocs || z.bloc) && z.niveau;
  $('btn-start').disabled = !pret;
  const ent = $('z-ent');
  if (z.ensemble && (!e.blocs || z.bloc)) {
    ent.hidden = false;
    ent.innerHTML = '';
    ent.append(el('b', {}, libelleZone(z)), el('br'));
    if (e.blocs) ent.append('Gros œuvre, cloisons, enduits : ', el('b', {}, resoudreEntreprise(z.ensemble, z.bloc, 'GO') || 'à préciser'),
      el('br'), 'Terrassements et assainissement généraux : ', el('b', {}, resoudreEntreprise(z.ensemble, z.bloc, 'TER') || 'à préciser'));
    else ent.append('Entreprise : ', el('b', {}, resoudreEntreprise(z.ensemble, '', e.lotDefaut || 'GO') || 'à préciser'));
  } else ent.hidden = true;
}
$('btn-start').addEventListener('click', () => {
  const z = S.zone;
  S.session = {
    id: uid(), ensemble: z.ensemble, bloc: z.bloc || '', niveau: z.niveau,
    lot: CFG.ENSEMBLES[z.ensemble].lotDefaut || 'GO', lotAutre: '', debut: new Date().toISOString()
  };
  S.session.entreprise = entreprisePour(S.session, S.session.lot);
  ecrire('rc_session', S.session);
  rendreSaisie();
  afficher('v-saisie');
  toast('Inspection démarrée : ' + libelleZone(S.session));
});
$('btn-zone').addEventListener('click', async () => {
  if (Rec.actif) await arreterEnregistrement();
  if (S.session) S.zone = { ensemble: S.session.ensemble, bloc: S.session.bloc || null, niveau: S.session.niveau };
  S.session = null; ecrire('rc_session', null);
  rendreZone(); afficher('v-zone');
});

/* ------------------------------------------------------------------ */
/* Saisie                                                              */
/* ------------------------------------------------------------------ */
function rendreSaisie() {
  const s = S.session; if (!s) return;
  $('c-zone').textContent = libelleZone(s);
  $('c-ent').textContent = 'Inspecteur : ' + (S.user ? S.user.nom + ' (' + S.user.email + ')' : '');
  const nv = $('c-niveaux'); nv.innerHTML = '';
  niveauxDe(s.ensemble).forEach(n => nv.append(el('button', {
    class: 'chip' + (s.niveau === n ? ' on' : ''),
    onclick: () => { s.niveau = n; ecrire('rc_session', s); rendreSaisie(); }
  }, n)));
  $('c-lot').value = s.lot || '';
  $('c-lot-autre-wrap').hidden = s.lot !== 'AUT';
  $('c-lot-autre').value = s.lotAutre || '';
  $('c-entreprise').value = s.entreprise || '';
  rendreCandidats();
  rendrePhotos(); rendreAudios('obs'); rendreAudios('act');
  document.querySelectorAll('#prio button').forEach(b => b.classList.toggle('on', b.dataset.v === S.draft.priorite));
  const n = lire('rc_hist', []).filter(h => h.session === s.id).length;
  $('c-count').textContent = n ? n + ' observation(s) dans cette inspection' : '';
}
// Liste déroulante des lots, regroupés par famille
function remplirLots(sel, valeurDe, avecTous) {
  sel.innerHTML = '';
  if (avecTous) sel.append(el('option', { value: '' }, 'Tous'));
  const groupes = {};
  CFG.LOTS.forEach(l => {
    if (!groupes[l.groupe]) { groupes[l.groupe] = el('optgroup', { label: l.groupe }); sel.append(groupes[l.groupe]); }
    groupes[l.groupe].append(el('option', { value: valeurDe(l) }, l.libelle));
  });
}
remplirLots($('c-lot'), l => l.code, false);
// Entreprise proposée : liste partagée des entreprises, sinon dernière entreprise saisie sur cet appareil pour ce lot
function entreprisePour(s, lot) {
  const auto = resoudreEntreprise(s.ensemble, s.bloc, lot);
  if (auto) return auto;
  const memo = lire('rc_entlot', {});
  return memo[s.ensemble + '|' + lot] || memo[lot] || '';
}
$('c-lot').addEventListener('change', e => {
  const s = S.session; if (!s) return;
  s.lot = e.target.value; s.entreprise = entreprisePour(s, s.lot);
  ecrire('rc_session', s); rendreSaisie();
  if (s.lot === 'AUT') $('c-lot-autre').focus();
  else if (!s.entreprise) $('c-entreprise').focus();
});
$('c-entreprise').addEventListener('input', e => { if (S.session) { S.session.entreprise = e.target.value; ecrire('rc_session', S.session); rendreCandidats(); } });
function rendreCandidats() {
  const s = S.session, box = $('c-cands'); box.innerHTML = '';
  if (!s) return;
  const actuel = norm($('c-entreprise').value);
  const liste = candidats(s.ensemble, s.bloc, s.lot);
  if (liste.length < 2 && !(liste.length === 1 && norm(liste[0].nom) !== actuel)) return;
  liste.forEach(e => box.append(el('button', {
    class: 'chip' + (norm(e.nom) === actuel ? ' on' : ''), type: 'button',
    onclick: () => { s.entreprise = e.nom; ecrire('rc_session', s); $('c-entreprise').value = e.nom; rendreCandidats(); }
  }, e.type === 'Tâcheron' ? e.nom + ' (' + (e.rattache || '?') + ')' : e.nom)));
}
// Ajout rapide d'un tâcheron sur le chantier
$('btn-tach').addEventListener('click', () => {
  const s = S.session; if (!s) return;
  const lotLib = libelleLot(s) || 'ce lot';
  const nom = el('input', { type: 'text', placeholder: 'Nom du tâcheron', autocapitalize: 'characters' });
  const tit = el('select', {}, ...nomsTitulaires().map(n => el('option', { value: n }, n)));
  tit.value = resoudreEntreprise(s.ensemble, s.bloc, s.lot) || tit.value;
  const ens = CFG.ENSEMBLES[s.ensemble];
  const portee = el('select', {},
    s.bloc ? el('option', { value: 'bloc' }, 'Bloc ' + s.bloc + ' seulement') : null,
    el('option', { value: 'ens' }, ens.libelle + (s.bloc ? ' (tous les blocs)' : '')),
    el('option', { value: 'tout' }, 'Tout le chantier'));
  const seulLot = el('input', { type: 'checkbox' }); seulLot.checked = s.lot !== 'AUT';
  const ok = el('button', { class: 'btn primary', onclick: async () => {
    if (!nom.value.trim()) return toast('Indiquez le nom du tâcheron');
    if (!tit.value) return toast("Indiquez l'entreprise titulaire");
    ok.disabled = true;
    const zones = portee.value === 'bloc' ? s.ensemble + ':' + s.bloc : portee.value === 'ens' ? s.ensemble : '*';
    try {
      const r = await api('add_tacheron', { tacheron: { nom: nom.value, rattache: tit.value, lots: seulLot.checked && s.lot !== 'AUT' ? s.lot : '*', zones } });
      S.ref.entreprises = r.entreprises; ecrire('rc_ref', S.ref);
      s.entreprise = nom.value.trim().toUpperCase(); ecrire('rc_session', s);
      majListesEntreprises(); fermerModal(); rendreSaisie(); toast('Tâcheron ajouté');
    } catch (e) { toast(navigator.onLine ? e.message : 'Ajout impossible hors ligne : saisissez le nom directement dans le champ Entreprise', 4500); ok.disabled = false; }
  } }, 'Ajouter');
  ouvrirModal(el('h3', {}, 'Nouveau tâcheron'),
    el('label', {}, 'Nom', nom), el('label', {}, 'Travaille pour (entreprise titulaire)', tit),
    el('label', {}, 'Intervient sur', portee),
    el('label', { class: 'cbx' }, seulLot, 'Uniquement pour le lot : ' + lotLib),
    el('p', { class: 'muted small' }, "Le tâcheron sera proposé sur l'écran de saisie. Un administrateur peut ensuite le modifier."),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: fermerModal }, 'Annuler'), ok));
});
$('c-lot-autre').addEventListener('input', e => { if (S.session) { S.session.lotAutre = e.target.value; ecrire('rc_session', S.session); } });
function niveauxDe(ens) { const e = CFG.ENSEMBLES[ens]; return (e && e.niveaux) || CFG.NIVEAUX; }
function libelleLot(s) {
  if (s.lot === 'AUT') return 'Autre' + (s.lotAutre && s.lotAutre.trim() ? ' : ' + s.lotAutre.trim() : '');
  return (CFG.LOTS.find(l => l.code === s.lot) || {}).libelle || '';
}
document.querySelectorAll('#prio button').forEach(b => b.addEventListener('click', () => {
  S.draft.priorite = b.dataset.v; rendreSaisie();
}));

// Photos
$('btn-cam').addEventListener('click', () => $('f-cam').click());
$('btn-gal').addEventListener('click', () => $('f-gal').click());
['f-cam', 'f-gal'].forEach(id => $(id).addEventListener('change', async e => {
  const fichiers = Array.from(e.target.files || []);
  e.target.value = '';
  for (const f of fichiers) {
    try {
      const full = await compresser(f, 1600, 0.72);
      const mini = await compresser(f, 800, 0.6);
      S.draft.photos.push({ full, mini, url: URL.createObjectURL(mini) });
    } catch (err) { toast('Photo illisible : ' + err.message); }
  }
  rendrePhotos();
}));
function rendrePhotos() {
  const t = $('thumbs'); t.innerHTML = '';
  S.draft.photos.forEach((p, i) => t.append(el('div', { class: 'thumb' },
    el('img', { src: p.url, alt: 'photo ' + (i + 1) }),
    el('button', { onclick: () => { URL.revokeObjectURL(p.url); S.draft.photos.splice(i, 1); rendrePhotos(); } }, '×'))));
}

/* ------------------------------------------------------------------ */
/* Dictée + enregistrement vocal                                       */
/* ------------------------------------------------------------------ */
const Rec = { actif: null };
function mimeAudio() {
  if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return '';
  return ['audio/webm;codecs=opus', 'audio/mp4', 'audio/aac', 'audio/ogg;codecs=opus', 'audio/webm']
    .find(m => MediaRecorder.isTypeSupported(m)) || '';
}
document.querySelectorAll('.btn.mic').forEach(b => b.addEventListener('click', async () => {
  const champ = b.dataset.field;
  if (Rec.actif) {
    const etait = Rec.actif.champ;
    await arreterEnregistrement();
    if (etait === champ) return;
  }
  demarrerEnregistrement(champ);
}));

async function demarrerEnregistrement(champ) {
  if (!navigator.mediaDevices || !window.MediaRecorder) return toast("Ce navigateur ne permet pas l'enregistrement vocal");
  let flux;
  try { flux = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (e) { return toast('Accès au micro refusé. Autorisez le micro dans les réglages du navigateur.', 4000); }

  const mime = mimeAudio();
  const mr = new MediaRecorder(flux, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
  const ta = $(champ);
  const r = { champ, mr, flux, morceaux: [], t0: Date.now(), ta, base: ta.value, finals: '', sess: '', arret: false, srMort: false, niveauMax: 0 };
  // Indicateur de niveau du micro (montre que le son est bien capté)
  const piste = flux.getAudioTracks()[0];
  r.micro = piste ? piste.label : '';
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    r.ac = new AC();
    if (r.ac.state === 'suspended') r.ac.resume();
    const an = r.ac.createAnalyser(); an.fftSize = 1024;
    r.ac.createMediaStreamSource(flux).connect(an);
    const buf = new Float32Array(an.fftSize);
    const vu = el('div', { class: 'vu' }, el('i'), el('span', {}, r.micro ? 'Micro : ' + r.micro : ''));
    $(champ + '-audios').prepend(vu);
    r.vu = vu;
    const boucle = () => {
      if (r.arret) return;
      an.getFloatTimeDomainData(buf);
      let m = 0; for (let i = 0; i < buf.length; i++) m = Math.max(m, Math.abs(buf[i]));
      r.niveauMax = Math.max(r.niveauMax, m);
      vu.firstChild.style.width = Math.min(100, Math.round(m * 140)) + '%';
      requestAnimationFrame(boucle);
    };
    boucle();
  } catch (e) { r.niveauMax = 1; }
  mr.ondataavailable = e => { if (e.data && e.data.size) r.morceaux.push(e.data); };
  mr.start(1000);

  // Si le serveur sait transcrire, on enregistre seulement la voix : la dictée du navigateur
  // et l'enregistrement se disputent le micro sur beaucoup de téléphones.
  const SR = S.transcriptionServeur ? null : (window.SpeechRecognition || window.webkitSpeechRecognition);
  if (SR) {
    try {
      const sr = new SR();
      sr.lang = CFG.LANGUE_DICTEE || 'fr-FR';
      sr.continuous = !IS_ANDROID;      // sur Android : une phrase à la fois, relancée automatiquement
      sr.interimResults = true;
      sr.onresult = ev => {
        let fin = '', inter = '';
        for (let i = 0; i < ev.results.length; i++) {
          const t = ev.results[i][0].transcript;
          if (ev.results[i].isFinal) fin += t + ' '; else inter += t;
        }
        r.sess = fin.trim();
        ta.value = joindre(r.base, r.finals, r.sess, inter);
      };
      sr.onerror = ev => { if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(ev.error)) r.srMort = true; };
      sr.onend = () => {
        r.finals = joindre(r.finals, r.sess); r.sess = '';
        if (r.arret) { if (r.finFin) r.finFin(); return; }
        if (!r.srMort) { try { demarrerSR(sr, piste); } catch (e) { r.srMort = true; } }
      };
      demarrerSR(sr, piste);
      r.sr = sr;
    } catch (e) { r.srMort = true; }
  } else r.srMort = true;

  Rec.actif = r;
  const btn = document.querySelector('.btn.mic[data-field="' + champ + '"]');
  btn.classList.add('rec');
  r.timer = setInterval(() => {
    const s = Math.round((Date.now() - r.t0) / 1000);
    btn.textContent = '⏹ ' + Math.floor(s / 60) + ':' + pad(s % 60);
  }, 500);
  btn.textContent = '⏹ 0:00';
}

// La dictée utilise le même flux micro que l'enregistrement quand le navigateur le permet (évite les conflits)
function demarrerSR(sr, piste) {
  if (piste && demarrerSR.piste !== false) {
    try { sr.start(piste); demarrerSR.piste = true; return; } catch (e) { demarrerSR.piste = false; }
  }
  sr.start();
}

async function arreterEnregistrement() {
  const r = Rec.actif; if (!r) return;
  Rec.actif = null; r.arret = true;
  clearInterval(r.timer);
  const btn = document.querySelector('.btn.mic[data-field="' + r.champ + '"]');
  btn.classList.remove('rec'); btn.textContent = '🎤 Dicter';

  if (r.sr) {
    await new Promise(res => { r.finFin = res; try { r.sr.stop(); } catch (e) { res(); } setTimeout(res, 1500); });
  }
  r.finals = joindre(r.finals, r.sess);
  await new Promise(res => { r.mr.onstop = res; try { r.mr.stop(); } catch (e) { res(); } setTimeout(res, 2000); });
  r.flux.getTracks().forEach(t => t.stop());
  if (r.vu) r.vu.remove();
  if (r.ac) { try { r.ac.close(); } catch (e) { } }
  if (r.niveauMax < 0.01 && (Date.now() - r.t0) > 1500) {
    toast('Aucun son capté par le micro' + (r.micro ? ' « ' + r.micro + ' »' : '') +
      '. Vérifiez le micro choisi (icône 🎤 de la barre d\'adresse) et le son de l\'ordinateur.', 7000);
  }

  const blob = new Blob(r.morceaux, { type: (r.mr.mimeType || 'audio/webm') });
  const duree = Math.round((Date.now() - r.t0) / 1000);
  r.ta.value = joindre(r.base, r.finals);
  if (blob.size > 0 && duree >= 1) {
    S.draft[r.champ + 'Audio'].push({ blob, duree, mime: blob.type, url: URL.createObjectURL(blob) });
    rendreAudios(r.champ);
  }
  // Aucun texte reconnu sur le téléphone : transcription par le serveur si disponible
  if (!r.finals && blob.size > 0 && duree >= 1 && S.transcriptionServeur) {
    if (!navigator.onLine) {
      toast('Voix enregistrée. Hors ligne : le texte sera transcrit automatiquement à l\'envoi.', 4000);
    } else {
      const ph = r.ta.placeholder, avant = r.ta.value;
      r.ta.value = ''; r.ta.placeholder = '⏳ Transcription en cours…'; r.ta.disabled = true;
      try {
        const j = await api('transcribe', { audio: { data: await blobVersB64(blob), mime: blob.type } });
        r.ta.value = joindre(avant, j.texte || '');
        if (!j.texte) toast('Aucune parole reconnue dans cet enregistrement');
      } catch (e) { r.ta.value = avant; toast('Transcription impossible : ' + e.message, 4500); }
      r.ta.disabled = false; r.ta.placeholder = ph;
    }
  } else if (!r.finals && r.srMort && blob.size > 0) {
    toast("Voix enregistrée, mais la dictée n'a pas fonctionné sur cet appareil. Demandez à l'administrateur d'activer la transcription (clé Gemini).", 5000);
  }
}

function rendreAudios(champ) {
  const box = $(champ + '-audios'); box.innerHTML = '';
  S.draft[champ + 'Audio'].forEach((a, i) => box.append(el('div', { class: 'aud' },
    el('audio', { controls: true, src: a.url, preload: 'metadata' }),
    el('button', { class: 'x', onclick: () => { URL.revokeObjectURL(a.url); S.draft[champ + 'Audio'].splice(i, 1); rendreAudios(champ); } }, '×'))));
}

/* ------------------------------------------------------------------ */
/* Enregistrement d'une observation                                    */
/* ------------------------------------------------------------------ */
$('btn-save').addEventListener('click', async () => {
  if (Rec.actif) await arreterEnregistrement();
  const s = S.session, d = S.draft;
  const obs = $('obs').value.trim(), act = $('act').value.trim();
  if (!obs && !d.photos.length && !d.obsAudio.length) return toast('Ajoutez au moins une photo, un texte ou un enregistrement vocal');
  const entreprise = $('c-entreprise').value.trim();
  if (!entreprise) { $('c-entreprise').focus(); return toast("Précisez l'entreprise concernée"); }
  if (s.lot !== 'AUT' && !resoudreEntreprise(s.ensemble, s.bloc, s.lot)) {
    const memo = lire('rc_entlot', {});
    memo[s.ensemble + '|' + s.lot] = entreprise; memo[s.lot] = entreprise;
    ecrire('rc_entlot', memo);
  }
  const dl = $('dl-ent');
  if (![...dl.options].some(o => o.value === entreprise)) dl.append(el('option', { value: entreprise }));
  const maintenant = new Date();
  const rec = {
    id: uid(), horodatage: maintenant.toISOString(), session: s.id,
    inspecteur: S.user.nom, email: S.user.email, ensemble: CFG.ENSEMBLES[s.ensemble].court, bloc: s.bloc || '',
    entreprise: entreprise, titulaire: titulaireDe(entreprise), lot: libelleLot(s), niveau: s.niveau, localisation: $('loc').value.trim(),
    observation: obs, action: act, priorite: d.priorite,
    photos: d.photos.map(p => ({ full: p.full, mini: p.mini })),
    obsAudio: d.obsAudio.map(a => ({ blob: a.blob, mime: a.mime, duree: a.duree })),
    actAudio: d.actAudio.map(a => ({ blob: a.blob, mime: a.mime, duree: a.duree }))
  };
  try { await Q.put(rec); }
  catch (e) { return toast("Échec de l'enregistrement local : " + e.message, 4000); }

  const hist = lire('rc_hist', []);
  hist.push({
    id: rec.id, t: rec.horodatage, session: s.id, zone: libelleZone(s), niveau: s.niveau, entreprise: entreprise + (titulaireDe(entreprise) !== entreprise ? ' (' + titulaireDe(entreprise) + ')' : ''), lot: libelleLot(s),
    obs: obs || (d.obsAudio.length ? '(message vocal)' : '(photo)'), act, prio: d.priorite,
    nPhotos: d.photos.length, statut: 'attente'
  });
  ecrire('rc_hist', hist.slice(-300));

  d.photos.forEach(p => URL.revokeObjectURL(p.url));
  d.obsAudio.concat(d.actAudio).forEach(a => URL.revokeObjectURL(a.url));
  S.draft = nouveauBrouillon();
  $('obs').value = ''; $('act').value = ''; $('loc').value = '';
  rendreSaisie();
  window.scrollTo(0, 0);
  toast('Observation enregistrée — ' + frDateHeure(maintenant));
  synchroniser();
});

/* ------------------------------------------------------------------ */
/* Synchronisation                                                     */
/* ------------------------------------------------------------------ */
let syncEnCours = false;
async function synchroniser(bavard) {
  if (syncEnCours) return;
  if (!navigator.onLine) { majReseau(); if (bavard) toast('Pas de réseau : envoi automatique au retour du réseau'); return; }
  syncEnCours = true; majReseau();
  let envoyes = 0, erreur = null;
  try {
    const items = (await Q.all()).sort((a, b) => a.horodatage.localeCompare(b.horodatage));
    for (const it of items) {
      const b64liste = async arr => Promise.all((arr || []).map(async a => ({ data: await blobVersB64(a.blob), mime: a.mime, duree: a.duree })));
      const photos = [];
      for (const p of it.photos || []) photos.push({ full: await blobVersB64(p.full), mini: await blobVersB64(p.mini) });
      const obs = Object.assign({}, it, { photos, audioObs: await b64liste(it.obsAudio), audioAct: await b64liste(it.actAudio) });
      delete obs.obsAudio; delete obs.actAudio;
      const r = await api('save', { obs });
      await Q.del(it.id);
      const hist = lire('rc_hist', []);
      const h = hist.find(x => x.id === it.id);
      if (h) { h.statut = 'ok'; if (r.observation && h.obs === '(message vocal)') h.obs = r.observation; ecrire('rc_hist', hist); }
      envoyes++;
    }
  } catch (e) { erreur = e; }
  syncEnCours = false;
  await majReseau();
  if ($('v-liste').classList.contains('on')) rendreListe();
  if (erreur && bavard) toast('Envoi interrompu : ' + erreur.message, 4000);
  else if (bavard) toast(envoyes ? envoyes + ' observation(s) envoyée(s)' : 'Tout est déjà envoyé');
}
async function majReseau() {
  let n = 0; try { n = await Q.count(); } catch (e) { }
  const net = $('net');
  net.classList.toggle('off', !navigator.onLine);
  net.textContent = !navigator.onLine ? 'Hors ligne' + (n ? ' · ' + n + ' en attente' : '')
    : syncEnCours ? 'Envoi…' : (n ? n + ' en attente' : 'En ligne');
  const b = $('badge'); b.hidden = !n; b.textContent = n;
}
window.addEventListener('online', () => synchroniser());
window.addEventListener('offline', majReseau);
$('btn-sync').addEventListener('click', () => synchroniser(true));
setInterval(() => synchroniser(), 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { synchroniser(); chargerReferentiel(); } });

/* ------------------------------------------------------------------ */
/* Liste                                                               */
/* ------------------------------------------------------------------ */
document.querySelectorAll('#l-filtre button').forEach(b => b.addEventListener('click', () => {
  S.filtreListe = b.dataset.v;
  document.querySelectorAll('#l-filtre button').forEach(x => x.classList.toggle('on', x === b));
  rendreListe();
}));
function rendreListe() {
  let hist = lire('rc_hist', []).slice().reverse();
  if (S.filtreListe === 'session') hist = hist.filter(h => S.session && h.session === S.session.id);
  const l = $('liste'); l.innerHTML = '';
  if (!hist.length) { l.append(el('p', { class: 'muted center' }, 'Aucune observation.')); return; }
  hist.forEach(h => l.append(el('div', { class: 'item ' + h.statut },
    el('div', { class: 'h' }, el('span', {}, frDateHeure(new Date(h.t))),
      el('span', {}, h.statut === 'ok' ? '✓ envoyée' : '⏳ en attente')),
    el('div', { class: 'z' }, h.zone + ' · ' + h.niveau + ' — ' + h.entreprise),
    h.lot ? el('div', { class: 'muted small' }, h.lot) : null,
    h.prio === 'Urgente' ? el('div', { class: 'u' }, 'URGENT') : null,
    el('div', {}, h.obs),
    h.act ? el('div', { class: 'muted' }, '→ ' + h.act) : null,
    h.nPhotos ? el('div', { class: 'muted small' }, h.nPhotos + ' photo(s)') : null)));
}

/* ------------------------------------------------------------------ */
/* Rapport PDF                                                         */
/* ------------------------------------------------------------------ */
function initRapport() {
  const auj = isoJour(new Date());
  $('r-du').value = auj; $('r-au').value = '';
  const ens = $('r-ens'); ens.innerHTML = '';
  ens.append(el('option', { value: '' }, 'Tous'));
  Object.values(CFG.ENSEMBLES).forEach(e => ens.append(el('option', { value: e.court }, e.libelle)));
  const lot = $('r-lot');
  remplirLots(lot, l => (l.code === 'AUT' ? 'Autre' : l.libelle), true);
  initRapportEntreprises();
  majBlocsRapport();
}
function initRapportEntreprises() {
  const ent = $('r-ent'); ent.innerHTML = '';
  ent.append(el('option', { value: '' }, 'Toutes'));
  nomsEntreprises().forEach(x => ent.append(el('option', { value: x }, x)));
}
function majBlocsRapport() {
  const e = Object.values(CFG.ENSEMBLES).find(x => x.court === $('r-ens').value);
  const sb = $('r-bloc'); sb.innerHTML = '';
  sb.append(el('option', { value: '' }, 'Tous'));
  (e ? (e.blocs || []) : []).forEach(b => sb.append(el('option', { value: b }, 'Bloc ' + b)));
  sb.disabled = !(e && e.blocs);
}
$('r-ens').addEventListener('change', majBlocsRapport);
document.querySelectorAll('[data-raccourci]').forEach(b => b.addEventListener('click', () => {
  const d = new Date(), k = b.dataset.raccourci;
  let du = new Date(d), au = new Date(d);
  if (k === 'hier') { du.setDate(d.getDate() - 1); au = new Date(du); }
  if (k === 'semaine') du.setDate(d.getDate() - 6);
  if (k === 'mois') du = new Date(d.getFullYear(), d.getMonth(), 1);
  $('r-du').value = isoJour(du);
  $('r-au').value = k === 'jour' || k === 'hier' ? '' : isoJour(au);
}));

$('btn-pdf').addEventListener('click', async () => {
  let du = $('r-du').value, au = $('r-au').value || du;
  if (!du) return toast('Choisissez une date');
  if (au < du) { const t = du; du = au; au = t; }
  const btn = $('btn-pdf'), prog = $('r-prog'), out = $('r-out');
  btn.disabled = true; out.innerHTML = '';
  try {
    if (!navigator.onLine) throw new Error('Le rapport nécessite une connexion réseau');
    const nAtt = await Q.count();
    if (nAtt) { prog.textContent = 'Envoi des observations en attente…'; await synchroniser(); }
    prog.textContent = 'Lecture des observations…';
    const filtres = { ensemble: $('r-ens').value, bloc: $('r-bloc').disabled ? '' : $('r-bloc').value, entreprise: $('r-ent').value, lot: $('r-lot').value, statut: $('r-statut').value };
    const r = await api('report', Object.assign({ du, au }, filtres));
    const obs = r.observations;
    if (!obs.length) { prog.textContent = ''; return toast('Aucune observation sur cette période avec ces filtres'); }

    const images = {};
    if ($('r-photos').checked) {
      const ids = obs.flatMap(o => o.miniIds.slice(0, 3));
      for (let i = 0; i < ids.length; i += 12) {
        prog.textContent = 'Chargement des photos… ' + Math.min(i + 12, ids.length) + ' / ' + ids.length;
        Object.assign(images, (await api('images', { ids: ids.slice(i, i + 12) })).images);
      }
    }
    prog.textContent = 'Mise en page du PDF…';
    await new Promise(res => setTimeout(res, 30));
    const doc = window.construireRapport(window.jspdf.jsPDF, obs, images, {
      chantier: CFG.NOM_CHANTIER, du, au, genere: new Date(), auteur: S.user.nom,
      filtres: {
        ensemble: filtres.ensemble ? (Object.values(CFG.ENSEMBLES).find(e => e.court === filtres.ensemble) || {}).libelle : '',
        bloc: filtres.bloc, lot: filtres.lot, entreprise: filtres.entreprise, statut: filtres.statut === 'nonleve' ? 'Non levées' : ''
      }
    });
    const nom = 'Remarques_' + du + (au !== du ? '_au_' + au : '') + '.pdf';
    const blob = doc.output('blob');
    const url = URL.createObjectURL(blob);
    prog.textContent = obs.length + ' observation(s) — ' + doc.internal.getNumberOfPages() + ' page(s)';
    out.append(el('a', { class: 'btn primary', href: url, download: nom, target: '_blank' }, 'Ouvrir / télécharger'));
    const fichier = new File([blob], nom, { type: 'application/pdf' });
    if (navigator.canShare && navigator.canShare({ files: [fichier] })) {
      out.append(el('button', {
        class: 'btn', onclick: () => navigator.share({ files: [fichier], title: nom }).catch(() => { })
      }, 'Partager'));
    }
  } catch (e) {
    prog.textContent = '';
    toast('Rapport impossible : ' + e.message, 4500);
  } finally { btn.disabled = false; }
});

/* ------------------------------------------------------------------ */
/* Administration : utilisateurs et entreprises                        */
/* ------------------------------------------------------------------ */
function ouvrirModal(...contenu) {
  const box = $('modal-box'); box.innerHTML = ''; box.append(...contenu);
  $('modal').hidden = false;
}
function fermerModal() { $('modal').hidden = true; $('modal-box').innerHTML = ''; }
$('modal').addEventListener('click', e => { if (e.target.id === 'modal') fermerModal(); });

function libelleLots(txt) {
  const L = lireLots(txt);
  if (L === '*') return 'Tous les lots';
  return [...L].map(c => (CFG.LOTS.find(l => l.code === c) || {}).libelle || c).join(', ') || '—';
}
function libelleZones(txt) {
  const Z = lireZones(txt);
  if (Z === '*') return 'Tout le chantier';
  return Object.keys(CFG.ENSEMBLES).filter(k => Z[k]).map(k => {
    const e = CFG.ENSEMBLES[k];
    return Z[k] === true ? e.libelle : e.libelle + ' blocs ' + compacter([...Z[k]]);
  }).join(' ; ') || '—';
}

function rendreAdmin() {
  const lu = $('adm-users'); lu.innerHTML = '';
  (S.ref.utilisateurs || []).forEach(u => lu.append(el('div', { class: 'ar' + (u.actif ? '' : ' inactif'), onclick: () => formUtilisateur(u) },
    el('div', {}, el('div', { class: 't' }, u.nom || u.email), el('div', { class: 'd' }, u.email + (u.actif ? '' : ' — désactivé'))),
    el('span', { class: 'tag' + (u.role === 'Admin' ? ' admin' : '') }, u.role))));
  if (!(S.ref.utilisateurs || []).length) lu.append(el('p', { class: 'muted small' }, 'Appuyez sur « Recharger les listes ».'));
  const le = $('adm-ents'); le.innerHTML = '';
  (S.ref.entreprises || []).forEach(e => le.append(el('div', { class: 'ar' + (e.actif ? '' : ' inactif'), onclick: () => formEntreprise(e) },
    el('div', {}, el('div', { class: 't' }, e.nom), el('div', { class: 'd' }, libelleLots(e.lots)), el('div', { class: 'd' }, libelleZones(e.zones) + (e.actif ? '' : ' — désactivée'))),
    el('span', { class: 'tag' + (e.type === 'Tâcheron' ? '' : ' admin') }, e.type === 'Tâcheron' ? 'Tâcheron → ' + (e.rattache || '?') : 'Titulaire'))));
}
$('btn-add-user').addEventListener('click', () => formUtilisateur(null));
$('btn-add-ent').addEventListener('click', () => formEntreprise(null));

function formUtilisateur(u) {
  const email = el('input', { type: 'email', value: u ? u.email : '', placeholder: 'email@exemple.com', autocapitalize: 'off' });
  const nom = el('input', { type: 'text', value: u ? u.nom : '', placeholder: 'Prénom Nom' });
  const role = el('select', {}, el('option', { value: 'Inspecteur' }, 'Inspecteur'), el('option', { value: 'Admin' }, 'Administrateur'));
  role.value = u ? u.role : 'Inspecteur';
  const actif = el('input', { type: 'checkbox' }); actif.checked = u ? u.actif : true;
  const ok = el('button', { class: 'btn primary', onclick: async () => {
    ok.disabled = true;
    try {
      const r = await api('admin_user', { user: { email: email.value, nom: nom.value, role: role.value, actif: actif.checked }, original: u ? u.email : '' });
      S.ref.utilisateurs = r.utilisateurs; ecrire('rc_ref', S.ref);
      rendreAdmin(); fermerModal(); toast('Utilisateur enregistré');
    } catch (e) { toast(e.message, 4000); ok.disabled = false; }
  } }, 'Enregistrer');
  ouvrirModal(el('h3', {}, u ? "Modifier l'utilisateur" : 'Nouvel utilisateur'),
    el('label', {}, 'Email', email), el('label', {}, 'Nom affiché', nom), el('label', {}, 'Rôle', role),
    el('label', { class: 'cbx' }, actif, 'Actif (peut se connecter et saisir)'),
    el('p', { class: 'muted small' }, "Un utilisateur désactivé ne peut plus se connecter ; ses observations restent dans le registre."),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: fermerModal }, 'Annuler'), ok));
}

function formEntreprise(e) {
  const nom = el('input', { type: 'text', value: e ? e.nom : '', placeholder: 'Nom de l\'entreprise', autocapitalize: 'characters' });
  const rem = el('input', { type: 'text', value: e ? e.remarque : '', placeholder: 'Ex. sous-traitant plomberie TR2' });
  const type = el('select', {}, el('option', { value: 'Entreprise' }, 'Entreprise titulaire'), el('option', { value: 'Tâcheron' }, 'Tâcheron'));
  type.value = e ? e.type : 'Entreprise';
  const ratt = el('select', {}, el('option', { value: '' }, '—'), ...nomsTitulaires().map(n => el('option', { value: n }, n)));
  ratt.value = e ? e.rattache : '';
  const rattWrap = el('label', {}, 'Travaille pour (entreprise titulaire)', ratt);
  const majType = () => { rattWrap.hidden = type.value !== 'Tâcheron'; };
  type.addEventListener('change', majType); majType();
  const actif = el('input', { type: 'checkbox' }); actif.checked = e ? e.actif : true;

  // Lots
  const L0 = lireLots(e ? e.lots : '*');
  const tousLots = el('input', { type: 'checkbox' }); tousLots.checked = L0 === '*';
  const cLots = {};
  const boiteLots = el('div', {});
  const groupes = {};
  CFG.LOTS.forEach(l => {
    if (!groupes[l.groupe]) { groupes[l.groupe] = el('div', {}, el('div', { class: 'grp' }, l.groupe)); boiteLots.append(groupes[l.groupe]); }
    const c = el('input', { type: 'checkbox' }); c.checked = L0 !== '*' && L0.has(l.code); cLots[l.code] = c;
    groupes[l.groupe].append(el('label', { class: 'cbx' }, c, l.libelle));
  });
  const majLots = () => { boiteLots.hidden = tousLots.checked; };
  tousLots.addEventListener('change', majLots); majLots();

  // Zones
  const Z0 = lireZones(e ? e.zones : '*');
  const toutChantier = el('input', { type: 'checkbox' }); toutChantier.checked = Z0 === '*';
  const boiteZones = el('div', {});
  const etat = {};   // k -> {cb, blocs: {b: bouton}}
  Object.entries(CFG.ENSEMBLES).forEach(([k, ens]) => {
    const cb = el('input', { type: 'checkbox' });
    const v = Z0 === '*' ? null : Z0[k];
    cb.checked = v === true || (v instanceof Set && v.size > 0);
    etat[k] = { cb, blocs: {} };
    const ligne = el('div', {}, el('label', { class: 'cbx' }, cb, el('b', {}, ens.libelle)));
    if (ens.blocs) {
      const chips = el('div', { class: 'chips', style: 'margin:2px 0 8px 30px' });
      ens.blocs.forEach(b => {
        const on = v === true || (v instanceof Set && v.has(b));
        const bt = el('button', { class: 'chip' + (on ? ' on' : ''), type: 'button',
          onclick: () => { bt.classList.toggle('on'); cb.checked = Object.values(etat[k].blocs).some(x => x.classList.contains('on')); } }, b);
        etat[k].blocs[b] = bt; chips.append(bt);
      });
      cb.addEventListener('change', () => Object.values(etat[k].blocs).forEach(x => x.classList.toggle('on', cb.checked)));
      ligne.append(chips);
    }
    boiteZones.append(ligne);
  });
  const majZones = () => { boiteZones.hidden = toutChantier.checked; };
  toutChantier.addEventListener('change', majZones); majZones();

  const lotsTexte = () => tousLots.checked ? '*' : CFG.LOTS.filter(l => cLots[l.code].checked).map(l => l.code).join('; ');
  const zonesTexte = () => {
    if (toutChantier.checked) return '*';
    const parts = [];
    Object.entries(CFG.ENSEMBLES).forEach(([k, ens]) => {
      if (!etat[k].cb.checked) return;
      if (!ens.blocs) { parts.push(k); return; }
      const sel = ens.blocs.filter(b => etat[k].blocs[b].classList.contains('on'));
      if (sel.length === ens.blocs.length) parts.push(k);
      else if (sel.length) parts.push(k + ':' + compacter(sel));
    });
    return parts.join('; ');
  };

  const ok = el('button', { class: 'btn primary', onclick: async () => {
    const lots = lotsTexte(), zones = zonesTexte();
    if (!nom.value.trim()) return toast("Indiquez le nom de l'entreprise");
    if (!lots) return toast('Cochez au moins un lot');
    if (!zones) return toast('Cochez au moins une zone');
    if (type.value === 'Tâcheron' && !ratt.value) return toast("Indiquez l'entreprise titulaire du tâcheron");
    ok.disabled = true;
    try {
      const r = await api('admin_ent', { ent: { row: e ? e.row : null, nomOriginal: e ? e.nom : '', nom: nom.value, lots, zones, actif: actif.checked, remarque: rem.value, type: type.value, rattache: ratt.value } });
      S.ref.entreprises = r.entreprises; ecrire('rc_ref', S.ref);
      rendreAdmin(); majListesEntreprises(); rendreZone(); fermerModal(); toast('Entreprise enregistrée');
    } catch (err) { toast(err.message, 4000); ok.disabled = false; }
  } }, 'Enregistrer');
  const sup = e ? el('button', { class: 'btn danger', onclick: async () => {
    if (!confirm('Supprimer la ligne « ' + e.nom + ' — ' + libelleLots(e.lots) + ' » ? Les observations déjà saisies ne sont pas modifiées.')) return;
    try {
      const r = await api('admin_ent_del', { row: e.row, nom: e.nom });
      S.ref.entreprises = r.entreprises; ecrire('rc_ref', S.ref);
      rendreAdmin(); majListesEntreprises(); rendreZone(); fermerModal(); toast('Ligne supprimée');
    } catch (err) { toast(err.message, 4000); }
  } }, 'Supprimer') : null;

  ouvrirModal(el('h3', {}, e ? "Modifier l'entreprise" : 'Nouvelle entreprise'),
    el('label', {}, 'Nom', nom),
    el('label', {}, 'Type', type), rattWrap,
    el('div', { class: 'grp' }, 'Lots (corps d\'état)'),
    el('label', { class: 'cbx' }, tousLots, 'Tous les lots'), boiteLots,
    el('div', { class: 'grp' }, 'Zones'),
    el('label', { class: 'cbx' }, toutChantier, 'Tout le chantier'), boiteZones,
    el('label', {}, 'Remarque', rem),
    el('label', { class: 'cbx' }, actif, 'Active'),
    el('p', { class: 'muted small' }, 'Pour une même entreprise intervenant différemment selon les zones, créez plusieurs lignes.'),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: fermerModal }, 'Annuler'), sup, ok));
}

/* ------------------------------------------------------------------ */
/* Démarrage                                                           */
/* ------------------------------------------------------------------ */
(function demarrer() {
  if (S.user && !S.user.email) { S.user = null; ecrire('rc_user', null); }   // ancienne version sans email
  rendreReglages(); majListesEntreprises();
  // Demande au navigateur de ne pas effacer les données locales (observations en attente)
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().then(ok => { $('s-stockage').textContent = ok ? ' Stockage local protégé.' : ''; }).catch(() => { });
  }
  rendreZone(); initRapport(); majReseau();
  if (!S.user) afficher('v-reglages');
  else if (S.session) { rendreSaisie(); afficher('v-saisie'); }
  else afficher('v-zone');
  if (S.user) { ping(false); chargerReferentiel(); synchroniser(); }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
})();
