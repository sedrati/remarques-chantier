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
    // Texte arabe (darija) : police Noto Naskh Arabic, lignes alignées à droite
    const ARABE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
    let arabeOk = false;
    if (opt.policeArabe) {
      try { doc.addFileToVFS('naskh.ttf', opt.policeArabe); doc.addFont('naskh.ttf', 'naskh', 'normal'); arabeOk = true; } catch (e) { }
    }
    // Dessine un paragraphe arabe ; renvoie la hauteur utilisée (muet : mesure seulement)
    function paragrapheArabe(par, x, larg, taille, lh, yy, muet, avecPlace) {
      doc.setFont('naskh', 'normal'); doc.setFontSize(taille * 1.15);   // le Naskh paraît plus petit que l'Helvetica
      lh = lh * 1.12;
      const lignes = doc.splitTextToSize(par, larg);
      let h = 0;
      lignes.forEach(l => {
        if (avecPlace) { place(lh); yy = y; }
        if (!muet) doc.text(String(l).trim(), x + larg, yy + h + lh * 0.75, { align: 'right' });
        if (avecPlace) y += lh; else h += lh;
      });
      doc.setFont('helvetica', 'normal');
      return h;
    }
    const ligneH = (taille, il) => taille * 0.3528 * (il || 1.35);     // pt -> mm (interligne 1,35 par défaut)

    function place(h) {                       // saut de page si la hauteur h ne tient pas
      if (y + h > BAS) { doc.addPage(); y = HAUT; return true; }
      return false;
    }

    // Paragraphe justifié (dernière ligne de chaque paragraphe alignée à gauche)
    function justifie(texte, x, larg, taille, il) {
      police('normal', taille); couleur(NOIR);
      const lh = ligneH(taille, il);
      String(texte || '').replace(/\r/g, '').split(/\n+/).forEach(par => {
        par = par.trim(); if (!par) return;
        if (arabeOk && ARABE.test(par)) { paragrapheArabe(par, x, larg, taille, lh, y, false, true); police('normal', taille); return; }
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

    // Couples « libellé : valeur » en 8,5 pt, mis bout à bout sur la ligne puis renvoyés à la ligne suivante
    function ligneInfos(X0, W0, couples) {
      const M = X0, W = W0;
      const T = 8.5, lh = 3.9, ecart = 6;
      let x = M;
      place(lh);
      couples.forEach(([lib, val]) => {
        police('bold', T); const wl = doc.getTextWidth(lib + ' ');
        police('normal', T); const wv = doc.getTextWidth(String(val));
        if (x > M && x + wl + wv > M + W) { y += lh; place(lh); x = M; }
        police('bold', T); couleur(GRIS); doc.text(lib, x, y + 2.9);
        police('normal', T); couleur(NOIR);
        const lignes = doc.splitTextToSize(String(val), M + W - x - wl);
        lignes.forEach((t, k) => { if (k) { y += lh; place(lh); } doc.text(t, k ? M : x + wl, y + 2.9); });
        x = (lignes.length > 1 ? M + doc.getTextWidth(lignes[lignes.length - 1]) : x + wl + wv) + ecart;
      });
      y += lh;
    }

    /* ---------------- Page de garde / synthèse ---------------- */
    // 1re ligne : « Rapport du jj/mm/aaaa au jj/mm/aaaa »
    const titrePeriode = (!opt.au || opt.au === opt.du) ? 'Rapport du ' + fr(opt.du) : 'Rapport du ' + fr(opt.du) + ' au ' + fr(opt.au);
    police('bold', 18); couleur(NAVY);
    doc.text(titrePeriode, M, y + 7);
    y += 14;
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
    const nomsF = f.noms && f.noms.length ? f.noms : (f.intervenant ? [f.intervenant] : null);
    tableau('Intervenant', compter(o => {
      const n = (o.noms || []).filter(x => !nomsF || nomsF.indexOf(x) >= 0);
      return n.length ? n : null;
    }));
    const ordreOuv = []; obs.forEach(o => { if (ordreOuv.indexOf(o.ouvrage) < 0) ordreOuv.push(o.ouvrage); });
    tableau('Ouvrage', compter(o => [o.ouvrage]), ordreOuv);
    y += 2;

    /* ---------------- Observations (hiérarchisées selon le classement) ---------------- */
    // Niveaux de regroupement : par ouvrage -> Groupe > Ouvrage ; par intervenant -> Intervenant ; par date -> Jour
    const IND = 5;                                   // décalage par niveau (≈ 3 caractères)
    const tri = opt.tri || 'date';
    const cles = o => tri === 'ouvrage' ? [o.ouvrage || '—', o.date || '—']     // ouvrage, puis date
      : tri === 'intervenant' ? [(o.intervenants && o.intervenants[0]) || '—']
      : [o.date];
    const effectif = {};
    obs.forEach(o => { const k = cles(o); k.forEach((_, d) => { const id = k.slice(0, d + 1).join('¦'); effectif[id] = (effectif[id] || 0) + 1; }); });
    let prec = [];
    const enTeteGroupe = (libelle, d, nb) => {
      const x = M + d * IND, larg = W - d * IND;
      place(d === 0 ? 48 : 42);                      // jamais un titre seul en bas de page
      if (d === 0) {
        police('bold', 12); couleur(NAVY);
        doc.text(doc.splitTextToSize(libelle, larg - 30)[0], x, y + 4.6);
        police('normal', 9); couleur(GRIS); doc.text(nb + ' observation' + (nb > 1 ? 's' : ''), x + larg, y + 4.6, { align: 'right' });
        doc.setDrawColor(NAVY[0], NAVY[1], NAVY[2]); doc.setLineWidth(0.5); doc.line(x, y + 6.4, x + larg, y + 6.4);
        y += 9.5;
      } else {
        police('bold', 10.5); couleur(NAVY);
        doc.text(doc.splitTextToSize(libelle, larg - 30)[0], x, y + 4);
        police('normal', 8.5); couleur(GRIS); doc.text(nb + ' obs.', x + larg, y + 4, { align: 'right' });
        doc.setDrawColor(170, 178, 194); doc.setLineWidth(0.3); doc.line(x, y + 5.6, x + larg, y + 5.6);
        y += 8;
      }
    };
    obs.forEach((o, n) => {
      const k = cles(o);
      let change = false;
      k.forEach((lib, d) => {
        if (change || prec[d] !== lib) { change = true; enTeteGroupe(lib, d, effectif[k.slice(0, d + 1).join('¦')]); }
      });
      prec = k;
      const X = M + k.length * IND, LW = W - k.length * IND;   // observation décalée sous son groupe
      place(34);
      // Bandeau titre
      doc.setFillColor(232, 234, 239); doc.rect(X, y, LW, 8, 'F');
      doc.setFillColor(o.priorite === 'Urgente' ? ROUGE[0] : NAVY[0], o.priorite === 'Urgente' ? ROUGE[1] : NAVY[1], o.priorite === 'Urgente' ? ROUGE[2] : NAVY[2]);
      doc.rect(X, y, 1.6, 8, 'F');
      police('bold', 10.5); couleur(NAVY);
      // ce qui figure déjà dans le titre du groupe n'est pas répété
      const zone = [tri === 'ouvrage' ? '' : o.ouvrage, o.niveau].filter(Boolean).join(' · ');
      const quand = tri === 'date' || tri === 'ouvrage' ? o.heure : o.date + ' à ' + o.heure;
      // N° (gras), rappel de l'ouvrage et de la date (jj/mm/aa) en plus petit, puis heure et niveau
      let tx = X + 4;
      const seg = (t, style, taille, coul, apres) => { police(style, taille); couleur(coul); doc.text(t, tx, y + 5.4); tx += doc.getTextWidth(t) + apres; };
      const dCourte = String(o.date || '').replace(/^(\d{2}\/\d{2}\/)\d{2}(\d{2})$/, '$1$2');
      seg('N° ' + (n + 1), 'bold', 10.5, NAVY, 3);
      seg([o.ouvrage, dCourte].filter(Boolean).join(' · '), 'normal', 8.5, GRIS, 3.5);
      police('bold', 10.5); couleur(NAVY);
      doc.text(quand + (zone ? '   ' + zone : ''), tx, y + 5.4);
      const droite = (o.priorite === 'Urgente' ? 'URGENT   ' : '') + (o.statut || '');
      if (o.priorite === 'Urgente') couleur(ROUGE);
      doc.text(droite, X + LW - 3, y + 5.4, { align: 'right' });
      y += 10;

      // Intervenant(s), inspecteur (sans email) et localisation regroupés sur une même ligne si la place le permet
      ligneInfos(X, LW, [['Intervenant(s) :', (o.intervenants || []).join(' ; ') || '—'], ['Inspecteur :', o.inspecteur || ''],
        o.localisation ? ['Localisation :', o.localisation] : null].filter(Boolean));
      y += 0.8;

      // Liens vers les enregistrements vocaux
      const liens = [];
      (o.audioObs || []).forEach((u, i) => liens.push(['Observation' + ((o.audioObs.length > 1) ? ' ' + (i + 1) : ''), u]));
      (o.audioAct || []).forEach((u, i) => liens.push(['Action' + ((o.audioAct.length > 1) ? ' ' + (i + 1) : ''), u]));

      // Bloc texte (Observation, Action à faire, liens audio) : mesuré d'abord (muet = true), puis dessiné
      const TT = 9.5, IL = 1.18, lhT = ligneH(TT, IL);
      const blocTexte = (xT, wT, y0, muet) => {
        let yy = y0;
        const titre = t => { if (!muet) { police('bold', 8.5); couleur(NAVY); doc.text(t, xT, yy + 2.9); } yy += 3.9; };
        // Repère en début de bloc : tiret (observation) ou flèche (action), texte en retrait suspendu
        const IM = 4;
        const repere = (type, yb) => {
          if (muet) return;
          if (type === 'tiret') { police('bold', TT); couleur(NOIR); doc.text('–', xT, yb); return; }
          const ym = yb - 1.05;                      // flèche dessinée (la police du PDF n'a pas le caractère →)
          doc.setDrawColor(NAVY[0], NAVY[1], NAVY[2]); doc.setLineWidth(0.35);
          doc.line(xT, ym, xT + 2.7, ym); doc.line(xT + 2.7, ym, xT + 1.8, ym - 0.85); doc.line(xT + 2.7, ym, xT + 1.8, ym + 0.85);
        };
        const texte = (t, type) => {
          repere(type, yy + lhT * 0.75);
          police('normal', TT); couleur(NOIR);
          const xT0 = xT, wT0 = wT; xT += IM; wT -= IM;
          String(t || '').replace(/\r/g, '').split(/\n+/).forEach(par => {
            par = par.trim(); if (!par) return;
            if (arabeOk && ARABE.test(par)) { yy += paragrapheArabe(par, xT, wT, TT, lhT, yy, muet, false); police('normal', TT); return; }
            const lignes = doc.splitTextToSize(par, wT);
            lignes.forEach((ligne, k) => {
              if (!muet) {
                const mots = String(ligne).trim().split(/\s+/);
                if (k === lignes.length - 1 || mots.length < 2) doc.text(mots.join(' '), xT, yy + lhT * 0.75);
                else {
                  const lm = mots.reduce((s, m) => s + doc.getTextWidth(m), 0), esp = (wT - lm) / (mots.length - 1);
                  let cx = xT; mots.forEach(m => { doc.text(m, cx, yy + lhT * 0.75); cx += doc.getTextWidth(m) + esp; });
                }
              }
              yy += lhT;
            });
          });
          yy += 1;
          xT = xT0; wT = wT0;
        };
        texte(o.observation || '(voir enregistrement vocal)', 'tiret');
        if (o.action) texte(o.action, 'fleche');
        if (liens.length) {
          police('bold', 8.5); couleur(GRIS);
          if (!muet) doc.text('Vocal :', xT, yy + 3);
          let x = xT + doc.getTextWidth('Vocal :') + 2.5;
          police('normal', 8.5);
          liens.forEach(([lib, u]) => {
            const w = doc.getTextWidth('Écouter ' + lib);
            if (x + w > xT + wT) { yy += 4; x = xT; }
            if (!muet) { doc.setTextColor(26, 86, 170); doc.textWithLink('Écouter ' + lib, x, yy + 3, { url: u }); }
            x += w + 4;
          });
          yy += 4.6;
        }
        return yy - y0;
      };

      // Photos : colonne à droite des textes, sur toute leur hauteur
      const ph = (o.miniIds || []).slice(0, 3).map((id, k) => ({ src: images[id], url: (o.photos || [])[k] || '' }))
        .filter(x => x.src)
        .map(x => { try { const p = doc.getImageProperties(x.src); return { src: x.src, url: x.url, rw: p.width, rh: p.height }; } catch (e) { return null; } })
        .filter(Boolean);
      const GAP = 4;
      if (ph.length) {
        const wImg = Math.round(W * 0.15), wTxt = LW - wImg - GAP;     // 15 % de la largeur utile de la page
        const hTxt = blocTexte(X, wTxt, y, true);
        const H = Math.min(Math.max(hTxt, 32), 120);           // la colonne photo suit la hauteur des textes (32 à 120 mm)
        // Disposition des photos : empilées (1 par ligne) ou 2 par ligne, on retient celle qui donne les plus grandes images
        const disposer = parLigne => {
          const lignes = Math.ceil(ph.length / parLigne), cw = (wImg - (parLigne - 1) * 2) / parLigne, chh = (H - (lignes - 1) * 2) / lignes;
          const tailles = ph.map(p => { const k = Math.min(cw / p.rw, chh / p.rh); return { w: p.rw * k, h: p.rh * k }; });
          return { parLigne, cw, chh, tailles, mini: Math.min.apply(null, tailles.map(t => t.w * t.h)) };
        };
        let dispo = disposer(1);
        if (ph.length > 1) { const d2 = disposer(2); if (d2.mini > dispo.mini) dispo = d2; }
        place(Math.min(Math.max(hTxt, H), BAS - HAUT));
        const y0 = y;
        blocTexte(X, wTxt, y0, false);
        let hMax = 0;
        ph.forEach((p, k) => {
          const t = dispo.tailles[k], col = k % dispo.parLigne, lig = Math.floor(k / dispo.parLigne);
          const xi = X + wTxt + GAP + col * (dispo.cw + 2) + (dispo.cw - t.w) / 2;
          const yi = y0 + lig * (dispo.chh + 2) + (dispo.chh - t.h) / 2 * (ph.length > 1 ? 1 : 0);
          try { doc.addImage(p.src, 'JPEG', xi, yi, t.w, t.h, undefined, 'FAST'); } catch (e) { }
          // clic sur la photo : ouvre la photo en pleine résolution (Google Drive)
          if (p.url) { doc.link(xi, yi, t.w, t.h, { url: p.url }); doc.setDrawColor(190, 196, 208); doc.setLineWidth(0.2); doc.rect(xi, yi, t.w, t.h); }
          hMax = Math.max(hMax, yi + t.h - y0);
        });
        // Photos au-delà de la 3e : liens cliquables « +N autres : 4 5 … » sous la colonne
        const toutes = (o.photos || []).length ? o.photos : [];
        if (toutes.length > 3) {
          const xa = X + wTxt + GAP; let ya = y0 + hMax + 3.2;
          police('bold', 7); couleur(GRIS);
          doc.text('+' + (toutes.length - 3) + ' autre' + (toutes.length > 4 ? 's' : '') + ' :', xa, ya);
          let xx = xa + doc.getTextWidth('+' + (toutes.length - 3) + ' autres :') + 1.5;
          police('normal', 7); doc.setTextColor(26, 86, 170);
          toutes.slice(3).forEach((u, k) => {
            const lib = 'photo ' + (k + 4);
            if (xx + doc.getTextWidth(lib) > xa + wImg) { ya += 3.2; xx = xa; }
            doc.textWithLink(lib, xx, ya, { url: u });
            xx += doc.getTextWidth(lib) + 2;
          });
          hMax = ya - y0 + 1;
        }
        y = y0 + Math.max(hTxt, hMax) + 1;
      } else {
        const hTxt = blocTexte(X, LW, y, true);
        if (hTxt <= BAS - HAUT) { place(hTxt); y += blocTexte(X, LW, y, false); }
        else {                                   // texte plus long qu'une page : rendu ligne à ligne avec sauts de page
          place(5); police('bold', TT); couleur(NOIR); doc.text('–', X, y + ligneH(TT, IL) * 0.75); police('normal', TT);
          justifie(o.observation || '(voir enregistrement vocal)', X + 4, LW - 4, TT, IL); y += 1;
          if (o.action) {
            place(5); const ym = y + ligneH(TT, IL) * 0.75 - 1.05;
            doc.setDrawColor(NAVY[0], NAVY[1], NAVY[2]); doc.setLineWidth(0.35);
            doc.line(X, ym, X + 2.7, ym); doc.line(X + 2.7, ym, X + 1.8, ym - 0.85); doc.line(X + 2.7, ym, X + 1.8, ym + 0.85);
            justifie(o.action, X + 4, LW - 4, TT, IL); y += 1;
          }
        }
      }
      doc.setDrawColor(200, 204, 212); doc.setLineWidth(0.3);
      y += 2; doc.line(X, y, X + LW, y); y += 5;
    });

    /* ---------------- Critères du rapport (fin, petits caractères) ---------------- */
    {
      const crit = [
        ['Ouvrages', f.ouvrage || 'Tous'], ['Types d\'activité', f.types || 'Tous'],
        ['Intervenants', f.intervenant || 'Tous'], ['Observations', f.statut || 'Toutes'],
        ['Classement', f.tri || 'par date']
      ];
      police('normal', 7.5);
      const lignesDe = c => { police('bold', 7.5); const l = doc.getTextWidth(c[0] + ' : '); police('normal', 7.5);
        return { l, t: doc.splitTextToSize(String(c[1]), W / 2 - l - 2) }; };
      const rangs = [];
      for (let i = 0; i < crit.length; i += 2) rangs.push([crit[i], crit[i + 1]].filter(Boolean).map(c => Object.assign({ c }, lignesDe(c))));
      place(4 + 3.6 * Math.min(4, Math.max(...rangs[0].map(x => x.t.length))));
      police('bold', 7.5); couleur(GRIS);
      doc.text('Critères du rapport', M, y + 2.6); y += 3.8;
      rangs.forEach(rg => {                               // 2 critères par ligne (un long critère passe à la ligne)
        const h = Math.max(...rg.map(x => x.t.length)) * 3.2 + 0.4;
        place(h);
        rg.forEach((x, k) => {
          const px = M + k * (W / 2);
          police('bold', 7.5); couleur(GRIS); doc.text(x.c[0] + ' : ', px, y + 2.6);
          police('normal', 7.5); doc.text(x.t, px + x.l, y + 2.6, { lineHeightFactor: 1.15 });
        });
        y += h;
      });
    }

    /* ---------------- En-têtes et pieds de page ---------------- */
    const n = doc.internal.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i);
      police('normal', 8.5); couleur(GRIS);
      doc.text(periode, PW - M, 11, { align: 'right' });
      doc.setDrawColor(NAVY[0], NAVY[1], NAVY[2]); doc.setLineWidth(0.4); doc.line(M, 13.5, PW - M, 13.5);
      doc.setDrawColor(200, 204, 212); doc.setLineWidth(0.2); doc.line(M, PH - 12, PW - M, PH - 12);
      police('bold', 9); couleur(NOIR);
      doc.text('Page ' + i + ' / ' + n, PW - M, PH - 7.5, { align: 'right' });
    }
    doc.setProperties({ title: 'Remarques de coordination — ' + periode, author: opt.auteur || '' });
    return doc;
  }


  /* Rapport des visites vocales : une partie par journée, résumé et/ou mot à mot, un tiret par phase */
  function construireRapportVisites(jsPDF, jours, opt) {
    const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    const PW = 210, PH = 297, M = 15, W = PW - 2 * M, HAUT = 24, BAS = PH - 16;
    const NOIR = [20, 24, 32], GRIS = [95, 100, 110], NAVY = [31, 42, 68];
    const ARABE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
    let y = HAUT, arabeOk = false;
    if (opt.policeArabe) { try { doc.addFileToVFS('naskh.ttf', opt.policeArabe); doc.addFont('naskh.ttf', 'naskh', 'normal'); arabeOk = true; } catch (e) { } }
    const fr = s => { const p = String(s || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : s; };
    const police = (st, t) => { doc.setFont('helvetica', st); doc.setFontSize(t); };
    const couleur = c => doc.setTextColor(c[0], c[1], c[2]);
    const place = h => { if (y + h > BAS) { doc.addPage(); y = HAUT; } };
    const lh = 9.5 * 0.3528 * 1.25;
    // Paragraphe justifié précédé d'un tiret (texte arabe : aligné à droite, police arabe)
    function paragraphe(t, x, larg) {
      t = String(t || '').replace(/^\s*[-–•]\s*/, '').trim(); if (!t) return;
      const IM = 4;
      if (arabeOk && ARABE.test(t)) {
        doc.setFont('naskh', 'normal'); doc.setFontSize(9.5 * 1.15); couleur(NOIR);
        const lignes = doc.splitTextToSize(t, larg - IM);
        lignes.forEach((l, k) => { place(lh * 1.12);   // texte arabe : tiret à droite, lecture de droite à gauche
          if (k === 0) { police('bold', 9.5); doc.text('–', x + larg, y + lh * 0.75, { align: 'right' }); doc.setFont('naskh', 'normal'); doc.setFontSize(9.5 * 1.15); }
          doc.text(String(l).trim(), x + larg - IM, y + lh * 0.75, { align: 'right' }); y += lh * 1.12; });
        y += 1.2; return;
      }
      police('normal', 9.5); couleur(NOIR);
      const lignes = doc.splitTextToSize(t, larg - IM);
      lignes.forEach((ligne, k) => {
        place(lh);
        if (k === 0) { police('bold', 9.5); doc.text('–', x, y + lh * 0.75); police('normal', 9.5); }
        const mots = String(ligne).trim().split(/\s+/);
        if (k === lignes.length - 1 || mots.length < 2) doc.text(mots.join(' '), x + IM, y + lh * 0.75);
        else {
          const lm = mots.reduce((s, m) => s + doc.getTextWidth(m), 0), esp = (larg - IM - lm) / (mots.length - 1);
          let cx = x + IM; mots.forEach(m => { doc.text(m, cx, y + lh * 0.75); cx += doc.getTextWidth(m) + esp; });
        }
        y += lh;
      });
      y += 1.2;
    }
    const periode = 'Visites vocales du ' + fr(opt.du) + ' au ' + fr(opt.au);
    police('bold', 15); couleur(NAVY); doc.text(periode, M, y + 5); y += 9;
    if (opt.motsCles) { police('normal', 9.5); couleur(GRIS); doc.text('Mots-clés : ' + opt.motsCles, M, y + 3); y += 6; }
    y += 2;
    jours.forEach(j => {
      place(30);
      police('bold', 12); couleur(NAVY); doc.text(j.titre, M, y + 4.6);
      police('normal', 8.5); couleur(GRIS); doc.text(j.infos, PW - M, y + 4.6, { align: 'right' });
      doc.setDrawColor(NAVY[0], NAVY[1], NAVY[2]); doc.setLineWidth(0.5); doc.line(M, y + 6.4, PW - M, y + 6.4); y += 10;
      if (j.commentaire) {                                      // commentaire de la visite
        police('italic', 9.5); couleur(GRIS);
        doc.splitTextToSize('Commentaire : ' + j.commentaire, W - 3).forEach(l => { place(lh); doc.text(l, M + 3, y + lh * 0.75); y += lh; });
        y += 2;
      }
      j.blocs.forEach(b => {
        place(14);
        police('bold', 9); couleur(NAVY); doc.text(b.titre, M + 3, y + 3); y += 5;
        b.points.forEach(p => {
          if (p.utilisateur) { place(lh + 3); police('normal', 7.5); couleur(GRIS); doc.text(p.utilisateur, M + 3, y + 3.2); y += 4.4; }
          paragraphe(typeof p === 'string' ? p : p.t, M + 3, W - 3);
          // photos de la phase : rangée de vignettes cliquables (photo en pleine résolution)
          const ph = (p.photos || []).filter(x => x.src).map(x => { try { const d = doc.getImageProperties(x.src); return Object.assign({ rw: d.width, rh: d.height }, x); } catch (e) { return null; } }).filter(Boolean);
          if (!ph.length) return;
          const H = 30; let x = M + 7;
          place(H + 3);
          ph.forEach(im => {
            const w = im.rw / im.rh * H;
            if (x + w > PW - M) { y += H + 2; place(H + 3); x = M + 7; }
            try { doc.addImage(im.src, 'JPEG', x, y, w, H, undefined, 'FAST'); } catch (e) { }
            if (im.url) doc.link(x, y, w, H, { url: im.url });
            doc.setDrawColor(190, 196, 208); doc.setLineWidth(0.2); doc.rect(x, y, w, H);
            x += w + 2;
          });
          y += H + 3;
        });
        y += 2;
      });
      y += 3;
    });
    const n = doc.internal.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i);
      police('normal', 8.5); couleur(GRIS); doc.text(periode, PW - M, 11, { align: 'right' });
      doc.setDrawColor(NAVY[0], NAVY[1], NAVY[2]); doc.setLineWidth(0.4); doc.line(M, 13.5, PW - M, 13.5);
      doc.setDrawColor(200, 204, 212); doc.setLineWidth(0.2); doc.line(M, PH - 12, PW - M, PH - 12);
      police('bold', 9); couleur(NOIR); doc.text('Page ' + i + ' / ' + n, PW - M, PH - 7.5, { align: 'right' });
    }
    doc.setProperties({ title: periode, author: opt.auteur || '' });
    return doc;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { construireRapport, construireRapportVisites };
  else { g.construireRapport = construireRapport; g.construireRapportVisites = construireRapportVisites; }
})(this);
