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

  // Niveaux proposés pour les ouvrages de type bâtiment (colonne « Niveaux = Oui » de l'onglet Ouvrages)
  NIVEAUX: ['Sous-sol', 'RDJ', 'RDC', 'Étage 1', 'Étage 2', 'Terrasse']

  // Les ouvrages, les intervenants et les utilisateurs sont gérés dans le Google Sheet
  // (onglets « Ouvrages », « Intervenants », « Utilisateurs ») ou dans l'application (Réglages > Administration).
};
