import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { closeDatabase, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';
import { validateMenuImageUrl } from '../restaurant/menu/imageUpload.ts';
import {
  MENU_TEMPLATE_LIBRARY,
  matchRestaurantCategoryId,
} from '../restaurant/menu/menuTemplateLibrary.ts';
import { normalizeSearchText } from '../utils/format.ts';

let server: http.Server;
let baseUrl: string;

async function req(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test.before(async () => {
  await initTestDatabase(':memory:');

  const app = createExpressApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  await closeDatabase();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('1. validateMenuImageUrl accepts safe photos/URLs and blocks XSS/oversized payloads', () => {
  assert.equal(validateMenuImageUrl(''), true);
  assert.equal(
    validateMenuImageUrl('/src/assets/images/dish_capitaine_attieke_1795030466633.jpg'),
    true,
  );
  assert.equal(validateMenuImageUrl('https://cdn.example.com/plat.jpg'), true);
  assert.equal(
    validateMenuImageUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg=='),
    true,
  );
  assert.equal(validateMenuImageUrl('javascript:alert(1)'), false);
  assert.equal(
    validateMenuImageUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='),
    false,
  );
});

test('2. Creating and updating menu items persists photo, options, pricing, and blocks invalid image URLs', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: 'proprietaire@lesillage.ci',
      password: 'RestoMax2026!',
    },
  });
  assert.equal(login.status, 200);
  const token = (login.data as { token: string }).token;

  const samplePngDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  // Reject unsafe image URL
  const badCreate = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: 'Plat Test XSS',
      priceXof: 4000,
      imageUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    },
  });
  assert.equal(badCreate.status, 400);

  // A missing/foreign stock reference must roll back the entire item creation.
  const invalidRecipeCreate = await req('/api/restaurant/menu/items', { method: 'POST', token,
    body: { categoryId: 'cat_plats', name: 'Plat rollback fiche technique', priceXof: 5000,
      recipeLines: [{ stockId: 'stock_missing_from_this_restaurant', quantityPerUnit: 0.25 }] },
  });
  assert.equal(invalidRecipeCreate.status, 404);
  const afterRejectedCreate = await req('/api/restaurant/menu', { token });
  assert.equal((afterRejectedCreate.data as { items: Array<{ name: string }> }).items.some((item) => item.name === 'Plat rollback fiche technique'), false);

  // Create complete item with photo, description, cost, sortOrder, and customer options
  const createRes = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: 'Mérou grillé complet',
      description: 'Mérou frais grillé avec sauce chien et alloco.',
      priceXof: 14000,
      costPriceXof: 5200,
      imageUrl: samplePngDataUrl,
      available: true,
      sortOrder: 3,
      options: [
        { label: 'Supplément Attiéké', priceDeltaXof: 1000 },
        { label: 'Piment doux', priceDeltaXof: 0 },
      ],
    },
  });
  assert.equal(createRes.status, 201);
  const createdId = (createRes.data as { id: string }).id;
  assert.ok(createdId);

  const menuRes = await req('/api/restaurant/menu', { token });
  assert.equal(menuRes.status, 200);
  const createdItem = (
    menuRes.data as {
      items: Array<{
        id: string;
        name: string;
        description: string;
        priceXof: number;
        costPriceXof: number;
        imageUrl: string | null;
        sortOrder: number;
        options: Array<{ label: string; priceDeltaXof: number }>;
        recipeLines: Array<{ stockId: string; quantityPerUnit: number }>;
      }>;
    }
  ).items.find((it) => it.id === createdId);

  assert.ok(createdItem);
  assert.equal(createdItem.name, 'Mérou grillé complet');
  assert.equal(createdItem.priceXof, 14000);
  assert.equal(createdItem.costPriceXof, 5200);
  assert.equal(createdItem.imageUrl, samplePngDataUrl);
  assert.equal(createdItem.sortOrder, 3);
  assert.equal(createdItem.options.length, 2);
  assert.equal(createdItem.options[0].label, 'Supplément Attiéké');
  assert.deepEqual(createdItem.recipeLines, [], 'An article can be created without stock components.');

  // An invalid recipe on update must also roll back the menu-item changes.
  const invalidRecipeUpdate = await req(`/api/restaurant/menu/items/${createdId}`, {
    method: 'PATCH',
    token,
    body: {
      priceXof: 16000,
      recipeLines: [{ stockId: 'stock_missing_from_this_restaurant', quantityPerUnit: 0.25 }],
    },
  });
  assert.equal(invalidRecipeUpdate.status, 404);
  const afterRejectedUpdate = await req('/api/restaurant/menu', { token });
  const unchangedItem = (afterRejectedUpdate.data as {
    items: Array<{ id: string; priceXof: number }>;
  }).items.find((item) => item.id === createdId);
  assert.equal(unchangedItem?.priceXof, 14000);

  // Update item photo to null and update price/options
  const patchRes = await req(`/api/restaurant/menu/items/${createdId}`, {
    method: 'PATCH',
    token,
    body: {
      priceXof: 15000,
      imageUrl: null,
      options: [{ label: 'Sauce verte', priceDeltaXof: 500 }],
    },
  });
  assert.equal(patchRes.status, 200);

  const updatedMenu = await req('/api/restaurant/menu', { token });
  const updatedItem = (
    updatedMenu.data as {
      items: Array<{
        id: string;
        priceXof: number;
        imageUrl: string | null;
        options: Array<{ label: string; priceDeltaXof: number }>;
      }>;
    }
  ).items.find((it) => it.id === createdId);

  assert.ok(updatedItem);
  assert.equal(updatedItem.priceXof, 15000);
  assert.equal(updatedItem.imageUrl, null);
  assert.equal(updatedItem.options.length, 1);
  assert.equal(updatedItem.options[0].label, 'Sauce verte');
});

