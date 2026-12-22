/* Remarques de coordination — application mobile */
'use strict';

// Version de CE fichier : doit être identique à version.js. Un écart signifie que le téléphone
// mélange d'anciens et de nouveaux fichiers (cache) : on vide le cache et on recharge une fois.
const VERSION_CODE = 'v82';
(function verifierCoherence() {
  const vFichier = (String(window.APP_VERSION || '').match(/v\d+/) || [''])[0];
  if (vFichier === VERSION_CODE) { try { sessionStorage.removeItem('rc_rechargement'); } catch (e) { } return; }
  let deja = false; try { deja = sessionStorage.getItem('rc_rechargement') === VERSION_CODE + '/' + vFichier; } catch (e) { }
  if (deja) return;                                   // déjà tenté une fois : on n'insiste pas (évite une boucle)
  try { sessionStorage.setItem('rc_rechargement', VERSION_CODE + '/' + vFichier); } catch (e) { }
  const fin = () => location.reload();
  try {
    Promise.resolve('caches' in window ? caches.keys().then(ks => Promise.all(ks.map(k => caches.delete(k)))) : null)
      .then(() => Promise.all(['index.html', 'app.js', 'version.js', 'report.js', 'style.css', 'config.js'].map(f => fetch(f, { cache: 'reload' }).catch(() => { }))))
      .then(fin, fin);
  } catch (e) { fin(); }
})();

// Toute erreur technique est affichée (au lieu d'un bouton qui « ne fait rien »)
function afficherErreur(msg) {
  const t = document.getElementById('toast'); if (!t) return;
  t.textContent = '⚠ Erreur technique : ' + msg + ' — faites une capture d\'écran pour le support.';
  t.classList.add('on'); clearTimeout(window.__toastErr); window.__toastErr = setTimeout(() => t.classList.remove('on'), 9000);
}
window.addEventListener('error', e => {
  if (e.target && e.target !== window) return;       // erreurs de chargement d'images : gérées ailleurs
  afficherErreur((e.message || 'inconnue') + (e.lineno ? ' (ligne ' + e.lineno + ')' : ''));
});
window.addEventListener('unhandledrejection', e => {
  const r = e.reason; afficherErreur((r && r.message) ? r.message : String(r));
});

const CFG = window.APP_CONFIG;
const $ = id => document.getElementById(id);
const IS_ANDROID = /Android/i.test(navigator.userAgent);

/* ------------------------------------------------------------------ */
/* État                                                                */
/* ------------------------------------------------------------------ */
const S = {
  user: lire('rc_user', null),          // {email, nom, role, code}
  ref: lire('rc_ref', { ouvrages: [], intervenants: [], utilisateurs: [] }),   // listes partagées (copie locale)
  session: lire('rc_session', null),    // {id, ouvrage, niveau, selection:[nom|type], extras, debut}
  draft: nouveauBrouillon(),
  transcriptionServeur: lire('rc_transcr', false),   // transcription des enregistrements par le serveur (Gemini)
  filtreListe: 'session'
};
function nouveauBrouillon() { return { photos: [], obsAudio: [], actAudio: [], priorite: 'Normale' }; }
function lire(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
function ecrire(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } if (k === 'rc_session') { try { majBoutonSaisie(); } catch (e) { } } }

/* ------------------------------------------------------------------ */
/* File d'attente hors ligne (IndexedDB)                              */
/* ------------------------------------------------------------------ */
// Base locale : « attente » = observations non envoyées ; « photos » = cache des miniatures (id Drive -> image)
let dbPromesse;
const baseLocale = () => dbPromesse || (dbPromesse = new Promise((res, rej) => {
  const r = indexedDB.open('remarques', 3);
  r.onupgradeneeded = () => {
    const d = r.result;
    if (!d.objectStoreNames.contains('visites')) d.createObjectStore('visites', { keyPath: 'id' });
    if (!d.objectStoreNames.contains('attente')) d.createObjectStore('attente', { keyPath: 'id' });
    if (!d.objectStoreNames.contains('photos')) d.createObjectStore('photos', { keyPath: 'id' });
  };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
}));
const fileLocale = nom => {
  const tx = async (mode, fn) => {
    const d = await baseLocale();
    return new Promise((res, rej) => {
      const t = d.transaction(nom, mode);
      const st = t.objectStore(nom);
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
};
const Q = fileLocale('attente');        // observations en attente d'envoi
const QV = fileLocale('visites');       // morceaux de visites vocales en attente d'envoi

// Cache des photos : une miniature ne change jamais une fois enregistrée, on la garde sur l'appareil
const CachePhotos = (() => {
  const MAX = 1500;                          // ≈ 100 à 150 Mo au plus ; les plus anciennes sont retirées au-delà
  const tx = async (mode, fn) => {
    const d = await baseLocale();
    return new Promise((res, rej) => {
      const t = d.transaction('photos', mode), req = fn(t.objectStore('photos'));
      t.oncomplete = () => res(req && req.result); t.onerror = () => rej(t.error);
    });
  };
  return {
    lire: async ids => {
      const out = {};
      try {
        const d = await baseLocale();
        await new Promise(res => {
          const st = d.transaction('photos', 'readonly').objectStore('photos');
          let n = ids.length; if (!n) return res();
          ids.forEach(id => { const q = st.get(id); q.onsuccess = () => { if (q.result) out[id] = q.result.data; if (!--n) res(); }; q.onerror = () => { if (!--n) res(); }; });
        });
      } catch (e) { }
      return out;
    },
    ecrire: async images => {
      try {
        const t = Date.now();
        await tx('readwrite', st => { Object.entries(images).forEach(([id, data]) => st.put({ id, data, t })); return null; });
        const n = await tx('readonly', st => st.count());
        if (n > MAX) {                       // purge des plus anciennes
          const toutes = await tx('readonly', st => st.getAll());
          toutes.sort((a, b) => a.t - b.t).slice(0, n - MAX).forEach(x => tx('readwrite', st => st.delete(x.id)));
        }
      } catch (e) { }
    },
    suppr: id => tx('readwrite', st => st.delete(id)).catch(() => { }),
    compter: () => tx('readonly', st => st.count()).catch(() => 0),
    vider: () => tx('readwrite', st => st.clear())
  };
})();
// Vérifie qu'une image (data URL) est lisible par le navigateur
const imageValide = data => new Promise(res => {
  if (!data || String(data).indexOf('data:image') !== 0 || String(data).length < 200) return res(false);
  const im = new Image(); im.onload = () => res(im.naturalWidth > 0); im.onerror = () => res(false); im.src = data;
});
// Dernier recours : lecture directe de la miniature sur Google Drive (fichiers partagés par lien)
const imageDepuisDrive = id => new Promise(res => {
  const im = new Image(); im.crossOrigin = 'anonymous';
  const fin = setTimeout(() => res(null), 15000);
  im.onload = () => {
    clearTimeout(fin);
    try { const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
      c.getContext('2d').drawImage(im, 0, 0); res(c.toDataURL('image/jpeg', 0.8)); } catch (e) { res(null); }
  };
  im.onerror = () => { clearTimeout(fin); res(null); };
  im.src = vignette(id, 800) + '&r=' + Date.now();
});
// Obtient les images d'un rapport : cache de l'appareil -> serveur (2 essais) -> Google Drive en direct
async function obtenirImages(ids, info) {
  const images = {};
  const cache = await CachePhotos.lire(ids);
  await Promise.all(Object.entries(cache).map(async ([id, data]) => {
    if (await imageValide(data)) images[id] = data; else CachePhotos.suppr(id);    // copie abîmée : on la retélécharge
  }));
  const enCache = Object.keys(images).length;
  const nouvelles = {};
  const demander = async lot => { try { return (await api('images', { ids: lot })).images || {}; } catch (e) { return {}; } };
  for (let essai = 1; essai <= 2; essai++) {
    const manquantes = ids.filter(id => !images[id]);
    if (!manquantes.length) break;
    const taille = essai === 1 ? 12 : 1;               // 2e essai : une par une
    for (let i = 0; i < manquantes.length; i += taille) {
      info('Téléchargement des photos… ' + Math.min(i + taille, manquantes.length) + ' / ' + manquantes.length +
        (enCache ? ' (' + enCache + ' déjà en cache)' : '') + (essai > 1 ? ' — nouvel essai' : ''));
      const recues = await demander(manquantes.slice(i, i + taille));
      for (const [id, data] of Object.entries(recues)) if (await imageValide(data)) { images[id] = data; nouvelles[id] = data; }
    }
  }
  for (const id of ids.filter(id => !images[id])) {   // dernier recours : Google Drive directement
    info('Récupération directe sur Google Drive…');
    const data = await imageDepuisDrive(id);
    if (data && await imageValide(data)) { images[id] = data; nouvelles[id] = data; }
  }
  if (Object.keys(nouvelles).length) CachePhotos.ecrire(nouvelles);
  return { images, introuvables: ids.filter(id => !images[id]).length };
}

const blobVersDataURL = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(b); });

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

// ---- Vidéos : image d'aperçu (avec ▶) et prise de vue dans l'application à débit réduit
const VID_MAX = 25 * 1024 * 1024, VID_DUREE = 60;
const estVideo = f => /^video\//.test(f.type || '') || /\.(mp4|mov|webm|3gp|m4v)$/i.test(f.name || '');
function apercuVideo(blob, max) {
  return new Promise(res => {
    const u = URL.createObjectURL(blob), v = document.createElement('video');
    let fini = false;
    const dessiner = ok => {
      if (fini) return; fini = true;
      let w = ok ? v.videoWidth : 640, h = ok ? v.videoHeight : 360;
      const k = Math.min(1, max / Math.max(w, h)); w = Math.round(w * k); h = Math.round(h * k);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d');
      if (ok) { try { x.drawImage(v, 0, 0, w, h); } catch (e) { x.fillStyle = '#1f2a44'; x.fillRect(0, 0, w, h); } }
      else { x.fillStyle = '#1f2a44'; x.fillRect(0, 0, w, h); }
      const r = Math.min(w, h) * 0.16;                               // ▶ au centre : reconnaissable partout (fiche, PDF)
      x.fillStyle = 'rgba(0,0,0,.55)'; x.beginPath(); x.arc(w / 2, h / 2, r, 0, 7); x.fill();
      x.fillStyle = '#fff'; x.beginPath(); x.moveTo(w / 2 - r * .35, h / 2 - r * .5); x.lineTo(w / 2 + r * .55, h / 2); x.lineTo(w / 2 - r * .35, h / 2 + r * .5); x.fill();
      URL.revokeObjectURL(u);
      c.toBlob(b => res(b), 'image/jpeg', 0.7);
    };
    v.muted = true; v.playsInline = true; v.preload = 'auto';
    v.onloadeddata = () => { try { v.currentTime = isFinite(v.duration) ? Math.min(0.5, v.duration / 2) : 0.1; } catch (e) { dessiner(true); } };
    v.onseeked = () => dessiner(true);
    v.onerror = () => dessiner(false);
    setTimeout(() => dessiner(v.readyState >= 2), 6000);
    v.src = u;
  });
}
// Élément à mettre en file d'envoi (photo compressée, ou vidéo + son aperçu)
async function mediaVisite(f, morceau, visite) {
  if (estVideo(f)) {
    if (f.size > VID_MAX) throw new Error('vidéo trop lourde (' + Math.round(f.size / 1048576) + ' Mo, maximum 25 Mo) : filmez plus court');
    const mini = await apercuVideo(f, 800);
    return { id: 'vid' + uid(), type: 'photo', video: true, mime: (f.type || 'video/mp4').split(';')[0], morceau, visite, quand: new Date().toISOString(),
      full: await blobVersB64(f), mini: await blobVersB64(mini), miniBlob: mini };
  }
  const full = await compresser(f, 1600, 0.72), mini = await compresser(f, 800, 0.6);
  return { id: uid(), type: 'photo', morceau, visite, quand: new Date().toISOString(), full: await blobVersB64(full), mini: await blobVersB64(mini), miniBlob: mini };
}
// Caméra vidéo dans l'application (1 Mbit/s : ~7 Mo par minute) ; null si annulé, 'natif' si indisponible
function filmer(avecSon) {
  return new Promise(async res => {
    if (!navigator.mediaDevices || !window.MediaRecorder) return res('natif');
    let flux;
    try { flux = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: !!avecSon }); }
    catch (e) { try { flux = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }); } catch (e2) { return res('natif'); } }
    const mime = ['video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)) || '';
    const apercu = el('video', { autoplay: '', muted: '', playsinline: '' }); apercu.muted = true; apercu.srcObject = flux;
    const chrono = el('div', { class: 'cam-chrono' }, 'Prêt');
    const bRec = el('button', { type: 'button', class: 'btn danger big' }, '● Filmer');
    const bAnn = el('button', { type: 'button', class: 'btn big' }, 'Annuler');
    const fond = el('div', { class: 'cam' }, apercu, chrono, el('div', { class: 'cam-acts' }, bAnn, bRec));
    document.body.append(fond);
    let rec = null, morceaux = [], t0 = 0, minuterie = null;
    const fin = val => { clearInterval(minuterie); flux.getTracks().forEach(t => t.stop()); fond.remove(); res(val); };
    bAnn.onclick = () => { if (rec && rec.state !== 'inactive') { rec.onstop = null; rec.stop(); } fin(null); };
    bRec.onclick = () => {
      if (rec) { if (rec.state !== 'inactive') rec.stop(); return; }
      try { rec = new MediaRecorder(flux, Object.assign({ videoBitsPerSecond: 1000000, audioBitsPerSecond: 48000 }, mime ? { mimeType: mime } : {})); }
      catch (e) { return fin('natif'); }
      rec.ondataavailable = e => { if (e.data && e.data.size) morceaux.push(e.data); };
      rec.onstop = () => { const type = (rec.mimeType || mime || 'video/webm').split(';')[0]; const b = new Blob(morceaux, { type });
        fin(new File([b], 'video.' + (/mp4/.test(type) ? 'mp4' : 'webm'), { type })); };
      rec.start(1000); t0 = Date.now(); bRec.textContent = '■ Arrêter'; chrono.classList.add('rec');
      minuterie = setInterval(() => {
        const s = Math.round((Date.now() - t0) / 1000);
        chrono.textContent = '● ' + mmss(s) + ' / ' + mmss(VID_DUREE);
        if (s >= VID_DUREE && rec.state !== 'inactive') rec.stop();
      }, 250);
    };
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
  // Intervenants de chaque observation reçue : ordre alphabétique (liste, fiche, rapport, WhatsApp)
  if (Array.isArray(j.observations)) j.observations.forEach(o => {
    if (Array.isArray(o.intervenants)) o.intervenants.sort((x, y) => triInterv(parseInterv(x), parseInterv(y)));
    if (Array.isArray(o.noms)) o.noms.sort((x, y) => String(x).localeCompare(String(y), 'fr', { sensitivity: 'base', numeric: true }));
  });
  if (typeof j.nbObs === 'number') { S.nbObs = j.nbObs; ecrire('rc_nbobs', j.nbObs); if (action !== 'save') majReseau(); }
  return j;
}

/* ------------------------------------------------------------------ */
/* Navigation                                                          */
/* ------------------------------------------------------------------ */
// Bouton « Saisie » de la barre du bas : affiche l'inspection en cours (ouvrage · niveau),
// et disparaît quand aucune inspection n'est ouverte (il ferait la même chose qu'Accueil)
function majBoutonSaisie() {
  const b = document.querySelector('#nav button[data-v="v-saisie"]');
  if (!b) return;
  const s = S.session, o = s && s.ouvrage ? ouvrage(s.ouvrage) : null;
  b.hidden = !(S.user && o);
  if (!o) return;
  const lib = o.libelle + (s.niveau ? ' · ' + s.niveau : '');
  // Abréviations pour tenir dans la barre : Bloc → BLC, Étage → etg
  b.querySelector('span').textContent = lib.replace(/\bBloc\b/gi, 'BLC').replace(/[ÉE]tage/gi, 'etg');
  b.title = 'Reprendre l\'inspection en cours : ' + lib;
}
// Historique des écrans, pour la flèche ← « Retour » en haut à gauche
S.pile = [];
function afficher(v, retour) {
  const cur = (document.querySelector('.view.on') || {}).id;
  if (!retour && cur && cur !== v) { S.pile.push(cur); if (S.pile.length > 30) S.pile.shift(); }
  if (v === 'v-zone' && !S.session) S.pile = [];   // accueil sans inspection : point de départ, rien avant
  majBoutonSaisie();
  document.querySelectorAll('.view').forEach(s => s.classList.toggle('on', s.id === v));
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on',
    b.dataset.v === v || (v === 'v-zone' && b.id === 'btn-home')));
  if (v === 'v-liste') etapeFiltres();
  if (v === 'v-rapport') initRapportListes();
  if (v === 'v-reglages') majInfoCache();
  if (v === 'v-visite') { majVisiteUI(); chargerVisites(); envoyerVisites(); }
  // Mode « visite vocale » : écran épuré (sans la barre du bas ni l'inspection classique)
  document.body.classList.toggle('mode-vocal', v === 'v-visite');
  if (v === 'v-visite') ecrire('rc_mode', 'vocal'); else if (cur === 'v-visite') ecrire('rc_mode', '');
  window.scrollTo(0, 0);
  majRetour();
}
function majRetour() {
  const b = $('btn-retour'); if (!b) return;
  const listeRes = $('v-liste').classList.contains('on') && !$('l-resultats').hidden;
  b.hidden = !S.user || (!S.pile.length && !listeRes && $('modal').hidden) || ($('v-visite').classList.contains('on') && $('modal').hidden);
}
// ← Retour : ferme la fenêtre ouverte, sinon revient à l'étape ou à l'écran précédent
$('btn-retour').addEventListener('click', async () => {
  if (!$('modal').hidden) {
    if (S.gardeModal && !(await S.gardeModal())) return;
    fermerModal(); majRetour(); return;
  }
  if ($('v-liste').classList.contains('on') && !$('l-resultats').hidden) { etapeFiltres(); majRetour(); return; }  // liste → ses filtres
  let prev = S.pile.pop();
  while (prev && prev === (document.querySelector('.view.on') || {}).id) prev = S.pile.pop();
  if (!prev) { majRetour(); return; }
  if ($('v-saisie').classList.contains('on') && !(await quitterSaisie())) { S.pile.push(prev); return; }
  if (prev === 'v-saisie' && !S.session) prev = 'v-zone';
  afficher(prev, true);
});
document.querySelectorAll('#nav button[data-v]').forEach(b => b.addEventListener('click', async () => {
  if (!S.user) return afficher('v-reglages');
  let v = b.dataset.v;
  if ($('v-saisie').classList.contains('on') && v !== 'v-saisie' && !(await quitterSaisie())) return;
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
    S.serveurMarques = !!r.marques; ecrire('rc_marques', S.serveurMarques);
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
    S.serveurMarques = !!r.marques; ecrire('rc_marques', S.serveurMarques);
    if (r.utilisateur && (r.utilisateur.nom !== S.user.nom || r.utilisateur.role !== S.user.role)) {
      S.user.nom = r.utilisateur.nom; S.user.role = r.utilisateur.role; ecrire('rc_user', S.user); rendreReglages();
    }
    S.versionServeur = r.version || ''; ecrire('rc_vserveur', S.versionServeur);
    $('s-info').textContent = 'Connexion OK — serveur ' + ((String(r.version || '').match(/v\d+/) || ['ancien'])[0]) +
      (r.transcription ? ' — transcription active' : '');
    if (bavard) toast('Connexion au serveur OK');
  } catch (e) {
    $('s-info').textContent = navigator.onLine ? 'Connexion impossible : ' + e.message : 'Hors ligne : travail en local';
    if (bavard) toast(e.message, 4000);
  }
}

/* ------------------------------------------------------------------ */
/* Listes partagées (ouvrages, intervenants, utilisateurs) — copie locale */
/* ------------------------------------------------------------------ */
async function chargerReferentiel(bavard) {
  if (!S.user || !navigator.onLine) return;
  try {
    const r = await api('config');
    S.ref = { ouvrages: r.ouvrages || [], intervenants: r.intervenants || [], utilisateurs: r.utilisateurs || [] };
    trierRef();
    ecrire('rc_ref', S.ref);
    if (r.utilisateur) { S.user.nom = r.utilisateur.nom; S.user.role = r.utilisateur.role; ecrire('rc_user', S.user); }
    majListes();
  } catch (e) { if (bavard) throw e; }
}
function majListes() {
  rendreZone(); initListeOuvrages();
  if (S.session) rendreSaisie();
  initRapportListes();
  if (S.user && S.user.role === 'Admin') rendreAdmin();
}
const cleInt = i => i.nom + '|' + i.type;
const estMO = i => /ma[iî]tre d.?ouvrage/i.test(i.type);
function ouvrage(code) { return (S.ref.ouvrages || []).find(o => o.code === code) || { code, libelle: code, groupe: '', niveaux: false }; }
function groupesOuvrages() {
  const g = [];
  (S.ref.ouvrages || []).forEach(o => {
    let x = g.find(y => y.nom === o.groupe);
    if (!x) g.push(x = { nom: o.groupe, ouvrages: [] });
    x.ouvrages.push(o);
  });
  return g;
}
// Intervenants affectés à un ouvrage (le maître d'ouvrage en dernier)
// Classement des observations : ouvrage (ordre des colonnes de la cartographie Excel), puis date, puis intervenant
function rangOuvrage(o) {
  const L = S.ref.ouvrages || [];
  const k = L.findIndex(x => x.code === o.codeOuvrage || x.libelle === o.ouvrage);
  if (k < 0) return 99999;
  return typeof L[k].ordre === 'number' ? L[k].ordre : k;
}
const premierNom = o => String(((o.noms && o.noms.length ? o.noms : (o.intervenants || []).map(x => parseInterv(x).nom)).slice().sort((a, b) => a.localeCompare(b, 'fr'))[0]) || '');
const cleDate = o => String(o.date || '').split('/').reverse().join('');
function classerObservations(obs, recentsDabord) {
  const sens = recentsDabord ? -1 : 1;
  return obs.slice().sort((a, b) => (rangOuvrage(a) - rangOuvrage(b)) || sens * cleDate(a).localeCompare(cleDate(b)) ||
    premierNom(a).localeCompare(premierNom(b), 'fr', { sensitivity: 'base' }) || ((a.t || 0) - (b.t || 0)));
}
// Ordre alphabétique partout (nom, puis type d'activité)
const triInterv = (a, b) => String(a.nom || '').localeCompare(String(b.nom || ''), 'fr', { sensitivity: 'base', numeric: true }) ||
  String(a.type || '').localeCompare(String(b.type || ''), 'fr', { sensitivity: 'base' });
function trierRef() { if (S.ref && Array.isArray(S.ref.intervenants)) S.ref.intervenants.sort(triInterv); }
function intervenantsDe(code) {
  return (S.ref.intervenants || []).filter(i => i.ouvrages.indexOf(code) >= 0).sort(triInterv);
}
function intervenantParCle(k) { return (S.ref.intervenants || []).find(i => cleInt(i) === k) || (S.session && (S.session.extras || []).find(i => cleInt(i) === k)); }
function nomsIntervenants() { return Array.from(new Set((S.ref.intervenants || []).map(i => i.nom))).sort(); }

/* ------------------------------------------------------------------ */
/* Choix de l'ouvrage                                                  */
/* ------------------------------------------------------------------ */
function rendreZone() {
  const box = $('z-groupes'); box.innerHTML = '';
  const gr = groupesOuvrages();
  $('z-vide').hidden = gr.length > 0;
  const dernier = lire('rc_dernier', '');   // dernier ouvrage inspecté (bordure orange), effacé par Accueil
  gr.forEach(g => {
    const lmax = Math.max.apply(null, g.ouvrages.map(o => o.libelle.replace(/^Bloc /, '').length));
    const cls = lmax <= 3 ? 'g4' : lmax <= 13 ? 'g3' : 'g2';
    const grille = el('div', { class: 'grid ' + cls });
    g.ouvrages.forEach(o => {
      const n = intervenantsDe(o.code).length;
      grille.append(el('button', {
        class: 'tile' + (dernier === o.code ? ' recent' : ''), onclick: () => demarrerInspection(o.code)
      }, o.libelle.replace(/^Bloc /, ''), el('small', {}, n ? n + ' intervenant' + (n > 1 ? 's' : '') : 'à affecter')));
    });
    box.append(el('div', { class: 'ouvgrp' }, el('div', { class: 'step' }, g.nom), grille));
  });
}
function demarrerInspection(code) {
  const o = ouvrage(code);
  S.dejaEnregistree = false; S.modifiee = false;     // nouvelle inspection : rien d'enregistré encore
  try { majBoutonEnregistrer(); } catch (e) { }
  const ancien = S.session;
  S.session = {
    id: uid(), ouvrage: code, niveau: (o.niveaux && ancien && ancien.niveau) || '',
    selection: [], extras: [], debut: new Date().toISOString()
  };
  ecrire('rc_session', S.session);
  ecrire('rc_dernier', code);
  rendreSaisie(); afficher('v-saisie');
}
$('btn-zone').addEventListener('click', async () => {
  if (Rec.actif) await arreterEnregistrement();
  S.session = null; ecrire('rc_session', null);
  rendreZone(); afficher('v-zone');
});

/* ------------------------------------------------------------------ */
/* Saisie                                                              */
/* ------------------------------------------------------------------ */
function rendreSaisie() {
  const s = S.session; if (!s) return;
  const o = ouvrage(s.ouvrage);
  $('c-zone').textContent = o.libelle + (o.groupe && o.libelle.indexOf('Bloc') === 0 ? ' · ' + o.groupe : '');
  $('c-ent').textContent = S.user ? S.user.nom + ' (' + S.user.email + ')' : '';
  const nv = $('c-niveaux'); nv.innerHTML = ''; nv.hidden = !o.niveaux;
  if (o.niveaux) CFG.NIVEAUX.forEach(n => nv.append(el('button', {
    class: 'chip' + (s.niveau === n ? ' on' : ''),
    onclick: () => { s.niveau = s.niveau === n ? '' : n; ecrire('rc_session', s); rendreSaisie(); }
  }, n)));
  rendreIntervenants();
  rendrePhotos(); rendreAudios('obs'); rendreAudios('act');
  document.querySelectorAll('#prio button').forEach(b => b.classList.toggle('on', b.dataset.v === S.draft.priorite));
  const n = lire('rc_hist', []).filter(h => h.session === s.id).length;
  $('c-count').textContent = n ? n + ' observation(s) sur cet ouvrage dans cette inspection' : '';
}
function rendreIntervenants() {
  const s = S.session, box = $('c-interv'); box.innerHTML = '';
  const liste = intervenantsDe(s.ouvrage).concat((s.extras || []).filter(x => !intervenantsDe(s.ouvrage).some(i => cleInt(i) === cleInt(x)))).sort(triInterv);
  if (!liste.length) box.append(el('div', { class: 'muted small' }, 'Aucun intervenant affecté à cet ouvrage : utilisez « Autres intervenants ».'));
  liste.forEach(i => {
    const k = cleInt(i), on = s.selection.indexOf(k) >= 0;
    box.append(el('button', {
      class: 'ichip' + (on ? ' on' : '') + (estMO(i) ? ' mo' : ''), type: 'button',
      onclick: () => {
        if (on) s.selection = s.selection.filter(x => x !== k); else s.selection.push(k);
        ecrire('rc_session', s); rendreIntervenants();
      }
    }, el('b', {}, i.nom), el('span', {}, i.type)));
  });
  const n = s.selection.length;
  $('c-nsel').hidden = !n; $('c-nsel').textContent = n + ' sélectionné' + (n > 1 ? 's' : '');
}
// Choisir un intervenant non affecté à cet ouvrage
$('btn-autres').addEventListener('click', () => {
  const s = S.session; if (!s) return;
  const deja = new Set(intervenantsDe(s.ouvrage).map(cleInt));
  const autres = (S.ref.intervenants || []).filter(i => !deja.has(cleInt(i))).sort(triInterv);
  const rech = el('input', { type: 'text', class: 'search', placeholder: 'Rechercher un nom ou un type…' });
  const zone = el('div', { class: 'modal-list ilist' });
  const rendre = () => {
    zone.innerHTML = '';
    const q = norm(rech.value);
    autres.filter(i => !q || norm(i.nom + ' ' + i.type).indexOf(q) >= 0).forEach(i => zone.append(el('button', {
      class: 'ichip' + (s.selection.indexOf(cleInt(i)) >= 0 ? ' on' : ''), type: 'button',
      onclick: () => {
        const k = cleInt(i);
        if (!(s.extras || []).some(x => cleInt(x) === k)) (s.extras = s.extras || []).push({ nom: i.nom, type: i.type });
        if (s.selection.indexOf(k) < 0) s.selection.push(k);
        ecrire('rc_session', s); rendreIntervenants(); fermerModal();
      }
    }, el('b', {}, i.nom), el('span', {}, i.type))));
    if (!zone.children.length) zone.append(el('p', { class: 'muted small' }, 'Aucun résultat. Utilisez « + Nouvel intervenant ».'));
  };
  rech.addEventListener('input', rendre); rendre();
  ouvrirModal(el('h3', {}, 'Autres intervenants'), rech, zone,
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: fermerModal }, '← Retour')));
});
// Nouvel intervenant ajouté depuis le chantier
$('btn-new-int').addEventListener('click', () => formIntervenant(null, true));
const norm = x => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();

