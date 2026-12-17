import type { Knex } from 'knex';
import bcrypt from 'bcryptjs';
import { runWithBypassRls, withTransaction } from '../knex.ts';
import { isProductionLikeRuntime } from '../runtime.ts';

/**
 * Seed initial idempotent via Knex (compatible PostgreSQL & SQLite) :
 * crée les paramètres plateforme, offres SaaS, 3 tenants/restaurants de démo,
 * comptes RBAC, menu, tables, QR codes, commandes historiques/actives,
 * stocks, fiches techniques, clients, réservations, formules, promos et avis.
 */
export async function seedDatabaseIfEmpty(kx: Knex): Promise<void> {
  if (isProductionLikeRuntime()) {
    throw new Error('SECURITY: demo seed is disabled in production-like runtimes.');
  }
  await runWithBypassRls(async () => {
    await withTransaction(async (trx) => {
      const insideCount = await trx('users')
        .count<{ c: string | number }[]>('* as c')
        .first();
      if (Number(insideCount?.c || 0) > 0) return;

    const now = new Date().toISOString();
    const daysAgo = (d: number, hour = 12) => {
      const dt = new Date(Date.now() - d * 86400000);
      dt.setHours(hour, 15, 0, 0);
      return dt.toISOString();
    };
    const inDays = (d: number) =>
      new Date(Date.now() + d * 86400000).toISOString();

    // 1. Platform Settings
    await trx('platform_settings').insert([
      { key: 'contact_email', value: 'contact@restomax.ci', updated_at: now },
      { key: 'contact_phone', value: '+225 00 00 00 00 00 (Numéro de démonstration)', updated_at: now },
      { key: 'commercial_region', value: 'Abidjan, Côte d’Ivoire · Zone UEMOA', updated_at: now },
      { key: 'default_trial_days', value: '14', updated_at: now },
      { key: 'platform_currency', value: 'XOF', updated_at: now },
    ]).onConflict('key').ignore();

    // 2. Plans SaaS
    const plans = [
      {
        id: 'plan_essentiel',
        code: 'ESSENTIEL',
        name: 'Essentiel',
        tagline: 'Pour les maquis, cafés et petits restaurants en lancement',
        price_monthly_xof: 25000,
        price_yearly_xof: 250000,
        trial_days: 14,
        max_tables: 15,
        max_staff: 6,
        max_menu_items: 80,
        is_demo_pricing: 1,
        is_featured: 0,
        features_json: JSON.stringify([
          'Caisse POS tactile & reçus',
          'Gestion jusqu’à 15 tables',
          'Menu digital QR Code par table',
          'Suivi des commandes en temps réel',
          'Jusqu’à 6 comptes employés',
          'Support email en français',
        ]),
        active: 1,
        created_at: now,
      },
      {
        id: 'plan_pro',
        code: 'PROFESSIONNEL',
        name: 'Professionnel',
        tagline: 'Pour les restaurants structurés, lounges et brasseries',
        price_monthly_xof: 55000,
        price_yearly_xof: 550000,
        trial_days: 14,
        max_tables: 60,
        max_staff: 25,
        max_menu_items: 350,
        is_demo_pricing: 1,
        is_featured: 1,
        features_json: JSON.stringify([
          'Toutes les fonctions Essentiel',
          'Écrans KDS Cuisine & Bar séparés',
          'Gestion avancée des stocks & alertes',
          'Paiements partiels, partagés & Mobile Money / Carte en ligne',
          'Fidélité clients & réservations',
          'Rapports financiers & marges FCFA',
        ]),
        active: 1,
        created_at: now,
      },
      {
        id: 'plan_premium',
        code: 'PREMIUM',
        name: 'Premium',
        tagline: 'Pour les groupes multi-sites et établissements à fort volume',
        price_monthly_xof: 110000,
        price_yearly_xof: 1100000,
        trial_days: 14,
        max_tables: 250,
        max_staff: 100,
        max_menu_items: 1500,
        is_demo_pricing: 1,
        is_featured: 0,
        features_json: JSON.stringify([
          'Toutes les fonctions Professionnel',
          'Tables, personnel & catalogue étendus',
          'Permissions granulaires personnalisées',
          'Exports comptables & audit sécurité complet',
          'Accompagnement déploiement prioritaire',
          'API & intégrations marchandes dédiées',
        ]),
        active: 1,
        created_at: now,
      },
    ];
    await trx('plans').insert(plans).onConflict('id').ignore();

    // 3. Tenants & Restaurants (tenants doit exister avant users pour respecter FK users.tenant_id)
    const resto1Id = 'rest_sillage_01';
    const resto2Id = 'rest_plateau_02';
    const resto3Id = 'rest_bassam_03';

    const tenantRecords = [
      {
        id: resto1Id,
        name: 'Le Sillage Lagune (Démo)',
        slug: 'le-sillage-lagune',
        email: 'direction@lesillage-demo.ci',
        phone: '+225 07 00 00 01 01',
        address: 'Boulevard Lagunaire, Zone 4 (Adresse démo)',
        city: 'Abidjan',
        country: "Côte d'Ivoire",
        currency: 'XOF',
        timezone: 'Africa/Abidjan',
        tax_rate_percent: 18,
        service_fee_percent: 0,
        opening_hours: '11:00 - 00:00',
        payment_mode: 'TEST',
        status: 'ACTIVE',
        created_at: daysAgo(45),
      },
      {
        id: resto2Id,
        name: 'La Terrasse du Plateau (Démo)',
        slug: 'terrasse-du-plateau',
        email: 'contact@terrasse-demo.ci',
        phone: '+225 05 00 00 02 02',
        address: 'Avenue Chardy, Plateau (Adresse démo)',
        city: 'Abidjan',
        country: "Côte d'Ivoire",
        currency: 'XOF',
        timezone: 'Africa/Abidjan',
        tax_rate_percent: 18,
        service_fee_percent: 0,
        opening_hours: '07:30 - 22:30',
        payment_mode: 'TEST',
        status: 'TRIAL',
        created_at: daysAgo(6),
      },
      {
        id: resto3Id,
        name: 'Bistro Océan Bassam (Démo)',
        slug: 'bistro-ocean-bassam',
        email: 'ocean@bassam-demo.ci',
        phone: '+225 01 00 00 03 03',
        address: 'Quartier France (Adresse démo)',
        city: 'Grand-Bassam',
        country: "Côte d'Ivoire",
        currency: 'XOF',
        timezone: 'Africa/Abidjan',
        tax_rate_percent: 18,
        service_fee_percent: 5,
        opening_hours: '10:00 - 23:00',
        payment_mode: 'TEST',
        status: 'SUSPENDED',
        created_at: daysAgo(70),
      },
    ];

    await trx('tenants').insert(tenantRecords).onConflict('id').ignore();

    await trx('restaurants')
      .insert([
        {
          ...tenantRecords[0],
          latitude: 5.2917,
          longitude: -3.9969,
          delivery_base_fee_xof: 1000,
          delivery_per_km_xof: 300,
          delivery_max_km: 25,
          reservation_enabled: 1,
          reservation_deposit_xof: 10000,
          reservation_conditions:
            'Acompte de 10 000 FCFA déduit de votre addition finale. Table garantie 20 min après l’heure réservée. Annulation sans frais jusqu’à 3h avant l’arrivée.',
        },
        {
          ...tenantRecords[1],
          latitude: 5.3235,
          longitude: -4.0205,
          delivery_base_fee_xof: 1000,
          delivery_per_km_xof: 300,
          delivery_max_km: 25,
          reservation_enabled: 1,
          reservation_deposit_xof: 5000,
          reservation_conditions:
            'Acompte de 5 000 FCFA déduit de votre addition. Maintien de table 15 minutes. Annulation ou report gratuit jusqu’à 2h avant le service.',
        },
        {
          ...tenantRecords[2],
          latitude: 5.2094,
          longitude: -3.7388,
          delivery_base_fee_xof: 1000,
          delivery_per_km_xof: 300,
          delivery_max_km: 25,
          reservation_enabled: 1,
          reservation_deposit_xof: 5000,
          reservation_conditions:
            'Acompte de 5 000 FCFA déduit de la note finale. Retard toléré : 20 min.',
        },
      ])
      .onConflict('id')
      .ignore();

    // 4. Users & Restaurant Members
    const demoPassHash = bcrypt.hashSync('RestoMax2026!', 10);
    const demoPinHash = bcrypt.hashSync('1234', 10);

    await trx('users')
      .insert([
        {
          id: 'usr_superadmin',
          tenant_id: null,
          email: 'superadmin@restomax.ci',
          password_hash: demoPassHash,
          full_name: 'Amadou Koné',
          phone: '+225 07 00 00 00 01',
          role: 'SUPER_ADMIN',
          global_role: 'SUPER_ADMIN',
          permissions_json: '[]',
          status: 'ACTIVE',
          email_verified: 1,
          email_verified_at: now,
          pin_hash: null,
          created_at: daysAgo(90),
        },
        {
          id: 'usr_owner_1',
          tenant_id: resto1Id,
          email: 'proprietaire@lesillage.ci',
          password_hash: demoPassHash,
          full_name: 'Awa Touré',
          phone: '+225 07 00 00 01 10',
          role: 'OWNER',
          global_role: 'USER',
          permissions_json: '[]',
          status: 'ACTIVE',
          email_verified: 1,
          email_verified_at: now,
          pin_hash: demoPinHash,
          created_at: daysAgo(45),
        },
        {
          id: 'usr_manager_1',
          tenant_id: resto1Id,
          email: 'manager@lesillage.ci',
          password_hash: demoPassHash,
          full_name: 'Jean-Marc Kouassi',
          phone: '+225 07 00 00 01 11',
          role: 'MANAGER',
          global_role: 'USER',
          permissions_json: '[]',
          status: 'ACTIVE',
          email_verified: 1,
          email_verified_at: now,
          pin_hash: demoPinHash,
          created_at: daysAgo(40),
        },
        {
          id: 'usr_cashier_1',
          tenant_id: resto1Id,
          email: 'caisse@lesillage.ci',
          password_hash: demoPassHash,
          full_name: 'Mariam Bamba',
          phone: '+225 07 00 00 01 12',
          role: 'CASHIER',
          global_role: 'USER',
          permissions_json: '[]',
          status: 'ACTIVE',
          email_verified: 1,
          email_verified_at: now,
          pin_hash: demoPinHash,
          created_at: daysAgo(35),
        },
        {
          id: 'usr_waiter_1',
          tenant_id: resto1Id,
          email: 'serveur@lesillage.ci',
          password_hash: demoPassHash,
          full_name: 'Cédric Yao',
          phone: '+225 07 00 00 01 13',
          role: 'WAITER',
          global_role: 'USER',
          permissions_json: '[]',
          status: 'ACTIVE',
          email_verified: 1,
          email_verified_at: now,
          pin_hash: demoPinHash,
          created_at: daysAgo(30),
        },
        {
          id: 'usr_kitchen_1',
          tenant_id: resto1Id,
          email: 'cuisine@lesillage.ci',
          password_hash: demoPassHash,
          full_name: 'Chef Ibrahim Diallo',
          phone: '+225 07 00 00 01 14',
          role: 'KITCHEN_BAR',
          global_role: 'USER',
          permissions_json: '[]',
          status: 'ACTIVE',
          email_verified: 1,
          email_verified_at: now,
          pin_hash: demoPinHash,
          created_at: daysAgo(30),
        },
        {
          id: 'usr_owner_2',
          tenant_id: resto2Id,
          email: 'proprietaire@terrasse.ci',
          password_hash: demoPassHash,
          full_name: 'Fatoumata Coulibaly',
          phone: '+225 05 00 00 02 10',
          role: 'OWNER',
          global_role: 'USER',
          permissions_json: '[]',
          status: 'ACTIVE',
          email_verified: 1,
          email_verified_at: now,
          pin_hash: demoPinHash,
          created_at: daysAgo(6),
        },
        {
          id: 'usr_owner_3',
          tenant_id: resto3Id,
          email: 'proprietaire@bassam.ci',
          password_hash: demoPassHash,
          full_name: 'Koffi Mensah',
          phone: '+225 01 00 00 03 10',
          role: 'OWNER',
          global_role: 'USER',
          permissions_json: '[]',
          status: 'ACTIVE',
          email_verified: 1,
          email_verified_at: now,
          pin_hash: demoPinHash,
          created_at: daysAgo(70),
        },
      ])
      .onConflict('id')
      .ignore();

    await trx('restaurant_members')
      .insert([
        { id: 'mem_1', restaurant_id: resto1Id, user_id: 'usr_owner_1', role: 'OWNER', custom_permissions_json: '[]', status: 'ACTIVE', created_at: daysAgo(45) },
        { id: 'mem_2', restaurant_id: resto1Id, user_id: 'usr_manager_1', role: 'MANAGER', custom_permissions_json: '[]', status: 'ACTIVE', created_at: daysAgo(40) },
        { id: 'mem_3', restaurant_id: resto1Id, user_id: 'usr_cashier_1', role: 'CASHIER', custom_permissions_json: '[]', status: 'ACTIVE', created_at: daysAgo(35) },
        { id: 'mem_4', restaurant_id: resto1Id, user_id: 'usr_waiter_1', role: 'WAITER', custom_permissions_json: '[]', status: 'ACTIVE', created_at: daysAgo(30) },
        { id: 'mem_5', restaurant_id: resto1Id, user_id: 'usr_kitchen_1', role: 'KITCHEN_BAR', custom_permissions_json: '[]', status: 'ACTIVE', created_at: daysAgo(30) },
        { id: 'mem_6', restaurant_id: resto2Id, user_id: 'usr_owner_2', role: 'OWNER', custom_permissions_json: '[]', status: 'ACTIVE', created_at: daysAgo(6) },
        { id: 'mem_7', restaurant_id: resto3Id, user_id: 'usr_owner_3', role: 'OWNER', custom_permissions_json: '[]', status: 'ACTIVE', created_at: daysAgo(70) },
      ])
      .onConflict('id')
      .ignore();

    // 5. Subscriptions & Platform Invoices
    await trx('subscriptions')
      .insert([
        { id: 'sub_1', restaurant_id: resto1Id, plan_id: 'plan_pro', billing_cycle: 'MONTHLY', status: 'ACTIVE', trial_ends_at: null, current_period_start: daysAgo(15), current_period_end: inDays(15), created_at: daysAgo(45) },
        { id: 'sub_2', restaurant_id: resto2Id, plan_id: 'plan_essentiel', billing_cycle: 'MONTHLY', status: 'TRIAL', trial_ends_at: inDays(8), current_period_start: daysAgo(6), current_period_end: inDays(8), created_at: daysAgo(6) },
        { id: 'sub_3', restaurant_id: resto3Id, plan_id: 'plan_pro', billing_cycle: 'MONTHLY', status: 'PAST_DUE', trial_ends_at: null, current_period_start: daysAgo(40), current_period_end: daysAgo(10), created_at: daysAgo(70) },
      ])
      .onConflict('id')
      .ignore();

    await trx('platform_invoices')
      .insert([
        { id: 'pinv_1', invoice_number: 'RMX-2026-0001', restaurant_id: resto1Id, subscription_id: 'sub_1', amount_xof: 55000, status: 'PAID', payment_method: 'WAVE', mode: 'TEST', paid_at: daysAgo(45), created_at: daysAgo(45) },
        { id: 'pinv_2', invoice_number: 'RMX-2026-0002', restaurant_id: resto1Id, subscription_id: 'sub_1', amount_xof: 55000, status: 'PAID', payment_method: 'ORANGE_MONEY', mode: 'TEST', paid_at: daysAgo(15), created_at: daysAgo(15) },
        { id: 'pinv_3', invoice_number: 'RMX-2026-0003', restaurant_id: resto3Id, subscription_id: 'sub_3', amount_xof: 55000, status: 'PENDING', payment_method: 'MTN_MOMO', mode: 'TEST', paid_at: null, created_at: daysAgo(10) },
      ])
      .onConflict('id')
      .ignore();

    // 6. Menu Categories & Items
    await trx('menu_categories')
      .insert([
        { id: 'cat_plats', restaurant_id: resto1Id, name: 'Plats Signature', station: 'KITCHEN', sort_order: 1, active: 1 },
        { id: 'cat_grillades', restaurant_id: resto1Id, name: 'Grillades & Braises', station: 'KITCHEN', sort_order: 2, active: 1 },
        { id: 'cat_entrees', restaurant_id: resto1Id, name: 'Entrées & Accompagnements', station: 'KITCHEN', sort_order: 3, active: 1 },
        { id: 'cat_boissons', restaurant_id: resto1Id, name: 'Bar & Cocktails', station: 'BAR', sort_order: 4, active: 1 },
        { id: 'cat_r2_plats', restaurant_id: resto2Id, name: 'Menu Midi', station: 'KITCHEN', sort_order: 1, active: 1 },
      ])
      .onConflict('id')
      .ignore();

    const capitaineOptionGroups = JSON.stringify([
      {
        id: 'grp_accompagnement',
        name: 'Accompagnement principal',
        required: false,
        multiple: false,
        choices: [
          { id: 'opt_attieke', label: 'Attiéké frais (inclus)', priceDeltaXof: 0 },
          { id: 'opt_alloco_sup', label: 'Portion Alloco doré', priceDeltaXof: 1000 },
        ],
      },
      {
        id: 'grp_supplements',
        name: 'Sauces & Suppléments',
        required: false,
        multiple: true,
        choices: [
          { id: 'opt_piment', label: 'Piment vert maison', priceDeltaXof: 0 },
          { id: 'opt_oignons', label: 'Condiment oignons & tomates', priceDeltaXof: 500 },
        ],
      },
    ]);

    await trx('menu_items')
      .insert([
        {
          id: 'itm_capitaine',
          restaurant_id: resto1Id,
          category_id: 'cat_plats',
          name: 'Capitaine grillé & Attiéké',
          description: 'Filet de capitaine frais mariné aux herbes, attiéké doré, alloco croustillant et sauce tomate fraîche.',
          price_xof: 12500,
          cost_price_xof: 4800,
          image_url: '/src/assets/images/dish_capitaine_attieke_1795030466633.jpg',
          available: 1,
          sort_order: 1,
          options_json: JSON.stringify([
            { id: 'opt_piment_doux', label: 'Piment à part', priceDeltaXof: 0 },
            { id: 'opt_extra_alloco', label: 'Supplément Alloco', priceDeltaXof: 1500 },
          ]),
          option_groups_json: capitaineOptionGroups,
          created_at: daysAgo(40),
        },
        {
          id: 'itm_poulet',
          restaurant_id: resto1Id,
          category_id: 'cat_grillades',
          name: 'Poulet braisé aux épices',
          description: 'Cuisse de poulet fermier grillée au charbon de bois, pommes grenailles rôties et sauce poivre.',
          price_xof: 9500,
          cost_price_xof: 3600,
          image_url: '/src/assets/images/dish_poulet_braise_1795030475827.jpg',
          available: 1,
          sort_order: 2,
          options_json: JSON.stringify([
            { id: 'opt_attieke', label: 'Accompagnement Attiéké', priceDeltaXof: 1000 },
            { id: 'opt_frites', label: 'Accompagnement Frites maison', priceDeltaXof: 1000 },
          ]),
          option_groups_json: '[]',
          created_at: daysAgo(40),
        },
        {
          id: 'itm_kedjenou',
          restaurant_id: resto1Id,
          category_id: 'cat_plats',
          name: 'Kedjenou de pintade',
          description: 'Mijoté traditionnel en canari aux légumes du marché, gingembre frais et riz parfumé.',
          price_xof: 14000,
          cost_price_xof: 5500,
          image_url: null,
          available: 1,
          sort_order: 3,
          options_json: JSON.stringify([{ id: 'opt_riz_extra', label: 'Portion riz supplémentaire', priceDeltaXof: 1500 }]),
          option_groups_json: '[]',
          created_at: daysAgo(40),
        },
        {
          id: 'itm_brochettes',
          restaurant_id: resto1Id,
          category_id: 'cat_grillades',
          name: 'Brochettes de bœuf filet',
          description: 'Tendres cubes de filet de bœuf marinés au soja et kankankan, oignons confits.',
          price_xof: 11000,
          cost_price_xof: 4500,
          image_url: null,
          available: 1,
          sort_order: 4,
          options_json: JSON.stringify([
            { id: 'opt_saignant', label: 'Cuisson saignante', priceDeltaXof: 0 },
            { id: 'opt_bien_cuit', label: 'Bien cuit', priceDeltaXof: 0 },
          ]),
          option_groups_json: '[]',
          created_at: daysAgo(35),
        },
        {
          id: 'itm_alloco',
          restaurant_id: resto1Id,
          category_id: 'cat_entrees',
          name: 'Assiette d’Alloco doré',
          description: 'Bananes plantains mûres frites à point, servies avec sauce pimentée maison.',
          price_xof: 3500,
          cost_price_xof: 900,
          image_url: null,
          available: 1,
          sort_order: 5,
          options_json: '[]',
          option_groups_json: '[]',
          created_at: daysAgo(40),
        },
        {
          id: 'itm_bissap',
          restaurant_id: resto1Id,
          category_id: 'cat_boissons',
          name: 'Bissap Signature Menthe',
          description: 'Infusion glacée de fleurs d’hibiscus, menthe fraîche, zeste d’orange sanguine et sirop de canne.',
          price_xof: 3000,
          cost_price_xof: 600,
          image_url: '/src/assets/images/drink_bissap_signature_1795030467101.jpg',
          available: 1,
          sort_order: 6,
          options_json: JSON.stringify([{ id: 'opt_sans_sucre', label: 'Sans sucre ajouté', priceDeltaXof: 0 }]),
          option_groups_json: '[]',
          created_at: daysAgo(40),
        },
        {
          id: 'itm_gingembre',
          restaurant_id: resto1Id,
          category_id: 'cat_boissons',
          name: 'Gnamankoudji Frais',
          description: 'Jus de gingembre pressé à froid, ananas doux et citron vert.',
          price_xof: 2500,
          cost_price_xof: 550,
          image_url: null,
          available: 1,
          sort_order: 7,
          options_json: '[]',
          option_groups_json: '[]',
          created_at: daysAgo(40),
        },
        {
          id: 'itm_eau',
          restaurant_id: resto1Id,
          category_id: 'cat_boissons',
          name: 'Eau minérale 1L',
          description: 'Bouteille fraîche 1L plate ou pétillante.',
          price_xof: 1500,
          cost_price_xof: 400,
          image_url: null,
          available: 1,
          sort_order: 8,
          options_json: '[]',
          option_groups_json: '[]',
          created_at: daysAgo(40),
        },
        {
          id: 'itm_r2_garba',
          restaurant_id: resto2Id,
          category_id: 'cat_r2_plats',
          name: 'Thon braisé du Plateau',
          description: 'Pavé de thon frais grillé et attiéké.',
          price_xof: 8000,
          cost_price_xof: 3000,
          image_url: null,
          available: 1,
          sort_order: 1,
          options_json: '[]',
          option_groups_json: '[]',
          created_at: daysAgo(5),
        },
      ])
      .onConflict('id')
      .ignore();

    // 7. Tables & QR Codes
    const tablesSeed = [
      { id: 'tbl_1', zone: 'Terrasse Lagune', label: 'Table 01', cap: 4, status: 'OCCUPIED', token: 'sillage-table-01-v1', x: 60, y: 60, shape: 'ROUND' },
      { id: 'tbl_2', zone: 'Terrasse Lagune', label: 'Table 02', cap: 2, status: 'AVAILABLE', token: 'sillage-table-02-v1', x: 240, y: 60, shape: 'ROUND' },
      { id: 'tbl_3', zone: 'Terrasse Lagune', label: 'Table 03', cap: 6, status: 'OCCUPIED', token: 'sillage-table-03-v1', x: 420, y: 60, shape: 'RECT' },
      { id: 'tbl_4', zone: 'Salle Climatisée', label: 'Table 04', cap: 4, status: 'RESERVED', token: 'sillage-table-04-v1', x: 60, y: 230, shape: 'ROUND' },
      { id: 'tbl_5', zone: 'Salle Climatisée', label: 'Table 05', cap: 4, status: 'AVAILABLE', token: 'sillage-table-05-v1', x: 240, y: 230, shape: 'ROUND' },
      { id: 'tbl_6', zone: 'Salon VIP', label: 'VIP 01', cap: 8, status: 'AVAILABLE', token: 'sillage-vip-01-v1', x: 420, y: 230, shape: 'RECT' },
    ];

    await trx('dining_tables')
      .insert([
        ...tablesSeed.map((t) => ({
          id: t.id,
          restaurant_id: resto1Id,
          zone: t.zone,
          label: t.label,
          capacity: t.cap,
          status: t.status,
          pos_x: t.x,
          pos_y: t.y,
          shape: t.shape,
        })),
        {
          id: 'tbl_r2_1',
          restaurant_id: resto2Id,
          zone: 'Terrasse',
          label: 'Table A1',
          capacity: 4,
          status: 'AVAILABLE',
          pos_x: 60,
          pos_y: 60,
          shape: 'ROUND',
        },
      ])
      .onConflict('id')
      .ignore();

    await trx('qr_codes')
      .insert([
        ...tablesSeed.map((t) => ({
          id: `qr_${t.id}`,
          restaurant_id: resto1Id,
          table_id: t.id,
          token: t.token,
          version: 1,
          status: 'ACTIVE',
          created_at: daysAgo(40),
        })),
        {
          id: 'qr_tbl_r2_1',
          restaurant_id: resto2Id,
          table_id: 'tbl_r2_1',
          token: 'plateau-a1-v1',
          version: 1,
          status: 'ACTIVE',
          created_at: daysAgo(5),
        },
      ])
      .onConflict('id')
      .ignore();

    // 8. Orders & Payments
    const historical = [
      { id: 'ord_h1', num: 'CMD-1001', day: 6, total: 37500, method: 'WAVE', item: 'itm_capitaine', itemName: 'Capitaine grillé & Attiéké', qty: 3, price: 12500 },
      { id: 'ord_h2', num: 'CMD-1002', day: 5, total: 28500, method: 'CASH', item: 'itm_poulet', itemName: 'Poulet braisé aux épices', qty: 3, price: 9500 },
      { id: 'ord_h3', num: 'CMD-1003', day: 4, total: 42000, method: 'ORANGE_MONEY', item: 'itm_kedjenou', itemName: 'Kedjenou de pintade', qty: 3, price: 14000 },
      { id: 'ord_h4', num: 'CMD-1004', day: 3, total: 33000, method: 'MTN_MOMO', item: 'itm_brochettes', itemName: 'Brochettes de bœuf filet', qty: 3, price: 11000 },
      { id: 'ord_h5', num: 'CMD-1005', day: 2, total: 50000, method: 'CARD', item: 'itm_capitaine', itemName: 'Capitaine grillé & Attiéké', qty: 4, price: 12500 },
      { id: 'ord_h6', num: 'CMD-1006', day: 1, total: 45500, method: 'WAVE', item: 'itm_poulet', itemName: 'Poulet braisé aux épices', qty: 4, price: 9500 },
    ];

    const ordersToInsert: Array<Record<string, unknown>> = [];
    const orderItemsToInsert: Array<Record<string, unknown>> = [];
    const paymentsToInsert: Array<Record<string, unknown>> = [];

    for (const h of historical) {
      const dt = daysAgo(h.day, 19);
      const sub = Math.round(h.total / 1.18);
      const tax = h.total - sub;
      ordersToInsert.push({
        id: h.id,
        restaurant_id: resto1Id,
        order_number: h.num,
        order_type: 'DINE_IN',
        table_id: 'tbl_2',
        customer_name: 'Client salle',
        status: 'PAID',
        subtotal_xof: sub,
        discount_xof: 0,
        tax_xof: tax,
        total_xof: h.total,
        paid_xof: h.total,
        notes: '',
        created_by_user_id: 'usr_waiter_1',
        created_at: dt,
        updated_at: dt,
      });
      orderItemsToInsert.push({
        id: `oi_${h.id}`,
        order_id: h.id,
        menu_item_id: h.item,
        name: h.itemName,
        station: 'KITCHEN',
        unit_price_xof: h.price,
        options_summary: '',
        options_delta_xof: 0,
        quantity: h.qty,
        line_total_xof: h.qty * h.price,
        notes: '',
        prep_status: 'SERVED',
      });
      paymentsToInsert.push({
        id: `pay_${h.id}`,
        restaurant_id: resto1Id,
        order_id: h.id,
        amount_xof: h.total,
        method: h.method,
        status: 'PAID',
        mode: 'TEST',
        reference: `TEST-${h.num}`,
        created_by_user_id: 'usr_cashier_1',
        created_at: dt,
      });
    }

    const todayIso1 = new Date(Date.now() - 18 * 60000).toISOString();
    const todayIso2 = new Date(Date.now() - 6 * 60000).toISOString();
    const todayPaid = new Date(Date.now() - 120 * 60000).toISOString();

    ordersToInsert.push(
      {
        id: 'ord_live_1',
        restaurant_id: resto1Id,
        order_number: 'CMD-1007',
        order_type: 'QR_TABLE',
        table_id: 'tbl_1',
        customer_name: 'Table 01 (Client QR)',
        status: 'IN_PREPARATION',
        subtotal_xof: 26271,
        discount_xof: 0,
        tax_xof: 4729,
        total_xof: 31000,
        paid_xof: 0,
        notes: 'Bien chaud svp',
        created_by_user_id: null,
        created_at: todayIso1,
        updated_at: todayIso1,
      },
      {
        id: 'ord_live_2',
        restaurant_id: resto1Id,
        order_number: 'CMD-1008',
        order_type: 'DINE_IN',
        table_id: 'tbl_3',
        customer_name: 'M. Konaté',
        status: 'PENDING',
        subtotal_xof: 19492,
        discount_xof: 0,
        tax_xof: 3508,
        total_xof: 23000,
        paid_xof: 0,
        notes: '',
        created_by_user_id: 'usr_waiter_1',
        created_at: todayIso2,
        updated_at: todayIso2,
      },
      {
        id: 'ord_live_3',
        restaurant_id: resto1Id,
        order_number: 'CMD-1009',
        order_type: 'TAKEAWAY',
        table_id: null,
        customer_name: 'Mme Traoré',
        status: 'PAID',
        subtotal_xof: 23305,
        discount_xof: 0,
        tax_xof: 4195,
        total_xof: 27500,
        paid_xof: 27500,
        notes: '',
        created_by_user_id: 'usr_cashier_1',
        created_at: todayPaid,
        updated_at: todayPaid,
      },
    );

    orderItemsToInsert.push(
      { id: 'oi_live_1a', order_id: 'ord_live_1', menu_item_id: 'itm_capitaine', name: 'Capitaine grillé & Attiéké', station: 'KITCHEN', unit_price_xof: 12500, options_summary: '', options_delta_xof: 0, quantity: 2, line_total_xof: 25000, notes: '', prep_status: 'PREPARING' },
      { id: 'oi_live_1b', order_id: 'ord_live_1', menu_item_id: 'itm_bissap', name: 'Bissap Signature Menthe', station: 'BAR', unit_price_xof: 3000, options_summary: '', options_delta_xof: 0, quantity: 2, line_total_xof: 6000, notes: '', prep_status: 'READY' },
      { id: 'oi_live_2a', order_id: 'ord_live_2', menu_item_id: 'itm_poulet', name: 'Poulet braisé aux épices', station: 'KITCHEN', unit_price_xof: 9500, options_summary: '', options_delta_xof: 0, quantity: 2, line_total_xof: 19000, notes: '', prep_status: 'PENDING' },
      { id: 'oi_live_2b', order_id: 'ord_live_2', menu_item_id: 'itm_alloco', name: 'Assiette d’Alloco doré', station: 'KITCHEN', unit_price_xof: 3500, options_summary: '', options_delta_xof: 0, quantity: 1, line_total_xof: 3500, notes: '', prep_status: 'PENDING' },
      { id: 'oi_live_3a', order_id: 'ord_live_3', menu_item_id: 'itm_capitaine', name: 'Capitaine grillé & Attiéké', station: 'KITCHEN', unit_price_xof: 12500, options_summary: '', options_delta_xof: 0, quantity: 2, line_total_xof: 25000, notes: '', prep_status: 'SERVED' },
      { id: 'oi_live_3b', order_id: 'ord_live_3', menu_item_id: 'itm_gingembre', name: 'Gnamankoudji Frais', station: 'BAR', unit_price_xof: 2500, options_summary: '', options_delta_xof: 0, quantity: 1, line_total_xof: 2500, notes: '', prep_status: 'SERVED' },
    );

    paymentsToInsert.push({
      id: 'pay_live_3',
      restaurant_id: resto1Id,
      order_id: 'ord_live_3',
      amount_xof: 27500,
      method: 'WAVE',
      status: 'PAID',
      mode: 'TEST',
      reference: 'TEST-WAVE-1009',
      created_by_user_id: 'usr_cashier_1',
      created_at: todayPaid,
    });

    await trx('orders').insert(ordersToInsert).onConflict('id').ignore();
    await trx('order_items').insert(orderItemsToInsert).onConflict('id').ignore();
    await trx('payments').insert(paymentsToInsert).onConflict('id').ignore();

    // 9. Stocks & Recipes
    await trx('stocks')
      .insert([
        { id: 'stk_1', restaurant_id: resto1Id, name: 'Filet de Capitaine frais', unit: 'kg', stock_section: 'KITCHEN', quantity: 4.5, min_threshold: 8, unit_cost_xof: 4200, supplier_name: 'Pêcherie du Port', updated_at: now },
        { id: 'stk_2', restaurant_id: resto1Id, name: 'Attiéké qualité supérieure', unit: 'kg', stock_section: 'KITCHEN', quantity: 24, min_threshold: 10, unit_cost_xof: 800, supplier_name: 'Coopérative Dabou', updated_at: now },
        { id: 'stk_3', restaurant_id: resto1Id, name: 'Poulet fermier', unit: 'pièce', stock_section: 'KITCHEN', quantity: 18, min_threshold: 12, unit_cost_xof: 2800, supplier_name: 'Fermes d’Azaguié', updated_at: now },
        { id: 'stk_4', restaurant_id: resto1Id, name: 'Fleurs de Bissap séchées', unit: 'kg', stock_section: 'BEVERAGE', quantity: 2.2, min_threshold: 5, unit_cost_xof: 1900, supplier_name: 'Marché d’Adjamé', updated_at: now },
        { id: 'stk_5', restaurant_id: resto1Id, name: 'Banane plantain mûre', unit: 'régime', stock_section: 'KITCHEN', quantity: 9, min_threshold: 4, unit_cost_xof: 3500, supplier_name: 'Producteurs Agboville', updated_at: now },
        { id: 'stk_6', restaurant_id: resto1Id, name: 'Eau minérale Céleste 1L', unit: 'bouteille', stock_section: 'BEVERAGE', quantity: 48, min_threshold: 18, unit_cost_xof: 350, supplier_name: 'Solibra Distribution', updated_at: now },
        { id: 'stk_7', restaurant_id: resto1Id, name: 'Racines de gingembre frais', unit: 'kg', stock_section: 'BEVERAGE', quantity: 7, min_threshold: 3, unit_cost_xof: 1600, supplier_name: 'Marché d’Adjamé', updated_at: now },
      ])
      .onConflict('id')
      .ignore();

    await trx('menu_item_recipes')
      .insert([
        { id: 'rec_1', restaurant_id: resto1Id, menu_item_id: 'itm_capitaine', stock_id: 'stk_1', quantity_per_unit: 0.35, created_at: now, updated_at: now },
        { id: 'rec_2', restaurant_id: resto1Id, menu_item_id: 'itm_capitaine', stock_id: 'stk_2', quantity_per_unit: 0.25, created_at: now, updated_at: now },
        { id: 'rec_3', restaurant_id: resto1Id, menu_item_id: 'itm_poulet', stock_id: 'stk_3', quantity_per_unit: 0.5, created_at: now, updated_at: now },
        { id: 'rec_4', restaurant_id: resto1Id, menu_item_id: 'itm_alloco', stock_id: 'stk_5', quantity_per_unit: 0.15, created_at: now, updated_at: now },
        { id: 'rec_5', restaurant_id: resto1Id, menu_item_id: 'itm_bissap', stock_id: 'stk_4', quantity_per_unit: 0.05, created_at: now, updated_at: now },
      ])
      .onConflict('id')
      .ignore();

    // 10. Customers, Reservations, Expenses, Tickets, Audit, Combos, Promos, B2B, Reviews
    await trx('customers')
      .insert([
        { id: 'cust_1', restaurant_id: resto1Id, full_name: 'Sékou Bamba', phone: '+225 07 44 11 22 00', email: 'sekou.bamba@exemple.ci', loyalty_points: 420, total_spent_xof: 185000, visits_count: 7, preferences: 'Table terrasse lagune, peu pimenté', created_at: daysAgo(35) },
        { id: 'cust_2', restaurant_id: resto1Id, full_name: 'Clarisse Aka', phone: '+225 05 88 22 33 00', email: 'clarisse.aka@exemple.ci', loyalty_points: 280, total_spent_xof: 112000, visits_count: 4, preferences: 'Bissap sans sucre', created_at: daysAgo(20) },
      ])
      .onConflict('id')
      .ignore();

    await trx('reservations')
      .insert([
        { id: 'res_1', restaurant_id: resto1Id, customer_name: 'M. Yao & Collègues', customer_phone: '+225 07 12 34 56 00', party_size: 4, reserved_at: inDays(0), table_id: 'tbl_4', status: 'CONFIRMED', notes: 'Déjeuner d’affaires 13h00', created_at: now },
        { id: 'res_2', restaurant_id: resto1Id, customer_name: 'Anniversaire Mme Diabaté', customer_phone: '+225 05 99 88 77 00', party_size: 8, reserved_at: inDays(1), table_id: 'tbl_6', status: 'PENDING', notes: 'Salon VIP demandé', created_at: now },
      ])
      .onConflict('id')
      .ignore();

    await trx('expenses')
      .insert([
        { id: 'exp_1', restaurant_id: resto1Id, category: 'Approvisionnement', description: 'Achat poisson frais & vivriers', amount_xof: 65000, expense_date: daysAgo(2), created_at: daysAgo(2) },
        { id: 'exp_2', restaurant_id: resto1Id, category: 'Énergie & Gaz', description: 'Recharges gaz cuisine professionnelle', amount_xof: 24000, expense_date: daysAgo(5), created_at: daysAgo(5) },
      ])
      .onConflict('id')
      .ignore();

    await trx('support_tickets')
      .insert([
        { id: 'tkt_1', restaurant_id: resto1Id, created_by_email: 'proprietaire@lesillage.ci', subject: 'Configuration imprimante thermique cuisine 80mm', category: 'Matériel & KDS', priority: 'MEDIUM', status: 'OPEN', created_at: daysAgo(1) },
      ])
      .onConflict('id')
      .ignore();

    await trx('ticket_messages')
      .insert([
        { id: 'tmsg_1', ticket_id: 'tkt_1', author: 'Awa Touré', role: 'OWNER', body: 'Bonjour, nous souhaitons connecter notre tablette cuisine en mode continu sur le réseau local.', created_at: daysAgo(1) },
      ])
      .onConflict('id')
      .ignore();

    await trx('audit_logs')
      .insert([
        { id: 'aud_1', actor_user_id: 'usr_superadmin', actor_email: 'superadmin@restomax.ci', actor_role: 'SUPER_ADMIN', restaurant_id: resto3Id, action: 'RESTAURANT_SUSPENDED', target_type: 'RESTAURANT', target_id: resto3Id, details: 'Facture plateforme en retard de paiement', created_at: daysAgo(3) },
        { id: 'aud_2', actor_user_id: 'usr_owner_1', actor_email: 'proprietaire@lesillage.ci', actor_role: 'OWNER', restaurant_id: resto1Id, action: 'PLAN_ACTIVATED', target_type: 'SUBSCRIPTION', target_id: 'sub_1', details: 'Activation offre Professionnel (TEST)', created_at: daysAgo(15) },
      ])
      .onConflict('id')
      .ignore();

    await trx('menu_combos')
      .insert([
        {
          id: 'cmb_1',
          restaurant_id: resto1Id,
          name: 'Formule Déjeuner Lagune',
          description: 'Poulet braisé aux épices + Assiette d’Alloco + Bissap Signature Menthe',
          price_xof: 13500,
          is_daily_special: 1,
          items_json: JSON.stringify([
            { label: 'Poulet braisé aux épices', quantity: 1, menuItemId: 'itm_poulet' },
            { label: 'Assiette d’Alloco doré', quantity: 1, menuItemId: 'itm_alloco' },
            { label: 'Bissap Signature Menthe', quantity: 1, menuItemId: 'itm_bissap' },
          ]),
          active: 1,
          created_at: now,
        },
      ])
      .onConflict('id')
      .ignore();

    await trx('promotions')
      .insert([
        {
          id: 'prm_1',
          restaurant_id: resto1Id,
          name: 'Bienvenue Click & Collect -10%',
          code: 'BIENVENUE10',
          promo_type: 'PROMO_CODE',
          discount_type: 'PERCENT',
          discount_value: 10,
          min_order_xof: 5000,
          days_json: '[0,1,2,3,4,5,6]',
          start_time: '00:00',
          end_time: '23:59',
          active: 1,
          created_at: now,
        },
      ])
      .onConflict('id')
      .ignore();

    await trx('b2b_invoices')
      .insert([
        {
          id: 'b2b_1',
          restaurant_id: resto1Id,
          invoice_number: 'PROF-2026-001',
          doc_type: 'PROFORMA',
          client_name: 'Direction RH Ivoire',
          client_company: 'Ivoire Telecom Services',
          client_tax_id: 'CI-ABJ-2024-8812',
          client_email: 'achats@ivoiretelecom.ci',
          client_phone: '+225 27 20 00 11 22',
          items_json: JSON.stringify([
            { description: 'Formule séminaire Capitaine + Boisson', quantity: 20, unitPriceXof: 12500, lineTotalXof: 250000 },
          ]),
          subtotal_ht_xof: 250000,
          tax_rate_percent: 18,
          tax_xof: 45000,
          total_ttc_xof: 295000,
          status: 'SENT',
          due_date: inDays(15),
          notes: 'Déjeuner séminaire 20 personnes',
          created_at: daysAgo(2),
        },
      ])
      .onConflict('id')
      .ignore();

    await trx('customer_reviews')
      .insert([
        {
          id: 'rev_1',
          restaurant_id: resto1Id,
          order_id: 'ord_h6',
          order_number: 'CMD-1006',
          table_label: 'Table 02',
          customer_name: 'Clarisse Aka',
          rating: 5,
          service_rating: 5,
          food_rating: 5,
          speed_rating: 4,
          waiter_name: 'Moussa Diallo',
          channel: 'QR_ORDER',
          comment: 'Accueil rapide et capitaine braisé impeccable.',
          created_at: daysAgo(1),
        },
      ])
      .onConflict('id')
      .ignore();
    }, kx);
  });
}