test('3. Shared menu template library covers all 6 categories without any price fields', () => {
  assert.equal(MENU_TEMPLATE_LIBRARY.length, 6);

  const labels = MENU_TEMPLATE_LIBRARY.map((c) => c.label);
  assert.deepEqual(labels, [
    'Entrées et Grillades à partager',
    'Plats principaux : Spécialités ivoiriennes et africaines',
    'Plats principaux : Cuisine internationale et Brasserie',
    'Accompagnements (Garnitures)',
    'Desserts',
    'Boissons courantes',
  ]);

  const allItems = MENU_TEMPLATE_LIBRARY.flatMap((c) => c.items);
  assert.ok(allItems.length >= 25);

  const requiredNames = [
    'Alloco',
    'Pastels et Samoussas',
    'Choukouya (bœuf, mouton ou poulet)',
    'Brochettes',
    'Salades composées',
    'Carpaccios et Tartares',
    'Garba',
    'Poisson braisé',
    'Poulet braisé / Poulet bicyclette',
    'Kedjenou',
    'Sauces traditionnelles',
    'Yassa et Mafé',
    'Viandes grillées',
    'Poissons et Fruits de mer',
    'Pâtes et Risottos',
    'Burgers et Pizzas',
    'Accompagnements locaux',
    'Accompagnements classiques',
    'Fruits frais',
    'Pâtisseries et Glaces',
    'Jus naturels locaux (faits maison)',
    'Sodas et Eaux',
    'Bières locales et importées',
    'Cocktails et Alcools',
    'Boissons chaudes',
  ];

  for (const required of requiredNames) {
    assert.ok(
      allItems.some((item) => item.name === required),
      `Missing template item: ${required}`,
    );
  }

  for (const item of allItems) {
    assert.equal('price' in item, false);
    assert.equal('priceXof' in item, false);
    assert.equal('costPriceXof' in item, false);
    assert.equal(/\d+\s*(FCFA|XOF|€|\$)/i.test(item.description), false);
  }

  const sampleCats = [
    { id: 'c1', name: 'Entrées', station: 'KITCHEN' as const },
    { id: 'c2', name: 'Plats Principaux', station: 'KITCHEN' as const },
    { id: 'c3', name: 'Boissons & Cocktails', station: 'BAR' as const },
    { id: 'c4', name: 'Desserts', station: 'KITCHEN' as const },
  ];
  assert.equal(matchRestaurantCategoryId(sampleCats, 'boissons-courantes'), 'c3');
  assert.equal(matchRestaurantCategoryId(sampleCats, 'desserts'), 'c4');
  assert.equal(matchRestaurantCategoryId(sampleCats, 'entrees-grillades'), 'c1');

  for (const cat of MENU_TEMPLATE_LIBRARY) {
    assert.ok(cat.shortLabel.trim().length > 0);
  }
  assert.equal(normalizeSearchText('  Attiéké & Poisson Braisé '), 'attieke & poisson braise');
  assert.equal(normalizeSearchText('Bières locales'), 'bieres locales');
});