document.querySelectorAll('#prio button').forEach(b => b.addEventListener('click', () => {
  S.draft.priorite = b.dataset.v;
  document.querySelectorAll('#prio button').forEach(x => x.classList.toggle('on', x === b));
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
    el('img', { src: p.url, alt: 'photo ' + (i + 1), class: 'zoomable',
      onclick: ev => ouvrirPhoto(S.draft.photos.map(x => ({ local: x.url })), i, ev.currentTarget) }),
    el('button', { onclick: () => { URL.revokeObjectURL(p.url); S.draft.photos.splice(i, 1); rendrePhotos(); } }, '×'))));
}

/* ------------------------------------------------------------------ */
/* Dictée + enregistrement vocal                                       */
/* ------------------------------------------------------------------ */
const Rec = { actif: null };
// Le serveur (v13 et plus) transcrit lui-même les messages dictés sans connexion
S.serveurMarques = lire('rc_marques', false);
// Langue de dictée : français, ou darija écrite en caractères arabes (choix mémorisé sur l'appareil)
// Langue détectée automatiquement par la transcription (français, darija en caractères arabes, autres langues)
S.langue = 'auto';
const libMic = () => '🎤 Dicter';
function majLangue() {
  document.querySelectorAll('.seg-langue button').forEach(b => b.classList.toggle('on', b.dataset.langue === S.langue));
  document.querySelectorAll('.btn.mic:not(.rec)').forEach(b => { b.textContent = libMic(); });
}
function choisirLangue(l) {
  S.langue = l; ecrire('rc_langue', S.langue); majLangue();
  toast(S.langue === 'darija' ? 'Dictée en darija : texte écrit en caractères arabes' : 'Dictée en français');
}
document.querySelectorAll('#c-langue button').forEach(b => b.addEventListener('click', () => choisirLangue(b.dataset.langue)));
// Même sélecteur dans la fiche de modification (le choix est commun à toute l'application)
function selecteurLangue() {
  const seg = el('div', { class: 'seg seg-langue' }, ...[['fr', 'Français'], ['darija', 'الدارجة']].map(([k, l]) =>
    el('button', { type: 'button', 'data-langue': k, class: k === S.langue ? 'on' : '', lang: k === 'darija' ? 'ar' : 'fr', onclick: () => choisirLangue(k) }, l)));
  return el('div', { class: 'langue-bar' }, el('span', { class: 'muted small' }, 'Langue de dictée'), seg);
}
majLangue();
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

// opts (facultatif) : { ta: zone de texte, btn: bouton micro, boite: zone d'affichage du niveau, surAudio: fn(clip) }
// sans opts : champs « obs » / « act » de l'écran de saisie
async function demarrerEnregistrement(champ, opts) {
  opts = opts || {};
  if (typeof VV !== 'undefined' && VV.etat === 'rec') return toast('Une visite vocale est en cours : mettez-la en pause pour dicter', 4000);
  if (!navigator.mediaDevices || !window.MediaRecorder) return toast("Ce navigateur ne permet pas l'enregistrement vocal");
  let flux;
  try { flux = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (e) { return toast('Accès au micro refusé. Autorisez le micro dans les réglages du navigateur.', 4000); }

  const mime = mimeAudio();
  const mr = new MediaRecorder(flux, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
  const ta = opts.ta || $(champ);
  // Le texte dicté s'insère à la position du curseur (ou remplace la sélection) ; sans curseur placé : à la fin
  const deb = memoCurseur(ta);
  const r = { champ, surAudio: opts.surAudio, mr, flux, morceaux: [], t0: Date.now(), ta,
    avant: ta.value.slice(0, deb[0]), apres: ta.value.slice(deb[1]), finals: '', sess: '', arret: false, srMort: false, niveauMax: 0,
    langue: S.langue };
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
    (opts.boite || $(champ + '-audios')).prepend(vu);
    r.vu = vu;
    // mesure toutes les 60 ms (indépendante de l'affichage, fiable aussi dans la fenêtre de la fiche)
    r.mesure = setInterval(() => {
      if (r.arret) return clearInterval(r.mesure);
      an.getFloatTimeDomainData(buf);
      let m = 0; for (let i = 0; i < buf.length; i++) m = Math.max(m, Math.abs(buf[i]));
      r.niveauMax = Math.max(r.niveauMax, m);
      r.trames = (r.trames || 0) + 1; if (m > 0.02) r.tramesVoix = (r.tramesVoix || 0) + 1;   // détection de parole
      vu.firstChild.style.width = Math.min(100, Math.round(m * 140)) + '%';
    }, 60);
    // si le téléphone n'active pas la mesure du son, on ne s'en sert pas pour filtrer
    setTimeout(() => { if (!r.ac || r.ac.state !== 'running') r.sansMesure = true; }, 600);
  } catch (e) { r.niveauMax = 1; r.sansMesure = true; }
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
        ta.value = inserer(r.avant, joindre(r.finals, r.sess, inter), r.apres).valeur;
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
  const btn = opts.btn || document.querySelector('.btn.mic[data-field="' + champ + '"]');
  r.btn = btn;
  btn.classList.add('rec');
  r.timer = setInterval(() => {
    const s = Math.round((Date.now() - r.t0) / 1000);
    btn.textContent = '⏹ ' + Math.floor(s / 60) + ':' + pad(s % 60);
  }, 500);
  btn.textContent = '⏹ 0:00';
}

// Position du curseur dans une zone de texte. Elle est mémorisée à chaque clic ou frappe,
// car le bouton « Dicter » prend le focus. Sans curseur placé par l'utilisateur : fin du texte.
function memoCurseur(ta) {
  if (ta.dataset.curseur && document.activeElement !== ta) {
    const [a, b] = ta.dataset.curseur.split(',').map(Number);
    if (a <= ta.value.length && b <= ta.value.length) return [a, b];
  }
  if (document.activeElement === ta) return [ta.selectionStart, ta.selectionEnd];
  return [ta.value.length, ta.value.length];
}
['select', 'keyup', 'click', 'input', 'focus', 'touchend'].forEach(ev => document.addEventListener(ev, e => {
  const t = e.target;
  if (!e.isTrusted) return;                 // seuls les gestes réels de l'utilisateur déplacent le curseur mémorisé
  if (t && t.tagName === 'TEXTAREA') setTimeout(() => { t.dataset.curseur = t.selectionStart + ',' + t.selectionEnd; }, 0);
}, true));
// Insère un texte entre deux morceaux, avec les espaces qu'il faut
function inserer(avant, texte, apres) {
  const t = String(texte || '').trim();
  if (!t) return { valeur: avant + apres, curseur: avant.length };
  const a = avant && !/\s$/.test(avant) ? avant + ' ' : avant;
  const b = apres && !/^[\s.,;:!?)]/.test(apres) ? ' ' + apres : apres;
  return { valeur: a + t + b, curseur: (a + t).length };
}
function placerTexte(ta, r) {
  ta.value = r.valeur;
  ta.dataset.curseur = r.curseur + ',' + r.curseur;     // la dictée suivante continue juste après
  if (document.activeElement === ta) { try { ta.setSelectionRange(r.curseur, r.curseur); } catch (e) { } }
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
  const btn = r.btn;
  btn.classList.remove('rec'); btn.textContent = libMic();

  if (r.sr) {
    await new Promise(res => { r.finFin = res; try { r.sr.stop(); } catch (e) { res(); } setTimeout(res, 1500); });
  }
  r.finals = joindre(r.finals, r.sess);
  await new Promise(res => { r.mr.onstop = res; try { r.mr.stop(); } catch (e) { res(); } setTimeout(res, 2000); });
  r.flux.getTracks().forEach(t => t.stop());
  if (r.vu) r.vu.remove();
  if (r.ac) { try { r.ac.close(); } catch (e) { } }
  if (!r.sansMesure && r.niveauMax > 0 && r.niveauMax < 0.01 && (Date.now() - r.t0) > 1500) {
    toast('Aucun son capté par le micro' + (r.micro ? ' « ' + r.micro + ' »' : '') +
      '. Vérifiez le micro choisi (icône 🎤 de la barre d\'adresse) et le son de l\'ordinateur.', 7000);
  }

  const blob = new Blob(r.morceaux, { type: (r.mr.mimeType || 'audio/webm') });
  const duree = Math.round((Date.now() - r.t0) / 1000);
  placerTexte(r.ta, inserer(r.avant, r.finals, r.apres));
  // Parole : au moins ~0,3 s au-dessus du bruit de fond. Mesure indisponible ou bloquée à zéro : on ne filtre pas
  // (le serveur ignore lui-même un enregistrement sans parole).
  clearInterval(r.mesure);
  const parole = r.sansMesure || r.niveauMax === 0 || (r.tramesVoix || 0) >= 5 || !!r.finals;
  let clip = null;
  if (blob.size > 0 && duree >= 1 && parole) {
    clip = { blob, duree, mime: blob.type, url: URL.createObjectURL(blob), langue: r.langue };
    if (r.surAudio) r.surAudio(clip);
    else { S.draft[r.champ + 'Audio'].push(clip); rendreAudios(r.champ); }
  }
  r.ta.dispatchEvent(new Event('input'));
  // Aucun texte reconnu sur le téléphone : transcription par le serveur si disponible
  // Parole détectée ? (au moins ~0,25 s de son au-dessus du bruit de fond) — sinon on n'envoie rien à transcrire
  if (!r.finals && blob.size > 0 && duree >= 1 && S.transcriptionServeur && !parole) {
    toast('Aucune parole détectée : rien n\'a été ajouté au texte.', 3500);
  } else if (!r.finals && blob.size > 0 && duree >= 1 && S.transcriptionServeur) {
    if (!navigator.onLine) {
      transcriptionDifferee(r, clip);
    } else {
      const ph = r.ta.placeholder, avant = r.ta.value;
      const marque = inserer(r.avant, '⏳ transcription…', r.apres);
      r.ta.value = marque.valeur; r.ta.placeholder = '⏳ Transcription en cours…'; r.ta.disabled = true;
      let echec = null;
      try {
        const j = await api('transcribe', { audio: { data: await blobVersB64(blob), mime: blob.type }, langue: r.langue });
        placerTexte(r.ta, inserer(r.avant, j.texte || '', r.apres));
        if (!j.texte) toast('Aucune parole reconnue dans cet enregistrement');
      } catch (e) { r.ta.value = avant; echec = e; }
      r.ta.disabled = false; r.ta.placeholder = ph;
      r.ta.dispatchEvent(new Event('input'));
      // connexion coupée pendant l'envoi, ou serveur indisponible : transcription plus tard
      if (echec) transcriptionDifferee(r, clip, erreurReseau(echec) ? '' : echec.message);
    }
  } else if (!r.finals && r.srMort && blob.size > 0) {
    toast("Voix enregistrée, mais la dictée n'a pas fonctionné sur cet appareil. Demandez à l'administrateur d'activer la transcription (clé Gemini).", 5000);
  }
}

function rendreAudios(champ) {
  const box = $(champ + '-audios'); box.innerHTML = '';
  S.draft[champ + 'Audio'].forEach((a, i) => box.append(el('div', { class: 'aud' },
    lecteurAudio(a),
    el('button', { class: 'x', onclick: () => { URL.revokeObjectURL(a.url); S.draft[champ + 'Audio'].splice(i, 1); rendreAudios(champ); } }, '×'))));
}

// Lecteur audio de l'application (le lecteur du navigateur affiche 0:00 et se fige avec ces enregistrements)
let lecteurEnCours = null;
function lecteurAudio(clip) {
  const fmt = t => (!isFinite(t) || t < 0) ? '0:00' : Math.floor(t / 60) + ':' + pad(Math.floor(t % 60));
  let audio = null;
  const btn = el('button', { type: 'button', class: 'lect-btn' }, '▶');
  const barre = el('div', { class: 'lect-barre' }, el('i'));
  const temps = el('span', { class: 'lect-temps' }, '0:00 / ' + fmt(clip.duree || 0));
  const duree = () => (audio && isFinite(audio.duration) && audio.duration > 0) ? audio.duration : (clip.duree || 0);
  const maj = () => {
    const d = duree(), t = audio ? audio.currentTime : 0;
    temps.textContent = fmt(t) + ' / ' + fmt(d);
    barre.firstChild.style.width = d ? Math.min(100, t / d * 100) + '%' : '0%';
  };
  const arreter = () => { if (audio) { audio.pause(); } btn.textContent = '▶'; };
  const creer = () => {
    audio = new Audio();
    audio.preload = 'auto';
    audio.src = clip.url;
    audio.addEventListener('timeupdate', maj);
    audio.addEventListener('ended', () => { btn.textContent = '▶'; audio.currentTime = 0; maj(); });
    audio.addEventListener('error', () => {
      btn.textContent = '▶';
      const code = audio.error ? audio.error.code : '?';
      toast('Lecture impossible sur cet appareil (format ' + String(clip.mime || '?').split(';')[0] + ', erreur ' + code + ').', 6000);
    });
  };
  btn.addEventListener('click', async () => {
    if (!audio) creer();
    if (!audio.paused) return arreter();
    if (lecteurEnCours && lecteurEnCours !== arreter) lecteurEnCours();   // un seul son à la fois
    lecteurEnCours = arreter;
    try { await audio.play(); btn.textContent = '⏸'; }
    catch (e) { btn.textContent = '▶'; if (e.name !== 'AbortError') toast('Lecture impossible : ' + e.message, 5000); }
  });
  // toucher la barre pour se déplacer dans l'enregistrement
  barre.addEventListener('click', e => {
    if (!audio) creer();
    const r = barre.getBoundingClientRect(), d = duree();
    if (d) { try { audio.currentTime = Math.max(0, Math.min(d, (e.clientX - r.left) / r.width * d)); maj(); } catch (x) { } }
  });
  return el('div', { class: 'lecteur' }, btn, barre, temps);
}

