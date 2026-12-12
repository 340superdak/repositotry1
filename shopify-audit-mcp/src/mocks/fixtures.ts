import type {
  GA4PageMetrics,
  KeywordMetrics,
  ProductSeoFacts,
  ShopifyPage,
  ShopifyPageFacts,
  TargetKeyword,
} from "../types.js";

// Deterministic mock data standing in for a real Shopify store + GA4 property.
// Used automatically whenever live credentials are not configured (see config.ts),
// so the whole pipeline (collect -> recommend -> propose) is exercisable end to end
// without needing real accounts.

export const MOCK_PAGES: ShopifyPage[] = [
  { id: "gid://shopify/Page/1", handle: "home", path: "/", title: "Home", type: "home" },
  {
    id: "gid://shopify/Product/101",
    handle: "aurora-wool-jacket",
    path: "/products/aurora-wool-jacket",
    title: "Aurora Wool Jacket",
    type: "product",
  },
  {
    id: "gid://shopify/Product/102",
    handle: "everyday-canvas-tote",
    path: "/products/everyday-canvas-tote",
    title: "Everyday Canvas Tote",
    type: "product",
  },
  {
    id: "gid://shopify/Collection/201",
    handle: "new-arrivals",
    path: "/collections/new-arrivals",
    title: "New Arrivals",
    type: "collection",
  },
  { id: "gid://shopify/Page/2", handle: "cart", path: "/cart", title: "Cart", type: "cart" },
  {
    id: "gid://shopify/Page/3",
    handle: "checkout",
    path: "/checkouts",
    title: "Checkout",
    type: "checkout",
  },
];

export const MOCK_GA4_METRICS: GA4PageMetrics[] = [
  {
    path: "/",
    sessions: 12000,
    screenPageViews: 15400,
    averageEngagementTimeSeconds: 38,
    bounceRate: 0.42,
    conversions: 210,
    deviceSessions: { desktop: 4800, mobile: 6600, tablet: 600 },
  },
  {
    path: "/products/aurora-wool-jacket",
    sessions: 5200,
    screenPageViews: 6100,
    averageEngagementTimeSeconds: 95,
    bounceRate: 0.31,
    conversions: 38, // ~0.73% conversion despite strong engagement time
    deviceSessions: { desktop: 1600, mobile: 3300, tablet: 300 },
  },
  {
    path: "/products/everyday-canvas-tote",
    sessions: 3100,
    screenPageViews: 3400,
    averageEngagementTimeSeconds: 12, // very low engagement time
    bounceRate: 0.68,
    conversions: 9,
    deviceSessions: { desktop: 900, mobile: 2050, tablet: 150 },
  },
  {
    path: "/collections/new-arrivals",
    sessions: 8400,
    screenPageViews: 11200,
    averageEngagementTimeSeconds: 46,
    bounceRate: 0.39,
    conversions: 0, // collection pages don't convert directly, expected
    deviceSessions: { desktop: 2900, mobile: 5000, tablet: 500 },
  },
  {
    path: "/cart",
    sessions: 1900,
    screenPageViews: 2500,
    averageEngagementTimeSeconds: 54,
    bounceRate: 0.22,
    conversions: 640,
    deviceSessions: { desktop: 700, mobile: 1100, tablet: 100 },
  },
  {
    path: "/checkouts",
    sessions: 1550,
    screenPageViews: 1980,
    averageEngagementTimeSeconds: 71,
    bounceRate: 0.18,
    conversions: 640,
    deviceSessions: { desktop: 640, mobile: 810, tablet: 100 },
  },
];

