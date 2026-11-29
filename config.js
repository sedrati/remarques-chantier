/* ================================================================
   CONFIGURATION — seul fichier à modifier dans l'application
   ================================================================ */
window.APP_CONFIG = {
  // URL de l'application Web Apps Script (se termine par /exec)
  API_URL: 'https://script.google.com/macros/s/AKfycbzWb6TUj9e_n6X89Xx37fSBhejyqSwqp4JdHm1tP5JjL-khV4iPJR5EEMYV_h69wNZs/exec',

  // Nom du chantier, repris en tête du rapport PDF
  NOM_CHANTIER: 'Chantier Résidences TR1 / TR2 - Hôtel - Musée',

  // Langue de la dictée
  LANGUE_DICTEE: 'fr-FR',

  // Découpage du chantier
  ENSEMBLES: {
    TR1:     { court: 'TR1',     libelle: 'Résidences TR1', blocs: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] },
    TR2:     { court: 'TR2',     libelle: 'Résidences TR2', blocs: ['H', 'I', 'J', 'K', 'L', 'M', 'N', 'O'] },
    HOTEL:   { court: 'Hôtel',   libelle: 'Hôtel',          blocs: null },
    MUSEE:   { court: 'Musée',   libelle: 'Musée',          blocs: null },
    GENERAL: { court: 'Général', libelle: 'Général / VRD',  blocs: null,
               niveaux: ['Plateformes / abords', 'Réseaux', 'Voiries'], lotDefaut: 'TER' }
  },

  NIVEAUX: ['Sous-sol', 'RDJ', 'RDC', 'Étage 1', 'Étage 2', 'Terrasse', 'Abords'],

  // Lots (nature des travaux) — choisi sur l'écran de saisie, conservé d'une observation à l'autre
  LOTS: [
    { groupe: 'Infrastructure / VRD', code: 'TER', libelle: 'Terrassements généraux' },
    { groupe: 'Infrastructure / VRD', code: 'ASS', libelle: 'Assainissement général / VRD' },
    { groupe: 'Gros œuvre',           code: 'GO',  libelle: 'Gros œuvre - structure BA' },
    { groupe: 'Gros œuvre',           code: 'CLO', libelle: 'Maçonnerie / cloisons' },
    { groupe: 'Gros œuvre',           code: 'END', libelle: 'Enduits (plâtre int. / ciment ext.)' },
    { groupe: 'Gros œuvre',           code: 'ETA', libelle: 'Étanchéité' },
    { groupe: 'Second œuvre',         code: 'REV', libelle: 'Revêtements sols et murs (carrelage, marbre)' },
    { groupe: 'Second œuvre',         code: 'FPL', libelle: 'Faux plafonds / plâtrerie' },
    { groupe: 'Second œuvre',         code: 'MBO', libelle: 'Menuiserie bois' },
    { groupe: 'Second œuvre',         code: 'MAL', libelle: 'Menuiserie aluminium / vitrerie' },
    { groupe: 'Second œuvre',         code: 'MME', libelle: 'Menuiserie métallique / ferronnerie' },
    { groupe: 'Second œuvre',         code: 'PEI', libelle: 'Peinture' },
    { groupe: 'Lots techniques',      code: 'PLO', libelle: 'Plomberie sanitaire' },
    { groupe: 'Lots techniques',      code: 'INC', libelle: 'Protection incendie' },
    { groupe: 'Lots techniques',      code: 'CVC', libelle: 'Climatisation / ventilation / désenfumage' },
    { groupe: 'Lots techniques',      code: 'CFO', libelle: 'Électricité courants forts' },
    { groupe: 'Lots techniques',      code: 'CFA', libelle: 'Courants faibles' },
    { groupe: 'Lots techniques',      code: 'ASC', libelle: 'Ascenseurs' },
    { groupe: 'Lots techniques',      code: 'PIS', libelle: 'Piscine' },
    { groupe: 'Extérieurs',           code: 'AEX', libelle: 'Aménagements extérieurs / espaces verts' },
    { groupe: 'Autre',                code: 'AUT', libelle: 'Autre (préciser)' }
  ],

  // Les entreprises et les utilisateurs ne sont plus ici : ils sont gérés dans les onglets
  // « Entreprises » et « Utilisateurs » du Google Sheet, ou dans l'application (Réglages > Administration).
};