/* ------------------------------------------------------------------ */
/* Enregistrement d'une observation                                    */
/* ------------------------------------------------------------------ */
// Enregistrement : photos et sons sont convertis en texte (base64) avant d'être stockés sur l'appareil.
// Safari sur iPhone refuse parfois de stocker des fichiers bruts (Blob) dans la base locale.
$('btn-save').addEventListener('click', () => enregistrerSaisie());
// Enregistre l'observation en cours de saisie. Renvoie true si elle est enregistrée.
async function enregistrerSaisie() {
  const btn = $('btn-save');
  if (btn.disabled) return false;
  try {
    if (Rec.actif) await arreterEnregistrement();
    const s = S.session, d = S.draft;
    if (!s) { toast("Choisissez d'abord un ouvrage"); return afficher('v-zone'); }
    const o = ouvrage(s.ouvrage);
    const obs = $('obs').value.trim(), act = $('act').value.trim();
    if (!obs && !d.photos.length && !d.obsAudio.length) return toast('Ajoutez au moins une photo, un texte ou un enregistrement vocal');
    const intervenants = s.selection.map(intervenantParCle).filter(Boolean).map(i => ({ nom: i.nom, type: i.type })).sort(triInterv);
    if (!intervenants.length) { $('c-interv').scrollIntoView({ behavior: 'smooth', block: 'center' }); return toast('Sélectionnez au moins un intervenant concerné'); }
    btn.disabled = true; btn.textContent = 'Enregistrement…'; btn.dataset.occupe = '1';
    const maintenant = new Date();
    const enTexte = async arr => Promise.all(arr.map(async a => Object.assign({ data: await blobVersB64(a.blob), mime: a.mime, duree: a.duree, langue: a.langue || 'fr' },
      a.marque ? { marque: a.marque } : {})));   // marque : message vocal à transcrire au retour de la connexion
    const rec = {
      id: uid(), horodatage: maintenant.toISOString(), session: s.id,
      inspecteur: S.user.nom, email: S.user.email,
      ouvrage: o.code, ouvrageLib: o.libelle, groupe: o.groupe, niveau: s.niveau || '',
      intervenants, localisation: $('loc').value.trim(),
      observation: obs, action: act, priorite: d.priorite,
      photos: await Promise.all(d.photos.map(async p => ({ full: await blobVersB64(p.full), mini: await blobVersB64(p.mini) }))),
      obsAudio: await enTexte(d.obsAudio),
      actAudio: await enTexte(d.actAudio)
    };
    let local = true;
    try { await Q.put(rec); }
    catch (e) {
      // base locale refusée : envoi direct au serveur si le réseau est là
      local = false;
      if (!navigator.onLine) throw new Error("stockage sur l'appareil refusé (" + e.message + ") et pas de réseau");
      await transcrireEnAttente(rec, true);
      const r = await api('save', { obs: versEnvoi(rec) });
      S.envois[rec.id] = r;
      mettreEnCachePhotos(r, rec);
    }

    const hist = lire('rc_hist', []);
    hist.push({
      id: rec.id, t: rec.horodatage, session: s.id, zone: o.libelle + (s.niveau ? ' · ' + s.niveau : ''),
      interv: intervenants.map(i => i.nom).join(', '),
      obs: obs || (d.obsAudio.length ? '(message vocal)' : '(photo)'), act, prio: d.priorite,
      nPhotos: d.photos.length, statut: local ? 'attente' : 'ok'
    });
    ecrire('rc_hist', hist.slice(-300));

    d.photos.forEach(p => URL.revokeObjectURL(p.url));
    d.obsAudio.concat(d.actAudio).forEach(a => URL.revokeObjectURL(a.url));
    S.draft = nouveauBrouillon();
    $('obs').value = ''; $('act').value = ''; $('loc').value = '';
    rendreSaisie();
    window.scrollTo(0, 0);
    toast('Observation enregistrée — ' + frDateHeure(maintenant));
    S.dejaEnregistree = true; S.modifiee = false;
    if (local) synchroniser(); else majReseau();
    proposerWhatsApp(rec, maintenant);          // fenêtre d'envoi aux intervenants concernés (sans bloquer)
    return true;
  } catch (e) {
    toast("L'observation n'a pas pu être enregistrée : " + (e && e.message ? e.message : e) + '. Votre saisie est conservée, réessayez.', 7000);
    return false;
  } finally {
    delete btn.dataset.occupe; btn.disabled = false;
    majBoutonEnregistrer();
  }
}

// Remplace la marque « [🎤 à transcrire …] » par le texte transcrit (ou l'enlève si rien n'a été reconnu)
function remplacerMarque(texte, marque, t) {
  texte = String(texte || '');
  if (t) return texte.replace(marque, t.trim());
  return texte.replace(marque, '').replace(/[ \t]{2,}/g, ' ').replace(/ +([.,;:!?])/g, '$1').trim();
}
async function transcrireAudio(a) {
  const j = await api('transcribe', { audio: { data: a.data || await blobVersB64(a.blob), mime: a.mime }, langue: a.langue || 'fr' });
  return j.texte || '';
}
const erreurReseau = e => !navigator.onLine || e instanceof TypeError;
// Messages vocaux dictés sans connexion : transcrits avant l'envoi de l'observation.
// Renvoie false si l'observation doit attendre (nouvel essai à la prochaine synchronisation).
async function transcrireEnAttente(it, direct) {
  if (S.serveurMarques) return true;          // serveur récent : il transcrit et remplace les marques dans le Sheet
  let change = false;
  for (const [liste, champ] of [['obsAudio', 'observation'], ['actAudio', 'action']]) {
    for (const a of it[liste] || []) {
      if (!a.marque) continue;
      if (String(it[champ] || '').indexOf(a.marque) < 0) { delete a.marque; change = true; continue; }  // marque effacée à la main
      try {
        it[champ] = remplacerMarque(it[champ], a.marque, await transcrireAudio(a));
        delete a.marque; change = true;
      } catch (e) {
        if (erreurReseau(e)) throw e;                     // plus de réseau : nouvel essai plus tard
        it.essaisTranscription = (it.essaisTranscription || 0) + 1; change = true;
        if (direct || it.essaisTranscription >= 3) {     // le serveur refuse : on n'empêche pas l'envoi de l'observation
          it[champ] = remplacerMarque(it[champ], a.marque, "[message vocal non transcrit : écouter l'enregistrement]");
          delete a.marque;
        } else { if (!direct) await Q.put(it); return false; }
      }
    }
  }
  if (change && !direct) await Q.put(it);
  return true;
}
// Retour de la connexion pendant la saisie : les marques du brouillon sont transcrites tout de suite
async function transcrireBrouillon() {
  for (const champ of ['obs', 'act']) {
    for (const a of S.draft[champ + 'Audio']) {
      const ta = $(champ);
      if (!a.marque || ta.value.indexOf(a.marque) < 0) continue;
      try {
        const t = await transcrireAudio(a);
        if (ta.value.indexOf(a.marque) >= 0) { ta.value = remplacerMarque(ta.value, a.marque, t); ta.dispatchEvent(new Event('input')); }
        delete a.marque;
      } catch (e) { return; }
    }
  }
}
// Message vocal impossible à transcrire maintenant : une marque est placée dans le texte, à l'endroit de la dictée
function transcriptionDifferee(r, clip, raison) {
  const marque = '[🎤 à transcrire ' + uid().slice(-4) + ']';
  if (clip) clip.marque = marque;
  placerTexte(r.ta, inserer(r.avant, marque, r.apres));
  r.ta.dispatchEvent(new Event('input'));
  const fiche = String(r.champ).indexOf('fiche-') === 0;
  const titre = raison ? 'Transcription impossible pour le moment' : 'Pas de connexion internet';
  const texte = (raison ? 'Le serveur n\'a pas pu transcrire (' + raison + ').\n\n' : '') + (fiche
    ? "Votre message vocal est bien conservé dans cette fiche, à l'endroit marqué " + marque + ".\n\n" +
      "La modification d'une observation déjà envoyée nécessite internet : appuyez sur « Enregistrer » quand la connexion est revenue. " +
      "La transcription sera faite à ce moment-là. Ne fermez pas la fiche d'ici là."
    : "Votre message vocal est bien enregistré sur l'appareil.\n\n" +
      "Il sera transcrit automatiquement dès le retour de la connexion : le texte remplacera la marque " + marque + ".\n\n" +
      "Vous pouvez continuer et enregistrer l'observation dès maintenant : elle est valablement enregistrée et sera envoyée avec son texte.");
  choix(titre, texte, [{ k: 'ok', l: 'Compris', cls: 'primary' }]);
}

// Prépare une observation de la file d'attente pour l'envoi (accepte l'ancien format Blob et le nouveau format texte)
const enB64 = async x => (typeof x === 'string' ? x : await blobVersB64(x));
async function versEnvoiAsync(it) {
  const audio = async arr => Promise.all((arr || []).map(async a => Object.assign({ data: a.data || await blobVersB64(a.blob), mime: a.mime, duree: a.duree,
    langue: a.langue || 'fr' }, a.marque ? { marque: a.marque } : {})));
  const photos = [];
  for (const p of it.photos || []) photos.push({ full: await enB64(p.full), mini: await enB64(p.mini) });
  const obs = Object.assign({}, it, { photos, audioObs: await audio(it.obsAudio), audioAct: await audio(it.actAudio) });
  delete obs.obsAudio; delete obs.actAudio;
  return obs;
}
function versEnvoi(rec) {             // format texte déjà prêt (enregistrement direct)
  const obs = Object.assign({}, rec, { audioObs: rec.obsAudio, audioAct: rec.actAudio });
  delete obs.obsAudio; delete obs.actAudio;
  return obs;
}
// Miniatures de ses propres photos mises en cache dès l'envoi
async function mettreEnCachePhotos(r, it) {
  if (!r || !r.miniIds || !r.miniIds.length) return;
  const im = {};
  for (let k = 0; k < r.miniIds.length && k < (it.photos || []).length; k++) {
    const m = it.photos[k].mini;
    try { im[r.miniIds[k]] = typeof m === 'string' ? 'data:image/jpeg;base64,' + m : await blobVersDataURL(m); } catch (e) { }
  }
  CachePhotos.ecrire(im);
}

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
      if (!(await transcrireEnAttente(it))) continue;    // transcription refusée : l'observation attend le prochain envoi
      const r = await api('save', { obs: await versEnvoiAsync(it) });
      S.envois[it.id] = r;                 // liens Drive des photos et sons (pour l'envoi WhatsApp juste après la saisie)
      mettreEnCachePhotos(r, it);         // les miniatures de ses propres photos vont directement dans le cache
      await Q.del(it.id);
      const hist = lire('rc_hist', []);
      const h = hist.find(x => x.id === it.id);
      if (h) {
        h.statut = 'ok';
        if (r.observation && h.obs === '(message vocal)') h.obs = r.observation;
        if (String(h.obs).indexOf('[🎤') >= 0 && it.observation) h.obs = it.observation;
        ecrire('rc_hist', hist);
      }
      envoyes++;
      if (typeof r.nbObs !== 'number' && typeof S.nbObs === 'number') { S.nbObs++; ecrire('rc_nbobs', S.nbObs); }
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
  // Compteur « 152 obs » à côté du numéro de version : registre + observations encore sur l'appareil
  const c = $('compteur');
  if (c) c.textContent = typeof S.nbObs === 'number' ? ' · ' + (S.nbObs + n) + ' obs' : (n ? ' · ' + n + ' obs' : '');
  const net = $('net');
  net.classList.toggle('off', !navigator.onLine);
  net.textContent = !navigator.onLine ? 'Hors ligne' + (n ? ' · ' + n + ' en attente' : '')
    : syncEnCours ? 'Envoi…' : (n ? n + ' en attente' : 'En ligne');
  const b = $('badge'); b.hidden = !n; b.textContent = n;
}
window.addEventListener('online', () => { transcrireBrouillon(); synchroniser(); });
window.addEventListener('offline', majReseau);
$('btn-sync').addEventListener('click', () => synchroniser(true));
setInterval(() => synchroniser(), 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { synchroniser(); chargerReferentiel(); } });

/* ------------------------------------------------------------------ */
/* Liste : observations du registre (tous appareils) + en attente      */
/* ------------------------------------------------------------------ */
S.liste = lire('rc_liste', { obs: [], quand: '' });
/* --- Étape 1 de Liste&Edit : filtres (mémorisés sur l'appareil) --- */
const LF_DEFAUT = { raccourci: 'semaine', du: '', au: '', ouvs: [], types: [], ints: [], statut: '', miennes: false };
const LF = Object.assign({}, LF_DEFAUT, lire('rc_lfiltres', {}));
const memoLF = () => ecrire('rc_lfiltres', LF);
// Dates d'un raccourci (recalculées à chaque ouverture : « 7 derniers jours » reste glissant)
function datesRaccourci(k) {
  const d = new Date(); let du = new Date(d);
  if (k === 'tout') return { du: '', au: '' };
  if (k === 'hier') { du.setDate(d.getDate() - 1); return { du: isoJour(du), au: '' }; }
  if (k === 'jour') return { du: isoJour(d), au: '' };
  if (k === 'semaine') du.setDate(d.getDate() - 6);
  if (k === 'mois') du = new Date(d.getFullYear(), d.getMonth(), 1);
  return { du: isoJour(du), au: isoJour(d) };
}
const frJ = v => v ? v.split('-').reverse().join('/') : '';
function textePeriodeListe() {
  if (!LF.du) return 'Toutes les dates';
  return (!LF.au || LF.au === LF.du) ? 'Journée du ' + frJ(LF.du) : 'Du ' + frJ(LF.du) + ' au ' + frJ(LF.au);
}
function majPeriodeListe() {
  $('l-du').value = LF.du; $('l-au').value = LF.au;
  document.querySelectorAll('[data-lraccourci]').forEach(x => x.classList.toggle('primary', x.dataset.lraccourci === LF.raccourci));
  $('l-periode').textContent = textePeriodeListe();
}
document.querySelectorAll('[data-lraccourci]').forEach(b => b.addEventListener('click', () => {
  LF.raccourci = b.dataset.lraccourci; Object.assign(LF, datesRaccourci(LF.raccourci)); memoLF(); majPeriodeListe();
}));
['l-du', 'l-au'].forEach(id => $(id).addEventListener('input', () => {
  LF.raccourci = ''; LF.du = $('l-du').value; LF.au = $('l-au').value; memoLF(); majPeriodeListe();
}));
$('l-statut').addEventListener('change', () => { LF.statut = $('l-statut').value; memoLF(); });
$('l-miennes').addEventListener('change', () => { LF.miennes = $('l-miennes').checked; memoLF(); });

// Liste déroulante à choix multiples (cases à cocher). Aucune case cochée = tout.
// groupes : [{ nom, items: [{ v, l, d }] }] ; sel : tableau des valeurs cochées (modifié sur place)
function multiChoix(box, tous, groupes, sel, quandChange) {
  box.innerHTML = '';
  const items = groupes.flatMap(g => g.items);
  const btn = el('button', { type: 'button', class: 'multi-btn' });
  const pan = el('div', { class: 'multi-pan', hidden: true });
  const liste = el('div', { class: 'multi-liste' });
  const q = items.length > 8 ? el('input', { type: 'text', placeholder: 'Filtrer…', autocomplete: 'off' }) : null;
  const resume = () => {
    const ls = items.filter(i => sel.indexOf(i.v) >= 0).map(i => i.l);
    btn.textContent = !ls.length ? tous : ls.length <= 2 ? ls.join(', ') : ls.length + ' sélectionnés : ' + ls.join(', ');
    btn.classList.toggle('actif', ls.length > 0);
  };
  const basculer = (vals, oui) => {
    vals.forEach(v => { const k = sel.indexOf(v); if (oui && k < 0) sel.push(v); if (!oui && k >= 0) sel.splice(k, 1); });
    resume(); rendre(); quandChange && quandChange();
  };
  function rendre() {
    liste.innerHTML = '';
    const f = q ? norm(q.value) : '';
    groupes.forEach(g => {
      const vis = g.items.filter(i => !f || norm(i.l + ' ' + (i.d || '') + ' ' + (g.nom || '')).indexOf(f) >= 0);
      if (!vis.length) return;
      if (g.nom) {
        const n = vis.filter(i => sel.indexOf(i.v) >= 0).length;
        const cb = el('input', { type: 'checkbox' }); cb.checked = n === vis.length; cb.indeterminate = n > 0 && n < vis.length;
        cb.addEventListener('change', () => basculer(vis.map(i => i.v), cb.checked));
        liste.append(el('label', { class: 'multi-op multi-g' }, cb, g.nom));
      }
      vis.forEach(i => {
        const cb = el('input', { type: 'checkbox' }); cb.checked = sel.indexOf(i.v) >= 0;
        cb.addEventListener('change', () => basculer([i.v], cb.checked));
        liste.append(el('label', { class: 'multi-op' + (g.nom ? ' ind' : '') }, cb, el('span', {}, i.l, i.d ? el('small', {}, ' — ' + i.d) : null)));
      });
    });
    if (!liste.children.length) liste.append(el('p', { class: 'muted small' }, 'Aucun choix'));
  }
  if (q) q.addEventListener('input', rendre);
  btn.addEventListener('click', () => {
    const ouvrir = pan.hidden;
    document.querySelectorAll('.multi-pan').forEach(p => { p.hidden = true; });
    pan.hidden = !ouvrir;
    if (ouvrir) { if (q) q.value = ''; rendre(); }
  });
  pan.append(q, liste, el('div', { class: 'multi-acts' },
    el('button', { type: 'button', class: 'btn small', onclick: () => basculer(sel.slice(), false) }, 'Tout effacer'),
    el('button', { type: 'button', class: 'btn small primary', onclick: () => { pan.hidden = true; } }, 'OK')));
  box.append(btn, pan); resume();
}
const typesActivite = () => Array.from(new Set((S.ref.intervenants || []).map(i => String(i.type || '').trim()).filter(Boolean)))
  .sort((a, b) => a.localeCompare(b, 'fr'));
function rendreMultiIntervenants(box, F, memo) {
  box = box || $('l-ints'); F = F || LF; memo = memo || memoLF;
  // Les intervenants proposés se limitent aux types d'activité cochés
  const ints = (S.ref.intervenants || []).filter(i => !F.types.length || F.types.indexOf(String(i.type || '').trim()) >= 0);
  const noms = Array.from(new Set(ints.map(i => i.nom))).sort((a, b) => a.localeCompare(b, 'fr'));
  const typesDe = n => Array.from(new Set(ints.filter(i => i.nom === n).map(i => i.type).filter(Boolean))).join(', ');
  for (let k = F.ints.length - 1; k >= 0; k--) if (noms.indexOf(F.ints[k]) < 0) F.ints.splice(k, 1);
  multiChoix(box, 'Tous les intervenants', [{ nom: '', items: noms.map(n => ({ v: n, l: n, d: typesDe(n) })) }], F.ints, memo);
}
function initFiltresListe() {
  if (LF.raccourci) Object.assign(LF, datesRaccourci(LF.raccourci));
  majPeriodeListe();
  const codes = (S.ref.ouvrages || []).map(o => o.code);
  for (let k = LF.ouvs.length - 1; k >= 0; k--) if (codes.indexOf(LF.ouvs[k]) < 0) LF.ouvs.splice(k, 1);
  multiFiltres(LF, memoLF, 'l-ouvs', 'l-types', 'l-ints');
  $('l-statut').value = LF.statut; $('l-miennes').checked = !!LF.miennes;
}
// Les trois listes à choix multiples (ouvrages, types d'activité, intervenants), communes à Liste&Edit et au Rapport
function multiFiltres(F, memo, idOuv, idTypes, idInts) {
  const codes = (S.ref.ouvrages || []).map(o => o.code);
  for (let k = F.ouvs.length - 1; k >= 0; k--) if (codes.indexOf(F.ouvs[k]) < 0) F.ouvs.splice(k, 1);
  multiChoix($(idOuv), 'Tous les ouvrages',
    groupesOuvrages().map(g => ({ nom: g.ouvrages.length > 1 ? g.nom : '', items: g.ouvrages.map(o => ({ v: o.code, l: o.libelle })) })), F.ouvs, memo);
  multiChoix($(idTypes), 'Tous les types d\'activité', [{ nom: '', items: typesActivite().map(t => ({ v: t, l: t })) }], F.types,
    () => { memo(); rendreMultiIntervenants($(idInts), F, memo); });
  rendreMultiIntervenants($(idInts), F, memo);
}
function chargerPoliceArabe() {
  if (window.POLICE_ARABE) return Promise.resolve(window.POLICE_ARABE);
  return new Promise((ok, ko) => {
    const sc = document.createElement('script');
    sc.src = 'lib/naskh.js?v=' + VERSION_CODE;
    sc.onload = () => window.POLICE_ARABE ? ok(window.POLICE_ARABE) : ko(new Error('police absente'));
    sc.onerror = () => ko(new Error('chargement impossible'));
    document.head.append(sc);
  });
}
// Libellés courts : un ensemble entièrement coché est nommé par l'ensemble (ex. « Résidences TR1 »)
function libellesOuvrages(codes) {
  const r = [];
  groupesOuvrages().forEach(g => {
    const pris = g.ouvrages.filter(o => codes.indexOf(o.code) >= 0);
    if (g.ouvrages.length > 1 && pris.length === g.ouvrages.length) r.push(g.nom);
    else pris.forEach(o => r.push(o.libelle));
  });
  return r;
}
// Filtre commun ouvrages / intervenants / types appliqué à une observation
function passeMulti(o, F) {
  if (F.ouvs.length && F.ouvs.indexOf(o.codeOuvrage) < 0) return false;
  if (F.ints.length && !(o.noms || []).some(n => F.ints.indexOf(n) >= 0)) return false;
  if (F.types.length && !(o.intervenants || []).some(s => F.types.indexOf(parseInterv(s).type.trim()) >= 0)) return false;
  return true;
}
function initListeOuvrages() { if (!$('l-filtres').hidden) initFiltresListe(); }
function etapeFiltres() {
  $('l-resultats').hidden = true; $('l-filtres').hidden = false;
  initFiltresListe(); window.scrollTo(0, 0);
}
function resumeFiltres() {
  const libO = c => (ouvrage(c) || {}).libelle || c;
  const p = [textePeriodeListe()];
  if (LF.ouvs.length) p.push('Ouvrages : ' + libellesOuvrages(LF.ouvs).join(', '));
  if (LF.types.length) p.push('Types : ' + LF.types.join(', '));
  if (LF.ints.length) p.push('Intervenants : ' + LF.ints.join(', '));
  if (LF.statut === 'nonleve') p.push('Non levées');
  if (LF.miennes) p.push('Mes observations');
  return p.join(' · ');
}
$('btn-lafficher').addEventListener('click', () => {
  if (LF.du && LF.au && LF.au < LF.du) { const t = LF.du; LF.du = LF.au; LF.au = t; memoLF(); }
  $('l-filtres').hidden = true; $('l-resultats').hidden = false; $('l-q').value = ''; majRetour();
  $('l-resume').textContent = resumeFiltres();
  window.scrollTo(0, 0); rendreListe(true);
});
$('btn-lfiltres').addEventListener('click', etapeFiltres);
$('btn-lraz').addEventListener('click', () => {
  Object.keys(LF_DEFAUT).forEach(k => { LF[k] = Array.isArray(LF_DEFAUT[k]) ? [] : LF_DEFAUT[k]; });
  Object.assign(LF, datesRaccourci(LF.raccourci)); memoLF(); initFiltresListe(); toast('Filtres effacés');
});
$('l-q').addEventListener('input', () => afficherListe());
// Une observation passe-t-elle les filtres ?
function passeFiltres(o) {
  const iso = String(o.date || '').split('/').reverse().join('-');
  if (LF.du && iso < LF.du) return false;
  if (LF.du && iso > (LF.au || LF.du)) return false;
  if (!passeMulti(o, LF)) return false;
  if (LF.statut === 'nonleve' && o.statut === 'Levé') return false;
  if (LF.miennes && S.user && String(o.email || '').toLowerCase() !== String(S.user.email || '').toLowerCase()) return false;
  return true;
}
// Miniature Google Drive à la taille demandée (en pixels) : petites images = chargement rapide
const vignette = (id, w) => 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(id) + '&sz=w' + (w || 160);
// Une image Drive qui ne s'affiche pas est rechargée (2 essais), puis remplacée par la copie du cache si elle existe
document.addEventListener('error', async e => {
  const im = e.target;
  if (!(im instanceof HTMLImageElement) || im.src.indexOf('drive.google.com/thumbnail') < 0) return;
  const n = Number(im.dataset.essais || 0);
  const id = decodeURIComponent((im.src.match(/[?&]id=([^&]+)/) || [])[1] || '');
  if (n < 2) { im.dataset.essais = n + 1; setTimeout(() => { im.src = im.src.replace(/&r=\d+/, '') + '&r=' + Date.now(); }, 800 * (n + 1)); return; }
  const c = id ? (await CachePhotos.lire([id]))[id] : null;
  if (c) im.src = c;
}, true);
const VIGN = Math.round(64 * Math.min(window.devicePixelRatio || 1, 2));        // vignette de la liste (64 px affichés)
const VIGN_FICHE = Math.round(88 * Math.min(window.devicePixelRatio || 1, 2));  // vignette des fiches (88 px affichés)
const parseInterv = s => { const m = String(s).match(/^(.*) \((.*)\)$/); return m ? { nom: m[1], type: m[2] } : { nom: String(s), type: '' }; };

