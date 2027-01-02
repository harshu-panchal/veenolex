import { jest } from "@jest/globals";

/**
 * Regression cover for product edits destroying photos.
 *
 * `applyMediaFields` was shared by createProduct and updateProduct with one
 * rule: "no mainImage in the payload -> promote the first gallery photo to
 * the cover, and remove it from the gallery". Correct on create, ruinous on
 * update, where an absent mainImage means "unchanged" - the admin/seller edit
 * forms never resend the cover URL, so every save (a price, a stock count,
 * anything at all) overwrote the stored cover with gallery[0] and deleted
 * that photo from the gallery. Reported live on /admin/products: "whenever i
 * add quantity, add price or do anything the photo is getting deleted".
 *
 * A three-photo gallery was emptied in three saves and the original cover was
 * lost on the first one. Fixed by making the helper mode-aware and by having
 * the forms state retained URLs explicitly (`mainImageUrl`, `*Keep`).
 */

const mockFindOne = jest.fn();
const mockFindByIdAndUpdate = jest.fn();

jest.unstable_mockModule("../app/models/product.js", () => ({
  default: {
    findOne: mockFindOne,
    findByIdAndUpdate: mockFindByIdAndUpdate,
    findById: jest.fn(),
    find: jest.fn(),
    countDocuments: jest.fn().mockResolvedValue(0),
  },
}));

jest.unstable_mockModule("../app/models/sellerInventory.js", () => ({ default: {} }));
jest.unstable_mockModule("../app/services/customerVisibilityService.js", () => ({
  parseCustomerCoordinates: () => ({ valid: false, lat: null, lng: null }),
  getNearbySellerIdsForCustomer: jest.fn().mockResolvedValue([]),
}));
jest.unstable_mockModule("../app/services/fulfillmentRoutingService.js", () => ({
  annotateMasterAvailability: (p) => p,
  getFulfillmentWarehouse: jest.fn().mockResolvedValue({ hasLocation: false }),
}));
jest.unstable_mockModule("../app/services/deliveryEtaService.js", () => ({
  productDeliveryEstimate: () => ({ minMinutes: 30, maxMinutes: 120 }),
}));
jest.unstable_mockModule("../app/services/searchSyncService.js", () => ({
  enqueueProductIndex: jest.fn().mockResolvedValue(undefined),
  enqueueProductRemoval: jest.fn().mockResolvedValue(undefined),
}));
jest.unstable_mockModule("../app/services/cacheService.js", () => ({
  buildKey: (...parts) => parts.join(":"),
  getOrSet: async (_key, fetchFn) => fetchFn(),
  getTTL: () => 60,
  invalidate: jest.fn().mockResolvedValue(undefined),
}));
jest.unstable_mockModule("../app/services/mediaService.js", () => ({
  uploadToCloudinary: jest.fn(),
}));
jest.unstable_mockModule("../app/services/stockService.js", () => ({
  broadcastProductStock: jest.fn(),
}));
jest.unstable_mockModule("../app/services/logger.js", () => ({
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));
jest.unstable_mockModule("../app/utils/geoUtils.js", () => ({ distanceMeters: () => 0 }));
jest.unstable_mockModule("../app/services/entityNameCache.js", () => ({
  resolveCategoryName: jest.fn(),
  resolveSellerName: jest.fn(),
}));
jest.unstable_mockModule("../app/services/productModerationService.js", () => ({
  PRODUCT_APPROVAL_STATUS: { APPROVED: "approved", PENDING: "pending", REJECTED: "rejected" },
  getProductApprovalConfig: jest.fn().mockResolvedValue({ sellerEditRequiresApproval: false }),
  getApprovedOrLegacyFilter: () => ({}),
  buildApprovalStatusFilter: () => ({}),
  normalizeProductModerationFields: (p) => p,
  normalizeProductDocumentModeration: (p) => p,
  sanitizeApprovalNote: (n) => n,
  resolveProductApprovalStatus: () => "approved",
  buildAdminApprovedModerationUpdate: () => ({}),
  buildSellerApprovedModerationUpdate: () => ({}),
  buildSellerPendingModerationUpdate: () => ({}),
}));

const { updateProduct } = await import("../app/controller/productController.js");

const COVER = "https://cdn.test/COVER.jpg";
const GAL = (n) => `https://cdn.test/GAL${n}.jpg`;
const RES = (n) => `https://cdn.test/RES${n}.jpg`;

function mockRes() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
}

/** The body the fixed admin/seller edit form sends for a stored product. */
function formBody(stored, overrides = {}) {
  return {
    name: stored.name,
    price: "500",
    mainImageUrl: stored.mainImage || "",
    galleryImagesKeep: JSON.stringify(stored.galleryImages || []),
    resultImagesKeep: JSON.stringify(stored.resultImages || []),
    ...overrides,
  };
}