export const MOCK_SHOPIFY_FACTS: ShopifyPageFacts[] = [
  { path: "/", page: MOCK_PAGES[0] },
  {
    path: "/products/aurora-wool-jacket",
    page: MOCK_PAGES[1],
    hasProductReviews: false,
    productPriceCents: 24900,
    productImageCount: 2,
  },
  {
    path: "/products/everyday-canvas-tote",
    page: MOCK_PAGES[2],
    hasProductReviews: true,
    productPriceCents: 4800,
    productImageCount: 4,
  },
  { path: "/collections/new-arrivals", page: MOCK_PAGES[3] },
  {
    path: "/cart",
    page: MOCK_PAGES[4],
    cartAbandonmentRate: 0.66,
  },
  { path: "/checkouts", page: MOCK_PAGES[5], cartAbandonmentRate: 0.55 },
];

// Mock Google Search Console rows for a car show display-board store. Each row
// is shaped to exercise a future SEO rule:
//  - "car show display board" ranks well (healthy baseline)
//  - "car show sign" sits in striking distance (positions 8-20)
//  - "custom car show board" has a CTR far below what its position should earn
//  - "car show placard" splits impressions across two pages (cannibalisation)
//  - "car show board ideas" gets impressions only on the home page (content gap)
//  - "classic car show display stand" is stuck past position 20 (authority gap)
const MOCK_SITE = "https://carshowboards.example";

function kw(
  query: string,
  path: string,
  clicks: number,
  impressions: number,
  position: number
): KeywordMetrics {
  return {
    query,
    path,
    url: `${MOCK_SITE}${path}`,
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : 0,
    position,
  };
}

export const MOCK_KEYWORD_METRICS: KeywordMetrics[] = [
  kw("car show display board", "/products/custom-car-show-board", 410, 3200, 2.4),
  kw("car show sign", "/products/custom-car-show-board", 38, 2900, 11.6),
  kw("custom car show board", "/products/custom-car-show-board", 12, 1500, 3.1),
  kw("car show placard", "/products/car-show-placard", 25, 900, 9.8),
  kw("car show placard", "/collections/car-show-boards", 9, 760, 14.2),
  kw("car show board ideas", "/", 3, 1800, 18.5),
  kw("classic car show display stand", "/products/display-stand", 1, 640, 34.0),
  kw("car show boards", "/collections/car-show-boards", 150, 1100, 4.0),
];

// Product SEO fields for the mock keyword data above.
//  - custom-car-show-board ranks for several queries but has no meta
//    description, a thin description and images without alt text
//  - car-show-placard and display-stand are well filled in, so the display
//    stand's poor ranking reads as an authority (backlinks) problem
export const MOCK_PRODUCT_SEO_FACTS: ProductSeoFacts[] = [
  {
    path: "/products/custom-car-show-board",
    productId: "gid://shopify/Product/301",
    title: "Custom Car Show Board",
    seoTitle: "Custom Car Show Board | Car Show Boards",
    seoDescription: undefined,
    descriptionLength: 120,
    imageCount: 3,
    imagesMissingAlt: 2,
  },
  {
    path: "/products/car-show-placard",
    productId: "gid://shopify/Product/302",
    title: "Car Show Placard",
    seoTitle: "Car Show Placard - Printed Vehicle Info Sign",
    seoDescription:
      "Weatherproof car show placard printed with your vehicle's year, make, model and build details. Ships in 3 days.",
    descriptionLength: 820,
    imageCount: 5,
    imagesMissingAlt: 0,
  },
  {
    path: "/products/display-stand",
    productId: "gid://shopify/Product/303",
    title: "Classic Car Show Display Stand",
    seoTitle: "Classic Car Show Display Stand for Signs & Boards",
    seoDescription:
      "Sturdy, foldable display stand built for classic car show boards and placards. Fits 18x24 and 24x36 signs.",
    descriptionLength: 640,
    imageCount: 4,
    imagesMissingAlt: 0,
  },
];

// Used in mock mode when data/target-keywords.json doesn't exist.
export const MOCK_TARGET_KEYWORDS: TargetKeyword[] = [
  { keyword: "car show display board", path: "/products/custom-car-show-board" },
  { keyword: "classic car show display stand", path: "/products/display-stand" },
  { keyword: "car show registration board" }, // nothing ranks yet -> content task
];