async function rendreListe(recharger) {
  if ($('l-resultats').hidden) return;               // encore à l'étape des filtres
  // 1. Observations encore sur l'appareil (pas encore envoyées)
  const att = $('liste-attente'); att.innerHTML = '';
  let enAttente = [];
  try { enAttente = (await Q.all()).sort((a, b) => b.horodatage.localeCompare(a.horodatage)); } catch (e) { }
  if (enAttente.length) {
    att.append(el('div', { class: 'step' }, '⏳ En attente d\'envoi (' + enAttente.length + ')'));
    enAttente.forEach(it => att.append(el('div', { class: 'item attente' },
      el('div', { class: 'corps' },
        el('div', { class: 'h' }, el('span', {}, frDateHeure(new Date(it.horodatage))), el('span', {}, 'sur cet appareil')),
        el('div', { class: 'z' }, (it.ouvrageLib || '') + (it.niveau ? ' · ' + it.niveau : '') + ' — ' + (it.intervenants || []).map(i => i.nom).join(', ')),
        el('div', { class: 'txt' }, it.observation || '(message vocal / photo)'),
        el('div', { class: 'row', style: 'margin-top:6px' },
          el('button', { class: 'btn small danger', onclick: async ev => {
            ev.stopPropagation();
            if (!confirm('Supprimer cette observation non envoyée ? Elle sera définitivement perdue.')) return;
            await Q.del(it.id); ecrire('rc_hist', lire('rc_hist', []).filter(h => h.id !== it.id));
            majReseau(); rendreListe();
          } }, 'Supprimer'))))));
  }
  // 2. Registre partagé
  if (recharger !== false && navigator.onLine && S.user) {
    $('l-info').textContent = 'Chargement…';
    try {
      // jours : compatibilité avec un script serveur plus ancien ; du/au et les listes sont filtrés par le serveur récent
      const jours = LF.du ? Math.max(1, Math.round((new Date(isoJour(new Date())) - new Date(LF.du)) / 86400000) + 1) : 0;
      const r = await api('list', { jours, du: LF.du, au: LF.du ? (LF.au || LF.du) : '', miennes: !!LF.miennes, statut: LF.statut,
        ouvrages: LF.ouvs, noms: LF.ints, types: LF.types });
      S.liste = { obs: r.observations, quand: frDateHeure(new Date()) };
      ecrire('rc_liste', S.liste);
      $('l-info').textContent = '';
    } catch (e) { $('l-info').textContent = 'Liste non mise à jour : ' + e.message; }
  } else if (!navigator.onLine) {
    $('l-info').textContent = 'Hors ligne — liste du ' + (S.liste.quand || '?');
  }
  afficherListe();
}
function afficherListe() {
  const l = $('liste'); l.innerHTML = '';
  const q = norm($('l-q').value);
  const obs = (S.liste.obs || []).filter(passeFiltres).filter(o => !q || norm([o.observation, o.action, o.ouvrage, o.niveau, o.localisation, o.inspecteur, (o.intervenants || []).join(' ')].join(' ')).indexOf(q) >= 0);
  $('l-nb').textContent = obs.length ? obs.length + ' observation' + (obs.length > 1 ? 's' : '') : '';
  $('l-wa').replaceChildren(...[obs.length ? barreWhatsApp(obs, 'Envoyer les observations affichées à :') : null].filter(Boolean));
  if (!obs.length) { l.append(el('p', { class: 'muted center' }, 'Aucune observation avec ces filtres.')); return; }
  // Regroupées par ouvrage (ordre de la cartographie), puis par date (la plus récente d'abord), puis par intervenant
  const classees = classerObservations(obs, true);
  const nbPar = {}; classees.forEach(o => { nbPar[o.ouvrage] = (nbPar[o.ouvrage] || 0) + 1; nbPar[o.ouvrage + '|' + o.date] = (nbPar[o.ouvrage + '|' + o.date] || 0) + 1; });
  let ouvPrec = null, datePrec = null;
  classees.forEach(o => {
    if (o.ouvrage !== ouvPrec) {
      l.append(el('div', { class: 'grp-ouv' }, el('span', {}, o.ouvrage || '—'), el('span', { class: 'nb' }, nbPar[o.ouvrage] + ' obs.')));
      ouvPrec = o.ouvrage; datePrec = null;
    }
    if (o.date !== datePrec) {
      l.append(el('div', { class: 'grp-date' }, el('span', {}, o.date), el('span', { class: 'nb' }, String(nbPar[o.ouvrage + '|' + o.date]))));
      datePrec = o.date;
    }
    l.append(ligneObservation(o));
  });
}
function ligneObservation(o) {
  return (el('div', { class: 'item ' + String(o.statut || 'Ouvert').split(' ')[0], onclick: () => formObservation(o) },
    o.miniIds && o.miniIds[0] ? el('img', { class: 'vign zoomable', src: vignette(o.miniIds[0], VIGN), alt: '', loading: 'lazy',
      onclick: ev => { ev.stopPropagation(); ouvrirPhoto(o.miniIds.map(id => ({ distant: id })), 0, ev.currentTarget); } }) : null,
    el('div', { class: 'corps' },
      el('div', { class: 'h' }, el('span', {}, o.heure + (o.niveau ? ' · ' + o.niveau : '') + ' · ' + (o.inspecteur || '')),
        el('span', { class: 'st ' + String(o.statut || 'Ouvert').split(' ')[0] }, o.statut || 'Ouvert')),
      el('div', { class: 'z' }, (o.noms || []).join(', ') || '—'),
      o.priorite === 'Urgente' ? el('div', { class: 'u' }, 'URGENT') : null,
      el('div', { class: 'txt' }, '– ' + (o.observation || '(voir enregistrement vocal)')),
      o.action ? el('div', { class: 'txt act' }, '→ ' + o.action) : null,
      actionsRapides(o))));
}

// Boutons rapides sur chaque ligne de la liste (sans ouvrir la fiche)
function actionsRapides(o) {
  const leve = o.statut === 'Levé';
  const stop = fn => ev => { ev.stopPropagation(); fn(ev.currentTarget); };
  const bLeve = el('button', { type: 'button', class: 'btn small ' + (leve ? '' : 'ok'), onclick: stop(async b => {
    if (!navigator.onLine) return toast('Pas de réseau : modification impossible pour le moment');
    const nouveau = leve ? 'Ouvert' : 'Levé';
    b.disabled = true;
    try {
      await api('update', { id: o.id, modif: { statut: nouveau } });
      o.statut = nouveau; ecrire('rc_liste', S.liste); afficherListe();
      toast(nouveau === 'Levé' ? 'Observation levée' : 'Observation rouverte');
    } catch (e) { b.disabled = false; toast(e.message, 4500); }
  }) }, leve ? '↺ Rouvrir' : '✓ Levé');
  const bSup = o.droits ? el('button', { type: 'button', class: 'btn small danger', onclick: stop(async b => {
    if (!navigator.onLine) return toast('Pas de réseau : suppression impossible pour le moment');
    if (!confirm('Supprimer définitivement cette observation ?\n« ' + String(o.observation || '').slice(0, 80) + ' »\nSes photos et enregistrements iront dans la corbeille Google Drive (30 jours).')) return;
    b.disabled = true;
    try {
      await api('delete', { id: o.id });
      S.liste.obs = (S.liste.obs || []).filter(x => x.id !== o.id); ecrire('rc_liste', S.liste); afficherListe();
      toast('Observation supprimée');
    } catch (e) { b.disabled = false; toast(e.message, 4500); }
  }) }, 'Supprimer') : null;
  return el('div', { class: 'row rapide' }, bLeve, bSup);
}

// Fiche d'une observation : modification (auteur ou administrateur) ou changement de statut (tous)
function formObservation(o) {
  const droits = !!o.droits;
  const m = {};
  const ouv = ouvrage(o.codeOuvrage);
  const segm = (valeurs, actuelle, onChange) => {
    const box = el('div', { class: 'seg' });
    valeurs.forEach(v => { const b = el('button', { type: 'button', class: v === actuelle ? 'on' : '', onclick: () => {
      box.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); onChange(v); } }, v); box.append(b); });
    return box;
  };
  const statut = segm(['Ouvert', 'En cours', 'Levé'], o.statut || 'Ouvert', v => { m.statut = v; });
  const contenu = [];
  if (droits) {
    // Niveau
    if (ouv.niveaux) {
      let niv = o.niveau || '';
      const chips = el('div', { class: 'chips' });
      const rendreNiv = () => { chips.innerHTML = ''; CFG.NIVEAUX.forEach(n => chips.append(el('button', { type: 'button', class: 'chip' + (niv === n ? ' on' : ''),
        onclick: () => { niv = niv === n ? '' : n; m.niveau = niv; rendreNiv(); } }, n))); };
      rendreNiv(); contenu.push(el('div', { class: 'grp' }, 'Niveau'), chips);
    }
    // Intervenants
    const actuels = (o.intervenants || []).map(parseInterv);
    const sel = new Set(actuels.map(cleInt));
    const dispo = intervenantsDe(o.codeOuvrage).slice();
    actuels.forEach(a => { if (!dispo.some(d => cleInt(d) === cleInt(a))) dispo.push(a); });
    dispo.sort(triInterv);
    const ib = el('div', { class: 'ilist' });
    const rendreInt = () => { ib.innerHTML = ''; dispo.forEach(i => { const k = cleInt(i); ib.append(el('button', { type: 'button', class: 'ichip' + (sel.has(k) ? ' on' : ''),
      onclick: () => { sel.has(k) ? sel.delete(k) : sel.add(k); m.intervenants = dispo.filter(d => sel.has(cleInt(d))).map(d => ({ nom: d.nom, type: d.type })); rendreInt(); } },
      el('b', {}, i.nom), el('span', {}, i.type))); }); };
    rendreInt(); contenu.push(el('div', { class: 'grp' }, 'Intervenant(s)'), ib);
    // Textes
    const tObs = el('textarea', { rows: 4, dir: 'auto' }); tObs.value = o.observation || ''; tObs.addEventListener('input', () => { m.observation = tObs.value.trim(); });
    const tAct = el('textarea', { rows: 3, dir: 'auto' }); tAct.value = o.action || ''; tAct.addEventListener('input', () => { m.action = tAct.value.trim(); });
    const tLoc = el('input', { type: 'text' }); tLoc.value = o.localisation || ''; tLoc.addEventListener('input', () => { m.localisation = tLoc.value.trim(); });
    // Dictée dans la fiche : le texte dicté s'ajoute à la fin du texte existant, la voix est jointe à l'observation
    const clips = { obs: [], act: [] };
    const zoneMicro = (cle, ta, titre) => {
      const boite = el('div', { class: 'audios' });
      const rendreClips = () => {
        boite.querySelectorAll('.aud').forEach(x => x.remove());
        clips[cle].forEach((c, k) => boite.append(el('div', { class: 'aud' }, lecteurAudio(c),
          el('button', { class: 'x', type: 'button', onclick: () => { URL.revokeObjectURL(c.url); clips[cle].splice(k, 1); rendreClips(); } }, '×'))));
      };
      const btn = el('button', { type: 'button', class: 'btn mic small', onclick: async () => {
        const id = 'fiche-' + cle;
        if (Rec.actif) { const etait = Rec.actif.champ; await arreterEnregistrement(); if (etait === id) return; }
        demarrerEnregistrement(id, { ta, btn, boite, surAudio: c => { clips[cle].push(c); rendreClips(); } });
      } }, libMic());
      return [el('div', { class: 'row between', style: 'margin-top:10px' }, el('b', {}, titre), btn), ta, boite];
    };
    m._clips = () => clips;
    // Messages vocaux dictés sans connexion dans la fiche : transcrits au moment de l'enregistrement
    m._transcrire = async () => {
      if (S.serveurMarques) return;            // le serveur s'en charge à l'enregistrement
      for (const [cle, ta] of [['obs', tObs], ['act', tAct]]) for (const c of clips[cle]) {
        if (!c.marque) continue;
        if (ta.value.indexOf(c.marque) >= 0) {
          let t;
          try { t = await transcrireAudio(c); }
          catch (e) { if (erreurReseau(e)) throw new Error('connexion perdue, réessayez'); t = "[message vocal non transcrit : écouter l'enregistrement]"; }
          ta.value = remplacerMarque(ta.value, c.marque, t); ta.dispatchEvent(new Event('input'));
        }
        delete c.marque;
      }
    };
    contenu.push(...zoneMicro('obs', tObs, 'Observation'), ...zoneMicro('act', tAct, 'Action à faire'), el('label', {}, 'Localisation', tLoc));
    contenu.push(el('div', { class: 'grp' }, 'Priorité'), segm(['Normale', 'Urgente'], o.priorite || 'Normale', v => { m.priorite = v; }));
    // Photos
    const suppr = new Set(), ajout = [];
    const tb = el('div', { class: 'thumbs' });
    const fin = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
    fin.addEventListener('change', async e => {
      for (const f of Array.from(e.target.files || [])) {
        try { const full = await compresser(f, 1600, 0.72), mini = await compresser(f, 800, 0.6); ajout.push({ full, mini, url: URL.createObjectURL(mini) }); } catch (err) { }
      }
      fin.value = ''; rendrePh();
    });
    const rendrePh = () => {
      tb.innerHTML = '';
      (o.miniIds || []).forEach((id, i) => tb.append(el('div', { class: 'thumb' + (suppr.has(i) ? ' suppr' : '') },
        el('img', { src: vignette(id, VIGN_FICHE), alt: '', class: 'zoomable', loading: 'lazy',
          onclick: ev => ouvrirPhoto(o.miniIds.map(x => ({ distant: x })), i, ev.currentTarget) }),
        el('button', { type: 'button', onclick: () => { suppr.has(i) ? suppr.delete(i) : suppr.add(i); rendrePh(); } }, suppr.has(i) ? '↺' : '×'))));
      ajout.forEach((p, i) => tb.append(el('div', { class: 'thumb' }, el('img', { src: p.url, alt: '', class: 'zoomable',
          onclick: ev => ouvrirPhoto(ajout.map(a => ({ local: a.url })), i, ev.currentTarget) }),
        el('button', { type: 'button', onclick: () => { ajout.splice(i, 1); rendrePh(); } }, '×'))));
    };
    rendrePh();
    m._photos = () => ({ suppr: [...suppr], ajout });
    contenu.push(el('div', { class: 'grp' }, 'Photos'), tb, fin, el('button', { type: 'button', class: 'btn small', onclick: () => fin.click() }, '+ Ajouter une photo'));
  } else {
    contenu.push(
      el('div', { class: 'grp' }, 'Intervenant(s)'), el('div', { class: 'ro' }, (o.intervenants || []).join('\n')),
      el('div', { class: 'grp' }, 'Observation'), el('div', { class: 'ro' }, o.observation || '—'),
      (o.miniIds || []).length ? el('div', { class: 'thumbs' }, ...o.miniIds.map((id, i) => el('div', { class: 'thumb' },
        el('img', { src: vignette(id, VIGN_FICHE), alt: '', class: 'zoomable', loading: 'lazy',
          onclick: ev => ouvrirPhoto(o.miniIds.map(x => ({ distant: x })), i, ev.currentTarget) })))) : null,
      o.action ? el('div', { class: 'grp' }, 'Action à faire') : null, o.action ? el('div', { class: 'ro' }, o.action) : null,
      el('p', { class: 'muted small' }, "Seul l'auteur (" + (o.email || '?') + ") ou un administrateur peut modifier le contenu. Vous pouvez changer le statut."));
  }

  // Enregistre les modifications de la fiche. Renvoie true si c'est fait (la fiche est alors fermée).
  const enregistrerFiche = async () => {
    if (!navigator.onLine) { toast('Modification impossible hors ligne : réessayez quand la connexion sera revenue', 4500); return false; }
    if (Rec.actif) await arreterEnregistrement();
    if (droits && m.intervenants && !m.intervenants.length) { toast('Gardez au moins un intervenant'); return false; }
    ok.disabled = true;
    try {
      if (droits && m._transcrire) await m._transcrire();
      const modif = Object.assign({}, m); Object.keys(modif).filter(k => k[0] === '_').forEach(k => delete modif[k]);
      if (droits) {
        const ph = m._photos();
        if (ph.suppr.length) modif.photosSuppr = ph.suppr;
        const cl = m._clips();
        for (const [cle, champ] of [['obs', 'audioObsAjout'], ['act', 'audioActAjout']]) {
          if (cl[cle].length) {
            modif[champ] = [];
            for (const c of cl[cle]) modif[champ].push(Object.assign({ data: await blobVersB64(c.blob), mime: c.mime, duree: c.duree, langue: c.langue || 'fr' },
              c.marque ? { marque: c.marque } : {}));
          }
        }
        if (ph.ajout.length) {
          toast('Envoi des photos…');
          modif.photosAjout = [];
          for (const p of ph.ajout) modif.photosAjout.push({ full: await blobVersB64(p.full), mini: await blobVersB64(p.mini) });
        }
      }
      if (!Object.keys(modif).length) { fermerModal(); return true; }
      await api('update', { id: o.id, modif });
      fermerModal(); toast('Observation modifiée'); rendreListe();
      return true;
    } catch (e) { toast(e.message, 4500); ok.disabled = false; return false; }
  };
  const ok = el('button', { class: 'btn primary', onclick: () => enregistrerFiche() }, 'Enregistrer');
  const sup = droits ? el('button', { class: 'btn danger', onclick: async () => {
    if (!confirm("Supprimer définitivement cette observation ? Ses photos et enregistrements iront dans la corbeille Google Drive (récupérables 30 jours).")) return;
    try { await api('delete', { id: o.id }); fermerModal(); toast('Observation supprimée'); rendreListe(); }
    catch (e) { toast(e.message, 4500); }
  } }, 'Supprimer') : null;
  // Des modifications non enregistrées dans la fiche ?
  const modifsEnCours = () => {
    if (Rec.actif && String(Rec.actif.champ).indexOf('fiche-') === 0) return true;
    if (Object.keys(m).some(k => k[0] !== '_')) return true;
    if (m._photos) { const ph = m._photos(); if (ph.suppr.length || ph.ajout.length) return true; }
    if (m._clips) { const c = m._clips(); if (c.obs.length || c.act.length) return true; }
    return false;
  };
  // Quitter la fiche avec des modifications non enregistrées : Enregistrer / Abandonner / Rester
  const garde = async () => {
    if (!modifsEnCours()) return true;
    const k = await choix('Modifications non enregistrées', "Des modifications de cette fiche n'ont pas été enregistrées.", [
      { k: 'save', l: '💾 Enregistrer', cls: 'primary' },
      { k: 'drop', l: 'Abandonner', cls: 'danger' },
      { k: null, l: 'Rester sur la fiche' }]);
    if (k === 'save') return enregistrerFiche();
    return k === 'drop';
  };
  // « Créer » : nouvelle observation avec le même ouvrage, le même niveau et les mêmes intervenants (modifiables)
  const creer = el('button', { type: 'button', class: 'btn', onclick: async () => {
    if (!(await garde())) return;
    if (!(await quitterSaisie())) {                      // « Rester » : on reste sur la fiche ; champ manquant : retour à la saisie
      if ($('v-saisie').classList.contains('on')) fermerModal();
      return;
    }
    fermerModal();                                    // coupe aussi une dictée en cours dans la fiche
    viderSaisie();
    demarrerInspection(o.codeOuvrage);
    const s = S.session, ouv = ouvrage(o.codeOuvrage);
    s.niveau = ouv.niveaux ? (o.niveau || '') : '';
    const interv = (o.intervenants || []).map(parseInterv);
    const affectes = intervenantsDe(o.codeOuvrage).map(cleInt);
    s.selection = interv.map(cleInt);
    s.extras = interv.filter(i => affectes.indexOf(cleInt(i)) < 0);
    ecrire('rc_session', s);
    rendreSaisie(); afficher('v-saisie');
    toast('Nouvelle observation — ' + ouv.libelle + (s.niveau ? ' · ' + s.niveau : '') +
      (interv.length ? ' — ' + interv.map(i => i.nom).join(', ') : '') + ' (modifiables)', 4500);
  } }, '＋ Créer');
  const audios = (o.audioObs || []).concat(o.audioAct || []);
  ouvrirModal(
    el('h3', {}, o.ouvrage + (o.niveau ? ' · ' + o.niveau : '')),
    el('div', { class: 'muted small' }, o.date + ' à ' + o.heure + ' — ' + (o.inspecteur || '') + (o.modifie ? ' — modifiée le ' + o.modifie : '')),
    el('div', { class: 'grp' }, 'Statut'), statut,
    ...contenu,
    audios.length ? el('div', { class: 'grp' }, 'Enregistrements vocaux') : null,
    ...audios.map((u, i) => el('a', { href: u, target: '_blank', class: 'btn small', style: 'margin:2px 6px 2px 0;display:inline-block' }, '▶ Écouter ' + (i + 1))),
    barreWhatsApp([o], 'Envoyer à :'),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: async () => {
      if (await garde()) fermerModal();
    } }, '← Retour'), creer, sup, ok));
  S.gardeModal = garde;
}