/** Runs one save and returns the $set that reached Mongo. */
async function save(stored, body, { role = "admin", files = [] } = {}) {
  mockFindOne.mockResolvedValueOnce({ ...stored });
  mockFindByIdAndUpdate.mockResolvedValueOnce({ ...stored });
  const req = {
    params: { id: "p1" },
    user: { id: "admin-1", role },
    body,
    files,
  };
  const res = mockRes();
  await updateProduct(req, res);
  expect(res.status).toHaveBeenCalledWith(200);
  return mockFindByIdAndUpdate.mock.calls.at(-1)[1].$set;
}

describe("editing a product does not destroy its photos", () => {
  beforeEach(() => jest.clearAllMocks());

  test("a price-only edit leaves the cover and gallery untouched", async () => {
    const stored = {
      name: "Rice Water Face Wash",
      mainImage: COVER,
      galleryImages: [GAL(1), GAL(2), GAL(3)],
      resultImages: [RES(1)],
    };

    const set = await save(stored, formBody(stored));

    expect(set.mainImage).toBe(COVER);
    expect(set.galleryImages).toEqual([GAL(1), GAL(2), GAL(3)]);
    expect(set.resultImages).toEqual([RES(1)]);
  });

  test("repeated edits do not erode the gallery one photo at a time", async () => {
    let stored = {
      name: "Rice Water Face Wash",
      mainImage: COVER,
      galleryImages: [GAL(1), GAL(2), GAL(3)],
      resultImages: [],
    };

    for (let i = 0; i < 5; i++) {
      const set = await save(stored, formBody(stored));
      stored = { ...stored, ...set };
    }

    expect(stored.mainImage).toBe(COVER);
    expect(stored.galleryImages).toEqual([GAL(1), GAL(2), GAL(3)]);
  });

  test("a product with a single gallery photo keeps both cover and photo", async () => {
    const stored = { name: "X", mainImage: COVER, galleryImages: [GAL(1)], resultImages: [] };

    const set = await save(stored, formBody(stored));

    expect(set.mainImage).toBe(COVER);
    expect(set.galleryImages).toEqual([GAL(1)]);
  });

  test("deleting one gallery photo removes exactly that one", async () => {
    const stored = {
      name: "X",
      mainImage: COVER,
      galleryImages: [GAL(1), GAL(2), GAL(3)],
      resultImages: [],
    };

    const set = await save(
      stored,
      formBody(stored, { galleryImagesKeep: JSON.stringify([GAL(1), GAL(3)]) }),
    );

    expect(set.mainImage).toBe(COVER);
    expect(set.galleryImages).toEqual([GAL(1), GAL(3)]);
  });

  test("the last gallery photo can be deleted", async () => {
    const stored = { name: "X", mainImage: COVER, galleryImages: [GAL(1)], resultImages: [] };

    const set = await save(stored, formBody(stored, { galleryImagesKeep: "[]" }));

    expect(set.galleryImages).toEqual([]);
    expect(set.mainImage).toBe(COVER);
  });

  test("all result images can be cleared", async () => {
    const stored = { name: "X", mainImage: COVER, galleryImages: [], resultImages: [RES(1), RES(2)] };

    const set = await save(stored, formBody(stored, { resultImagesKeep: "[]" }));

    expect(set.resultImages).toEqual([]);
  });

  test("an update that mentions no media at all touches no media field", async () => {
    const stored = { name: "X", mainImage: COVER, galleryImages: [GAL(1)], resultImages: [] };

    const set = await save(stored, { status: "coming_soon" });

    expect(set).not.toHaveProperty("mainImage");
    expect(set).not.toHaveProperty("galleryImages");
    expect(set).not.toHaveProperty("resultImages");
    expect(set.status).toBe("coming_soon");
  });

  test("a legacy payload (gallery URLs, no cover) no longer steals gallery[0]", async () => {
    const stored = {
      name: "X",
      mainImage: COVER,
      galleryImages: [GAL(1), GAL(2)],
      resultImages: [],
    };

    // The pre-fix shape: gallery URLs under the plain key, no mainImage.
    const set = await save(stored, {
      name: stored.name,
      galleryImages: [GAL(1), GAL(2)],
    });

    expect(set).not.toHaveProperty("mainImage");
    expect(set.galleryImages).toEqual([GAL(1), GAL(2)]);
  });

  test("seller edits are protected the same way as admin edits", async () => {
    const stored = { name: "X", mainImage: COVER, galleryImages: [GAL(1)], resultImages: [] };

    const set = await save(stored, formBody(stored), { role: "seller" });

    expect(set.mainImage).toBe(COVER);
    expect(set.galleryImages).toEqual([GAL(1)]);
  });
});