test('4. Direct stockQuantity on article creation creates restaurant stock and increments existing stock with matching name', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: 'proprietaire@lesillage.ci',
      password: 'RestoMax2026!',
    },
  });
  assert.equal(login.status, 200);
  const token = (login.data as { token: string }).token;

  // Scenario A: Create an article with direct stockQuantity (no stockTrackingEnabled flag needed)
  const firstCreate = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: 'Kedjenou de pintade maison',
      priceXof: 8500,
      stockQuantity: 12,
      stockMinThreshold: 3,
    },
  });
  assert.equal(firstCreate.status, 201);
  const firstId = (firstCreate.data as { id: string }).id;

  const menuAfterFirst = await req('/api/restaurant/menu', { token });
  const firstItem = (
    menuAfterFirst.data as {
      items: Array<{
        id: string;
        stockId: string | null;
        stockTrackingEnabled: boolean;
        stockQuantity: number;
      }>;
    }
  ).items.find((it) => it.id === firstId);
  assert.ok(firstItem);
  assert.equal(firstItem.stockTrackingEnabled, true);
  assert.equal(firstItem.stockQuantity, 12);
  assert.ok(firstItem.stockId);

  const stocksAfterFirst = await req('/api/restaurant/stocks', { token });
  const createdStock = (
    stocksAfterFirst.data as {
      stocks: Array<{ id: string; name: string; quantity: number; stockKind: string }>;
    }
  ).stocks.find((s) => s.id === firstItem.stockId);
  assert.ok(createdStock);
  assert.equal(createdStock.name, 'Kedjenou de pintade maison');
  assert.equal(createdStock.quantity, 12);
  assert.equal(createdStock.stockKind, 'PRODUCT');

  // Scenario B: Creating another article with matching name increments the existing restaurant stock
  const secondCreate = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: '  kedjenou de pintade maison ',
      priceXof: 8500,
      stockQuantity: 8,
    },
  });
  assert.equal(secondCreate.status, 201);

  const stocksAfterSecond = await req('/api/restaurant/stocks', { token });
  const incrementedStock = (
    stocksAfterSecond.data as {
      stocks: Array<{ id: string; quantity: number }>;
    }
  ).stocks.find((s) => s.id === firstItem.stockId);
  assert.ok(incrementedStock);
  assert.equal(incrementedStock.quantity, 20);

  const menuAfterSecond = await req('/api/restaurant/menu', { token });
  const updatedFirstItem = (
    menuAfterSecond.data as {
      items: Array<{ id: string; stockQuantity: number }>;
    }
  ).items.find((it) => it.id === firstId);
  assert.equal(updatedFirstItem?.stockQuantity, 20);

  // Scenario C: Pre-existing unlinked stock in restaurant gets linked and incremented on menu item creation
  const manualStockRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Crème Brûlée Maison',
      unit: 'portion',
      quantity: 10,
      minThreshold: 2,
      stockSection: 'KITCHEN',
    },
  });
  assert.equal(manualStockRes.status, 201);
  const manualStockId = (manualStockRes.data as { id: string }).id;

  const linkedMenuRes = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: 'Crème Brûlée Maison',
      priceXof: 3500,
      stockQuantity: 5,
    },
  });
  assert.equal(linkedMenuRes.status, 201);
  const linkedMenuId = (linkedMenuRes.data as { id: string }).id;

  const stocksAfterThird = await req('/api/restaurant/stocks', { token });
  const syncedStock = (
    stocksAfterThird.data as {
      stocks: Array<{ id: string; quantity: number }>;
    }
  ).stocks.find((s) => s.id === manualStockId);
  assert.equal(syncedStock?.quantity, 15);

  const menuAfterThird = await req('/api/restaurant/menu', { token });
  const linkedItem = (
    menuAfterThird.data as {
      items: Array<{ id: string; stockId: string | null; stockQuantity: number }>;
    }
  ).items.find((it) => it.id === linkedMenuId);
  assert.equal(linkedItem?.stockId, manualStockId);
  assert.equal(linkedItem?.stockQuantity, 15);
});

