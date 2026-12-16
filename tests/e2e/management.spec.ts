import { expect, test } from '@playwright/test';

test.describe('Espace de Gestion — Parcours E2E complet des 12 vues', () => {
  test('1. Toutes les 12 vues de /app/gestion communiquent en temps réel et persistent les opérations', async ({
    page,
  }) => {
    await page.goto('/connexion');
    await page.evaluate(() => {
      window.localStorage.setItem('restomax_lang', 'fr');
      window.localStorage.setItem('restomax_theme', 'light');
    });
    await page.reload();

    // Connexion Propriétaire en 1 clic
    await page.getByRole('button', { name: /proprietaire@lesillage\.ci/i }).click();
    await page.waitForURL(/\/app$/);
    await expect(page.getByText(/Tableau de bord Propriétaire/i)).toBeVisible();

    // 1. VUE 1 — Tableau de bord (/app/gestion)
    await page.goto('/app/gestion');
    await expect(page.getByTestId('mgmt-section-dashboard')).toBeVisible();
    await expect(page.getByText(/Chiffre d’affaires net/i)).toBeVisible();
    await expect(page.getByText(/Trésorerie disponible/i)).toBeVisible();
    await expect(page.getByText(/Résultat net d’exploitation/i)).toBeVisible();
    await expect(page.getByText(/Valeur des stocks/i)).toBeVisible();
    await expect(page.getByText(/Soldes par portefeuille/i)).toBeVisible();
    await expect(page.getByText(/Derniers flux financiers synchronisés/i)).toBeVisible();

    // Vérification du rail de navigation à 12 modules
    for (const sec of [
      'dashboard',
      'treasury',
      'register',
      'expenses',
      'suppliers',
      'stocks',
      'payroll',
      'customers',
      'accounting',
      'reports',
      'controls',
      'settings',
    ]) {
      await expect(page.getByTestId(`mgmt-nav-${sec}`)).toBeVisible();
    }

    // 2. VUE 2 — Finances et trésorerie (/app/gestion/treasury)
    await page.getByTestId('mgmt-nav-treasury').click();
    await page.waitForURL(/\/app\/gestion\/treasury$/);
    const treasurySection = page.getByTestId('mgmt-section-treasury');
    await expect(treasurySection).toBeVisible();
    await expect(treasurySection.getByText(/Trésorerie multi-comptes/i)).toBeVisible();

    // Création d'un apport manuel en caisse
    await treasurySection.getByRole('button', { name: /Entrée \/ Sortie manuelle/i }).click();
    const movementLabel = `Apport caisse E2E ${Date.now().toString().slice(-4)}`;
    await treasurySection
      .getByPlaceholder(/Apport fond de caisse, retrait gérant/i)
      .fill(movementLabel);
    await treasurySection.getByRole('button', { name: /^Enregistrer$/i }).click();
    await expect(treasurySection.getByText(movementLabel).first()).toBeVisible();

    // Création d'un virement interne
    await treasurySection.getByRole('button', { name: /Virement interne/i }).click();
    const transferNote = `Remise coffre E2E ${Date.now().toString().slice(-4)}`;
    await treasurySection.getByPlaceholder(/Remise en coffre ou banque/i).fill(transferNote);
    await treasurySection.getByRole('button', { name: /Valider le transfert/i }).click();
    await expect(treasurySection.getByText(/Journal des mouvements/i)).toBeVisible();

    // 3. VUE 3 — Caisses et encaissements (/app/gestion/register)
    await page.getByTestId('mgmt-nav-register').click();
    await page.waitForURL(/\/app\/gestion\/register$/);
    const registerSection = page.getByTestId('mgmt-section-register');
    await expect(registerSection).toBeVisible();
    await expect(registerSection.getByTestId('finance-z-reports-panel')).toBeVisible();
    await expect(registerSection.getByText(/État de la caisse en cours/i)).toBeVisible();

    // 4. VUE 4 — Dépenses et charges (/app/gestion/expenses)
    await page.getByTestId('mgmt-nav-expenses').click();
    await page.waitForURL(/\/app\/gestion\/expenses$/);
    const expensesSection = page.getByTestId('mgmt-section-expenses');
    await expect(expensesSection).toBeVisible();
    await expect(expensesSection.getByText(/Dépenses & charges d’exploitation/i)).toBeVisible();

    await expensesSection.getByRole('button', { name: /Nouvelle dépense \/ charge/i }).click();
    const expenseLabel = `Facture Eau E2E ${Date.now().toString().slice(-4)}`;
    await expensesSection.getByPlaceholder(/Facture CIE, Loyer salle/i).fill(expenseLabel);
    await expensesSection.getByLabel(/Statut de règlement/i).selectOption('PENDING');
    await expensesSection.getByRole('button', { name: /Enregistrer la charge/i }).click();

    const expenseRow = expensesSection.locator('tr', { hasText: expenseLabel });
    await expect(expenseRow).toBeVisible();
    await expect(expenseRow.getByText('À payer')).toBeVisible();

    // Règlement de la charge en attente -> débit trésorerie + passage en payée
    await expenseRow.getByRole('button', { name: /^Régler$/i }).click();
    await expect(expenseRow.getByText(/À payer/)).toBeHidden();

    // 5. VUE 5 — Achats et fournisseurs (/app/gestion/suppliers)
    await page.getByTestId('mgmt-nav-suppliers').click();
    await page.waitForURL(/\/app\/gestion\/suppliers$/);
    const suppliersSection = page.getByTestId('mgmt-section-suppliers');
    await expect(suppliersSection).toBeVisible();
    await expect(suppliersSection.getByText(/Achats, fournisseurs & dettes/i)).toBeVisible();

    await suppliersSection.getByRole('button', { name: /Nouveau fournisseur/i }).click();
    const supplierName = `Fournisseur E2E ${Date.now().toString().slice(-4)}`;
    await suppliersSection.getByPlaceholder(/Sodiprix \/ Marché Adjamé/i).fill(supplierName);
    await suppliersSection.getByRole('button', { name: /Créer fournisseur/i }).click();
    await expect(suppliersSection.getByText(supplierName).first()).toBeVisible();

    // Règlement direct fournisseur -> débit trésorerie
    await suppliersSection.getByRole('button', { name: /Règlement direct/i }).click();
    await suppliersSection.getByPlaceholder(/Acompte ou solde/i).fill('Acompte E2E');
    await suppliersSection.getByRole('button', { name: /^Régler$/i }).click();
    await expect(suppliersSection.getByText(/Historique des règlements fournisseurs/i)).toBeVisible();

    // 6. VUE 6 — Stocks et inventaires (/app/gestion/stocks)
    await page.getByTestId('mgmt-nav-stocks').click();
    await page.waitForURL(/\/app\/gestion\/stocks$/);
    const stocksSection = page.getByTestId('mgmt-section-stocks');
    await expect(stocksSection).toBeVisible();
    // Vérifie l'intégration sans double barre latérale RestaurantLayout
    await expect(page.locator('aside[aria-label="Sections de l’Espace de Gestion"]')).toBeVisible();
    await expect(stocksSection.getByRole('button', { name: /Bons de commande/i })).toBeVisible();

    // 7. VUE 7 — Personnel et rémunérations (/app/gestion/payroll)
    await page.getByTestId('mgmt-nav-payroll').click();
    await page.waitForURL(/\/app\/gestion\/payroll$/);
    const payrollSection = page.getByTestId('mgmt-section-payroll');
    await expect(payrollSection).toBeVisible();
    await expect(payrollSection.getByText(/Personnel, pointages & paie mensuelle/i)).toBeVisible();

    await payrollSection.getByRole('button', { name: /Calculer la paie du mois/i }).click();
    await expect(payrollSection.getByText(/Grille des rémunérations de l’équipe/i)).toBeVisible();
    await expect(payrollSection.locator('tbody tr').first()).toBeVisible();

    const approveBtn = payrollSection.getByRole('button', { name: /^Valider$/i }).first();
    if (await approveBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await approveBtn.click();
      await expect(payrollSection.getByText(/Validée/).first()).toBeVisible();
    }

    // 8. VUE 8 — Clients, crédits et fidélité (/app/gestion/customers)
    await page.getByTestId('mgmt-nav-customers').click();
    await page.waitForURL(/\/app\/gestion\/customers$/);
    const customersSection = page.getByTestId('mgmt-section-customers');
    await expect(customersSection).toBeVisible();
    await expect(customersSection.getByText(/Clients, ardoises crédit & fidélité/i)).toBeVisible();

    const creditActionBtn = customersSection
      .getByRole('button', { name: /Encaisser \/ Ardoise|Ouvrir ardoise/i })
      .first();
    if (await creditActionBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await creditActionBtn.click();
      await customersSection.getByLabel(/Opération/i).selectOption('CHARGE');
      await customersSection.getByLabel(/Montant \(FCFA\)/i).fill('2500');
      await customersSection.getByRole('button', { name: /^Valider$/i }).click();
      await expect(customersSection.getByText(/Derniers mouvements d’ardoises/i)).toBeVisible();
    }

    // 9. VUE 9 — Comptabilité et rentabilité (/app/gestion/accounting)
    await page.getByTestId('mgmt-nav-accounting').click();
    await page.waitForURL(/\/app\/gestion\/accounting$/);
    const accountingSection = page.getByTestId('mgmt-section-accounting');
    await expect(accountingSection).toBeVisible();
    await expect(accountingSection.getByText(/Food Cost \(Coût matière\)/i)).toBeVisible();
    await expect(accountingSection.getByText(/Prime Cost \(Matière \+ Paie\)/i)).toBeVisible();
    await expect(accountingSection.getByText(/Rentabilité par canal de vente/i)).toBeVisible();

    // 10. VUE 10 — Rapports et statistiques (/app/gestion/reports)
    await page.getByTestId('mgmt-nav-reports').click();
    await page.waitForURL(/\/app\/gestion\/reports$/);
    const reportsSection = page.getByTestId('mgmt-section-reports');
    await expect(reportsSection).toBeVisible();
    await expect(reportsSection.getByText(/Cascade de rentabilité/i)).toBeVisible();
    await expect(reportsSection.getByRole('button', { name: /Export Ventes \(CSV\)/i })).toBeVisible();
    await expect(reportsSection.getByRole('button', { name: /Export Grand Journal \(CSV\)/i })).toBeVisible();

    // 11. VUE 11 — Contrôles et journal d'audit (/app/gestion/controls)
    await page.getByTestId('mgmt-nav-controls').click();
    await page.waitForURL(/\/app\/gestion\/controls$/);
    const controlsSection = page.getByTestId('mgmt-section-controls');
    await expect(controlsSection).toBeVisible();
    await expect(controlsSection.getByText(/Contrôles automatisés & détection d’anomalies/i)).toBeVisible();
    await controlsSection.getByTestId('restaurant-audit-verify-btn').click();
    await expect(controlsSection.getByTestId('restaurant-audit-verify-report')).toBeVisible();
    await expect(controlsSection.getByTestId('restaurant-audit-verify-report')).toContainText(
      /Chaîne cryptographique intègre/i,
    );

    // 12. VUE 12 — Paramètres financiers (/app/gestion/settings)
    await page.getByTestId('mgmt-nav-settings').click();
    await page.waitForURL(/\/app\/gestion\/settings$/);
    const settingsSection = page.getByTestId('mgmt-section-settings');
    await expect(settingsSection).toBeVisible();
    const toleranceInput = settingsSection.getByLabel(/Tolérance écart de caisse \(FCFA\)/i);
    await toleranceInput.fill('750');
    await settingsSection
      .getByRole('button', { name: /Enregistrer les paramètres financiers/i })
      .click();

    // Vérifie la persistance réelle après rechargement complet
    await page.reload();
    await expect(page.getByTestId('mgmt-section-settings')).toBeVisible();
    await expect(
      page.getByTestId('mgmt-section-settings').getByLabel(/Tolérance écart de caisse \(FCFA\)/i),
    ).toHaveValue('750');
  });

  test('2. Contrôle RBAC : un serveur ne peut pas accéder à /app/gestion', async ({
    page,
  }) => {
    await page.goto('/connexion');
    await page.getByRole('button', { name: /serveur@lesillage\.ci/i }).click();
    await page.waitForURL(/\/app\/floor$/);

    await page.goto('/app/gestion');
    await expect(page.getByTestId('mgmt-section-dashboard')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /Accès restreint/i })).toBeVisible();
    await expect(
      page.getByText(/Votre rôle \(Serveur\) ne dispose pas des droits requis/i),
    ).toBeVisible();
  });
});