/* ------------------------------------------------------------------ */
/* Rapport PDF                                                         */
/* ------------------------------------------------------------------ */
function initRapport() {
  $('r-du').value = isoJour(new Date()); $('r-au').value = '';
  document.querySelectorAll('[data-raccourci]').forEach(x => x.classList.toggle('primary', x.dataset.raccourci === 'jour'));
  majPeriode();
  initRapportListes();
}
// Filtres à choix multiples du rapport (mémorisés sur l'appareil)
const RF = Object.assign({ ouvs: [], types: [], ints: [] }, lire('rc_rfiltres', {}));
const memoRF = () => ecrire('rc_rfiltres', RF);
function initRapportListes() { multiFiltres(RF, memoRF, 'r-ouvs', 'r-types', 'r-ints'); }
// Effacer les filtres : période remise à aujourd'hui, toutes les listes vidées, toutes les observations
$('btn-rraz').addEventListener('click', () => {
  RF.ouvs.length = 0; RF.types.length = 0; RF.ints.length = 0; memoRF();
  $('r-statut').value = '';
  $('r-out').innerHTML = ''; $('r-prog').textContent = '';
  initRapport();
  toast('Filtres effacés');
});
document.querySelectorAll('[data-raccourci]').forEach(b => b.addEventListener('click', () => {
  const d = new Date(), k = b.dataset.raccourci;
  let du = new Date(d), au = new Date(d);
  if (k === 'hier') { du.setDate(d.getDate() - 1); au = new Date(du); }
  if (k === 'semaine') du.setDate(d.getDate() - 6);
  if (k === 'mois') du = new Date(d.getFullYear(), d.getMonth(), 1);
  $('r-du').value = isoJour(du);
  $('r-au').value = k === 'jour' || k === 'hier' ? '' : isoJour(au);
  document.querySelectorAll('[data-raccourci]').forEach(x => x.classList.toggle('primary', x === b));
  majPeriode();
  toast('Période : ' + $('r-periode').textContent);
}));
// Rappel de la période choisie, en clair
function majPeriode() {
  const fr = v => v ? v.split('-').reverse().join('/') : '';
  const du = $('r-du').value, au = $('r-au').value;
  $('r-periode').textContent = !du ? 'Choisissez une date' : (!au || au === du) ? 'Journée du ' + fr(du) : 'Du ' + fr(du) + ' au ' + fr(au);
}
['r-du', 'r-au'].forEach(id => $(id).addEventListener('input', () => {
  document.querySelectorAll('[data-raccourci]').forEach(x => x.classList.remove('primary'));
  majPeriode();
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
    const filtres = { statut: $('r-statut').value, ouvrages: RF.ouvs, noms: RF.ints, types: RF.types };
    const r = await api('report', Object.assign({ du, au }, filtres));
    let obs = r.observations.filter(o => passeMulti(o, RF));   // aussi filtré ici (serveur d'une version antérieure)
    if (!obs.length) { prog.textContent = ''; return toast('Aucune observation sur cette période avec ces filtres'); }
    // Classement unique : ouvrage (ordre de la cartographie), puis date, puis intervenant
    const tri = 'ouvrage';
    obs = classerObservations(obs, false);

    let images = {}, introuvables = 0;
    if ($('r-photos').checked) {
      const ids = Array.from(new Set(obs.flatMap(o => o.miniIds.slice(0, 3))));
      const r = await obtenirImages(ids, t => { prog.textContent = t; });
      images = r.images; introuvables = r.introuvables;
    }
    // Texte en darija (caractères arabes) : la police arabe est chargée seulement si nécessaire
    let policeArabe = null;
    if (obs.some(o => /[\u0600-\u06FF]/.test((o.observation || '') + (o.action || '')))) {
      prog.textContent = 'Chargement de la police arabe…';
      try { policeArabe = await chargerPoliceArabe(); } catch (e) { toast('Police arabe indisponible : le texte arabe sera mal affiché', 4000); }
    }
    prog.textContent = 'Mise en page du PDF…';
    await new Promise(res => setTimeout(res, 30));
    const libOuv = libellesOuvrages(RF.ouvs).join(', ');
    const doc = window.construireRapport(window.jspdf.jsPDF, obs, images, {
      chantier: CFG.NOM_CHANTIER, du, au, genere: new Date(), auteur: S.user.nom, tri, policeArabe,
      filtres: {
        ouvrage: libOuv, intervenant: RF.ints.join(', '), noms: RF.ints.slice(), types: RF.types.join(', '),
        statut: filtres.statut === 'nonleve' ? 'Non levées' : '',
        tri: 'par ouvrage, puis date et intervenant'
      }
    });
    const court = (t, mot) => t.length ? '_' + (t.length <= 2 ? t.join('_') : t.length + '_' + mot) : '';
    const suffixe = court(RF.ints, 'intervenants') + court(libellesOuvrages(RF.ouvs), 'ouvrages');
    const nom = ('Remarques_' + du + (au !== du ? '_au_' + au : '') + suffixe).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\-]+/g, '_') + '.pdf';
    const blob = doc.output('blob');
    const url = URL.createObjectURL(blob);
    prog.textContent = obs.length + ' observation(s) — ' + doc.internal.getNumberOfPages() + ' page(s)' +
      (introuvables ? ' — ' + introuvables + ' photo(s) introuvable(s) sur le serveur' : '');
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
/* Administration : utilisateurs et intervenants                       */
/* ------------------------------------------------------------------ */
// Fenêtre de choix (au-dessus de tout, y compris de la fiche). Renvoie la clé du bouton choisi (null : fermée)
// boutons : [{ k, l, cls }]
function choix(titre, texte, boutons) {
  return new Promise(res => {
    const fond = el('div', { class: 'choix-fond' });
    const fermer = k => { fond.remove(); res(k); };
    fond.append(el('div', { class: 'choix', role: 'dialog' }, el('h3', {}, titre), el('p', {}, texte),
      el('div', { class: 'choix-btns' }, ...boutons.map(b => el('button', { type: 'button', class: 'btn ' + (b.cls || ''), onclick: () => fermer(b.k) }, b.l)))));
    fond.addEventListener('click', e => { if (e.target === fond) fermer(null); });
    document.body.append(fond);
  });
}
function ouvrirModal(...contenu) {
  S.gardeModal = null;
  setTimeout(majRetour, 0);
  const box = $('modal-box'); box.innerHTML = ''; box.append(...contenu.filter(Boolean));
  $('modal').hidden = false;
}
function fermerModal() {
  setTimeout(majRetour, 0);
  if (Rec.actif && String(Rec.actif.champ).indexOf('fiche-') === 0) annulerEnregistrement();
  $('modal').hidden = true; $('modal-box').innerHTML = ''; S.gardeModal = null;
}
// Clic à côté de la fiche : même contrôle que « Retour » (modifications non enregistrées)
$('modal').addEventListener('click', async e => {
  if (e.target.id !== 'modal') return;
  if (S.gardeModal && !(await S.gardeModal())) return;
  fermerModal();
});

function resumeOuvrages(codes) {
  if (!codes.length) return 'Aucun ouvrage';
  return groupesOuvrages().map(g => {
    const pris = g.ouvrages.filter(o => codes.indexOf(o.code) >= 0);
    if (!pris.length) return '';
    if (pris.length === g.ouvrages.length && g.ouvrages.length > 1) return g.nom + ' (tout)';
    return pris.map(o => o.libelle).join(', ');
  }).filter(Boolean).join(' ; ');
}

/* ------------------------------------------------------------------ */
/* Envoi sur WhatsApp                                                  */
/* ------------------------------------------------------------------ */
// Numéro d'un intervenant (n'importe laquelle de ses lignes)
function telephoneDe(nom) {
  const n = String(nom || '').trim().toUpperCase();
  const x = (S.ref.intervenants || []).find(i => String(i.nom).toUpperCase() === n && String(i.telephone || '').trim());
  return x ? String(x.telephone).trim() : '';
}
// Numéro au format international pour WhatsApp (Maroc par défaut) : 0612345678 → 212612345678
function numeroWhatsApp(t) {
  let d = String(t || '').trim();
  const plus = d[0] === '+';
  d = d.replace(/\D/g, '');
  if (!d) return '';
  if (!plus && d.indexOf('00') === 0) d = d.slice(2);
  else if (!plus && d[0] === '0' && d.length === 10) d = '212' + d.slice(1);
  else if (!plus && d.length === 9 && /^[5-7]/.test(d)) d = '212' + d;     // 0 de tête perdu dans le tableur
  return d.length >= 11 && d.length <= 15 ? d : '';
}
// Intervenants ayant un numéro, parmi ceux des observations données : [{ nom, tel, obs: [...] }]
function destinatairesWhatsApp(obs) {
  const m = {};
  obs.forEach(o => (o.noms && o.noms.length ? o.noms : (o.intervenants || []).map(x => parseInterv(x).nom)).forEach(n => {
    const tel = numeroWhatsApp(telephoneDe(n));
    if (!tel) return;
    (m[n] = m[n] || { nom: n, tel, obs: [] }).obs.push(o);
  }));
  return Object.values(m).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
}
function texteWhatsApp(dest, obs) {
  const L = [];                                         // pas d'en-tête : directement les observations
  obs.forEach((o, k) => {
    L.push('*' + (obs.length > 1 ? (k + 1) + '. ' : '') + (o.ouvrage || '') + (o.niveau ? ' · ' + o.niveau : '') + '* — ' + (o.date || '') + (o.heure ? ' ' + o.heure : '') +
      (o.priorite === 'Urgente' ? ' — ⚠️ URGENT' : '') + (o.statut && o.statut !== 'Ouvert' ? ' — ' + o.statut : ''));
    if (o.localisation) L.push('📍 ' + o.localisation);
    L.push('- ' + (o.observation || '(voir message vocal)'));
    if (o.action) L.push('→ ' + o.action);
    (o.photos || []).forEach((u, i) => L.push('📷 Photo ' + (i + 1) + ' : ' + u));
    (o.audioObs || []).concat(o.audioAct || []).forEach((u, i) => L.push('🎤 Message vocal ' + (i + 1) + ' : ' + u));
    if (o._sansLiens) L.push('📎 ' + o._nbFichiers + ' photo(s) / message(s) vocal(aux) : envoyés à part');
    L.push('');
  });
  return L.join('\n').trim();
}
const ouvrirWhatsApp = (tel, texte) => window.open('https://wa.me/' + tel + '?text=' + encodeURIComponent(texte), '_blank');
const idDrive = url => { const m = String(url).match(/\/d\/([\w-]+)/) || String(url).match(/[?&]id=([\w-]+)/); return m ? m[1] : String(url); };
S.envois = {};
// Fichiers d'une observation tout juste saisie, pris sur l'appareil (pas besoin du réseau)
function fichiersLocaux(rec) {
  const f = (b64, mime, nom) => {
    const bin = atob(b64), u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new File([u8], nom, { type: mime });
  };
  const ext = m => /mp4|aac|m4a/.test(m) ? '.m4a' : /ogg/.test(m) ? '.ogg' : /mpeg/.test(m) ? '.mp3' : /webm/.test(m) ? '.webm' : '';
  const out = [];
  (rec.photos || []).forEach((p, i) => out.push(f(p.full, 'image/jpeg', 'photo' + (i + 1) + '.jpg')));
  (rec.obsAudio || []).concat(rec.actAudio || []).forEach((a, i) => out.push(f(a.data, a.mime || 'audio/mp4', 'vocal' + (i + 1) + ext(a.mime || ''))));
  return out;
}
// Attend (au plus quelques secondes) que l'observation soit arrivée sur le serveur, pour avoir ses liens
async function attendreEnvoi(id, ms) {
  const fin = Date.now() + ms;
  while (!S.envois[id] && Date.now() < fin && navigator.onLine) await new Promise(r => setTimeout(r, 400));
  return S.envois[id] || null;
}
// Juste après l'enregistrement : proposer l'envoi WhatsApp aux intervenants concernés qui ont un numéro
async function proposerWhatsApp(rec, quand) {
  let restants = (rec.intervenants || []).map(i => i.nom).filter((n, k, t) => t.indexOf(n) === k)
    .map(n => ({ nom: n, tel: numeroWhatsApp(telephoneDe(n)) })).filter(d => d.tel);
  if (!restants.length) return;
  const o = {
    ouvrage: rec.ouvrageLib, niveau: rec.niveau, localisation: rec.localisation, priorite: rec.priorite, statut: 'Ouvert',
    date: quand.toLocaleDateString('fr-FR'), heure: quand.toTimeString().slice(0, 5),
    observation: rec.observation, action: rec.action, photos: [], audioObs: [], audioAct: [],
    _nbFichiers: (rec.photos || []).length + (rec.obsAudio || []).length + (rec.actAudio || []).length,
    _fichiers: () => fichiersLocaux(rec), _id: rec.id
  };
  while (restants.length) {
    const pj = partagePossible() && o._nbFichiers > 0;
    const k = await choix('Envoyer sur WhatsApp ?', 'Observation enregistrée.\nL\'envoyer maintenant à l\'intervenant concerné :' +
      (pj ? '\n\n💬 : message avec liens, conversation ouverte directement.\n📎 : avec les photos et sons joints.' : ''),
      restants.flatMap(d => [{ k: 'm:' + d.nom, l: '💬 ' + d.nom, cls: 'primary' }].concat(pj ? [{ k: 'f:' + d.nom, l: '📎 ' + d.nom + ' — photos et sons joints' }] : []))
        .concat([{ k: null, l: restants.length > 1 ? 'Terminé' : 'Plus tard' }]));
    const d = k ? restants.find(x => x.nom === k.slice(2)) : null;
    if (!d) return;
    // liens Drive (si l'observation est déjà arrivée sur le serveur)
    const r = S.envois[rec.id] || (navigator.onLine ? (toast('Envoi de l\'observation au serveur…', 3000), await attendreEnvoi(rec.id, 25000)) : null);
    if (r && r.photos) { o.photos = r.photos; o.audioObs = r.audioObs || []; o.audioAct = r.audioAct || []; }
    if (r && r.observation && !o.observation) o.observation = r.observation;
    o._sansLiens = !(r && r.photos) && o._nbFichiers > 0;
    const dest = { nom: d.nom, tel: d.tel, obs: [o] };
    if (k[0] === 'f') await envoyerFichiersWhatsApp(dest); else envoyerWhatsApp(dest);
    restants = restants.filter(x => x !== d);
  }
}
// Photos et messages vocaux récupérés depuis le Drive (par le serveur), en fichiers à joindre
async function fichiersWhatsApp(obs, progres) {
  if (obs.length === 1 && obs[0]._fichiers) return obs[0]._fichiers();   // observation tout juste saisie : fichiers de l'appareil
  const ref = [];
  obs.forEach((o, k) => {
    (o.photos || []).forEach((u, i) => ref.push({ id: idDrive(u), nom: 'obs' + (k + 1) + '_photo' + (i + 1) + '.jpg' }));
    (o.audioObs || []).concat(o.audioAct || []).forEach((u, i) => ref.push({ id: idDrive(u), nom: 'obs' + (k + 1) + '_vocal' + (i + 1) }));
  });
  const files = [];
  for (let d = 0; d < ref.length; d += 6) {
    progres && progres('Préparation des fichiers… ' + Math.min(d + 6, ref.length) + ' / ' + ref.length);
    const lot = ref.slice(d, d + 6);
    const r = await api('images', { ids: lot.map(x => x.id) });
    lot.forEach(x => {
      const url = (r.images || {})[x.id]; if (!url) return;
      const mime = url.slice(5, url.indexOf(';'));
      const bin = atob(url.slice(url.indexOf(',') + 1)), u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const ext = /mp4|aac|m4a/.test(mime) ? '.m4a' : /ogg/.test(mime) ? '.ogg' : /mpeg/.test(mime) ? '.mp3' : /webm/.test(mime) ? '.webm' : '';
      files.push(new File([u8], x.nom + (x.nom.indexOf('.') < 0 ? ext : ''), { type: mime }));
    });
  }
  return files;
}
// Envoi à un intervenant : texte avec liens (conversation déjà ouverte), ou partage avec les fichiers joints
// Nombre de photos et sons d'un envoi
const nbFichiersWA = dest => dest.obs.reduce((s, o) => s + (o._fichiers ? o._nbFichiers : (o.photos || []).length + (o.audioObs || []).length + (o.audioAct || []).length), 0);
const partagePossible = () => !!(navigator.canShare && navigator.share);
// 💬 Un seul appui : la conversation s'ouvre avec le message rédigé (texte + liens), il reste à toucher Envoyer
function envoyerWhatsApp(dest) { ouvrirWhatsApp(dest.tel, texteWhatsApp(dest, dest.obs)); }
// 📎 Photos et sons joints : partage du téléphone (le destinataire se choisit dans WhatsApp)
async function envoyerFichiersWhatsApp(dest) {
  const texte = texteWhatsApp(dest, dest.obs);
  if (!navigator.onLine && !dest.obs.every(o => o._fichiers)) return toast('Pas de réseau : les fichiers ne peuvent pas être récupérés', 4000);
  try {
    const files = await fichiersWhatsApp(dest.obs, t => toast(t, 2500));
    try { await navigator.clipboard.writeText(texte); } catch (e) { }
    const donnees = { files, text: texte, title: 'Observations — ' + dest.nom };
    if (!files.length || !navigator.canShare(donnees)) {
      if (files.length && navigator.canShare({ files })) { await navigator.share({ files }); toast('Texte copié : collez-le dans la conversation', 5000); return; }
      toast('Ce téléphone ne permet pas de joindre ces fichiers : envoi du texte avec liens', 4500);
      return envoyerWhatsApp(dest);
    }
    toast('Choisissez ' + dest.nom + ' dans WhatsApp', 3500);
    await navigator.share(donnees);
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    toast('Partage impossible : ' + e.message, 4500);
  }
}
// Rangée de boutons « 📲 NOM » pour les intervenants joignables
// Pastille verte « message » (bulle avec flèche d'envoi) des boutons d'envoi WhatsApp
const ICONE_WA = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="#25D366" d="M12 1.5C6.2 1.5 1.5 6 1.5 11.6c0 2 .6 3.9 1.7 5.5L2 22.5l5.6-1.5c1.3.6 2.8 1 4.4 1 5.8 0 10.5-4.5 10.5-10.1S17.8 1.5 12 1.5z"/>' +
  '<path fill="#fff" d="M7 11.2l9.6-4.1c.5-.2.9.2.7.7l-4.1 9.6c-.2.5-.9.5-1.1 0l-1.3-3.4-3.4-1.3c-.5-.2-.5-.9 0-1.1z"/></svg>';
function barreWhatsApp(obs, titre) {
  const ds = destinatairesWhatsApp(obs);
  if (!ds.length) return null;
  return el('div', { class: 'wa-barre' }, el('span', { class: 'muted small' }, titre),
    ...ds.map(d => {
      const b = el('button', { type: 'button', class: 'wa', title: 'Envoyer sur WhatsApp à ' + d.nom + ' (texte + liens)', onclick: () => envoyerWhatsApp(d) });
      b.innerHTML = ICONE_WA;
      b.append(el('span', {}, d.nom + (obs.length > 1 ? ' (' + d.obs.length + ')' : '')));
      if (!partagePossible() || !nbFichiersWA(d)) return b;
      const j = el('button', { type: 'button', class: 'wa-pj', title: 'Envoyer à ' + d.nom + ' avec les photos et sons joints', onclick: () => envoyerFichiersWhatsApp(d) }, '📎');
      return el('span', { class: 'wa-groupe' }, b, j);
    }));
}

function rendreAdmin() {
  const lu = $('adm-users'); lu.innerHTML = '';
  const nbEmail = {}; (S.ref.utilisateurs || []).forEach(u => { nbEmail[u.email] = (nbEmail[u.email] || 0) + 1; });
  (S.ref.utilisateurs || []).forEach(u => lu.append(el('div', { class: 'ar' + (u.actif ? '' : ' inactif'), onclick: () => formUtilisateur(u) },
    el('div', {}, el('div', { class: 't' }, u.nom || u.email), el('div', { class: 'd' }, u.email + (u.actif ? '' : ' — désactivé')),
      nbEmail[u.email] > 1 ? el('div', { class: 'u small' }, '⚠ Doublon : touchez pour supprimer cette ligne') : null),
    el('span', { class: 'tag' + (u.role === 'Admin' ? ' admin' : '') }, u.role))));
  if (!(S.ref.utilisateurs || []).length) lu.append(el('p', { class: 'muted small' }, 'Appuyez sur « Recharger les listes ».'));
  const le = $('adm-ents'); le.innerHTML = '';
  (S.ref.intervenants || []).forEach(i => le.append(el('div', { class: 'ar', onclick: () => formIntervenant(i, false) },
    el('div', {}, el('div', { class: 't' }, i.nom, i.telephone ? el('span', { class: 'muted small' }, '  📞 ' + i.telephone) : null),
      el('div', { class: 'd' }, i.type), el('div', { class: 'd' }, resumeOuvrages(i.ouvrages))))));
}
$('btn-add-user').addEventListener('click', () => formUtilisateur(null));
$('btn-add-ent').addEventListener('click', () => formIntervenant(null, false));

function formUtilisateur(u) {
  const email = el('input', { type: 'email', value: u ? u.email : '', placeholder: 'email@exemple.com', autocapitalize: 'off' });
  const nom = el('input', { type: 'text', value: u ? u.nom : '', placeholder: 'Prénom Nom' });
  const role = el('select', {}, el('option', { value: 'Inspecteur' }, 'Inspecteur'), el('option', { value: 'Admin' }, 'Administrateur'));
  role.value = u ? u.role : 'Inspecteur';
  const actif = el('input', { type: 'checkbox' }); actif.checked = u ? u.actif : true;
  const ok = el('button', { class: 'btn primary', onclick: async () => {
    ok.disabled = true;
    try {
      const r = await api('admin_user', { user: { email: email.value, nom: nom.value, role: role.value, actif: actif.checked }, original: u ? u.email : '', row: u ? u.row : null });
      S.ref.utilisateurs = r.utilisateurs; ecrire('rc_ref', S.ref);
      rendreAdmin(); fermerModal(); toast('Utilisateur enregistré');
    } catch (e) { toast(e.message, 4000); ok.disabled = false; }
  } }, 'Enregistrer');
  const sup = u ? el('button', { class: 'btn danger', onclick: async () => {
    if (!confirm('Supprimer l\'utilisateur « ' + (u.nom || u.email) + ' » (' + u.email + ') ?\nSes observations restent dans le registre.')) return;
    try {
      const r = await api('admin_user_del', { row: u.row, email_suppr: u.email });
      S.ref.utilisateurs = r.utilisateurs; ecrire('rc_ref', S.ref);
      rendreAdmin(); fermerModal(); toast('Utilisateur supprimé');
    } catch (e) { toast(e.message, 4500); }
  } }, 'Supprimer') : null;
  ouvrirModal(el('h3', {}, u ? "Modifier l'utilisateur" : 'Nouvel utilisateur'),
    el('label', {}, 'Email', email), el('label', {}, 'Nom affiché', nom), el('label', {}, 'Rôle', role),
    el('label', { class: 'cbx' }, actif, 'Actif (peut se connecter et saisir)'),
    el('p', { class: 'muted small' }, "Un utilisateur désactivé ne peut plus se connecter ; ses observations restent dans le registre."),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: fermerModal }, 'Annuler'), sup, ok));
}

