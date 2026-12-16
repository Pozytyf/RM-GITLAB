import { normalizeSearchText } from '../../utils/format';

export interface MenuTemplateItem {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  suggestedStation: 'KITCHEN' | 'BAR';
  variants?: string[];
}

export interface MenuTemplateCategory {
  id: string;
  label: string;
  shortLabel: string;
  station: 'KITCHEN' | 'BAR';
  keywords: string[];
  items: MenuTemplateItem[];
}

/**
 * Bibliothèque partagée de modèles d'articles accessible à tous les restaurants.
 * Volontairement sans aucun tarif : chaque responsable saisit ses propres prix,
 * photos, portions, options et fiches techniques.
 */
export const MENU_TEMPLATE_LIBRARY: MenuTemplateCategory[] = [
  {
    id: 'entrees-grillades',
    label: 'Entrées et Grillades à partager',
    shortLabel: 'Entrées & Grillades',
    station: 'KITCHEN',
    keywords: ['entrée', 'entree', 'grillade', 'partager', 'starter', 'apéritif', 'apero'],
    items: [
      {
        id: 'tpl-alloco',
        categoryId: 'entrees-grillades',
        name: 'Alloco',
        description:
          'Bananes plantains mûres frites, souvent servies en entrée ou accompagnement.',
        suggestedStation: 'KITCHEN',
      },
      {
        id: 'tpl-pastels-samoussas',
        categoryId: 'entrees-grillades',
        name: 'Pastels et Samoussas',
        description:
          'Chaussons frits farcis au thon, à la viande hachée ou aux légumes.',
        suggestedStation: 'KITCHEN',
        variants: ['Pastels au thon', 'Pastels à la viande hachée', 'Samoussas aux légumes'],
      },
      {
        id: 'tpl-choukouya',
        categoryId: 'entrees-grillades',
        name: 'Choukouya (bœuf, mouton ou poulet)',
        description:
          'Viande épicée et grillée au feu de bois, coupée en petits morceaux avec oignons et piment.',
        suggestedStation: 'KITCHEN',
        variants: ['Choukouya de bœuf', 'Choukouya de mouton', 'Choukouya de poulet'],
      },
      {
        id: 'tpl-brochettes',
        categoryId: 'entrees-grillades',
        name: 'Brochettes',
        description: 'Bœuf (filet), poulet, gésiers ou rognons grillés.',
        suggestedStation: 'KITCHEN',
        variants: [
          'Brochettes de filet de bœuf',
          'Brochettes de poulet',
          'Brochettes de gésiers',
          'Brochettes de rognons',
        ],
      },
      {
        id: 'tpl-salades-composees',
        categoryId: 'entrees-grillades',
        name: 'Salades composées',
        description:
          "Salade César, salade niçoise, salade d'avocat aux crevettes ou salade de chèvre chaud.",
        suggestedStation: 'KITCHEN',
        variants: [
          'Salade César',
          'Salade niçoise',
          "Salade d'avocat aux crevettes",
          'Salade de chèvre chaud',
        ],
      },
      {
        id: 'tpl-carpaccios-tartares',
        categoryId: 'entrees-grillades',
        name: 'Carpaccios et Tartares',
        description:
          'Bœuf, thon rouge ou daurade (très fréquents dans les restaurants de Zone 4 et du Plateau).',
        suggestedStation: 'KITCHEN',
        variants: [
          'Carpaccio de bœuf',
          'Tartare de thon rouge',
          'Tartare de daurade',
        ],
      },
    ],
  },
  {
    id: 'plats-ivoiriens-africains',
    label: 'Plats principaux : Spécialités ivoiriennes et africaines',
    shortLabel: 'Spécialités ivoiriennes',
    station: 'KITCHEN',
    keywords: ['plat', 'spécialité', 'ivoirien', 'africain', 'braisé', 'sauce', 'garba', 'kedjenou'],
    items: [
      {
        id: 'tpl-garba',
        categoryId: 'plats-ivoiriens-africains',
        name: 'Garba',
        description:
          'Semoule de manioc (attiéké) accompagnée de thon frit, oignons, tomates et piment frais.',
        suggestedStation: 'KITCHEN',
      },
      {
        id: 'tpl-poisson-braise',
        categoryId: 'plats-ivoiriens-africains',
        name: 'Poisson braisé',
        description:
          "Carpe (tilapia), capitaine, daurade ou machoiron grillé au charbon, servi avec attiéké, alloco ou frites d'igname.",
        suggestedStation: 'KITCHEN',
        variants: [
          'Carpe braisée (tilapia)',
          'Capitaine braisé',
          'Daurade braisée',
          'Machoiron braisé',
        ],
      },
      {
        id: 'tpl-poulet-braise',
        categoryId: 'plats-ivoiriens-africains',
        name: 'Poulet braisé / Poulet bicyclette',
        description: 'Poulet mariné et grillé au charbon de bois.',
        suggestedStation: 'KITCHEN',
        variants: ['Poulet braisé', 'Poulet bicyclette braisé'],
      },
      {
        id: 'tpl-kedjenou',
        categoryId: 'plats-ivoiriens-africains',
        name: 'Kedjenou',
        description:
          "Ragoût mijoté à l'étouffée sans eau (poulet, pintade, agouti ou escargots) avec aubergines, tomates et épices.",
        suggestedStation: 'KITCHEN',
        variants: [
          'Kedjenou de poulet',
          'Kedjenou de pintade',
          "Kedjenou d'agouti",
          "Kedjenou d'escargots",
        ],
      },
      {
        id: 'tpl-sauces-traditionnelles',
        categoryId: 'plats-ivoiriens-africains',
        name: 'Sauces traditionnelles',
        description:
          'Sauce graine, sauce arachide, sauce aubergine, sauce claire ou sauce feuille (placali, foutou banane, foutou igname ou riz).',
        suggestedStation: 'KITCHEN',
        variants: [
          'Sauce graine',
          'Sauce arachide',
          'Sauce aubergine',
          'Sauce claire',
          'Sauce feuille',
        ],
      },
      {
        id: 'tpl-yassa-mafe',
        categoryId: 'plats-ivoiriens-africains',
        name: 'Yassa et Mafé',
        description:
          "Spécialités ouest-africaines très présentes sur les cartes (poulet ou poisson mariné au citron/oignons, ou sauce pâte d'arachide).",
        suggestedStation: 'KITCHEN',
        variants: ['Poulet Yassa', 'Poisson Yassa', 'Mafé de bœuf', 'Mafé de poulet'],
      },
    ],
  },
  {
    id: 'plats-internationaux-brasserie',
    label: 'Plats principaux : Cuisine internationale et Brasserie',
    shortLabel: 'Cuisine internationale',
    station: 'KITCHEN',
    keywords: ['plat', 'international', 'brasserie', 'viande', 'pâte', 'pizza', 'burger'],
    items: [
      {
        id: 'tpl-viandes-grillees',
        categoryId: 'plats-internationaux-brasserie',
        name: 'Viandes grillées',
        description:
          'Filet de bœuf, entrecôte, côte de bœuf, magret de canard (sauces poivre, roquefort ou champignons).',
        suggestedStation: 'KITCHEN',
        variants: [
          'Filet de bœuf grillé',
          'Entrecôte grillée',
          'Côte de bœuf',
          'Magret de canard',
        ],
      },
      {
        id: 'tpl-poissons-fruits-mer',
        categoryId: 'plats-internationaux-brasserie',
        name: 'Poissons et Fruits de mer',
        description:
          "Pavé de capitaine ou de mérou, gambas grillées ou à l'ail, langouste, calamar à la romaine.",
        suggestedStation: 'KITCHEN',
        variants: [
          'Pavé de capitaine',
          'Pavé de mérou',
          "Gambas grillées à l'ail",
          'Langouste grillée',
          'Calamar à la romaine',
        ],
      },
      {
        id: 'tpl-pates-risottos',
        categoryId: 'plats-internationaux-brasserie',
        name: 'Pâtes et Risottos',
        description:
          'Spaghetti bolognaise, penne carbonara, tagliatelles aux fruits de mer, risotto aux champignons.',
        suggestedStation: 'KITCHEN',
        variants: [
          'Spaghetti bolognaise',
          'Penne carbonara',
          'Tagliatelles aux fruits de mer',
          'Risotto aux champignons',
        ],
      },
      {
        id: 'tpl-burgers-pizzas',
        categoryId: 'plats-internationaux-brasserie',
        name: 'Burgers et Pizzas',
        description:
          'Cheeseburger, chicken burger, pizza margherita, reine, 4 fromages ou fruits de mer.',
        suggestedStation: 'KITCHEN',
        variants: [
          'Cheeseburger',
          'Chicken burger',
          'Pizza Margherita',
          'Pizza Reine',
          'Pizza 4 fromages',
          'Pizza Fruits de mer',
        ],
      },
    ],
  },
  {
    id: 'accompagnements-garnitures',
    label: 'Accompagnements (Garnitures)',
    shortLabel: 'Accompagnements',
    station: 'KITCHEN',
    keywords: ['accompagnement', 'garniture', 'supplément', 'supplement', 'side', 'attiéké', 'alloco'],
    items: [
      {
        id: 'tpl-accompagnements-locaux',
        categoryId: 'accompagnements-garnitures',
        name: 'Accompagnements locaux',
        description:
          'Attiéké, alloco, igname frite ou bouillie, patate douce frite, foutou, placali.',
        suggestedStation: 'KITCHEN',
        variants: [
          'Attiéké',
          'Alloco',
          'Igname frite',
          'Igname bouillie',
          'Patate douce frite',
          'Foutou',
          'Placali',
        ],
      },
      {
        id: 'tpl-accompagnements-classiques',
        categoryId: 'accompagnements-garnitures',
        name: 'Accompagnements classiques',
        description:
          'Frites de pomme de terre, riz blanc ou parfumé, purée, légumes sautés, gratin dauphinois.',
        suggestedStation: 'KITCHEN',
        variants: [
          'Frites de pomme de terre',
          'Riz blanc',
          'Riz parfumé',
          'Purée',
          'Légumes sautés',
          'Gratin dauphinois',
        ],
      },
    ],
  },
  {
    id: 'desserts',
    label: 'Desserts',
    shortLabel: 'Desserts',
    station: 'KITCHEN',
    keywords: ['dessert', 'sucré', 'sucre', 'glace', 'fruit', 'pâtisserie', 'patisserie'],
    items: [
      {
        id: 'tpl-fruits-frais',
        categoryId: 'desserts',
        name: 'Fruits frais',
        description:
          "Salade de fruits tropicaux (ananas, papaye, mangue, pastèque), assiette d'ananas frais.",
        suggestedStation: 'KITCHEN',
        variants: ['Salade de fruits tropicaux', "Assiette d'ananas frais"],
      },
      {
        id: 'tpl-patisseries-glaces',
        categoryId: 'desserts',
        name: 'Pâtisseries et Glaces',
        description:
          'Fondant au chocolat, tiramisu, crème brûlée, crêpes, coupes glacées et sorbets (mangue, passion, coco).',
        suggestedStation: 'KITCHEN',
        variants: [
          'Fondant au chocolat',
          'Tiramisu',
          'Crème brûlée',
          'Crêpes',
          'Coupes glacées et sorbets',
        ],
      },
    ],
  },
  {
    id: 'boissons-courantes',
    label: 'Boissons courantes',
    shortLabel: 'Boissons',
    station: 'BAR',
    keywords: ['boisson', 'bar', 'jus', 'soda', 'bière', 'biere', 'cocktail', 'vin', 'café', 'thé'],
    items: [
      {
        id: 'tpl-jus-naturels',
        categoryId: 'boissons-courantes',
        name: 'Jus naturels locaux (faits maison)',
        description:
          "Bissap (fleur d'hibiscus), jus de gingembre (gnamakoudji), jus de baobab (bouye), jus de tamarin, jus de passion, ananas ou corossol.",
        suggestedStation: 'BAR',
        variants: [
          "Bissap (fleur d'hibiscus)",
          'Jus de gingembre (gnamakoudji)',
          'Jus de baobab (bouye)',
          'Jus de tamarin',
          'Jus de passion',
          "Jus d'ananas",
          'Jus de corossol',
        ],
      },
      {
        id: 'tpl-sodas-eaux',
        categoryId: 'boissons-courantes',
        name: 'Sodas et Eaux',
        description:
          'Coca-Cola, Sprite, Fanta, Youki (tonic, cocktail), Malta Guinness, eaux minérales locales (Awa, Céleste, Cristaline).',
        suggestedStation: 'BAR',
        variants: [
          'Coca-Cola',
          'Sprite',
          'Fanta',
          'Youki (tonic / cocktail)',
          'Malta Guinness',
          'Eau minérale Awa',
          'Eau minérale Céleste',
          'Eau minérale Cristaline',
        ],
      },
      {
        id: 'tpl-bieres',
        categoryId: 'boissons-courantes',
        name: 'Bières locales et importées',
        description: 'Ivoire, Bock, Flag, Beaufort, Castel, Desperados, Heineken.',
        suggestedStation: 'BAR',
        variants: [
          'Bière Ivoire',
          'Bière Bock',
          'Bière Flag',
          'Bière Beaufort',
          'Bière Castel',
          'Desperados',
          'Heineken',
        ],
      },
      {
        id: 'tpl-cocktails-alcools',
        categoryId: 'boissons-courantes',
        name: 'Cocktails et Alcools',
        description:
          'Cocktails avec ou sans alcool (Mojito, Piña Colada, Virgin Mojito), vins (rouges, blancs, rosés, champagnes) et spiritueux.',
        suggestedStation: 'BAR',
        variants: [
          'Mojito',
          'Piña Colada',
          'Virgin Mojito',
          'Vin (rouge, blanc ou rosé)',
          'Champagne',
          'Spiritueux',
        ],
      },
      {
        id: 'tpl-boissons-chaudes',
        categoryId: 'boissons-courantes',
        name: 'Boissons chaudes',
        description:
          'Café expresso, café touba, thé à la menthe, infusions (citronnelle, kinkéliba).',
        suggestedStation: 'BAR',
        variants: [
          'Café expresso',
          'Café touba',
          'Thé à la menthe',
          'Infusion citronnelle',
          'Infusion kinkéliba',
        ],
      },
    ],
  },
];

export function matchRestaurantCategoryId<
  T extends { id: string; name: string; station: 'KITCHEN' | 'BAR' },
>(categories: T[], templateCategoryId: string): string | null {
  if (categories.length === 0) return null;
  const tplCat = MENU_TEMPLATE_LIBRARY.find((c) => c.id === templateCategoryId);
  if (!tplCat) return null;

  // 1. Exact/keyword name match in restaurant's categories
  for (const cat of categories) {
    const normCat = normalizeSearchText(cat.name);
    if (
      tplCat.keywords.some((kw) => normCat.includes(normalizeSearchText(kw)))
    ) {
      return cat.id;
    }
  }

  // 2. Fallback to same station (BAR vs KITCHEN)
  const stationMatch = categories.find((c) => c.station === tplCat.station);
  return stationMatch ? stationMatch.id : null;
}
