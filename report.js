/* Génération du rapport PDF (jsPDF) — A4 portrait, texte justifié, pagination « Page x / n » */
(function (g) {
  'use strict';

  function construireRapport(jsPDF, obs, images, opt) {
    const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    const PW = 210, PH = 297, M = 15, W = PW - 2 * M;
    const HAUT = 24, BAS = PH - 16;              // zone utile entre en-tête et pied de page
    const NOIR = [20, 24, 32], GRIS = [95, 100, 110], NAVY = [31, 42, 68], ROUGE = [179, 38, 30];
    let y = HAUT;

    const fr = s => { const p = String(s || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : s; };
    const pad = n => String(n).padStart(2, '0');
    const gen = opt.genere || new Date();
    const genTxt = pad(gen.getDate()) + '/' + pad(gen.getMonth() + 1) + '/' + gen.getFullYear() + ' à ' + pad(gen.getHours()) + ':' + pad(gen.getMinutes());
    const periode = (!opt.au || opt.au === opt.du) ? 'Rapport du ' + fr(opt.du) : 'Rapport du ' + fr(opt.du) + ' au ' + fr(opt.au);

    const couleur = c => doc.setTextColor(c[0], c[1], c[2]);
    const police = (style, taille) => { doc.setFont('helvetica', style); doc.setFontSize(taille); };
    const ligneH = taille => taille * 0.3528 * 1.35;     // pt -> mm avec interligne 1,35

    function place(h) {                       // saut de page si la hauteur h ne tient pas
      if (y + h > BAS) { doc.addPage(); y = HAUT; return true; }
      return false;
    }

    // Paragraphe justifié (dernière ligne de chaque paragraphe alignée à gauche)
    function justifie(texte, x, larg, taille) {
      police('normal', taille); couleur(NOIR);
      const lh = ligneH(taille);
      String(texte || '').replace(/\r/g, '').split(/\n+/).forEach(par => {
        par = par.trim(); if (!par) return;
        const lignes = doc.splitTextToSize(par, larg);
        lignes.forEach((ligne, i) => {
          place(lh);
          const mots = String(ligne).trim().split(/\s+/);
          const derniere = i === lignes.length - 1;
          if (derniere || mots.length < 2) doc.text(mots.join(' '), x, y + lh * 0.75);
          else {
            const lm = mots.reduce((s, m) => s + doc.getTextWidth(m), 0);
            const esp = (larg - lm) / (mots.length - 1);
            let cx = x;
            mots.forEach(m => { doc.text(m, cx, y + lh * 0.75); cx += doc.getTextWidth(m) + esp; });
          }
          y += lh;
        });
      });
    }

    function etiquette(lib, valeur, x, larg) {
      police('bold', 9); couleur(GRIS);
      const l = doc.getTextWidth(lib + ' ');
      doc.text(lib, x, y + 3.2);
      police('normal', 9); couleur(NOIR);
      const lignes = doc.splitTextToSize(String(valeur || '—'), larg - l);
      lignes.forEach((t, i) => { if (i) { y += 4.2; place(4.2); } doc.text(t, x + l, y + 3.2); });
      y += 4.6;
    }

    /* ---------------- Page de garde / synthèse ---------------- */
    // 1re ligne : « Rapport du jj/mm/aaaa au jj/mm/aaaa »
    const titrePeriode = (!opt.au || opt.au === opt.du) ? 'Rapport du ' + fr(opt.du) : 'Rapport du ' + fr(opt.du) + ' au ' + fr(opt.au);
    police('bold', 18); couleur(NAVY);
    doc.text(titrePeriode, M, y + 7);
    y += 12;
    police('bold', 12); couleur(NOIR);
    doc.text('Remarques de coordination', M, y + 4); y += 10;
    const f = opt.filtres || {};

    // Tableaux de synthèse : par intervenant, puis par ouvrage
    const compter = cle => {
      const t = {};
      obs.forEach(o => (cle(o) || ['—']).forEach(k => {
        t[k] = t[k] || { total: 0, urg: 0, ouv: 0 };
        t[k].total++; if (o.priorite === 'Urgente') t[k].urg++; if (o.statut !== 'Levé') t[k].ouv++;
      }));
      return t;
    };
    const tableau = (titre, t, ordre) => {
      const cols = [[titre, 76], ['Observations', 36], ['dont urgentes', 34], ['non levées', 34]];
      const lignes = [cols.map(c => c[0])];
      (ordre || Object.keys(t).sort()).filter(k => t[k]).forEach(k => lignes.push([k, t[k].total, t[k].urg, t[k].ouv]));
      lignes.forEach((l, li) => {
        place(7);
        const entete = li === 0;
        if (entete) { doc.setFillColor(NAVY[0], NAVY[1], NAVY[2]); doc.rect(M, y, W, 7, 'F'); }
        police(entete ? 'bold' : 'normal', 10);
        couleur(entete ? [255, 255, 255] : NOIR);
        let x = M;
        l.forEach((c, i) => {
          const w = cols[i][1];
          if (i === 0) doc.text(doc.splitTextToSize(String(c), w - 3)[0], x + 2, y + 4.8);
          else doc.text(String(c), x + w - 3, y + 4.8, { align: 'right' });
          x += w;
        });
        doc.setDrawColor(210, 213, 220); doc.line(M, y + 7, M + W, y + 7);
        y += 7;
      });
      y += 6;
    };
    tableau('Intervenant', compter(o => f.intervenant ? [f.intervenant] : ((o.noms && o.noms.length) ? o.noms : null)));
    const ordreOuv = []; obs.forEach(o => { if (ordreOuv.indexOf(o.ouvrage) < 0) ordreOuv.push(o.ouvrage); });
    tableau('Ouvrage', compter(o => [o.ouvrage]), ordreOuv);
    y += 2;

    /* ---------------- Observations ---------------- */
    obs.forEach((o, n) => {
      place(34);
      // Bandeau titre
      doc.setFillColor(232, 234, 239); doc.rect(M, y, W, 8, 'F');
      doc.setFillColor(o.priorite === 'Urgente' ? ROUGE[0] : NAVY[0], o.priorite === 'Urgente' ? ROUGE[1] : NAVY[1], o.priorite === 'Urgente' ? ROUGE[2] : NAVY[2]);
      doc.rect(M, y, 1.6, 8, 'F');
      police('bold', 10.5); couleur(NAVY);
      const zone = [o.ouvrage, o.niveau].filter(Boolean).join(' · ');
      doc.text('N° ' + (n + 1) + '   ' + o.date + ' à ' + o.heure + '   ' + zone, M + 4, y + 5.4);
      const droite = (o.priorite === 'Urgente' ? 'URGENT   ' : '') + (o.statut || '');
      if (o.priorite === 'Urgente') couleur(ROUGE);
      doc.text(droite, M + W - 3, y + 5.4, { align: 'right' });
      y += 10;

      etiquette('Intervenant(s) :', (o.intervenants || []).join(' ; ') || '—', M, W);
      etiquette('Inspecteur :', (o.inspecteur || '') + (o.email ? ' (' + o.email + ')' : ''), M, W);
      if (o.localisation) etiquette('Localisation :', o.localisation, M, W);
      y += 1;

      police('bold', 10); couleur(NAVY); place(6); doc.text('Observation', M, y + 3.6); y += 5.5;
      justifie(o.observation || '(voir enregistrement vocal)', M, W, 10);
      y += 1.5;
      if (o.action) {
        police('bold', 10); couleur(NAVY); place(6); doc.text('Action à faire', M, y + 3.6); y += 5.5;
        justifie(o.action, M, W, 10);
        y += 1.5;
      }

      // Liens vers les enregistrements vocaux
      const liens = [];
      (o.audioObs || []).forEach((u, i) => liens.push(['Observation' + ((o.audioObs.length > 1) ? ' ' + (i + 1) : ''), u]));
      (o.audioAct || []).forEach((u, i) => liens.push(['Action' + ((o.audioAct.length > 1) ? ' ' + (i + 1) : ''), u]));
      if (liens.length) {
        place(6);
        police('bold', 9); couleur(GRIS);
        doc.text('Enregistrements vocaux :', M, y + 3.4);
        let x = M + doc.getTextWidth('Enregistrements vocaux :') + 3;
        police('normal', 9); doc.setTextColor(26, 86, 170);
        liens.forEach(([lib, u]) => {
          const tt = 'Écouter : ' + lib;
          if (x + doc.getTextWidth(tt) > M + W) { y += 4.6; place(5); x = M; }
          doc.textWithLink(tt, x, y + 3.4, { url: u });
          x += doc.getTextWidth(tt) + 5;
        });
        y += 6;
      }

      // Photos (3 max par ligne)
      const ph = (o.miniIds || []).map(id => images[id]).filter(Boolean).slice(0, 3);
      if (ph.length) {
        const gap = 4, cw = (W - 2 * gap) / 3, ch = 58;
        const dims = ph.map(src => {
          let p; try { p = doc.getImageProperties(src); } catch (e) { return null; }
          const r = Math.min(cw / p.width, ch / p.height);
          return { src, w: p.width * r, h: p.height * r };
        }).filter(Boolean);
        const hmax = Math.max.apply(null, dims.map(d => d.h).concat([0]));
        place(hmax + 3);
        let x = M;
        dims.forEach(d => {
          try { doc.addImage(d.src, 'JPEG', x + (cw - d.w) / 2, y, d.w, d.h, undefined, 'FAST'); } catch (e) { }
          x += cw + gap;
        });
        y += hmax + 3;
      }
      doc.setDrawColor(200, 204, 212); doc.setLineWidth(0.3);
      y += 2; doc.line(M, y, M + W, y); y += 5;
    });

    /* ---------------- Critères du rapport (fin, petits caractères) ---------------- */
    {
      const crit = [
        ['Ouvrage', f.ouvrage || 'Tous'], ['Intervenant', f.intervenant || 'Tous'],
        ['Observations', f.statut || 'Toutes'], ['Classement', f.tri || 'par date']
      ];
      place(4 + Math.ceil(crit.length / 2) * 3.6);
      police('bold', 7.5); couleur(GRIS);
      doc.text('Critères du rapport', M, y + 2.6); y += 3.8;
      for (let i = 0; i < crit.length; i += 2) {          // 2 critères par ligne
        [crit[i], crit[i + 1]].filter(Boolean).forEach((c, k) => {
          const x = M + k * (W / 2);
          police('bold', 7.5); doc.text(c[0] + ' : ', x, y + 2.6);
          const l = doc.getTextWidth(c[0] + ' : ');
          police('normal', 7.5); doc.text(doc.splitTextToSize(String(c[1]), W / 2 - l - 2)[0], x + l, y + 2.6);
        });
        y += 3.6;
      }
    }

    /* ---------------- En-têtes et pieds de page ---------------- */
    const n = doc.internal.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i);
      police('normal', 8.5); couleur(GRIS);
      doc.text('Remarques de coordination — ' + periode, PW - M, 11, { align: 'right' });
      doc.setDrawColor(NAVY[0], NAVY[1], NAVY[2]); doc.setLineWidth(0.4); doc.line(M, 13.5, PW - M, 13.5);
      doc.setDrawColor(200, 204, 212); doc.setLineWidth(0.2); doc.line(M, PH - 12, PW - M, PH - 12);
      police('bold', 9); couleur(NOIR);
      doc.text('Page ' + i + ' / ' + n, PW - M, PH - 7.5, { align: 'right' });
    }
    doc.setProperties({ title: 'Remarques de coordination — ' + periode, author: opt.auteur || '' });
    return doc;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { construireRapport };
  else g.construireRapport = construireRapport;
})(this);