// Champ « type d'intervention » : la liste n'affiche que les types contenant le texte saisi
// (sans tenir compte des majuscules ni des accents) et propose de créer un nouveau type.
function comboType(types, initial) {
  const champ = el('input', { type: 'text', value: initial || '', placeholder: 'Tapez pour filtrer ou créer un type', autocomplete: 'off' });
  const liste = el('div', { class: 'combo-liste', hidden: true });
  const surligner = (t, q) => {
    if (!q) return [t];
    const k = norm(t).indexOf(norm(q));
    if (k < 0) return [t];
    return [t.slice(0, k), el('mark', {}, t.slice(k, k + q.length)), t.slice(k + q.length)];
  };
  const choisir = v => { champ.value = v; liste.hidden = true; champ.blur(); };
  const rendre = () => {
    const q = champ.value.trim();
    const trouves = types.filter(t => !q || norm(t).indexOf(norm(q)) >= 0);
    liste.innerHTML = '';
    trouves.forEach(t => liste.append(el('button', { type: 'button', class: 'combo-item' + (norm(t) === norm(q) ? ' on' : ''),
      onpointerdown: e => e.preventDefault(), onclick: () => choisir(t) }, ...surligner(t, q))));
    if (q && !types.some(t => norm(t) === norm(q)))
      liste.append(el('button', { type: 'button', class: 'combo-item nouveau', onpointerdown: e => e.preventDefault(),
        onclick: () => choisir(q) }, '➕ Créer le type « ' + q + ' »'));
    if (!liste.children.length) liste.append(el('div', { class: 'muted small', style: 'padding:8px' }, 'Aucun type'));
    liste.hidden = false;
  };
  champ.addEventListener('focus', rendre);
  champ.addEventListener('input', rendre);
  champ.addEventListener('blur', () => setTimeout(() => { liste.hidden = true; }, 150));
  return {
    champ, liste,
    // un type saisi identique à un type existant (casse/accents) reprend l'existant
    get value() { const v = champ.value.trim(); return types.find(t => norm(t) === norm(v)) || v; }
  };
}

// Fiche intervenant : nom, type d'intervention, ouvrages concernés (cases à cocher par groupe)
// depuisChantier = ajout rapide par un inspecteur (pré-coche l'ouvrage en cours et le sélectionne)
function formIntervenant(i, depuisChantier) {
  const s = S.session;
  const nom = el('input', { type: 'text', value: i ? i.nom : '', placeholder: "Nom de l'intervenant", autocapitalize: 'characters', list: 'dl-noms' });
  const dlNoms = el('datalist', { id: 'dl-noms' }, ...nomsIntervenants().map(n => el('option', { value: n })));
  // Type d'intervention : champ de saisie avec liste qui se réduit au fil de la frappe
  const types = Array.from(new Set((S.ref.intervenants || []).map(x => String(x.type || '').trim()).filter(Boolean)))
    .sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }));
  const combo = comboType(types, i ? i.type : '');
  const type = combo;
  // Téléphone (facultatif) : pour envoyer les observations sur WhatsApp
  const tel = el('input', { type: 'tel', value: i ? (i.telephone || '') : '', placeholder: 'Ex. 06 12 34 56 78', autocomplete: 'off', inputmode: 'tel' });
  nom.addEventListener('change', () => {               // même intervenant déjà connu avec un numéro : repris
    if (tel.value.trim()) return;
    const t = telephoneDe(nom.value); if (t) tel.value = t;
  });
  const coches = {};
  const sel = new Set(i ? i.ouvrages : (depuisChantier && s ? [s.ouvrage] : []));
  const boite = el('div', {});
  groupesOuvrages().forEach(g => {
    const tout = el('input', { type: 'checkbox' });
    const chips = el('div', { class: 'chips', style: 'margin:4px 0 10px' });
    const maj = () => { tout.checked = g.ouvrages.every(o => coches[o.code].classList.contains('on')); };
    g.ouvrages.forEach(o => {
      const b = el('button', { type: 'button', class: 'chip' + (sel.has(o.code) ? ' on' : ''), onclick: () => { b.classList.toggle('on'); maj(); } },
        o.libelle.replace(/^Bloc /, ''));
      coches[o.code] = b; chips.append(b);
    });
    tout.addEventListener('change', () => g.ouvrages.forEach(o => coches[o.code].classList.toggle('on', tout.checked)));
    maj();
    boite.append(el('label', { class: 'cbx' }, tout, el('b', {}, g.nom)), chips);
  });
  const ouvragesCoches = () => Object.keys(coches).filter(k => coches[k].classList.contains('on'));

  const ok = el('button', { class: 'btn primary', onclick: async () => {
    if (!nom.value.trim()) return toast("Indiquez le nom de l'intervenant");
    if (!type.value.trim()) return toast("Indiquez le type d'intervention");
    if (tel.value.trim() && !numeroWhatsApp(tel.value)) return toast('Numéro de téléphone incomplet (ex. 06 12 34 56 78 ou +212 6 12 34 56 78)', 4500);
    ok.disabled = true;
    try {
      const x = { nom: nom.value, type: type.value, ouvrages: ouvragesCoches(), telephone: tel.value.trim() };
      const r = i ? await api('admin_interv', { interv: Object.assign(x, { row: i.row, nomOriginal: i.nom, typeOriginal: i.type }) })
                  : await api(S.user.role === 'Admin' && !depuisChantier ? 'admin_interv' : 'add_interv', { interv: x });
      S.ref.intervenants = r.intervenants; trierRef(); ecrire('rc_ref', S.ref);
      // Serveur trop ancien : le numéro n'a pas été enregistré
      if (x.telephone && !(r.intervenants || []).some(y => 'telephone' in y)) {
        await choix('Numéro non enregistré', "Le script serveur n'est pas à jour : il ne sait pas encore enregistrer les numéros de téléphone.\n\n" +
          "Collez la dernière version de Code.gs (v14 ou plus) dans Apps Script, puis Déployer › Gérer les déploiements › ✏️ › Nouvelle version. " +
          "Ressaisissez ensuite le numéro.", [{ k: 'ok', l: 'Compris', cls: 'primary' }]);
      }
      if (depuisChantier && s) {
        const k = nom.value.trim().toUpperCase() + '|' + type.value.trim();
        const trouve = (S.ref.intervenants || []).find(y => cleInt(y).toUpperCase() === k.toUpperCase());
        if (trouve && s.selection.indexOf(cleInt(trouve)) < 0) s.selection.push(cleInt(trouve));
        if (trouve && trouve.ouvrages.indexOf(s.ouvrage) < 0) (s.extras = s.extras || []).push({ nom: trouve.nom, type: trouve.type });
        ecrire('rc_session', s);
      }
      majListes(); fermerModal(); toast('Intervenant enregistré');
    } catch (e) {
      toast(navigator.onLine ? e.message : 'Ajout impossible hors ligne', 4500); ok.disabled = false;
    }
  } }, 'Enregistrer');
  const sup = (i && S.user.role === 'Admin') ? el('button', { class: 'btn danger', onclick: async () => {
    if (!confirm('Supprimer la ligne « ' + i.nom + ' — ' + i.type + ' » ? Les observations déjà saisies ne sont pas modifiées.')) return;
    try {
      const r = await api('admin_interv_del', { row: i.row, nom: i.nom, type: i.type });
      S.ref.intervenants = r.intervenants; trierRef(); ecrire('rc_ref', S.ref);
      majListes(); fermerModal(); toast('Ligne supprimée');
    } catch (err) { toast(err.message, 4000); }
  } }, 'Supprimer') : null;

  ouvrirModal(el('h3', {}, i ? "Modifier l'intervenant" : 'Nouvel intervenant'),
    el('label', {}, 'Nom', nom), dlNoms,
    el('label', {}, "Type d'intervention", combo.champ), combo.liste,
    el('label', {}, 'Téléphone WhatsApp ', el('span', { class: 'muted' }, '(facultatif)'), tel),
    el('div', { class: 'grp' }, 'Ouvrages concernés'), boite,
    el('p', { class: 'muted small' }, "Un même intervenant peut avoir plusieurs lignes, une par type d'intervention (ex. TIGRE : gros œuvre, piscines privées)."),
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: fermerModal }, 'Annuler'), sup, ok));
}

/* ------------------------------------------------------------------ */
/* Accueil : abandonne la saisie en cours et revient au choix de l'ouvrage */
/* ------------------------------------------------------------------ */
function annulerEnregistrement() {          // coupe le micro sans garder l'audio ni lancer de transcription
  const r = Rec.actif; if (!r) return;
  Rec.actif = null; r.arret = true;
  clearInterval(r.timer);
  const btn = r.btn;
  if (btn) { btn.classList.remove('rec'); btn.textContent = libMic(); }
  try { if (r.sr) r.sr.abort(); } catch (e) { }
  try { r.mr.ondataavailable = null; r.mr.onstop = null; r.mr.stop(); } catch (e) { }
  try { r.flux.getTracks().forEach(t => t.stop()); } catch (e) { }
  if (r.vu) r.vu.remove();
  if (r.ac) { try { r.ac.close(); } catch (e) { } }
  r.ta.value = r.avant + r.apres;
}
function saisieEnCours() {
  const d = S.draft;
  const micSaisie = Rec.actif && String(Rec.actif.champ).indexOf('fiche-') !== 0;
  return !!(micSaisie || S.modifiee || d.photos.length || d.obsAudio.length || d.actAudio.length ||
    $('obs').value.trim() || $('act').value.trim() || $('loc').value.trim());
}
// Quitter une saisie non enregistrée : Enregistrer / Abandonner / Rester. Renvoie true si on peut partir.
async function quitterSaisie() {
  if (!saisieEnCours()) return true;
  const k = await choix('Modifications non enregistrées',
    (Rec.actif && String(Rec.actif.champ).indexOf('fiche-') !== 0 ? 'Un enregistrement vocal est en cours.\n' : '') +
    "Des modifications ont été faites dans la saisie et ne sont pas enregistrées.\n\nVoulez-vous les enregistrer ou les abandonner ?", [
      { k: 'save', l: '💾 Enregistrer', cls: 'primary' },
      { k: 'drop', l: 'Abandonner', cls: 'danger' },
      { k: null, l: 'Rester sur la saisie' }]);
  if (k === 'save') {
    if (await enregistrerSaisie()) return true;
    afficher('v-saisie'); return false;                 // champ manquant : on reste pour compléter
  }
  if (k === 'drop') { viderSaisie(); toast('Saisie abandonnée'); return true; }
  return false;
}
window.addEventListener('beforeunload', e => { if (saisieEnCours()) { e.preventDefault(); e.returnValue = ''; } });
// Efface la saisie en cours (micro coupé, photos, textes, sons)
function viderSaisie() {
  annulerEnregistrement();
  S.modifiee = false; S.dejaEnregistree = false;
  const d = S.draft;
  d.photos.forEach(p => URL.revokeObjectURL(p.url));
  d.obsAudio.concat(d.actAudio).forEach(a => URL.revokeObjectURL(a.url));
  S.draft = nouveauBrouillon();
  $('obs').value = ''; $('act').value = ''; $('loc').value = '';
  ['obs-audios', 'act-audios', 'thumbs'].forEach(id => { $(id).innerHTML = ''; });
  majBoutonEnregistrer();
}
/* Bouton d'enregistrement : « ✓ Déjà enregistrée » juste après un enregistrement,
   « Enregistrer l'observation » dès qu'on touche à quelque chose (ouvrage, niveau, intervenants, texte, photos, voix) */
function majBoutonEnregistrer() {
  const b = $('btn-save'); if (!b || b.dataset.occupe) return;
  const fait = S.dejaEnregistree && !S.modifiee;
  b.disabled = fait;
  b.classList.toggle('fait', fait);
  b.textContent = fait ? '✓ Déjà enregistrée' : "Enregistrer l'observation";
}
function marquerModifiee() { if (!S.modifiee) { S.modifiee = true; majBoutonEnregistrer(); } }
(() => {
  const v = $('v-saisie');
  v.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || b.id === 'btn-save' || b.closest('#c-langue')) return;   // la langue de dictée n'est pas une modification
    marquerModifiee();
  }, true);
  v.addEventListener('input', marquerModifiee, true);
  v.addEventListener('change', marquerModifiee, true);              // photos ajoutées (appareil photo, galerie)
})();
$('btn-home').addEventListener('click', async () => {
  if (!S.user) return afficher('v-reglages');
  if (!(await quitterSaisie())) return;
  S.pile = [];
  viderSaisie();
  fermerModal();
  S.session = null; ecrire('rc_session', null);
  ecrire('rc_dernier', '');
  rendreZone(); afficher('v-zone');
  window.scrollTo(0, 0);
  toast('Retour à l\'accueil');
});

/* ------------------------------------------------------------------ */
/* Actualiser : charge la dernière version de l'application et des listes */
/* ------------------------------------------------------------------ */
$('btn-actualiser').addEventListener('click', async () => {
  if (!(await quitterSaisie())) return;
  if (typeof VV !== 'undefined' && VV.etat !== 'arret') {
    const k = await choix('Visite vocale en cours', "Actualiser arrêterait l'enregistrement. Le terminer maintenant (rien n'est perdu) ?",
      [{ k: 'fin', l: '■ Terminer la visite et actualiser', cls: 'primary' }, { k: null, l: 'Annuler' }]);
    if (!k) return;
    terminerVisite(); await new Promise(r => setTimeout(r, 1500));
  }
  if (!navigator.onLine) return toast('Pas de réseau : actualisation impossible pour le moment');
  if (Rec.actif) await arreterEnregistrement();
  toast('Actualisation…');
  // Les observations en attente (IndexedDB) et la connexion (localStorage) sont conservées
  try { await synchroniser(); } catch (e) { }
  try {
    if ('caches' in window) { const ks = await caches.keys(); await Promise.all(ks.map(k => caches.delete(k))); }
    // Recharge chaque fichier depuis le serveur en ignorant le cache du navigateur
    const fichiers = ['./', 'index.html', 'style.css', 'config.js', 'app.js', 'report.js', 'version.js'];
    await Promise.all(fichiers.map(f => fetch(f, { cache: 'reload' }).catch(() => { })));
    if (navigator.serviceWorker) { const regs = await navigator.serviceWorker.getRegistrations(); await Promise.all(regs.map(r => r.update().catch(() => { }))); }
  } catch (e) { }
  location.reload();
});

/* ------------------------------------------------------------------ */
/* Détection d'une nouvelle version publiée sur GitHub                 */
/* ------------------------------------------------------------------ */
const numVersion = v => (String(v || '').match(/v\d+/) || [''])[0];
let versionVue = '';                         // version déjà signalée (on ne répète pas la fenêtre)
async function verifierVersion() {
  if (!navigator.onLine) return;
  try {
    const t = await (await fetch('version.js?verif=' + Date.now(), { cache: 'no-store' })).text();
    const m = t.match(/APP_VERSION\s*=\s*['"]([^'"]+)['"]/);
    if (!m || m[1] === window.APP_VERSION) return;
    $('btn-actualiser').classList.add('nouveau');
    if (versionVue === m[1]) return;
    versionVue = m[1];
    $('maj-v').textContent = numVersion(m[1]);
    $('maj').hidden = false;
  } catch (e) { }
}
$('maj-plus-tard').addEventListener('click', () => { $('maj').hidden = true; });
$('maj-ok').addEventListener('click', () => { $('maj').hidden = true; $('btn-actualiser').click(); });
setTimeout(verifierVersion, 3000);
setInterval(verifierVersion, 2 * 60 * 1000);           // toutes les 2 minutes
// Vérification discrète à chaque appui de l'utilisateur (au plus une requête par minute)
let derniereVerif = 0;
document.addEventListener('pointerdown', () => {
  const t = Date.now();
  if (t - derniereVerif > 60 * 1000) { derniereVerif = t; verifierVersion(); }
}, { passive: true, capture: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden) verifierVersion(); });
window.addEventListener('online', verifierVersion);

/* ------------------------------------------------------------------ */
/* Visionneuse : agrandit une photo (au plus 4 fois la vignette touchée) */
/* ------------------------------------------------------------------ */
function ouvrirPhoto(photos, index, vign) {
  const ref = vign && vign.getBoundingClientRect ? vign.getBoundingClientRect() : { width: 100, height: 100 };
  let i = index;
  const img = el('img', { alt: '' });
  const compteur = el('div', { class: 'vis-cpt' });
  const box = el('div', { id: 'visionneuse', onclick: e => { if (e.target === box || e.target === img) fermer(); } });
  const dimensionner = () => {
    // 4 fois la taille de la vignette au maximum, et jamais plus grand que l'écran
    const maxW = Math.min(ref.width * 4, window.innerWidth * 0.94), maxH = Math.min(ref.height * 4, window.innerHeight * 0.84);
    img.style.maxWidth = Math.round(maxW) + 'px'; img.style.maxHeight = Math.round(maxH) + 'px';
    return Math.max(maxW, maxH);
  };
  const charger = () => {
    const p = photos[i], taille = dimensionner();
    // image distante : on ne demande à Google Drive que la résolution utile (≤ 800 px, la taille des miniatures stockées)
    img.src = p.local || vignette(p.distant, Math.min(800, Math.round(taille * Math.min(window.devicePixelRatio || 1, 2))));
    compteur.textContent = photos.length > 1 ? (i + 1) + ' / ' + photos.length : '';
  };
  const fermer = () => { box.remove(); document.removeEventListener('keydown', clavier); };
  const aller = d => { i = (i + d + photos.length) % photos.length; charger(); };
  const clavier = e => { if (e.key === 'Escape') fermer(); if (e.key === 'ArrowRight') aller(1); if (e.key === 'ArrowLeft') aller(-1); };
  box.append(img, compteur, el('button', { class: 'vis-x', type: 'button', onclick: fermer }, '×'));
  if (photos.length > 1) box.append(
    el('button', { class: 'vis-nav g', type: 'button', onclick: e => { e.stopPropagation(); aller(-1); } }, '‹'),
    el('button', { class: 'vis-nav d', type: 'button', onclick: e => { e.stopPropagation(); aller(1); } }, '›'));
  // balayage gauche / droite sur téléphone
  let x0 = null;
  box.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
  box.addEventListener('touchend', e => { if (x0 === null || photos.length < 2) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) aller(dx < 0 ? 1 : -1); x0 = null; });
  document.addEventListener('keydown', clavier);
  document.body.append(box);
  charger();
}

/* ------------------------------------------------------------------ */
/* Démarrage                                                           */
/* ------------------------------------------------------------------ */
async function majInfoCache() { const n = await CachePhotos.compter(); $('s-cache').textContent = n + ' photo' + (n > 1 ? 's' : ''); }
$('btn-vider-cache').addEventListener('click', async () => {
  if (!confirm('Vider le cache des photos de cet appareil ? Elles seront retéléchargées au prochain rapport. Aucune photo n\'est supprimée de Google Drive.')) return;
  await CachePhotos.vider(); majInfoCache(); toast('Cache des photos vidé');
});
(function demarrer() {
  $('s-version').textContent = window.APP_VERSION || '?';
  // Numéro de version (sans la date) à la suite du titre : « Suivi chantier v17 »
  const nv = (String(window.APP_VERSION || '').match(/v\d+/) || [''])[0];
  if (nv) document.querySelector('#topbar .title').replaceChildren('Suivi chantier ' + nv, el('span', { id: 'compteur' }));
  majBoutonSaisie();
  S.nbObs = lire('rc_nbobs', null);          // dernier nombre connu : affiché tout de suite, même hors ligne
  majReseau();
  // Le nombre est rafraîchi toutes les 2 minutes (observations des autres utilisateurs)
  setInterval(() => { if (S.user && navigator.onLine && !document.hidden) ping(false); }, 120000);
  if (S.user && !S.user.email) { S.user = null; ecrire('rc_user', null); }   // ancienne version sans email
  if (S.session && !S.session.ouvrage) { S.session = null; ecrire('rc_session', null); }   // ancienne version
  if (!S.ref.ouvrages) S.ref = { ouvrages: [], intervenants: [], utilisateurs: [] };
  trierRef();
  rendreReglages();
  // Demande au navigateur de ne pas effacer les données locales (observations en attente)
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().then(ok => { $('s-stockage').textContent = ok ? ' Stockage local protégé.' : ''; }).catch(() => { });
  }
  initRapport(); majListes(); majReseau();
  if (!S.user) afficher('v-reglages');
  else if (S.session) { rendreSaisie(); afficher('v-saisie'); }
  else afficher('v-zone');
  if (S.user) { ping(false); chargerReferentiel(); synchroniser(); }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
})();