test('5. Combo creation calculates real prices from linked items and enforces 0-20% max discount', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: 'proprietaire@lesillage.ci',
      password: 'RestoMax2026!',
    },
  });
  assert.equal(login.status, 200);
  const token = (login.data as { token: string }).token;

  const itemSpecs = [
    { categoryId: 'cat_plats', name: 'Kedjenou de poulet combo', priceXof: 6000 },
    { categoryId: 'cat_boissons', name: 'Vin rouge verre combo', priceXof: 3500 },
    { categoryId: 'cat_boissons', name: 'Eau minérale combo', priceXof: 1000 },
    { categoryId: 'cat_plats', name: 'Choukouya de bœuf combo', priceXof: 5500 },
  ];

  const createdItemIds: string[] = [];
  for (const spec of itemSpecs) {
    const res = await req('/api/restaurant/menu/items', {
      method: 'POST',
      token,
      body: spec,
    });
    assert.equal(res.status, 201);
    createdItemIds.push((res.data as { id: string }).id);
  }

  // Reject discount > 20%
  const rejectedCombo = await req('/api/restaurant/combos', {
    method: 'POST',
    token,
    body: {
      name: 'Combo Abusif',
      discountPercent: 25,
      items: [
        { label: 'Kedjenou de poulet combo', quantity: 1, menuItemId: createdItemIds[0] },
        { label: 'Eau minérale combo', quantity: 1, menuItemId: createdItemIds[2] },
      ],
    },
  });
  assert.equal(rejectedCombo.status, 400);

  // Valid combo: 6000 + 3500 + 1000 + 5500 = 16000 FCFA, -15% => 13600 FCFA
  const createdComboRes = await req('/api/restaurant/combos', {
    method: 'POST',
    token,
    body: {
      name: 'Formule Dîner Royal',
      description: 'Kedjenou + Vin + Eau + Choukouya',
      discountPercent: 15,
      isDailySpecial: true,
      items: [
        { label: 'Kedjenou de poulet combo', quantity: 1, menuItemId: createdItemIds[0] },
        { label: 'Vin rouge verre combo', quantity: 1, menuItemId: createdItemIds[1] },
        { label: 'Eau minérale combo', quantity: 1, menuItemId: createdItemIds[2] },
        { label: 'Choukouya de bœuf combo', quantity: 1, menuItemId: createdItemIds[3] },
      ],
    },
  });
  assert.equal(createdComboRes.status, 201);
  const combo = (
    createdComboRes.data as {
      combo: {
        id: string;
        basePriceXof: number;
        discountPercent: number;
        priceXof: number;
        items: Array<{ unitPriceXof?: number }>;
      };
    }
  ).combo;
  assert.equal(combo.basePriceXof, 16000);
  assert.equal(combo.discountPercent, 15);
  assert.equal(combo.priceXof, 13600);
  assert.equal(combo.items[0].unitPriceXof, 6000);

  // Update discount to max 20% => 16000 * 0.8 = 12800 FCFA
  const updatedComboRes = await req(`/api/restaurant/combos/${combo.id}`, {
    method: 'PATCH',
    token,
    body: { discountPercent: 20 },
  });
  assert.equal(updatedComboRes.status, 200);
  const updatedCombo = (
    updatedComboRes.data as {
      combo: {
        basePriceXof: number;
        discountPercent: number;
        priceXof: number;
      };
    }
  ).combo;
  assert.equal(updatedCombo.basePriceXof, 16000);
  assert.equal(updatedCombo.discountPercent, 20);
  assert.equal(updatedCombo.priceXof, 12800);

  // Reject PATCH discount > 20%
  const rejectedPatch = await req(`/api/restaurant/combos/${combo.id}`, {
    method: 'PATCH',
    token,
    body: { discountPercent: 21 },
  });
  assert.equal(rejectedPatch.status, 400);
});


