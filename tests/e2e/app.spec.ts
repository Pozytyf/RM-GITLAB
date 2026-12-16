import { expect, test } from '@playwright/test';

test.describe('Resto’MAX End-to-End Browser Journeys', () => {
  test('1. Marketing FR/EN switcher & secondary pages render translated copy cleanly', async ({
    page,
  }) => {
    await page.goto('/');
    await page.evaluate(() => window.localStorage.setItem('restomax_lang', 'fr'));
    await page.reload();

    await expect(
      page.getByRole('heading', {
        name: /Votre restaurant\. Votre équipe\./i,
      }),
    ).toBeVisible();

    // Toggle to English via header language switcher
    await page.getByTestId('lang-btn-en').first().click();

    await expect(
      page.getByRole('heading', {
        name: /Your restaurant\. Your team\. Your performance/i,
      }),
    ).toBeVisible();

    // Navigate to Features secondary page in English
    await page.goto('/fonctionnalites');
    await expect(
      page.getByRole('heading', {
        name: /Every operational tool unified in one platform/i,
      }),
    ).toBeVisible();
    await expect(page.getByText('06. Inventory & Recipes')).toBeVisible();

    // Navigate to Pricing & FAQ in English
    await page.goto('/tarifs');
    await expect(
      page.getByRole('heading', {
        name: /Plans tailored to the size of your venue/i,
      }),
    ).toBeVisible();

    await page.goto('/faq');
    await expect(
      page.getByRole('heading', {
        name: /Frequently asked questions about Resto’MAX/i,
      }),
    ).toBeVisible();

    // Switch back to FR
    await page.getByTestId('lang-btn-fr').first().click();
    await expect(
      page.getByRole('heading', {
        name: /Questions fréquentes sur Resto’MAX/i,
      }),
    ).toBeVisible();
  });

  test('2. Customer QR portal dark mode toggle + order submission -> live delivery tracker', async ({
    page,
  }) => {
    await page.goto('/q/sillage-table-01-v1');
    await page.evaluate(() => {
      window.localStorage.setItem('restomax_lang', 'fr');
      window.localStorage.setItem('restomax_theme', 'light');
    });
    await page.reload();

    await expect(page.getByText('Le Sillage Lagune')).toBeVisible();

    // Toggle dark mode on QR Menu
    const themeBtn = page
      .locator('button[aria-label*="sombre"], button[aria-label*="clair"]')
      .first();
    await themeBtn.click();
    await expect(page.locator('html')).toHaveClass(/dark/);

    // Add Bissap or first available dish
    const addBtn = page.getByRole('button', { name: /Ajouter/i }).first();
    await addBtn.click();

    // If options modal opens, click "Ajouter au panier"
    const modalAdd = page.getByRole('button', { name: /Ajouter au panier/i });
    if (await modalAdd.isVisible({ timeout: 1500 }).catch(() => false)) {
      await modalAdd.click();
    }

    // Open cart drawer & submit order
    await page.getByRole('button', { name: /Voir mon panier/i }).click();
    await page.getByPlaceholder(/Votre prénom/i).fill('Client E2E');
    await page.getByRole('button', { name: /Confirmer la commande/i }).click();

    // Redirected to live delivery tracking page while preserving dark mode
    await page.waitForURL(/\/q\/sillage-table-01-v1\/suivi\//);
    await expect(page.getByText(/Suivi de livraison/i)).toBeVisible();
    await expect(page.locator('html')).toHaveClass(/dark/);
  });

  test('3. Restaurant Owner flow: Recipe Editor, Stocks SMTP preview, Settings ESC/POS test, POS shortcuts & KDS grouping', async ({
    page,
  }) => {
    await page.goto('/connexion');
    await page.evaluate(() => {
      window.localStorage.setItem('restomax_lang', 'fr');
      window.localStorage.setItem('restomax_theme', 'light');
    });
    await page.reload();

    // 1-click demo login as Owner
    await page.getByRole('button', { name: /proprietaire@lesillage\.ci/i }).click();
    await page.waitForURL(/\/app$/);
    await expect(page.getByText(/Tableau de bord Propriétaire/i)).toBeVisible();

    // Verify reorganized restaurant sidebar sections & QuickActions banner on dashboard
    await expect(page.getByTestId('quick-actions-banner')).toBeVisible();
    await expect(page.getByTestId('quick-action-new-order')).toBeVisible();
    await expect(page.getByTestId('quick-action-quick-checkout')).toBeVisible();
    await expect(page.getByTestId('quick-action-tables-management')).toBeVisible();
    await expect(page.getByTestId('quick-action-stock-alerts')).toBeVisible();
    await expect(page.getByTestId('nav-section-service')).toBeVisible();
    await expect(page.getByTestId('nav-section-catalogAndGuests')).toBeVisible();
    await expect(page.getByTestId('nav-section-management')).toBeVisible();

    // Verify modular summary cards: Daily Revenue, Active Orders, Stock Alerts + Customize toggle
    await expect(page.getByTestId('summary-card-daily-revenue')).toBeVisible();
    await expect(page.getByTestId('summary-card-active-orders')).toBeVisible();
    await expect(page.getByTestId('summary-card-stock-alerts')).toBeVisible();

    await page.getByTestId('dashboard-customize-btn').click();
    await expect(page.getByTestId('dashboard-widget-customizer')).toBeVisible();
    await expect(page.getByTestId('widget-toggle-quick-actions')).toBeVisible();
    await page.getByTestId('widget-toggle-quick-actions').click();
    await expect(page.getByTestId('quick-actions-banner')).toBeHidden();
    await page.getByTestId('widget-toggle-quick-actions').click();
    await expect(page.getByTestId('quick-actions-banner')).toBeVisible();
    await page.getByTestId('widget-toggle-stock-alerts').click();
    await expect(page.getByTestId('summary-card-stock-alerts')).toBeHidden();
    await page.getByTestId('widget-toggle-stock-alerts').click();
    await expect(page.getByTestId('summary-card-stock-alerts')).toBeVisible();
    await page.getByTestId('dashboard-customize-btn').click();

    // Toggle dark mode in Restaurant portal
    const restoThemeBtn = page
      .locator('button[aria-label*="sombre"], button[aria-label*="clair"]')
      .first();
    await restoThemeBtn.click();
    await expect(page.locator('html')).toHaveClass(/dark/);

    // Open Menu Catalog -> Complete Item Sheet with Photo Upload & Recipe Editor modal
    await page.goto('/app/menu');
    await expect(page.getByTestId('quick-actions-banner')).toHaveCount(0);
    await page.getByTestId('menu-new-item-btn').click();
    await expect(page.getByTestId('menu-item-sheet-modal')).toBeVisible();
    await page.getByTestId('item-name-input').fill('Brochette E2E Photo');
    await page
      .getByTestId('item-description-input')
      .fill('Brochettes grillées avec photo importée.');
    await page.getByTestId('item-price-input').fill('7500');
    await page.getByTestId('item-cost-input').fill('2500');
    await page.getByTestId('item-photo-file-input').setInputFiles({
      name: 'plat-test.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC',
        'base64',
      ),
    });
    await page.getByTestId('item-add-option-btn').click();
    await page
      .getByPlaceholder(/Ex : Supplément Alloco/i)
      .fill('Supplément Frites');
    await page.getByTestId('item-sheet-submit-btn').click();
    await expect(page.getByTestId('menu-item-sheet-modal')).toBeHidden();
    await expect(page.getByText('Brochette E2E Photo').first()).toBeVisible();

    await expect(page.getByTestId('recipe-btn-itm_poulet')).toBeVisible();
    await page.getByTestId('recipe-btn-itm_poulet').click();
    await expect(page.getByText(/Fiche technique : Poulet braisé/i)).toBeVisible();
    await page.getByRole('button', { name: /Enregistrer la fiche technique/i }).click();
    await expect(page.getByText(/Fiche technique : Poulet braisé/i)).toBeHidden();

    // Check Settings ESC/POS Thermal Printer test preview
    await page.goto('/app/settings');
    await expect(page.getByText(/Impression thermique dédiée \(ESC\/POS\)/i)).toBeVisible();
    await page.getByRole('button', { name: /Tester l’impression ESC\/POS/i }).click();
    await expect(page.getByText('TEST-ESCPOS')).toBeVisible();

    // Check Stocks SMTP Configuration panel & AUTO_ORDER badge visibility
    await page.goto('/app/stocks');
    await page.getByRole('button', { name: /Alertes auto/i }).click();
    await expect(page.getByText(/Serveur SMTP dédié de production/i)).toBeVisible();

    // POS Keyboard Shortcuts (F1, F3, F2) + Receipt Thermal Button
    await page.goto('/app/pos');
    await expect(page.getByTestId('pos-shortcuts-bar')).toBeVisible();

    // Press F1 -> focus customer name input & enter name
    await page.keyboard.press('F1');
    const customerInput = page.getByPlaceholder(/Nom client/i);
    await customerInput.fill('Client Raccourci');

    // Add first catalog item (confirming option modal if present), then test F3 cancel
    const firstDishCard = page.getByRole('button', { name: /Capitaine grillé/i }).first();
    await firstDishCard.click();
    const posOptionConfirm = page.getByRole('button', { name: /Ajouter au ticket/i });
    if (await posOptionConfirm.isVisible({ timeout: 1500 }).catch(() => false)) {
      await posOptionConfirm.click();
    }
    await expect(
      page
        .getByText(/1× Capitaine grillé/i)
        .or(page.getByText('Capitaine grillé & Attiéké').nth(1))
        .first(),
    ).toBeVisible();
    await page.keyboard.press('F3');

    // Re-add item and press F2 to submit & open payment modal, then F2 to confirm payment
    await firstDishCard.click();
    if (await posOptionConfirm.isVisible({ timeout: 1500 }).catch(() => false)) {
      await posOptionConfirm.click();
    }
    await page.keyboard.press('F2');
    await expect(page.getByRole('button', { name: /Valider l’encaissement/i })).toBeVisible();
    await page.keyboard.press('F2');

    // Receipt modal opens with ESC/POS thermal print button
    await expect(page.getByTestId('pos-thermal-print-btn')).toBeVisible();
    await page.getByTestId('pos-thermal-print-btn').click();
    await expect(page.getByText(/Aperçu prêt/i)).toBeVisible();
    await page.getByRole('button', { name: 'Fermer', exact: true }).first().click();

    // Check KDS Preparation Time visual grouping + Color-coded Status indicators + Table/Zone grouping
    await page.goto('/app/kitchen');
    await expect(page.getByTestId('kds-status-bar')).toBeVisible();
    await expect(page.getByTestId('kds-prep-time-board')).toBeVisible();
    // Empty time buckets are intentionally hidden; assert only that at least
    // one populated tier is rendered for the active station.
    await expect(page.locator('[data-testid^="kds-time-tier-"]').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Par table/i })).toBeVisible();
    await page.getByRole('button', { name: /Par zone/i }).click();
    await expect(
      page.getByText(/commande\(s\) · \d+ article\(s\)/i).first(),
    ).toBeVisible();

    // Check merged Floor & Tables + QR Codes Tables tab & /app/qr redirect
    await page.goto('/app/floor');
    await expect(page.getByTestId('floor-tab-tables')).toBeVisible();
    await expect(page.getByTestId('floor-tab-qr')).toBeVisible();
    await expect(page.locator('aside a[href="/app/qr"]')).toBeVisible();
    await expect(page.getByTestId('floor-tables-panel')).toBeVisible();
    await page.getByTestId('floor-tab-qr').click();
    await expect(page.getByTestId('qr-codes-panel')).toBeVisible();
    await page.goto('/app/qr');
    await page.waitForURL(/\/app\/floor\?tab=qr/);
    await expect(page.getByTestId('qr-codes-panel')).toBeVisible();
  });

  test('5. Waiter login opens the floor and the operational mobile service workspace', async ({
    page,
  }) => {
    await page.goto('/connexion');
    await page.getByRole('button', { name: /serveur@lesillage\.ci/i }).click();
    await page.waitForURL(/\/app\/floor$/);
    await expect(page.getByTestId('floor-tables-panel')).toBeVisible();

    await page.goto('/app/mobile/waiter');
    await expect(page.getByTestId('mobile-nav-tables')).toBeVisible();
    await expect(page.getByTestId('mobile-nav-order')).toBeVisible();
    await expect(page.getByTestId('mobile-nav-alerts')).toBeVisible();
    await expect(page.getByTestId('mobile-nav-pay')).toBeVisible();
  });

  test('6. Cashier login opens POS and the payment-first mobile workspace', async ({
    page,
  }) => {
    await page.goto('/connexion');
    await page.getByRole('button', { name: /caisse@lesillage\.ci/i }).click();
    await page.waitForURL(/\/app\/pos$/);
    await expect(page.getByTestId('pos-shortcuts-bar')).toBeVisible();

    await page.goto('/app/mobile/waiter?tab=pay');
    await expect(page.getByTestId('mobile-nav-pay')).toBeVisible();
  });

  test('7. Kitchen login opens the KDS web and tablet workspaces', async ({
    page,
  }) => {
    await page.goto('/connexion');
    await page.getByRole('button', { name: /cuisine@lesillage\.ci/i }).click();
    await page.waitForURL(/\/app\/kitchen$/);
    await expect(page.getByTestId('kds-status-bar')).toBeVisible();

    await page.goto('/app/mobile/kitchen');
    await expect(page.getByTestId('kitchen-tablet-page')).toBeVisible();
    await expect(page.getByTestId('tablet-kds-station-KITCHEN')).toBeVisible();
  });

  test('4. Super-Admin portal dark mode toggle & full EN/FR subpages', async ({
    page,
  }) => {
    await page.goto('/connexion');
    await page.evaluate(() => {
      window.localStorage.setItem('restomax_lang', 'en');
      window.localStorage.setItem('restomax_theme', 'light');
    });
    await page.reload();

    await page.getByRole('button', { name: /superadmin@restomax\.ci/i }).click();
    await page.waitForURL(/\/superadmin$/);
    await expect(page.getByText('Super Admin Dashboard')).toBeVisible();

    // Toggle dark mode in Super-Admin portal
    const saThemeBtn = page
      .locator('button[aria-label*="dark"], button[aria-label*="light"]')
      .first();
    await saThemeBtn.click();
    await expect(page.locator('html')).toHaveClass(/dark/);

    // Check translated Super-Admin subpages
    await page.goto('/superadmin/restaurants');
    await expect(page.getByRole('heading', { name: 'Client Restaurants' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Establishment' })).toBeVisible();

    await page.goto('/superadmin/settings');
    await expect(
      page.getByText('Public Contact Details & Regional Settings'),
    ).toBeVisible();
  });

  test('5. Staff simple username+password login (no email required for Waiter)', async ({
    page,
  }) => {
    await page.goto('/connexion');
    await page.evaluate(() => {
      window.localStorage.setItem('restomax_lang', 'fr');
      window.localStorage.setItem('restomax_theme', 'light');
    });
    await page.reload();

    // Owner logs in and creates a waiter with simple identifier + password (no email)
    await page.getByRole('button', { name: /proprietaire@lesillage\.ci/i }).click();
    await page.waitForURL(/\/app$/);

    await page.goto('/app/staff');
    await page.getByRole('button', { name: /Ajouter un employé/i }).click();
    await expect(page.getByTestId('staff-create-form')).toBeVisible();
    await expect(page.getByTestId('staff-username-input')).toBeVisible();

    const uniqueSuffix = Date.now().toString().slice(-5);
    const waiterUsername = `moussa.e2e.${uniqueSuffix}`;
    await page.getByPlaceholder(/Ex : Aya Kouamé/i).fill('Moussa Serveur E2E');
    await page.getByTestId('staff-username-input').fill(waiterUsername);
    await page.getByTestId('staff-password-input').fill('MoussaSecure#2026');
    await page.getByTestId('staff-create-submit').click();

    await expect(page.getByText(`@${waiterUsername}`)).toBeVisible();

    // Clear owner session and log in as the newly created waiter using username + password
    await page.context().clearCookies();
    await page.evaluate(() => {
      window.localStorage.clear();
      window.localStorage.setItem('restomax_lang', 'fr');
      window.localStorage.setItem('restomax_theme', 'light');
    });
    await page.goto('/connexion');

    await page.getByTestId('login-identifier-input').fill(waiterUsername);
    const pwdField = page.getByPlaceholder('••••••••');
    await pwdField.fill('MoussaSecure#2026');
    await expect(pwdField).toHaveAttribute('type', 'password');
    await page.getByTestId('login-password-toggle').click();
    await expect(pwdField).toHaveAttribute('type', 'text');
    await page.getByTestId('login-password-toggle').click();
    await expect(pwdField).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: /Se connecter/i }).click();

    await page.waitForURL(/\/app\/floor$/);
    await expect(page.getByTestId('floor-tables-panel')).toBeVisible();
  });

  test('6. Public Click & Collect restaurant chooser + Google Maps delivery address & coordinates order flow', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 5.3484, longitude: -4.0305 });

    await page.goto('/');
    await page.evaluate(() => {
      window.localStorage.setItem('restomax_lang', 'fr');
      window.localStorage.setItem('restomax_theme', 'light');
    });
    await page.reload();

    // 1. Click prominent Click & Collect menu access CTA from landing page
    await page.getByTestId('open-click-collect-btn').click();
    await page.waitForURL(/\/commander$/);
    await expect(page.getByTestId('click-collect-hub-page')).toBeVisible();

    // 2. Verify multiple restaurants are selectable & pick Le Sillage Lagune menu
    await expect(page.getByTestId('storefront-card-terrasse-du-plateau')).toBeVisible();
    await expect(page.getByTestId('storefront-card-le-sillage-lagune')).toBeVisible();
    await page.getByTestId('choose-restaurant-menu-le-sillage-lagune').click();
    await page.waitForURL(/\/c\/le-sillage-lagune/);

    await expect(page.getByTestId('switch-restaurant-btn')).toBeVisible();

    // 3. Switch channel to Delivery and add a menu item
    await page.getByTestId('channel-delivery-btn').click();
    await page.getByRole('button', { name: /Ajouter/i }).first().click();
    const modalAdd = page.getByRole('button', { name: /Ajouter au panier/i });
    if (await modalAdd.isVisible({ timeout: 1500 }).catch(() => false)) {
      await modalAdd.click();
    }

    // 4. Open checkout drawer, fill customer contact info, and use GPS Google Maps locator
    await page.getByTestId('storefront-open-cart-btn').click();
    await page.getByTestId('customer-name-input').fill('Kouadio E2E Livraison');
    await page.getByTestId('customer-phone-input').fill('0709080706');
    await page.getByTestId('customer-email-input').fill('kouadio.e2e@exemple.ci');

    await expect(page.getByTestId('google-maps-delivery-picker')).toBeVisible();
    await page.getByTestId('maps-geolocate-btn').click();
    await expect(page.getByTestId('delivery-coords-display')).toContainText(
      '5.34840, -4.03050',
    );
    await page
      .getByTestId('delivery-address-input')
      .fill('Plateau, Boulevard de la République, Immeuble Alpha 2000');

    await page.getByTestId('storefront-submit-order-btn').click();

    // 5. Redirected to storefront tracking page displaying delivery address, GPS & Google Maps link
    await page.waitForURL(/\/c\/le-sillage-lagune\/suivi\//);
    await expect(
      page.getByText(/Plateau, Boulevard de la République, Immeuble Alpha 2000/i),
    ).toBeVisible();
    await expect(page.getByText(/5\.34840, -4\.03050/)).toBeVisible();
    await expect(page.getByTestId('tracking-google-maps-link')).toBeVisible();
  });

  test('7. Showcase "Commander à livrer" CTA triggers delivery hub & dynamic distance-based fee calculation', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 5.38214, longitude: -3.98765 });

    await page.goto('/');
    await page.evaluate(() => {
      window.localStorage.setItem('restomax_lang', 'fr');
      window.localStorage.setItem('restomax_theme', 'light');
    });
    await page.reload();

    // 1. Click "Commander à livrer" button on showcase site
    await expect(page.getByTestId('open-delivery-btn')).toBeVisible();
    await page.getByTestId('open-delivery-btn').click();
    await page.waitForURL(/\/commander\?mode=delivery/);

    // 2. Delivery channel is pre-selected & dynamic distance rate shown; pick Le Sillage Lagune
    await expect(page.getByTestId('storefront-card-le-sillage-lagune')).toBeVisible();
    await page.getByTestId('choose-restaurant-menu-le-sillage-lagune').click();
    await page.waitForURL(/\/c\/le-sillage-lagune\?mode=delivery/);

    // 3. Add a dish and open checkout (Delivery channel preselected)
    await page.getByRole('button', { name: /Ajouter/i }).first().click();
    const modalAdd = page.getByRole('button', { name: /Ajouter au panier/i });
    if (await modalAdd.isVisible({ timeout: 1500 }).catch(() => false)) {
      await modalAdd.click();
    }
    await page.getByTestId('storefront-open-cart-btn').click();

    await page.getByTestId('customer-name-input').fill('Fatou Livraison Distance');
    await page.getByTestId('customer-phone-input').fill('0506070809');
    await page.getByTestId('maps-geolocate-btn').click();
    await page
      .getByTestId('delivery-address-input')
      .fill('Cocody Angré 8e Tranche, Carrefour Prière');

    // 4. Wait for dynamic distance quote calculation to appear with km & FCFA
    const quoteBox = page.getByTestId('delivery-quote-summary');
    await expect(quoteBox).toBeVisible();
    await expect(quoteBox).toContainText(/km/i);
    await expect(page.getByTestId('checkout-delivery-fee')).toContainText(/FCFA/i);

    await page.getByTestId('storefront-submit-order-btn').click();

    // 5. Tracking page renders computed distance & fee
    await page.waitForURL(/\/c\/le-sillage-lagune\/suivi\//);
    await expect(page.getByTestId('tracking-delivery-distance')).toContainText(/km/i);
    await expect(page.getByTestId('tracking-delivery-fee')).toContainText(/FCFA/i);
  });

  test('8. Restaurant logo integration (Settings -> Workspace -> POS Receipt) & A6 Chevalet QR print mode', async ({
    page,
  }) => {
    await page.goto('/connexion');
    await page.evaluate(() => {
      window.localStorage.setItem('restomax_lang', 'fr');
      window.localStorage.setItem('restomax_theme', 'light');
    });
    await page.reload();

    await page.getByRole('button', { name: /proprietaire@lesillage\.ci/i }).click();
    await page.waitForURL(/\/app$/);

    // 1. Upload valid PNG logo in Settings, save, and verify sidebar persistence after reload
    await page.goto('/app/settings');
    await expect(page.getByTestId('restaurant-logo-settings')).toBeVisible();
    await page.getByTestId('restaurant-logo-file-input').setInputFiles({
      name: 'sillage-logo.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      ),
    });
    await expect(page.getByTestId('restaurant-logo-preview')).toBeVisible();
    await page.locator('form button[type="submit"]').first().click();
    await expect(page.getByTestId('shell-restaurant-logo')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('shell-restaurant-logo')).toBeVisible();

    // 2. POS order + cash checkout shows restaurant logo inside receipt modal
    await page.goto('/app/pos');
    const firstDishCard = page
      .locator('[data-testid^="pos-menu-item-"], button:has-text("FCFA")')
      .first();
    await firstDishCard.click();
    const posOptionConfirm = page.getByRole('button', {
      name: /Ajouter à la commande/i,
    });
    if (await posOptionConfirm.isVisible({ timeout: 1500 }).catch(() => false)) {
      await posOptionConfirm.click();
    }
    await page.keyboard.press('F2');
    await expect(
      page.getByRole('button', { name: /Valider l’encaissement/i }),
    ).toBeVisible();
    await page.keyboard.press('F2');

    const receiptCard = page.getByTestId('pos-receipt-card');
    await expect(receiptCard).toBeVisible();
    await expect(receiptCard.getByTestId('receipt-restaurant-logo')).toBeVisible();
    await page.getByRole('button', { name: 'Fermer', exact: true }).first().click();

    // 3. QR Codes A6 Chevalet mode: preview cards, foldable tent, and scoped @page A6 print trigger
    await page.goto('/app/floor?tab=qr');
    await expect(page.getByTestId('qr-codes-panel')).toBeVisible();
    await expect(page.getByTestId('qr-chevalet-preview')).toBeVisible();
    const firstChevalet = page.locator('[data-testid^="qr-chevalet-card-"]').first();
    await expect(firstChevalet).toBeVisible();
    await expect(firstChevalet.locator('img').first()).toBeVisible();
    await expect(firstChevalet).toContainText(/Scannez pour consulter la carte/i);

    // Enable foldable recto-verso tent mode
    await page.getByTestId('qr-chevalet-foldable-toggle').check();
    await expect(firstChevalet).toContainText(/Pliage chevalet A6/i);

    // Mock window.print and capture printMode + injected @page A6 rule synchronously during call
    await page.evaluate(() => {
      (window as unknown as { __capturedPrint?: { count: number; mode?: string; css?: string } }).__capturedPrint = {
        count: 0,
      };
      window.print = () => {
        const styleEl = document.querySelector('style[data-print-page="a6"]');
        (window as unknown as { __capturedPrint: { count: number; mode?: string; css?: string } }).__capturedPrint = {
          count: 1,
          mode: document.body.dataset.printMode,
          css: styleEl?.textContent || '',
        };
      };
    });

    await page.getByTestId('print-qr-chevalets-a6-btn').click();
    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            (
              window as unknown as {
                __capturedPrint?: { count: number; mode?: string; css?: string };
              }
            ).__capturedPrint?.count ?? 0,
        ),
      )
      .toBe(1);
    const capturedPrint = await page.evaluate(
      () => (window as unknown as { __capturedPrint: { count: number; mode?: string; css?: string } }).__capturedPrint,
    );
    expect(capturedPrint.mode).toBe('qr-chevalet-a6');
    expect(capturedPrint.css).toContain('105mm 148mm');

    // Clean up test logo in Settings so demo restaurant remains clean
    await page.goto('/app/settings');
    await page.getByTestId('restaurant-logo-clear-btn').click();
    await page.locator('form button[type="submit"]').first().click();
    await expect(page.getByTestId('shell-restaurant-logo-fallback')).toBeVisible();
  });

  test('9. Catalog item portions (Entier / Demi) configuration and POS portion ordering flow', async ({
    page,
  }) => {
    await page.goto('/connexion');
    await page.evaluate(() => {
      window.localStorage.setItem('restomax_lang', 'fr');
      window.localStorage.setItem('restomax_theme', 'light');
    });
    await page.reload();

    await page.getByRole('button', { name: /proprietaire@lesillage\.ci/i }).click();
    await page.waitForURL(/\/app$/);

    const uniqueItemName = `Kedjenou E2E ${Date.now().toString().slice(-4)}`;

    // 1. Create a dish with Entier (12 000 FCFA) and Demi (7 000 FCFA) portions
    await page.goto('/app/menu');
    await page.getByTestId('menu-new-item-btn').click();
    await expect(page.getByTestId('menu-item-sheet-modal')).toBeVisible();
    await page.getByTestId('item-name-input').fill(uniqueItemName);
    await page.getByTestId('item-price-input').fill('12000');
    await page.getByTestId('portion-preset-dish-btn').click();

    await expect(page.getByTestId('portion-label-0')).toHaveValue('Entier');
    await expect(page.getByTestId('portion-price-0')).toHaveValue('12000');
    await expect(page.getByTestId('portion-label-1')).toHaveValue('Demi');
    await expect(page.getByTestId('portion-price-1')).toHaveValue('7000');

    await page.getByTestId('item-sheet-submit-btn').click();
    await expect(page.getByTestId('menu-item-sheet-modal')).toBeHidden();

    // 2. Verify catalog card shows both configured portion tariffs
    await page.getByTestId('menu-catalog-search').fill(uniqueItemName);
    const createdCard = page.locator('[data-testid^="catalog-item-card-"]').filter({
      hasText: uniqueItemName,
    });
    await expect(createdCard).toBeVisible();
    await expect(createdCard).toContainText('Entier');
    await expect(createdCard).toContainText(/12[\s\u00a0\u202f]000 FCFA/);
    await expect(createdCard).toContainText('Demi');
    await expect(createdCard).toContainText(/7[\s\u00a0\u202f]000 FCFA/);

    // 3. Order Demi portion in POS and verify cart shows selected portion & price
    await page.goto('/app/pos');
    const searchPos = page.getByPlaceholder(/Rechercher/i).first();
    await searchPos.fill(uniqueItemName);
    const posCard = page
      .locator('[data-testid^="pos-menu-item-"]')
      .filter({ hasText: uniqueItemName })
      .first();
    await expect(posCard).toBeVisible();
    await posCard.click();

    const posModal = page.getByTestId('pos-option-modal');
    await expect(posModal).toBeVisible();
    await posModal.getByTestId('pos-portion-choice-Demi').click();
    await expect(posModal.getByTestId('pos-option-confirm-btn')).toContainText(
      /7[\s\u00a0\u202f]000 FCFA/,
    );
    await posModal.getByTestId('pos-option-confirm-btn').click();

    await expect(page.getByText(`${uniqueItemName} · Demi`)).toBeVisible();
    await expect(page.getByText(/7[\s\u00a0\u202f]000 FCFA/).first()).toBeVisible();

    // 4. Clean up test item from catalog
    await page.goto('/app/menu');
    await page.getByTestId('menu-catalog-search').fill(uniqueItemName);
    const cardToDelete = page.locator('[data-testid^="catalog-item-card-"]').filter({
      hasText: uniqueItemName,
    });
    await cardToDelete.locator('[data-testid^="delete-item-btn-"]').click();
    await cardToDelete.getByRole('button', { name: 'Confirmer' }).click();
    await expect(cardToDelete).toHaveCount(0);
  });
});