/* ======================================================================
   VISITE VOCALE : enregistrement continu de toute une visite (pause / reprise / fin)
   Une visite = la journée. Morceaux de 5 min au plus, envoyés en arrière-plan.
   La transcription (mot à mot ou résumé) se lance plus tard, en lot.
   ====================================================================== */
const VV = { idPhase: null, dernierePhase: null, photosPhase: {}, nbPhotos: 0, etat: 'arret', flux: null, rec: null, morceaux: [], debut: 0, cumul: 0, coupe: null, chrono: null, verrou: null, ctx: null, ana: null };
VV.dureeMorceau = 5 * 60 * 1000;     // morceaux de 5 min au plus (envois légers)
const jourDe = d => { const x = new Date(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
const mmss = s => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0'); };
const tempsVisite = () => (VV.cumul + (VV.etat === 'rec' ? Date.now() - VV.debut : 0)) / 1000;

async function garderEcranAllume(oui) {
  try {
    if (oui && 'wakeLock' in navigator && !VV.verrou) { VV.verrou = await navigator.wakeLock.request('screen'); VV.verrou.addEventListener('release', () => { VV.verrou = null; }); }
    if (!oui && VV.verrou) { await VV.verrou.release(); VV.verrou = null; }
  } catch (e) { }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && VV.etat === 'rec') garderEcranAllume(true); });

function majVisiteUI() {
  const e = VV.etat;
  $('vv-start').hidden = e !== 'arret'; $('vv-pause').hidden = e !== 'rec';
  $('vv-reprendre').hidden = e !== 'pause'; $('vv-fin').hidden = e === 'arret';
  $('vv-photos').hidden = e === 'arret' && !VV.dernierePhase;
  $('vv-etat').textContent = e === 'rec' ? '● Enregistrement en cours' : e === 'pause' ? '⏸ En pause' : 'Prêt à enregistrer';
  $('vv-etat').className = 'vv-etat ' + e;
  $('vv-chrono').textContent = mmss(tempsVisite());
  const ind = $('vv-ind');
  ind.hidden = e === 'arret';
  ind.className = e === 'rec' ? 'rec' : 'pause';
  ind.textContent = (e === 'rec' ? '● ' : '⏸ ') + mmss(tempsVisite());
}
function niveauVisite() {
  if (!VV.ana) return;
  const buf = new Uint8Array(VV.ana.fftSize); VV.ana.getByteTimeDomainData(buf);
  let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v - 128));
  $('vv-niveau').firstElementChild.style.width = (VV.etat === 'rec' ? Math.min(100, m / 128 * 260) : 0) + '%';
}

function nouveauMorceau() {
  const mime = mimeAudio();
  const rec = new MediaRecorder(VV.flux, Object.assign({ audioBitsPerSecond: 32000 }, mime ? { mimeType: mime } : {}));
  const morceaux = [], debut = Date.now(), id = uid();
  VV.idPhase = id;                                    // identifiant de la phase : les photos prises pendant celle-ci y sont liées
  rec.ondataavailable = ev => { if (ev.data && ev.data.size) morceaux.push(ev.data); };
  rec.onstop = () => {
    const blob = new Blob(morceaux, { type: rec.mimeType || mime || 'audio/webm' });
    const duree = (Date.now() - debut) / 1000;
    VV.dernierePhase = id;
    if (blob.size && (duree >= 2 || VV.photosPhase[id])) garderMorceau(blob, debut, duree, id);
  };
  rec.start(1000);
  VV.rec = rec; VV.debut = debut;
  clearTimeout(VV.coupe);
  VV.coupe = setTimeout(() => { if (VV.etat === 'rec') { VV.cumul += Date.now() - VV.debut; VV.rec.stop(); nouveauMorceau(); } }, VV.dureeMorceau);
}
async function garderMorceau(blob, debut, duree, id) {
  const m = { id: id || uid(), visite: jourDe(debut), debut: new Date(debut).toISOString(), duree: Math.round(duree), langue: S.langue || 'auto',
    audio: { data: await blobVersB64(blob), mime: blob.type } };
  try { await QV.put(m); } catch (e) { toast("Morceau non gardé sur l'appareil : " + e.message, 5000); return; }
  majVisites(); envoyerVisites();
}

async function demarrerVisite() {
  if (Rec.actif) return toast("Une dictée est en cours : terminez-la d'abord");
  if (!navigator.mediaDevices || !window.MediaRecorder) return toast("Ce navigateur ne permet pas l'enregistrement vocal");
  try { VV.flux = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch (e) { return toast('Accès au micro refusé. Autorisez le micro dans les réglages du navigateur.', 4500); }
  try {
    VV.ctx = new (window.AudioContext || window.webkitAudioContext)();
    VV.ana = VV.ctx.createAnalyser(); VV.ana.fftSize = 512; VV.ctx.createMediaStreamSource(VV.flux).connect(VV.ana);
  } catch (e) { VV.ana = null; }
  VV.cumul = 0; VV.etat = 'rec'; VV.nbPhotos = 0; $('vv-vignettes').innerHTML = ''; $('vv-nbphotos').textContent = '';
  nouveauMorceau(); garderEcranAllume(true);
  clearInterval(VV.chrono); VV.chrono = setInterval(() => { majVisiteUI(); niveauVisite(); }, 250);
  majVisiteUI();
}
function pauseVisite() {
  if (VV.etat !== 'rec') return;
  VV.cumul += Date.now() - VV.debut; VV.etat = 'pause';
  clearTimeout(VV.coupe); VV.rec.stop();              // le morceau en cours est gardé
  garderEcranAllume(false); majVisiteUI();
}
function reprendreVisite() {
  if (VV.etat !== 'pause') return;
  VV.etat = 'rec'; nouveauMorceau(); garderEcranAllume(true); majVisiteUI();
}
function terminerVisite() {
  if (VV.etat === 'arret') return;
  const total = tempsVisite();
  if (VV.etat === 'rec') { clearTimeout(VV.coupe); VV.rec.stop(); }
  VV.etat = 'arret';
  setTimeout(() => { if (VV.flux) VV.flux.getTracks().forEach(t => t.stop()); VV.flux = null; try { VV.ctx && VV.ctx.close(); } catch (e) { } VV.ana = null; }, 400);
  clearInterval(VV.chrono); garderEcranAllume(false);
  VV.cumul = 0; majVisiteUI();
  toast('Visite enregistrée (' + mmss(total) + '). Envoi en arrière-plan ; transcription quand vous le voudrez.', 5000);
}
// Photos liées à la phase d'enregistrement en cours (ou à la dernière phase, pendant une pause)
$('vv-photo').addEventListener('click', () => $('vv-f-cam').click());
$('vv-galerie').addEventListener('click', () => $('vv-f-gal').click());
$('vv-video').addEventListener('click', async () => {
  const phase = VV.etat === 'rec' ? VV.idPhase : VV.dernierePhase;
  if (!phase) return toast("Démarrez l'enregistrement pour lier des vidéos à une phase");
  // pendant l'enregistrement de la visite, le micro capte déjà la voix : la vidéo est filmée sans son
  const f = await filmer(VV.etat !== 'rec');
  if (f === 'natif') return $('vv-f-vid').click();
  if (f) ajouterMediasVisite([f]);
});
async function ajouterMediasVisite(fichiers) {
  const phase = VV.etat === 'rec' ? VV.idPhase : VV.dernierePhase;
  if (!phase) return toast("Démarrez l'enregistrement pour lier des photos ou vidéos à une phase");
  let nv = 0, np = 0;
  for (const f of fichiers) {
    try {
      const m = await mediaVisite(f, phase, jourDe(Date.now())), mini = m.miniBlob; delete m.miniBlob;
      await QV.put(m);
      VV.photosPhase[phase] = (VV.photosPhase[phase] || 0) + 1; VV.nbPhotos++; m.video ? nv++ : np++;
      const v = $('vv-vignettes'), u = URL.createObjectURL(mini);
      v.prepend(el('img', { src: u, alt: '', class: 'zoomable', onclick: ev => m.video ? window.open(URL.createObjectURL(f), '_blank') : ouvrirPhoto([{ local: u }], 0, ev.currentTarget) }));
    } catch (err) { toast((estVideo(f) ? 'Vidéo' : 'Photo') + ' non ajoutée : ' + err.message, 5000); }
  }
  $('vv-nbphotos').textContent = VV.nbPhotos ? VV.nbPhotos + ' photo' + (VV.nbPhotos > 1 ? 's' : '') + '/vidéo' + (VV.nbPhotos > 1 ? 's' : '') + ' liée' + (VV.nbPhotos > 1 ? 's' : '') + ' aux phases de cette visite' : '';
  if (nv + np) toast((nv ? 'Vidéo' : 'Photo') + (nv + np > 1 ? 's liées' : ' liée') + (VV.etat === 'rec' ? ' à la phase en cours' : ' à la dernière phase enregistrée'));
  majVisites(); if (VV.etat === 'arret') envoyerVisites();
}
['vv-f-cam', 'vv-f-gal', 'vv-f-vid'].forEach(idf => $(idf).addEventListener('change', e => {
  const fichiers = Array.from(e.target.files || []); e.target.value = '';
  ajouterMediasVisite(fichiers);
}));
$('vv-start').addEventListener('click', demarrerVisite);
$('vv-pause').addEventListener('click', pauseVisite);
$('vv-reprendre').addEventListener('click', reprendreVisite);
$('vv-fin').addEventListener('click', terminerVisite);
$('vv-ind').addEventListener('click', () => afficher('v-visite'));
$('btn-visite').addEventListener('click', async () => { if (!(await quitterSaisie())) return; afficher('v-visite'); });
// Retour à l'inspection classique (choix de l'ouvrage)
$('vv-classique').addEventListener('click', () => { S.pile = []; afficher('v-zone'); });
window.addEventListener('beforeunload', e => { if (VV.etat !== 'arret') { e.preventDefault(); e.returnValue = ''; } });

// Envoi des morceaux (arrière-plan, dès qu'il y a du réseau)
let envoiVisitesEnCours = false;
async function envoyerVisites() {
  if (envoiVisitesEnCours || !navigator.onLine || !S.user) return;
  envoiVisitesEnCours = true;
  try {
    const items = await QV.all();
    const sons = items.filter(x => x.type !== 'photo').sort((a, b) => a.debut.localeCompare(b.debut));
    for (const m of sons) { await api('visite_save', { morceau: m }); await QV.del(m.id); majVisites(); }
    // Photos ensuite (leur phase doit déjà être sur le serveur) ; une phase encore en cours d'enregistrement attend
    for (const ph of items.filter(x => x.type === 'photo').sort((a, b) => a.quand.localeCompare(b.quand))) {
      if (ph.morceau === VV.idPhase && VV.etat === 'rec') continue;
      try { await api('visite_photo', { photo: ph }); await QV.del(ph.id); majVisites(); }
      catch (e) { if (!/PHASE_ABSENTE/.test(e.message)) throw e; }
    }
  } catch (e) { /* nouvel essai au prochain passage */ }
  finally { envoiVisitesEnCours = false; }
  if ($('v-visite').classList.contains('on')) chargerVisites();
}
window.addEventListener('online', () => envoyerVisites());
setInterval(() => { if (navigator.onLine) envoyerVisites(); }, 60000);

// Liste des visites (serveur + morceaux encore sur l'appareil)
S.visites = lire('rc_visites', []);
async function chargerVisites(garderMessage) {
  if (!garderMessage && !S.trEnCours) { $('vv-trinfo').textContent = ''; $('vv-barre').hidden = true; }   // pas de message périmé
  if (navigator.onLine && S.user) {
    try { const r = await api('visites_list', { jours: 120 }); S.visites = r.morceaux || []; ecrire('rc_visites', S.visites); }
    catch (e) { $('vv-trinfo').textContent = 'Liste non mise à jour : ' + e.message; }
  }
  majVisites();
}
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const libJour = j => { const d = new Date(j + 'T12:00:00'); return isNaN(d) ? j : JOURS[d.getDay()] + ' ' + j.split('-').reverse().join('/'); };
/* ---- Passages tagués (ouvrage, étage, intervenants, texte) et regroupement Ouvrage > Intervenant > Inspecteur ---- */
const NON_OUV = 'Ouvrage non précisé', NON_INT = 'Intervenant non précisé';
// Passages d'un enregistrement (anciennes transcriptions sans tags : un seul passage non classé)
// Nom d'ouvrage ramené au libellé exact de la cartographie (« Bloc F », « bloc f », « BLOC F » -> libellé du Google Sheet)
function ouvrageCanon(o) {
  const c = t => norm(t).replace(/[^A-Z0-9]/g, '');
  const L = S.ref.ouvrages || [], k = c(o);
  const t = L.find(x => c(x.libelle) === k) || L.find(x => c(x.code) === k) ||
    (/^[A-Z]$/.test(k) ? L.find(x => c(x.libelle) === 'BLOC' + k) : null);
  return t ? t.libelle : o;
}
// Ouvrages cités dans un passage (« les blocs F et G » -> deux ouvrages), au libellé de la cartographie
const ouvragesDe = p => Array.from(new Set((Array.isArray(p.ouvrages) ? p.ouvrages : []).concat(p.ouvrage ? [p.ouvrage] : []).filter(Boolean).map(ouvrageCanon)));
function passagesDe(x) {
  // un passage qui cite plusieurs ouvrages est rangé sous chacun d'eux
  if (Array.isArray(x.passages)) return x.passages.flatMap(p => {
    const L = ouvragesDe(p);
    return L.length ? L.map(o => Object.assign({}, p, { ouvrage: o })) : [Object.assign({}, p, { ouvrage: '' })];
  });
  const t = x.motamot || x.resume || '';
  return t ? [{ ouvrage: '', etage: '', intervenants: [], texte: t }] : [];
}
const estTranscrit = x => Array.isArray(x.passages) || !!(x.motamot || x.resume);
// Liste à plat : un élément par passage, avec l'enregistrement d'origine
// La localisation (ouvrage, étage) donnée par un inspecteur vaut pour ses passages et enregistrements suivants de la journée,
// jusqu'à ce qu'il cite un autre ouvrage
function passagesVisites(ms) {
  const out = [], lieu = {};
  ms.slice().sort((a, b) => String(a.inspecteur || '').localeCompare(String(b.inspecteur || '')) || String(a.visite).localeCompare(String(b.visite)) ||
    String(a.debut).localeCompare(String(b.debut))).forEach(x => {
    const cle = (x.inspecteur || '') + '|' + x.visite;
    const brut = Array.isArray(x.passages) ? x.passages : passagesDe(x);
    brut.forEach(p0 => {
      let L = ouvragesDe(p0), etage = p0.etage || '', herite = false;
      if (L.length) lieu[cle] = { L, etage };                      // nouvelle localisation
      else if (lieu[cle]) {                                         // localisation reprise ; un nouvel étage la précise
        L = lieu[cle].L; herite = true;
        if (etage) lieu[cle].etage = etage; else etage = lieu[cle].etage;
      }
      (L.length ? L : ['']).forEach(o => out.push(Object.assign({}, p0, { ouvrage: o, etage, herite, x, inspecteur: x.inspecteur || '', jour: x.visite })));
    });
  });
  return out;
}
// Nom d'intervenant ramené à celui de la cartographie, en tolérant les variantes d'orthographe (Mahdi = MEHDI)
function sqNom(t) { return norm(t).replace(/[^A-Z]/g, ''); }
function distance(a, b) {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prec = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prec + (a[i - 1] === b[j - 1] ? 0 : 1)); prec = t; }
  }
  return d[b.length];
}
function intervenantCanon(nom) {
  const L = Array.from(new Set((S.ref.intervenants || []).map(i => i.nom)));
  const k = sqNom(nom); if (!k) return nom;
  let t = L.find(n => sqNom(n) === k);
  const sq = x => x.replace(/[AEIOUY]/g, '').replace(/(.)\1+/g, '$1');   // squelette sans voyelles ni lettres doublées
  if (!t) { const c = L.filter(n => sq(sqNom(n)) === sq(k)); if (c.length === 1) t = c[0]; }
  if (!t && k.length >= 4) { const c = L.filter(n => distance(sqNom(n), k) <= (k.length >= 7 ? 2 : 1)); if (c.length === 1) t = c[0]; }
  return t || nom;
}
// Intervenants concernés par un passage : ceux cités par leur nom, plus tous ceux du métier cité (TYPE),
// sauf ceux que la cartographie n'affecte pas à l'ouvrage du passage
// Clé de comparaison d'un TYPE : sans article, accents, ponctuation ni pluriel
// (« Le maître d'ouvrage » = « Maitre d'ouvrage », « les carreleurs » = « Carreleur »)
const cleType = t => norm(String(t || '')).replace(/[’`]/g, "'")
  .replace(/^(LES|LE|LA|L'|UNE|UN|DES|DU|DE LA|DE L'|AU|AUX)\s*/, '')
  .split(/[^A-Z0-9]+/).filter(Boolean).map(m => m.length > 3 ? m.replace(/[SX]$/, '') : m).join('');
function intervenantsPassage(p) {
  const noms = new Set((p.intervenants || []).map(intervenantCanon)), parType = {};
  const ouv = p.ouvrage ? (S.ref.ouvrages || []).find(o => o.libelle === p.ouvrage) : null;
  const norm2 = cleType;
  (p.types || []).forEach(t => {
    (S.ref.intervenants || []).filter(i => norm2(i.type) === norm2(t) && (!ouv || (i.ouvrages || []).indexOf(ouv.code) >= 0))
      .forEach(i => { if (!noms.has(i.nom)) { noms.add(i.nom); parType[i.nom] = i.type; } });
  });
  return { noms: Array.from(noms), parType };
}
// Type(s) d'un intervenant sur un ouvrage (selon la cartographie) ; tous si l'ouvrage n'est pas précisé
function typesDansOuvrage(nom, libOuv) {
  const ouv = (S.ref.ouvrages || []).find(o => o.libelle === libOuv);
  const L = (S.ref.intervenants || []).filter(i => i.nom === nom);
  const dans = ouv ? L.filter(i => (i.ouvrages || []).indexOf(ouv.code) >= 0) : [];
  return Array.from(new Set((dans.length ? dans : L).map(i => i.type).filter(Boolean))).join(', ');
}
function grouperPassages(ps) {
  const rgO = o => o ? rangOuvrage({ ouvrage: o, codeOuvrage: ((S.ref.ouvrages || []).find(x => x.libelle === o) || {}).code }) : 1e9;
  const G = {};
  ps.forEach(p => {
    const o = p.ouvrage || NON_OUV;
    const ip = intervenantsPassage(p);
    (ip.noms.length ? ip.noms : [NON_INT]).forEach(i => {
      const go = G[o] = G[o] || {}, gi = go[i] = go[i] || {};
      (gi[p.inspecteur] = gi[p.inspecteur] || []).push(p);
    });
  });
  const tri = (a, b) => String(a).localeCompare(String(b), 'fr', { sensitivity: 'base' });
  return Object.keys(G).sort((a, b) => (rgO(a === NON_OUV ? '' : a) - rgO(b === NON_OUV ? '' : b)) || tri(a, b)).map(o => ({
    ouvrage: o,
    intervenants: Object.keys(G[o]).sort((a, b) => (a === NON_INT) - (b === NON_INT) || tri(a, b)).map(i => ({
      nom: i,
      inspecteurs: Object.keys(G[o][i]).sort(tri).map(u => ({ nom: u, items: G[o][i][u].sort((a, b) => String(a.x.debut).localeCompare(String(b.x.debut))) }))
    }))
  }));
}
const ligneP = (p, avecDate) => (avecDate ? p.jour.split('-').reverse().join('/').replace(/\/(\d\d)(\d\d)$/, '/$2') + ' · ' : '') + (p.etage ? p.etage + ' : ' : '') + p.texte;
// WhatsApp à un intervenant cité : ses passages, avec les liens des photos et des sons des enregistrements concernés
function whatsappPassages(nom, items) {
  const tel = numeroWhatsApp(telephoneDe(nom));
  if (!tel) return null;
  const b = el('button', { type: 'button', class: 'wa', title: 'Envoyer sur WhatsApp à ' + nom, onclick: ev => {
    ev.stopPropagation();
    const L = [], vus = new Set();
    items.forEach(p => {
      L.push('*' + [p.ouvrage, p.etage].filter(Boolean).join(' · ') + '*' + (p.ouvrage || p.etage ? ' — ' : '') + p.jour.split('-').reverse().join('/'));
      L.push('- ' + p.texte);
      if (!vus.has(p.x.id)) {
        vus.add(p.x.id);
        (p.x.photos || []).forEach((u, k) => L.push('📷 Photo ' + (k + 1) + ' : ' + u));
        if (p.x.audio) L.push('🎤 Message vocal : ' + p.x.audio);
      }
      L.push('');
    });
    ouvrirWhatsApp(tel, L.join('\n').trim());
  } });
  b.innerHTML = ICONE_WA;
  return b;
}
function rendreGroupes(ps, avecDate) {
  const out = [];
  grouperPassages(ps).forEach(go => {
    out.push(el('div', { class: 'grp-ouv' }, el('span', {}, go.ouvrage)));
    go.intervenants.forEach(gi => {
      const tous = gi.inspecteurs.flatMap(u => u.items);
      const types = typesDansOuvrage(gi.nom, go.ouvrage);
      out.push(el('div', { class: 'vv-int' }, el('span', {}, gi.nom), types ? el('span', { class: 'vv-type' }, types) : null,
        gi.nom !== NON_INT ? whatsappPassages(gi.nom, tous) : null));
      gi.inspecteurs.forEach(gu => {
        out.push(el('div', { class: 'vv-user' }, gu.nom || '—'));
        gu.items.forEach(p => out.push(el('div', { class: 'vv-pass', dir: 'auto' }, '– ' + ligneP(p, avecDate),
          el('span', { class: 'vv-ref' }, ' Enr ' + (p.x._n || '')))));
      });
    });
  });
  return out;
}

async function majVisites() {
  if (!$('vv-liste')) return;
  let locaux = [], photosLocales = 0; try { locaux = await QV.all(); } catch (e) { }
  photosLocales = locaux.filter(x => x.type === 'photo').length; locaux = locaux.filter(x => x.type !== 'photo');
  const tous = S.visites.concat(locaux.filter(l => !S.visites.some(v => v.id === l.id))
    .map(l => ({ id: l.id, visite: l.visite, debut: l.debut, duree: l.duree / 60, inspecteur: S.user ? S.user.nom : '', local: true })));
  const nonTr = tous.filter(x => !x.local && !Array.isArray(x.passages)).length, attente = tous.filter(x => x.local).length;
  $('vv-transcrire').textContent = nonTr ? 'Transcrire (' + nonTr + ')' : 'Rien à transcrire';
  $('vv-transcrire').disabled = !nonTr;
  $('vv-jour').textContent = 'du ' + libJour(jourDe(Date.now()));
  const q = motsCles();
  const par = {}; tous.filter(x => !q.length || correspond(x, q)).forEach(x => { (par[x.visite] = par[x.visite] || []).push(x); });
  const jours = Object.keys(par).sort().reverse();
  const L = $('vv-liste'); L.innerHTML = '';
  if (attente || photosLocales) L.append(el('p', { class: 'muted small' }, [attente ? attente + ' phase' + (attente > 1 ? 's' : '') : '',
    photosLocales ? photosLocales + ' photo' + (photosLocales > 1 ? 's' : '') : ''].filter(Boolean).join(' et ') + ' en attente d\'envoi (envoi automatique avec du réseau)'));
  if (!jours.length) { L.append(el('p', { class: 'muted center' }, q.length ? 'Aucune visite ne contient ces mots-clés.' : 'Aucune visite vocale enregistrée.')); return; }
  jours.forEach(j => {
    const ms = par[j].sort((a, b) => String(a.debut).localeCompare(String(b.debut)));
    const min = ms.reduce((s, x) => s + (Number(x.duree) || 0), 0);
    const tr = ms.filter(estTranscrit).length;
    const ouvs = Array.from(new Set(passagesVisites(ms).map(p => p.ouvrage).filter(Boolean)));
    const nbPh = ms.reduce((s, x) => s + (x.miniIds || []).length, 0);
    L.append(el('div', { class: 'item vv-item', onclick: () => ficheVisite(j, ms) },
      el('div', { class: 'corps' },
        el('div', { class: 'h' }, el('span', {}, libJour(j)), el('span', { class: 'muted small' }, ms.length + ' enreg. · ' + mmss(min * 60))),
        (ms.find(x => x.commentaire) || {}).commentaire ? el('div', { class: 'small vv-com', dir: 'auto' }, '💬 ' + ms.find(x => x.commentaire).commentaire) : null,
        ouvs.length ? el('div', { class: 'small' }, ouvs.join(' · ')) : null,
        el('div', { class: 'muted small' }, (nbPh ? '📷 ' + nbPh + ' · ' : '') + 'Transcrits : ' + tr + '/' + ms.length +
          (ms.some(x => x.local) ? ' · en attente d\'envoi' : '') + (ms.some(x => x.erreur && !estTranscrit(x)) ? ' · ⚠ erreur de transcription' : '')))));
  });
}
// Recherche par mots-clés (tous les mots, sans tenir compte des accents ni des majuscules)
const motsCles = () => norm($('vr-q').value).split(/\s+/).filter(Boolean);
const textePassage = p => [p.ouvrage, p.etage, intervenantsPassage(p).noms.join(' '), (p.types || []).join(' '), p.texte, p.inspecteur].join(' ');
const correspond = (x, q) => { const t = norm([x.inspecteur, x.commentaire].concat(passagesDe(x).map(textePassage)).join(' ')); return q.every(m => t.indexOf(m) >= 0); };
$('vr-q').addEventListener('input', majVisites);
(() => { const a = new Date(), d = new Date(Date.now() - 29 * 86400000); $('vr-du').value = jourDe(d); $('vr-au').value = jourDe(a); })();
// Rapport PDF des visites vocales
$('vr-pdf').addEventListener('click', async () => {
  let du = $('vr-du').value, au = $('vr-au').value || du;
  if (!du) return toast('Choisissez une date de début');
  if (au < du) { const t = du; du = au; au = t; }
  const info = $('vr-info'), out = $('vr-out'), q = motsCles(), avecPhotos = $('vr-photos').checked;
  out.innerHTML = ''; info.textContent = 'Préparation…';
  if (navigator.onLine) await chargerVisites(true);
  const periode = S.visites.filter(x => x.visite >= du && x.visite <= au);
  // numéro d'enregistrement dans sa journée (Enr n)
  const parJ = {}; periode.forEach(x => { (parJ[x.visite] = parJ[x.visite] || []).push(x); });
  Object.values(parJ).forEach(ms => grouperParUtilisateur(ms).forEach((x, k) => { x._n = k + 1; }));
  let ps = passagesVisites(periode);
  if (q.length) ps = ps.filter(p => q.every(m => norm(textePassage(p)).indexOf(m) >= 0));
  if (!ps.length) {
    info.textContent = '';
    return toast(q.length ? 'Aucun passage transcrit ne contient ces mots-clés sur cette période'
      : periode.length ? periode.length + ' enregistrement(s) sur cette période, mais aucun n\'est encore transcrit : lancez « Transcrire » d\'abord'
      : 'Aucune visite vocale sur cette période (vérifiez les dates Du / Au)', 5000);
  }
  // Ouvrage > Intervenant > Inspecteur ; photos de l'enregistrement une fois par groupe
  const sections = grouperPassages(ps).map(go => ({
    titre: go.ouvrage, infos: '',
    blocs: go.intervenants.map(gi => {
      const points = [];
      const typesI = gi.nom === NON_INT ? '' : typesDansOuvrage(gi.nom, go.ouvrage);
      gi.inspecteurs.forEach(gu => {
        const vus = new Set();
        gu.items.forEach((p, k) => {
          const pt = { t: ligneP(p, true) };
          if (k === 0) pt.utilisateur = gu.nom || '—';
          if (avecPhotos && !vus.has(p.x.id) && (p.x.miniIds || []).length) { vus.add(p.x.id); pt.photos = p.x.miniIds.map((id, i) => ({ id, url: (p.x.photos || [])[i] || '' })); }
          points.push(pt);
        });
      });
      return { titre: gi.nom + (typesI ? ' — ' + typesI : ''), points };
    })
  }));
  const coms = Object.keys(parJ).sort().map(j => [j, (parJ[j].find(x => x.commentaire) || {}).commentaire]).filter(c => c[1]);
  if (coms.length && !q.length) sections.push({ titre: 'Commentaires des visites', infos: '', blocs: [{ titre: '', points: coms.map(c => ({ t: c[0].split('-').reverse().join('/') + ' : ' + c[1] })) }] });
  let policeArabe = null;
  if (ps.some(p => /[\u0600-\u06FF]/.test(p.texte))) { try { policeArabe = await chargerPoliceArabe(); } catch (e) { } }
  let images = {};
  const idsPh = sections.flatMap(j => j.blocs.flatMap(b => b.points.flatMap(p => (p.photos || []).map(x => x.id))));
  if (idsPh.length) { try { images = (await obtenirImages(Array.from(new Set(idsPh)), t => { info.textContent = t; })).images; } catch (e) { } }
  sections.forEach(j => j.blocs.forEach(b => b.points.forEach(p => { (p.photos || []).forEach(x => { x.src = images[x.id]; }); })));
  const doc = window.construireRapportVisites(window.jspdf.jsPDF, sections, { du, au, motsCles: $('vr-q').value.trim(), policeArabe, auteur: S.user.nom });
  const nom = ('Visites_vocales_' + du + (au !== du ? '_au_' + au : '') + (q.length ? '_' + q.join('_') : '')).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\-]+/g, '_') + '.pdf';
  const blob = doc.output('blob'), url = URL.createObjectURL(blob);
  info.textContent = ps.length + ' passage(s), ' + (sections.length - (coms.length && !q.length ? 1 : 0)) + ' ouvrage(s) — ' + doc.internal.getNumberOfPages() + ' page(s)';
  out.append(el('a', { class: 'btn primary', href: url, download: nom, target: '_blank' }, 'Ouvrir / télécharger'));
  const fichier = new File([blob], nom, { type: 'application/pdf' });
  if (navigator.canShare && navigator.canShare({ files: [fichier] })) out.append(el('button', { class: 'btn', onclick: () => navigator.share({ files: [fichier], title: nom }).catch(() => { }) }, 'Partager'));
});
// Enregistrements regroupés par utilisateur (dans l'ordre où chacun a commencé), puis par heure
function grouperParUtilisateur(ms) {
  const tri = ms.slice().sort((a, b) => String(a.debut).localeCompare(String(b.debut)));
  const ordre = []; tri.forEach(x => { const u = x.inspecteur || ''; if (ordre.indexOf(u) < 0) ordre.push(u); });
  return tri.sort((a, b) => (ordre.indexOf(a.inspecteur || '') - ordre.indexOf(b.inspecteur || '')) || String(a.debut).localeCompare(String(b.debut)));
}
function ficheVisite(jour, ms) {
  ms = grouperParUtilisateur(ms);
  ms.forEach((x, k) => { x._n = k + 1; });
  const droits = ms.some(x => x.droits || x.local);
  const phase = t => String(t || '').trim().replace(/^[-–•]\s*/, '');
  const txt = (x, cle) => cle === 'resume' && /^\s*[-–•]/m.test(x[cle]) ? String(x[cle]).trim() : '- ' + phase(x[cle]);
  const texte = cle => ms.filter(x => x[cle]).map(x => txt(x, cle)).join('\n');
  const copier = (cle, lib) => ms.some(x => x[cle]) ? el('button', { type: 'button', class: 'btn small', onclick: async () => {
    try { await navigator.clipboard.writeText(texte(cle)); toast(lib + ' copié'); } catch (e) { toast('Copie impossible'); } } }, '📋 ' + lib) : null;
  const rouvrir = async () => { await chargerVisites(); const n = S.visites.filter(v => v.visite === jour); if (n.length) ficheVisite(jour, n); else fermerModal(); };

  // Commentaire de la visite
  const comInit = (ms.find(x => x.commentaire) || {}).commentaire || '';
  const com = el('textarea', { rows: 2, dir: 'auto', placeholder: 'Commentaire sur la visite (facultatif)…', disabled: !droits });
  com.value = comInit;
  const okCom = el('button', { type: 'button', class: 'btn small primary', hidden: true, onclick: async () => {
    if (!navigator.onLine) return toast('Pas de réseau : réessayez plus tard');
    okCom.disabled = true;
    try { await api('visite_comment', { visite: jour, commentaire: com.value }); toast('Commentaire enregistré'); okCom.hidden = true;
      S.visites.filter(v => v.visite === jour).forEach((v, k) => { v.commentaire = k === 0 ? com.value.trim() : ''; }); majVisites(); }
    catch (e) { toast(e.message, 4500); }
    okCom.disabled = false;
  } }, '💾 Enregistrer le commentaire');
  com.addEventListener('input', () => { okCom.hidden = com.value.trim() === comInit.trim(); });

  // Une carte par phase d'enregistrement
  const fichierPhoto = el('input', { type: 'file', accept: 'image/*,video/*', multiple: true, hidden: true });
  let phaseCible = null;
  fichierPhoto.addEventListener('change', async e => {
    const fs = Array.from(e.target.files || []); e.target.value = '';
    if (!fs.length || !phaseCible) return;
    ajouterMediasFiche(fs);
  });
  async function ajouterMediasFiche(fs) {
    toast('Ajout de ' + fs.length + ' fichier' + (fs.length > 1 ? 's' : '') + '… (une vidéo peut prendre un moment)', 3000);
    for (const f of fs) {
      try { const m = await mediaVisite(f, phaseCible, jour); delete m.miniBlob; await QV.put(m); }
      catch (err) { toast((estVideo(f) ? 'Vidéo' : 'Photo') + ' non ajoutée : ' + err.message, 5000); }
    }
    await envoyerVisites();
    toast(navigator.onLine ? 'Ajout terminé' : 'Gardé sur l\'appareil : envoi au retour du réseau', 3500);
    rouvrir();
  }
  const carte = (x, k) => {
    const vid = i => /^vid/.test((x.pids || [])[i] || '');
    const vign = (x.miniIds || []).map((id, i) => el('span', { class: 'vv-vign' },
      el('img', { src: vignette(id, VIGN), alt: '', class: 'zoomable', loading: 'lazy', title: vid(i) ? 'Lire la vidéo' : '',
        onclick: ev => vid(i) ? window.open((x.photos || [])[i], '_blank') : ouvrirPhoto(x.miniIds.map(m => ({ distant: m })), i, ev.currentTarget) }),
      droits && x.droits ? el('button', { type: 'button', title: 'Retirer cette photo', onclick: async () => {
        const q = vid(i) ? 'la vidéo' : 'la photo';
        const ok = await choix('Retirer ' + q + ' ?', q[0].toUpperCase() + q.slice(1) + ' sera retirée de cette phase et mise à la corbeille du Drive.',
          [{ k: 'oui', l: 'Retirer ' + q, cls: 'danger' }, { k: null, l: 'Annuler' }]);
        if (!ok) return;
        try { await api('visite_photo_del', { morceau: x.id, index: i }); toast(vid(i) ? 'Vidéo retirée' : 'Photo retirée'); rouvrir(); } catch (e) { toast(e.message, 4500); }
      } }, '×') : null));
    // Suppression d'un seul enregistrement (son, texte et photos)
    const suppr = droits && (x.droits || x.local) ? el('button', { type: 'button', class: 'btn small vv-suppr', title: 'Supprimer cet enregistrement', onclick: async () => {
      const ok = await choix('Supprimer Enr ' + (k + 1) + ' ?', 'Le son, la transcription et les photos de cet enregistrement seront supprimés (fichiers mis à la corbeille du Drive).',
        [{ k: 'oui', l: '🗑 Supprimer Enr ' + (k + 1), cls: 'danger' }, { k: null, l: 'Annuler' }]);
      if (!ok) return;
      try {
        for (const l of await QV.all()) if (l.id === x.id || l.morceau === x.id) await QV.del(l.id);
        if (!x.local) {
          if (!navigator.onLine) return toast('Pas de réseau : suppression impossible pour le moment');
          await api('visite_morceau_delete', { morceau: x.id });
        }
        toast('Enr ' + (k + 1) + ' supprimé'); rouvrir();
      } catch (e) { toast(e.message, 4500); }
    } }, '🗑') : null;
    return el('div', { class: 'vv-carte' },
      el('div', { class: 'vv-carte-h' }, el('b', {}, 'Enr ' + (k + 1)),
        el('span', { class: 'row' }, x.audio ? el('a', { href: x.audio, target: '_blank', rel: 'noopener', class: 'btn small' }, '▶ Écouter')
          : el('span', { class: 'muted small' }, x.local ? 'en attente d\'envoi' : ''), suppr)),
      !estTranscrit(x) && !x.local ? el('div', { class: 'muted small' }, x.erreur ? '⚠ ' + x.erreur : 'Pas encore transcrit') : null,
      el('div', { class: 'vv-ph' }, ...vign,
        droits && !x.local ? el('button', { type: 'button', class: 'vv-ajout', title: 'Ajouter des photos à cet enregistrement',
          onclick: () => { phaseCible = x.id; fichierPhoto.click(); } }, '📷 +') : null,
        droits && !x.local ? el('button', { type: 'button', class: 'vv-ajout', title: 'Filmer une vidéo pour cet enregistrement',
          onclick: async () => { phaseCible = x.id; const f = await filmer(true);
            if (f === 'natif') { fichierPhoto.click(); return; } if (f) ajouterMediasFiche([f]); } }, '🎥 +') : null));
  };
  const supprimer = droits ? el('button', { type: 'button', class: 'btn danger', onclick: async () => {
    const k = await choix('Supprimer toute la visite du ' + libJour(jour) + ' ?',
      ms.length + ' enregistrement(s), leurs sons, leurs photos et leurs transcriptions seront supprimés (fichiers mis à la corbeille du Drive).\n\nCette suppression ne peut pas être annulée depuis l\'application.',
      [{ k: 'oui', l: '🗑 Supprimer toute la visite', cls: 'danger' }, { k: null, l: 'Annuler' }]);
    if (!k) return;
    try {
      for (const l of await QV.all()) if (l.visite === jour) await QV.del(l.id);   // morceaux et photos pas encore envoyés
      if (ms.some(x => !x.local)) {
        if (!navigator.onLine) return toast('Pas de réseau : suppression impossible pour le moment');
        const r = await api('visite_delete', { visite: jour });
        toast('Visite supprimée' + (r.restantes ? ' (' + r.restantes + ' phase(s) d\'un autre inspecteur conservée(s))' : ''), 4000);
      } else toast('Visite supprimée');
      fermerModal(); chargerVisites();
    } catch (e) { toast(e.message, 4500); }
  } }, '🗑 Supprimer la visite') : null;
  const aRetr = ms.filter(x => !x.local && estTranscrit(x));
  const retr = aRetr.length ? el('button', { class: 'btn', onclick: async ev => {
    const b = ev.currentTarget;
    if (!navigator.onLine) return toast('La transcription nécessite une connexion réseau');
    const ok = await choix('Retranscrire la visite', 'Les ' + aRetr.length + ' enregistrement(s) déjà transcrits seront transcrits à nouveau ' +
      '(utile après un changement des intervenants, des types ou des ouvrages).', [{ k: 'non', l: 'Annuler' }, { k: 'oui', l: 'Retranscrire', cls: 'primary' }]);
    if (ok !== 'oui') return;
    b.disabled = true; let n = 0, err = 0;
    try {
      for (const x of aRetr) {
        b.textContent = '↻ ' + (n + err + 1) + ' / ' + aRetr.length + '…';
        const r = await api('visites_transcribe', { mode: 'tag', ids: [x.id], force: true, max: 1 });
        n += r.faits; err += r.erreurs;
      }
      toast(n + ' enregistrement(s) retranscrit(s)' + (err ? ' — ' + err + ' en échec' : ''), 4000);
      fermerModal(); await chargerVisites(true);
      const ms2 = S.visites.filter(x => x.visite === jour); if (ms2.length) ficheVisite(jour, ms2);
    } catch (e) { toast(e.message, 4500); b.disabled = false; b.textContent = '↻ Retranscrire la visite'; }
  } }, '↻ Retranscrire la visite') : null;
  const passages = passagesVisites(ms);
  ouvrirModal(el('h3', {}, 'Visite vocale — ' + libJour(jour)),
    el('label', {}, 'Commentaire', com), okCom,
    ...(passages.length ? rendreGroupes(passages, false) : [el('p', { class: 'muted small' }, 'Pas encore de transcription : appuyez sur « Transcrire ».')]),
    el('div', { class: 'grp' }, 'Enregistrements'),
    ...ms.flatMap((x, k) => [k === 0 || (ms[k - 1].inspecteur || '') !== (x.inspecteur || '')
      ? el('div', { class: 'vv-user' }, x.inspecteur || (x.local ? (S.user ? S.user.nom : '') : '—')) : null, carte(x, k)]).filter(Boolean),
    fichierPhoto,
    el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: fermerModal }, '← Retour'), retr, supprimer));
}

// Transcription en lot de tous les enregistrements non encore transcrits (mode choisi dans la liste déroulante)
$('vv-transcrire').addEventListener('click', async () => {
  if (!navigator.onLine) return toast('La transcription nécessite une connexion réseau');
  const mode = 'tag', b = $('vv-transcrire'), info = $('vv-trinfo'), barre = $('vv-barre');
  b.disabled = true; S.trEnCours = true;
  const maj = (fait, total) => {
    const pc = total ? Math.round(fait / total * 100) : 0;
    barre.hidden = false; barre.firstElementChild.style.width = pc + '%';
    barre.dataset.txt = fait + ' / ' + total + ' — ' + pc + ' %';
  };
  try {
    await envoyerVisites();
    await chargerVisites(true);
    const total = S.visites.filter(x => !Array.isArray(x.passages)).length;
    let fait = 0, echecs = 0;
    maj(0, total);
    info.textContent = 'Transcription en cours… gardez l\'application ouverte.';
    for (let tour = 0; tour < total + 20 && fait + echecs < total; tour++) {
      const r = await api('visites_transcribe', { mode, max: 1 });     // un enregistrement à la fois
      fait += r.faits; echecs += r.erreurs;
      maj(Math.min(fait + echecs, total), total);
      if (!r.restants || (!r.faits && r.erreurs >= 3) || (!r.faits && !r.erreurs)) break;
      if (!r.faits && echecs >= 3) break;
    }
    info.textContent = fait + ' enregistrement' + (fait > 1 ? 's' : '') + ' transcrit' + (fait > 1 ? 's' : '') +
      (echecs ? ' — ' + echecs + ' en échec (voir la colonne Erreur du Google Sheet), réessayez plus tard' : '.');
  } catch (e) { info.textContent = 'Transcription interrompue : ' + e.message; }
  b.disabled = false; S.trEnCours = false;
  setTimeout(() => { barre.hidden = true; }, 4000);
  chargerVisites(true);
});
// 🔄 Actualiser (la barre du bas est masquée en mode visite vocale) : liste à jour et nouvelle version éventuelle
$('vv-actualiser').addEventListener('click', () => $('btn-actualiser').click());
$('vv-aide').addEventListener('click', () => choix('Visite vocale',
  "Parlez librement en citant l'ouvrage, le niveau et l'intervenant.\n\n" +
  "Tous les enregistrements de la journée forment une seule visite.\n\n" +
  "L'écran reste allumé pendant l'enregistrement ; sur iPhone, ne verrouillez pas le téléphone et ne quittez pas l'application.\n\n" +
  "« Transcrire » ne traite que les enregistrements pas encore transcrits. Chaque passage est classé par ouvrage, étage et intervenant cités ; " +
  "le bouton vert à côté d'un intervenant (s'il a un téléphone) lui envoie ses passages sur WhatsApp.",
  [{ k: 'ok', l: 'Compris', cls: 'primary' }]));
// L'application rouvre dans le mode utilisé en dernier (visite vocale ou inspection classique)
if (S.user && lire('rc_mode', '') === 'vocal') afficher('v-visite');
