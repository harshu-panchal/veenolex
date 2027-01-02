import Product from "../models/product.js";
import Setting from "../models/setting.js";
import SellerInventory from "../models/sellerInventory.js";
import { handleResponse } from "../utils/helper.js";
import { slugify } from "../utils/slugify.js";
import getPagination from "../utils/pagination.js";
import {
  parseCustomerCoordinates,
  getNearbySellerIdsForCustomer,
} from "../services/customerVisibilityService.js";
import {
  annotateMasterAvailability,
  getFulfillmentWarehouse,
} from "../services/fulfillmentRoutingService.js";
import { productDeliveryEstimate } from "../services/deliveryEtaService.js";

// Customers only see how long delivery takes, never how it is delivered.
const CUSTOMER_HIDDEN_PRODUCT_FIELDS = [
  "deliveryMethod",
  "deliveryBadge",
  "estimatedDeliveryTime",
  "fulfillmentSource",
  "localStock",
  "warehouseStock",
  "shippingPartner",
  "zoneOutDeliveryEnabled",
  "zoneOutPrice",
];

function withCustomerDeliveryEstimate(product, warehouse) {
  if (!product) return product;
  const fromLocalSeller = product.sellerId
    ? product.isInZone !== false
    : product.fulfillmentSource === "LOCAL_SELLER";
  const clean = { ...product };
  for (const field of CUSTOMER_HIDDEN_PRODUCT_FIELDS) delete clean[field];
  clean.deliveryEstimate = productDeliveryEstimate({ fromLocalSeller, warehouse });
  return clean;
}
import {
  enqueueProductIndex,
  enqueueProductRemoval,
} from "../services/searchSyncService.js";
import { buildKey, getOrSet, getTTL, invalidate } from "../services/cacheService.js";
import { uploadToCloudinary } from "../services/mediaService.js";
import { broadcastProductStock } from "../services/stockService.js";
import logger from "../services/logger.js";
import { distanceMeters } from "../utils/geoUtils.js";
import { resolveCategoryName, resolveSellerName } from "../services/entityNameCache.js";
import {
  PRODUCT_APPROVAL_STATUS,
  getProductApprovalConfig,
  getApprovedOrLegacyFilter,
  buildApprovalStatusFilter,
  normalizeProductModerationFields,
  sanitizeApprovalNote,
  resolveProductApprovalStatus,
} from "../services/productModerationService.js";
import { buildSearchRegex } from "../utils/regex.js";

// Phase 3 P3-5: when search term is reasonably specific and the env flag
// is enabled, prefer Mongo's `name + tags` text index over case-insensitive
// regex. Default OFF — keeps existing substring-search semantics so the
// behavior of the customer-facing search bar is unchanged unless explicitly
// opted in by ops.
function isProductTextSearchEnabled() {
  return (
    String(process.env.PRODUCT_SEARCH_USE_TEXT || "false").toLowerCase() === "true"
  );
}

function buildProductListKey(queryParams) {
  const sorted = Object.keys(queryParams)
    .sort()
    .reduce((acc, k) => {
      acc[k] = String(queryParams[k] ?? "").trim().toLowerCase();
      return acc;
    }, {});
  return buildKey("catalog", "productList", JSON.stringify(sorted));
}

function isCustomerVisibilityRequest(req) {
  const role = String(req.user?.role || "").toLowerCase();
  // Admin and seller should not be subject to location filtering
  return !role || (role !== "admin" && role !== "seller" && role !== "delivery");
}

function parseSellerIdFilters({ sellerId, sellerIds }) {
  if (typeof sellerIds === "string" && sellerIds.trim()) {
    return sellerIds
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean)
      .map(String);
  }

  if (sellerId) {
    return [String(sellerId)];
  }

  return [];
}

/**
 * Keep product-level and variant stock in step on save (sales deduct from
 * both). One variant: the product stock field is the number the seller or
 * admin manages, so the variant follows it. Several variants: the product
 * stock is their total.
 */
function syncVariantStock(productData) {
  const variants = productData.variants;
  if (!Array.isArray(variants) || variants.length === 0) return;
  const hasProductStock =
    productData.stock !== undefined && productData.stock !== null && productData.stock !== "";
  if (variants.length === 1) {
    if (hasProductStock) {
      variants[0].stock = Math.max(Number(productData.stock) || 0, 0);
    } else {
      productData.stock = Math.max(Number(variants[0].stock) || 0, 0);
    }
    return;
  }
  productData.stock = variants.reduce((sum, v) => sum + Math.max(Number(v.stock) || 0, 0), 0);
}

function makeProductSku(name, index = 1) {
  const prefix = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 5) || "item";
  return `${prefix}-${String(index).padStart(3, "0")}`;
}

async function getUniqueSlug(name, model, currentId = null) {
  const baseSlug = slugify(name);
  let slug = baseSlug;
  let count = 1;
  while (true) {
    const query = { slug };
    if (currentId) {
      query._id = { $ne: currentId };
    }
    const exists = await model.findOne(query);
    if (!exists) {
      return slug;
    }
    slug = `${baseSlug}-${count}`;
    count++;
  }
}

async function getUniqueSku(name, model, currentId = null, index = 1) {
  const prefix = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 5) || "item";
  
  let count = index;
  while (true) {
    const sku = `${prefix}-${String(count).padStart(3, "0")}`;
    const query = { sku };
    if (currentId) {
      query._id = { $ne: currentId };
    }
    const exists = await model.findOne(query);
    if (!exists) {
      return sku;
    }
    count++;
  }
}

function parseJsonIfString(value) {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

function normalizeUrl(value) {
  const normalized = String(value || "").trim();
  if (!/^https?:\/\//i.test(normalized)) return "";
  return normalized;
}

function parseImageList(input) {
  const candidate = parseJsonIfString(input);
  if (Array.isArray(candidate)) {
    return candidate.map((item) => normalizeUrl(item)).filter(Boolean);
  }
  if (typeof candidate === "string" && candidate.includes(",")) {
    return candidate
      .split(",")
      .map((item) => normalizeUrl(item))
      .filter(Boolean);
  }
  const single = normalizeUrl(candidate);
  return single ? [single] : [];
}

function has(payload, key) {
  return Object.prototype.hasOwnProperty.call(payload, key);
}

/**
 * Normalises mainImage / galleryImages / resultImages on an incoming payload.
 *
 * The two modes are NOT cosmetic. On create, a payload with no `mainImage`
 * means "none was chosen", so promoting the first gallery photo to the cover
 * is helpful. On update, a payload with no `mainImage` means "the cover is
 * unchanged" - promoting there overwrote the saved cover with a gallery photo
 * AND removed that photo from the gallery, so every edit (a price, a stock
 * count, anything) destroyed one image until the gallery ran dry.
 *
 * Under "update" a key that is absent is therefore left out of the $set
 * entirely, and a key that is present but empty is an explicit clear.
 *
 * Callers submit retained URLs under the `*Keep` keys and newly uploaded
 * files under the plain keys, so the two can never be confused.
 */
function applyMediaFields(productData, { mode = "create" } = {}) {
  const isUpdate = mode === "update";

  // --- Cover photo -------------------------------------------------------
  // `mainImage` is set from an uploaded file; `mainImageUrl` is the URL the
  // client kept. An empty mainImageUrl on update is a deliberate removal.
  const uploadedMain = normalizeUrl(productData.mainImage);
  const keptMainProvided = has(productData, "mainImageUrl");
  const keptMain = normalizeUrl(productData.mainImageUrl);
  delete productData.mainImageUrl;

  const galleryProvided =
    has(productData, "galleryImages") ||
    has(productData, "galleryImagesKeep") ||
    has(productData, "images");
  const mergedGallery = [
    ...parseImageList(productData.galleryImagesKeep),
    ...parseImageList(productData.galleryImages),
    ...parseImageList(productData.images),
  ].filter(Boolean);
  delete productData.galleryImagesKeep;

  if (uploadedMain) {
    productData.mainImage = uploadedMain;
  } else if (keptMain) {
    productData.mainImage = keptMain;
  } else if (!isUpdate && mergedGallery.length > 0) {
    // Create only: fall back to the first gallery photo as the cover.
    productData.mainImage = mergedGallery[0];
    mergedGallery.shift();
  } else if (isUpdate && keptMainProvided) {
    // The client sent an empty mainImageUrl: the cover was removed on purpose.
    productData.mainImage = "";
  } else {
    // Nothing said about the cover - leave whatever is stored alone.
    delete productData.mainImage;
  }

  if (mergedGallery.length > 0) {
    productData.galleryImages = mergedGallery;
  } else if (galleryProvided) {
    productData.galleryImages = [];
  } else {
    delete productData.galleryImages;
  }
  delete productData.images;

  // --- Result images -----------------------------------------------------
  const resultProvided =
    has(productData, "resultImages") || has(productData, "resultImagesKeep");
  const mergedResults = [
    ...parseImageList(productData.resultImagesKeep),
    ...parseImageList(productData.resultImages),
  ].filter(Boolean);
  delete productData.resultImagesKeep;

  if (mergedResults.length > 0) {
    productData.resultImages = mergedResults;
  } else if (resultProvided) {
    productData.resultImages = [];
  } else {
    delete productData.resultImages;
  }
}

const RESTRICTED_MODERATION_FIELDS = [
  "approvalStatus",
  "approvalRequestedAt",
  "approvalReviewedAt",
  "approvalReviewedBy",
  "approvalNote",
  "lastSubmittedByRole",
];

function stripRestrictedModerationFields(payload = {}) {
  for (const field of RESTRICTED_MODERATION_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(payload, field)) {
      delete payload[field];
    }
  }
}

function normalizeProductDocumentModeration(product) {
  if (!product) return product;
  return normalizeProductModerationFields(product);
}

function normalizeProductListModeration(items = []) {
  if (!Array.isArray(items)) return [];
  return items.map((item) => normalizeProductDocumentModeration(item));
}

function buildSellerPendingModerationUpdate() {
  return {
    approvalStatus: PRODUCT_APPROVAL_STATUS.PENDING,
    approvalRequestedAt: new Date(),
    approvalReviewedAt: null,
    approvalReviewedBy: null,
    approvalNote: "",
    lastSubmittedByRole: "seller",
  };
}

function buildSellerApprovedModerationUpdate() {
  return {
    approvalStatus: PRODUCT_APPROVAL_STATUS.APPROVED,
    approvalRequestedAt: null,
    approvalReviewedAt: null,
    approvalReviewedBy: null,
    approvalNote: "",
    lastSubmittedByRole: "seller",
  };
}

function buildAdminApprovedModerationUpdate(adminId, note = "") {
  return {
    approvalStatus: PRODUCT_APPROVAL_STATUS.APPROVED,
    approvalRequestedAt: null,
    approvalReviewedAt: new Date(),
    approvalReviewedBy: adminId || null,
    approvalNote: sanitizeApprovalNote(note),
    lastSubmittedByRole: "admin",
  };
}

function buildAdminRejectedModerationUpdate(adminId, note = "") {
  return {
    approvalStatus: PRODUCT_APPROVAL_STATUS.REJECTED,
    approvalRequestedAt: null,
    approvalReviewedAt: new Date(),
    approvalReviewedBy: adminId || null,
    approvalNote: sanitizeApprovalNote(note),
    lastSubmittedByRole: "admin",
  };
}

/* ===============================
   GET ALL PRODUCTS (Public/Admin)
================================ */
/**
 * Is a given point somewhere we can actually deliver to?
 *
 * Mirrors the real fulfilment chain: a local seller takes the order first,
 * and the admin warehouse covers anything inside its own service radius.
 * The storefront stays browsable everywhere, so this is what checkout and the
 * address picker use to tell the customer before they commit to an order.
 */
export const getServiceability = async (req, res) => {
  try {
    const coords = parseCustomerCoordinates(req.query || {});
    if (!coords.valid) {
      return handleResponse(res, 400, "lat and lng are required");
    }

    const [nearbySellerIds, warehouse] = await Promise.all([
      getNearbySellerIdsForCustomer(coords.lat, coords.lng),
      getFulfillmentWarehouse(),
    ]);

    const sellerCount = Array.isArray(nearbySellerIds) ? nearbySellerIds.length : 0;

    let warehouseServiceable = false;
    if (warehouse?.hasLocation) {
      const radiusM = (Number(warehouse.serviceRadiusKm) || 0) * 1000;
      const distance = distanceMeters(
        coords.lat,
        coords.lng,
        warehouse.lat,
        warehouse.lng,
      );
      warehouseServiceable = radiusM > 0 && distance <= radiusM;
    }

    return handleResponse(res, 200, "Serviceability checked", {
      serviceable: sellerCount > 0 || warehouseServiceable,
      nearbySellerCount: sellerCount,
      warehouseServiceable,
    });
  } catch (error) {
    logger.error("Error checking serviceability", { error: error.message });
    return handleResponse(res, 500, error.message);
  }
};

export const getProducts = async (req, res) => {
  try {
    const {
      search,
      category,
      subcategory,
      header,
      status,
      approvalStatus,
      sellerId,
      featured,
      categoryId,
      subcategoryId,
      headerId,
      categoryIds,
      sellerIds,
      sort,
      lat,
      lng,
    } = req.query;
    const enforceRadius = isCustomerVisibilityRequest(req);

    const query = {};
    if (search) {
      const term = String(search).trim();
      if (term) {
        if (isProductTextSearchEnabled() && term.length >= 3) {
          query.$text = { $search: term };
        } else {
          // P3-5: substring search is preserved (so customer-facing UX
          // doesn't shift) but the term is now regex-escaped to avoid
          // injection and runtime errors on `(`, `*`, etc.
          query.name = buildSearchRegex(term, { anchored: false });
        }
      }
    }

    // Support both field names for flexibility (backward compatibility)
    const finalHeaderId = header || headerId;
    const finalCategoryId = category || categoryId;
    const finalSubcategoryId = subcategory || subcategoryId;

    if (finalHeaderId && finalHeaderId !== "all") query.headerId = finalHeaderId;
    if (finalCategoryId && finalCategoryId !== "all") query.categoryId = finalCategoryId;
    if (finalSubcategoryId && finalSubcategoryId !== "all") query.subcategoryId = finalSubcategoryId;

    const requestedSellerIds = parseSellerIdFilters({ sellerId, sellerIds });
    const coords = parseCustomerCoordinates({ lat, lng });
    // Browsing without a location is allowed: a visitor who has not granted
    // location (or has not set an address yet) sees the full catalogue rather
    // than an empty store. Zone filtering is applied only once we actually
    // know where they are; serviceability is confirmed at checkout, where it
    // can be acted on. Customer-facing status/approval filtering below is
    // unaffected and still applies.
    const shouldApplyLocationFilter = coords.valid;
    let nearbySet = new Set();
    
    if (shouldApplyLocationFilter) {
      const nearbySellerIds = await getNearbySellerIdsForCustomer(
        coords.lat,
        coords.lng,
      );

      nearbySet = new Set(nearbySellerIds.map(String));
      const finalSellerIds = requestedSellerIds.length
        ? requestedSellerIds.filter((id) => nearbySet.has(String(id)))
        : nearbySellerIds;

      if (requestedSellerIds.length > 0) {
        // Browsing a specific store: that store's own listing.
        let locationCondition = [];
        if (finalSellerIds.length > 0) {
          locationCondition.push({ sellerId: { $in: finalSellerIds } });
        }
        const outOfZoneCondition = {
          zoneOutDeliveryEnabled: true,
          sellerId: { $in: requestedSellerIds },
        };
        if (locationCondition.length > 0) {
          query.$or = [...locationCondition, outOfZoneCondition];
        } else {
          Object.assign(query, outOfZoneCondition);
        }
      } else {
        // Main catalog: one card per admin master product (fulfilment is
        // routed to a local seller or the admin warehouse at checkout).
        // Seller clones of masters are hidden to avoid duplicate cards;
        // sellers' own products follow the usual zone rules.
        query.$or = [
          { sellerId: null },
          { sellerId: { $in: nearbySellerIds }, adminProductId: null },
          { zoneOutDeliveryEnabled: true, sellerId: { $ne: null }, adminProductId: null },
        ];
      }
    } else if (enforceRadius && requestedSellerIds.length === 0) {
      // Same main-catalog shape, minus the "nearby" narrowing we cannot do
      // without coordinates. Collapsing clones is not a location decision:
      // skipping this entirely (the case for any visitor who has not granted
      // location, e.g. a fresh/incognito session) returned every seller's
      // clone of an admin master as its own card, each labelled with that
      // seller's shop name, instead of one card per product.
      query.$or = [
        { sellerId: null },
        { sellerId: { $ne: null }, adminProductId: null },
      ];
    }

    if (categoryIds && typeof categoryIds === "string") {
      const ids = categoryIds
        .split(",")
        .map((id) => id.trim())
        .filter((id) => id && id !== "all");
      if (ids.length) query.categoryId = { $in: ids };
    }
    // Multiple sellers: sellerIds=id1,id2 (or single sellerId)
    if (!query.sellerId) {
      if (sellerIds && typeof sellerIds === "string") {
        const ids = sellerIds
          .split(",")
          .map((id) => id.trim())
          .filter((id) => id && id !== "all");
        if (ids.length) query.sellerId = { $in: ids };
      } else if (sellerId) {
        if (sellerId === "admin" || sellerId === "null") {
          query.sellerId = { $in: [null, undefined] };
        } else {
          query.sellerId = sellerId;
        }
      }
    }

    if (featured !== undefined) query.isFeatured = featured === "true";

    let finalQuery = { ...query };
    if (enforceRadius) {
      if (status === "coming_soon") {
        finalQuery.status = "coming_soon";
      } else {
        finalQuery.status = "active";
      }
      finalQuery = { $and: [finalQuery, getApprovedOrLegacyFilter()] };
    } else {
      if (status && status !== "all") {
        finalQuery.status = status;
      }
      if (approvalStatus && String(approvalStatus).trim().toLowerCase() !== "all") {
        const moderationFilter = buildApprovalStatusFilter(approvalStatus);
        if (Object.keys(moderationFilter).length > 0) {
          finalQuery = { $and: [finalQuery, moderationFilter] };
        }
      }
    }

    const { page, limit, skip } = getPagination(req, {
      defaultLimit: 24,
      maxLimit: 1000,
    });

    const sortMap = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      "name-asc": { name: 1, createdAt: -1 },
      "name-desc": { name: -1, createdAt: -1 },
      "price-asc": { price: 1, createdAt: -1 },
      "price-desc": { price: -1, createdAt: -1 },
      "stock-asc": { stock: 1, createdAt: -1 },
      "stock-desc": { stock: -1, createdAt: -1 },
    };
    const sortQuery = sortMap[String(sort || "newest").toLowerCase()] || sortMap.newest;

    const fetchFn = async () => {
      const [rawProducts, total] = await Promise.all([
        Product.find(finalQuery)
          .select(
            "name slug description sku price salePrice stock brand weight offerText marketedBy manufacturedBy bestBefore licenseNo ingredients mainImage galleryImages resultImages tabbedSections headerId categoryId subcategoryId sellerId status approvalStatus approvalRequestedAt approvalReviewedAt approvalReviewedBy approvalNote lastSubmittedByRole isFeatured variants createdAt zoneOutDeliveryEnabled shippingPartner zoneOutPrice",
          )
          // No .populate() — names resolved via cache-backed entityNameCache
          .sort(sortQuery)
          .skip(skip)
          .limit(limit)
          .lean(),
        Product.countDocuments(finalQuery),
      ]);

      // Collect unique category IDs (headerId, categoryId, subcategoryId) and seller IDs
      const categoryIdSet = new Set();
      const sellerIdSet = new Set();
      for (const p of rawProducts) {
        if (p.headerId) categoryIdSet.add(String(p.headerId));
        if (p.categoryId) categoryIdSet.add(String(p.categoryId));
        if (p.subcategoryId) categoryIdSet.add(String(p.subcategoryId));
        if (p.sellerId) sellerIdSet.add(String(p.sellerId));
      }

      // Resolve names (cache-backed), local stock for admin catalog items and
      // the warehouse in parallel — none depends on another.
      const [categoryEntries, sellerEntries, annotatedProducts, warehouse] = await Promise.all([
        Promise.all(
          [...categoryIdSet].map(async (id) => [id, await resolveCategoryName(id)]),
        ),
        Promise.all(
          [...sellerIdSet].map(async (id) => [id, await resolveSellerName(id)]),
        ),
        shouldApplyLocationFilter
          ? annotateMasterAvailability(rawProducts, [...nearbySet])
          : rawProducts,
        enforceRadius ? getFulfillmentWarehouse() : null,
      ]);

      const nameMap = Object.fromEntries([...categoryEntries, ...sellerEntries]);

      // Enrich products to match the shape previously returned by .populate().
      // Admin catalog items keep the availability fields set above.
      const products = annotatedProducts.map((p) => {
        let isInZone = p.isInZone ?? true;
        let deliveryMethod = p.deliveryMethod || "SELLER_DIRECT";
        let estimatedDeliveryTime = p.estimatedDeliveryTime || "2-3 hours";
        let deliveryBadge = p.deliveryBadge || "Fast Local Delivery";
        
        if (shouldApplyLocationFilter && p.sellerId) {
          isInZone = nearbySet.has(String(p.sellerId));
          if (!isInZone && p.zoneOutDeliveryEnabled) {
            deliveryMethod = "WAREHOUSE_SHIPPING";
            estimatedDeliveryTime = "2-3 days";
            deliveryBadge = "Delivered by Veenolex";
          }
        }

        return {
          ...p,
          isInZone,
          deliveryMethod,
          estimatedDeliveryTime,
          deliveryBadge,
          headerId: p.headerId
            ? { _id: p.headerId, name: nameMap[String(p.headerId)] ?? null }
            : null,
          categoryId: p.categoryId
            ? { _id: p.categoryId, name: nameMap[String(p.categoryId)] ?? null }
            : null,
          subcategoryId: p.subcategoryId
            ? { _id: p.subcategoryId, name: nameMap[String(p.subcategoryId)] ?? null }
            : null,
          sellerId: p.sellerId
            ? { _id: p.sellerId, shopName: nameMap[String(p.sellerId)] ?? null }
            : null,
        };
      });

      const withAvailability = enforceRadius
        ? products.map((p) => withCustomerDeliveryEstimate(p, warehouse))
        : products;

      return {
        items: normalizeProductListModeration(withAvailability),
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
        // false when no coordinates were supplied, so the storefront can tell
        // "nothing near you" apart from "you haven't told us where you are".
        locationFiltered: shouldApplyLocationFilter,
      };
    };

    const role = String(req.user?.role || "").toLowerCase();
    const shouldCache = !role || (role !== "admin" && role !== "seller");

    const result = shouldCache
      ? await getOrSet(buildProductListKey(req.query), fetchFn, getTTL("productList"))
      : await fetchFn();

    return handleResponse(res, 200, "Products fetched successfully", result);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   GET SELLER PRODUCTS
================================ */
export const getSellerProducts = async (req, res) => {
  try {
    const sellerId = req.user.id;
    const { stockStatus, sort, approvalStatus } = req.query;
    const { page, limit, skip } = getPagination(req, {
      defaultLimit: 20,
      maxLimit: 100,
    });

    const baseSellerQuery = { sellerId };
    const query = { ...baseSellerQuery };
    if (stockStatus === "in") {
      query.stock = { $gt: 0 };
    } else if (stockStatus === "out") {
      query.stock = 0;
    }

    if (approvalStatus && String(approvalStatus).trim().toLowerCase() !== "all") {
      const approvalFilter = buildApprovalStatusFilter(approvalStatus);
      if (Object.keys(approvalFilter).length > 0) {
        Object.assign(query, approvalFilter);
      }
    }

    const sortMap = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      "name-asc": { name: 1, createdAt: -1 },
      "name-desc": { name: -1, createdAt: -1 },
      "price-asc": { price: 1, createdAt: -1 },
      "price-desc": { price: -1, createdAt: -1 },
      "stock-asc": { stock: 1, createdAt: -1 },
      "stock-desc": { stock: -1, createdAt: -1 },
    };
    const sortQuery = sortMap[String(sort || "newest").toLowerCase()] || sortMap.newest;

    const [
      products,
      total,
      totalAll,
      activeCount,
      lowStockCount,
      outOfStockCount,
      pendingCount,
      approvedCount,
      rejectedCount,
    ] = await Promise.all([
      Product.find(query)
        .select(
          "name slug description sku price salePrice stock lowStockAlert brand weight offerText marketedBy manufacturedBy bestBefore licenseNo ingredients mainImage galleryImages resultImages tabbedSections headerId categoryId subcategoryId sellerId status approvalStatus approvalRequestedAt approvalReviewedAt approvalReviewedBy approvalNote lastSubmittedByRole isFeatured variants createdAt",
        )
        .populate("headerId", "name")
        .populate("categoryId", "name")
        .populate("subcategoryId", "name")
        .populate("sellerId", "shopName")
        .sort(sortQuery)
        .skip(skip)
        .limit(limit)
        .lean(),
      Product.countDocuments(query),
      Product.countDocuments(baseSellerQuery),
      Product.countDocuments({ ...baseSellerQuery, status: "active" }),
      Product.countDocuments({
        ...baseSellerQuery,
        $expr: {
          $and: [
            {
              $gt: [
                {
                  $convert: {
                    input: "$stock",
                    to: "double",
                    onError: 0,
                    onNull: 0,
                  },
                },
                0,
              ],
            },
            {
              $lte: [
                {
                  $convert: {
                    input: "$stock",
                    to: "double",
                    onError: 0,
                    onNull: 0,
                  },
                },
                {
                  $let: {
                    vars: {
                      rawThreshold: {
                        $convert: {
                          input: "$lowStockAlert",
                          to: "double",
                          onError: 0,
                          onNull: 0,
                        },
                      },
                    },
                    in: {
                      $cond: [{ $gt: ["$$rawThreshold", 0] }, "$$rawThreshold", 5],
                    },
                  },
                },
              ],
            },
          ],
        },
      }),
      Product.countDocuments({ ...baseSellerQuery, stock: 0 }),
      Product.countDocuments({
        ...baseSellerQuery,
        approvalStatus: PRODUCT_APPROVAL_STATUS.PENDING,
      }),
      Product.countDocuments({
        ...baseSellerQuery,
        $and: [
          { ...baseSellerQuery },
          buildApprovalStatusFilter(PRODUCT_APPROVAL_STATUS.APPROVED),
        ],
      }),
      Product.countDocuments({
        ...baseSellerQuery,
        approvalStatus: PRODUCT_APPROVAL_STATUS.REJECTED,
      }),
    ]);

    return handleResponse(res, 200, "Seller products fetched", {
      items: normalizeProductListModeration(products),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
      summary: {
        total: totalAll,
        active: activeCount,
        lowStock: lowStockCount,
        outOfStock: outOfStockCount,
        pending: pendingCount,
        approved: approvedCount,
        rejected: rejectedCount,
      },
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   CREATE PRODUCT
================================ */
export const createProduct = async (req, res) => {
  try {
    const role = String(req.user?.role || "").toLowerCase();
    const productData = { ...req.body };
    stripRestrictedModerationFields(productData);

    if (role === "admin") {
      // Admin products are master catalog items, no sellerId needed
    } else {
      productData.sellerId = req.user.id;
    }

    // Handle multipart files (mainImage, galleryImages and resultImages)
    const files = req.files || [];
    if (files.length > 0) {
      const galleryUrls = [];
      const resultUrls = [];
      for (const file of files) {
        try {
          if (file.fieldname === "mainImage") {
            const url = await uploadToCloudinary(file.buffer, "products", {
              mimeType: file.mimetype,
              resourceType: "image",
            });
            productData.mainImage = url;
          } else if (file.fieldname === "galleryImages") {
            const url = await uploadToCloudinary(file.buffer, "products", {
              mimeType: file.mimetype,
              resourceType: "image",
            });
            galleryUrls.push(url);
          } else if (file.fieldname === "resultImages") {
            const url = await uploadToCloudinary(file.buffer, "products", {
              mimeType: file.mimetype,
              resourceType: "image",
            });
            resultUrls.push(url);
          }
        } catch (err) {
          logger.error("Cloudinary upload failed", {
            scope: "createProduct",
            error: err,
          });
        }
      }
      if (galleryUrls.length > 0) {
        productData.galleryImages = galleryUrls;
      }
      if (resultUrls.length > 0) {
        productData.resultImages = resultUrls;
      }
    }

    // Parse JSON fields if they come as strings from FormData
    if (typeof productData.variants === "string") {
      try {
        productData.variants = JSON.parse(productData.variants);
      } catch (e) {
        logger.error("Failed to parse variants JSON", {
          scope: "createProduct",
          error: e,
        });
      }
    }
    if (typeof productData.tabbedSections === "string") {
      try {
        productData.tabbedSections = JSON.parse(productData.tabbedSections);
      } catch (e) {
        logger.error("Failed to parse tabbedSections JSON", {
          scope: "createProduct",
          error: e,
        });
      }
    }
    if (typeof productData.tags === "string" && productData.tags.startsWith("[")) {
      try {
        productData.tags = JSON.parse(productData.tags);
      } catch (e) {
        // Not JSON, keep as is
      }
    }

    if (!productData.name) {
      return handleResponse(res, 400, "Product name is required");
    }
    
    // Auto-generate slug
    if (!productData.slug || productData.slug.trim() === "") {
      productData.slug = await getUniqueSlug(productData.name, Product);
    } else {
      productData.slug = slugify(productData.slug);
    }

    productData.description =
      typeof productData.description === "string"
        ? productData.description.trim()
        : productData.description || "";

    // Auto-generate product SKU if missing
    if (!productData.sku || String(productData.sku).trim() === "") {
      productData.sku = await getUniqueSku(productData.name, Product);
    }

    applyMediaFields(productData, { mode: "create" });

    // Handle tags if string
    if (typeof productData.tags === "string") {
      productData.tags = productData.tags.split(",").map((tag) => tag.trim());
    }

    // Handle variants if string (multipart/form-data sends as string)
    if (typeof productData.variants === "string") {
      try {
        productData.variants = JSON.parse(productData.variants);
      } catch (e) {
        productData.variants = [];
      }
    }

    if (Array.isArray(productData.variants)) {
      productData.variants = productData.variants.map((variant, idx) => ({
        ...variant,
        sku:
          variant?.sku && String(variant.sku).trim()
            ? variant.sku
            : makeProductSku(productData.name, idx + 1),
      }));
    }
    syncVariantStock(productData);

    let moderationUpdate = {};
    let successMessage = "Product created successfully";

    if (role === "admin") {
      moderationUpdate = buildAdminApprovedModerationUpdate(req.user?.id || null);
    } else {
      const approvalConfig = await getProductApprovalConfig();
      if (approvalConfig.sellerCreateRequiresApproval) {
        moderationUpdate = buildSellerPendingModerationUpdate();
        successMessage = "Product submitted for admin approval";
      } else {
        moderationUpdate = buildSellerApprovedModerationUpdate();
      }
    }
    Object.assign(productData, moderationUpdate);

    const product = await Product.create(productData);
    
    if (product && product._id) {
      // Enqueue search indexing asynchronously
      await enqueueProductIndex(product._id.toString());
      await invalidate(`cache:catalog:product:${product._id.toString()}`);
    }

    try {
      await invalidate(buildKey("catalog", "productList", "*"));
      await invalidate("cache:offersections:public:*");
    } catch (cacheErr) {
      logger.error("Cache invalidation error", {
        scope: "createProduct",
        error: cacheErr,
      });
    }

    return handleResponse(
      res,
      201,
      successMessage,
      normalizeProductDocumentModeration(product?.toObject?.() || product),
    );
  } catch (error) {
    logger.error("Create Product Error", { scope: "createProduct", error });
    if (error.code === 11000) {
      const keys = error.keyPattern ? Object.keys(error.keyPattern) : [];
      if (keys.includes("slug")) {
        return handleResponse(res, 400, "Slug already exists");
      }
      if (keys.includes("sku")) {
        return handleResponse(res, 400, "SKU already exists");
      }
      if (keys.includes("adminProductId") && keys.includes("sellerId")) {
        return handleResponse(res, 400, "You have already added this product to your catalog");
      }
      return handleResponse(res, 400, "Slug or SKU already exists");
    }
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   UPDATE PRODUCT
================================ */
export const updateProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const sellerId = req.user.id;
    const role = String(req.user.role || "").toLowerCase();
    const productData = { ...req.body };
    stripRestrictedModerationFields(productData);
    if (Object.prototype.hasOwnProperty.call(productData, "sellerId")) {
      delete productData.sellerId;
    }

    // Handle multipart files (mainImage, galleryImages and resultImages)
    const files = req.files || [];
    if (files.length > 0) {
      const galleryUrls = [];
      const resultUrls = [];
      for (const file of files) {
        try {
          if (file.fieldname === "mainImage") {
            const url = await uploadToCloudinary(file.buffer, "products", {
              mimeType: file.mimetype,
              resourceType: "image",
            });
            productData.mainImage = url;
          } else if (file.fieldname === "galleryImages") {
            const url = await uploadToCloudinary(file.buffer, "products", {
              mimeType: file.mimetype,
              resourceType: "image",
            });
            galleryUrls.push(url);
          } else if (file.fieldname === "resultImages") {
            const url = await uploadToCloudinary(file.buffer, "products", {
              mimeType: file.mimetype,
              resourceType: "image",
            });
            resultUrls.push(url);
          }
        } catch (err) {
          logger.error("Cloudinary upload failed during update", {
            scope: "updateProduct",
            error: err,
          });
        }
      }
      // Newly uploaded files go under the plain keys; applyMediaFields then
      // merges them after the URLs the client chose to keep (`*Keep`). Any URL
      // an older client still sends under the plain key is preserved here.
      if (galleryUrls.length > 0) {
        productData.galleryImages = [
          ...parseImageList(productData.galleryImages),
          ...galleryUrls,
        ];
      }
      if (resultUrls.length > 0) {
        productData.resultImages = [
          ...parseImageList(productData.resultImages),
          ...resultUrls,
        ];
      }
    }

    // Parse JSON fields
    if (typeof productData.variants === "string") {
      try {
        productData.variants = JSON.parse(productData.variants);
      } catch (e) {
        logger.error("Failed to parse variants JSON during update", {
          scope: "updateProduct",
          error: e,
        });
      }
    }
    if (typeof productData.tabbedSections === "string") {
      try {
        productData.tabbedSections = JSON.parse(productData.tabbedSections);
      } catch (e) {
        logger.error("Failed to parse tabbedSections JSON during update", {
          scope: "updateProduct",
          error: e,
        });
      }
    }
    if (typeof productData.tags === "string" && productData.tags.startsWith("[")) {
      try {
        productData.tags = JSON.parse(productData.tags);
      } catch (e) {
        // Not JSON, keep as is
      }
    }

    // Admin bypasses sellerId check
    const query = role === "admin" ? { _id: id } : { _id: id, sellerId };
    const product = await Product.findOne(query);

    if (!product) {
      return handleResponse(res, 404, "Product not found or unauthorized");
    }

    if (productData.name) {
      if (!productData.slug || productData.slug.trim() === "") {
        productData.slug = await getUniqueSlug(productData.name, Product, id);
      } else {
        productData.slug = slugify(productData.slug);
      }
    }

    if (productData.description !== undefined) {
      productData.description =
        typeof productData.description === "string"
          ? productData.description.trim()
          : productData.description || "";
    }

    const skuBaseName = productData.name || product.name;
    if (!productData.sku || String(productData.sku).trim() === "") {
      productData.sku = product.sku || (await getUniqueSku(skuBaseName, Product, id));
    }

    applyMediaFields(productData, { mode: "update" });

    if (typeof productData.tags === "string") {
      productData.tags = productData.tags.split(",").map((tag) => tag.trim());
    }

    if (typeof productData.variants === "string") {
      try {
        productData.variants = JSON.parse(productData.variants);
      } catch (e) {
        // keep existing if invalid?
      }
    }

    if (Array.isArray(productData.variants)) {
      productData.variants = productData.variants.map((variant, idx) => ({
        ...variant,
        sku:
          variant?.sku && String(variant.sku).trim()
            ? variant.sku
            : makeProductSku(skuBaseName, idx + 1),
      }));
    }
    syncVariantStock(productData);
    // Stock changed without the variants list: move the single variant too.
    if (
      !Array.isArray(productData.variants) &&
      productData.stock !== undefined &&
      productData.stock !== "" &&
      Array.isArray(product?.variants) &&
      product.variants.length === 1
    ) {
      productData["variants.0.stock"] = Math.max(Number(productData.stock) || 0, 0);
    }

    let moderationUpdate = {};
    let successMessage = "Product updated successfully";

    if (role === "admin") {
      moderationUpdate = buildAdminApprovedModerationUpdate(req.user?.id || null);
    } else {
      const approvalConfig = await getProductApprovalConfig();
      if (approvalConfig.sellerEditRequiresApproval) {
        moderationUpdate = buildSellerPendingModerationUpdate();
        successMessage = "Product changes submitted for admin approval";
      } else {
        moderationUpdate = buildSellerApprovedModerationUpdate();
      }
    }
    Object.assign(productData, moderationUpdate);

    const updatedProduct = await Product.findByIdAndUpdate(
      id,
      { $set: productData },
      { new: true, runValidators: true },
    );
    
    // Enqueue search indexing asynchronously
    await enqueueProductIndex(id);
    await invalidate(`cache:catalog:product:${id}`);
    if (productData.stock !== undefined || productData.variants !== undefined || productData["variants.0.stock"] !== undefined) {
      void broadcastProductStock([id]);
    }

    try {
      await invalidate(buildKey("catalog", "productList", "*"));
      await invalidate("cache:offersections:public:*");
    } catch (cacheErr) {
      logger.error("Cache invalidation error", {
        scope: "updateProduct",
        error: cacheErr,
      });
    }

    return handleResponse(
      res,
      200,
      successMessage,
      normalizeProductDocumentModeration(updatedProduct?.toObject?.() || updatedProduct),
    );
  } catch (error) {
    logger.error("Update Product Error", { scope: "updateProduct", error });
    if (error.name === "ValidationError") {
      return handleResponse(
        res,
        400,
        Object.values(error.errors)
          .map((e) => e.message)
          .join(", "),
      );
    }
    if (error.name === "CastError") {
      return handleResponse(res, 400, `Invalid ${error.path}: ${error.value}`);
    }
    if (error.code === 11000) {
      const keys = error.keyPattern ? Object.keys(error.keyPattern) : [];
      if (keys.includes("slug")) {
        return handleResponse(res, 400, "Slug already exists");
      }
      if (keys.includes("sku")) {
        return handleResponse(res, 400, "SKU already exists");
      }
      if (keys.includes("adminProductId") && keys.includes("sellerId")) {
        return handleResponse(res, 400, "You have already added this product to your catalog");
      }
      return handleResponse(res, 400, "Slug or SKU already exists");
    }
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   DELETE PRODUCT
================================ */
export const deleteProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const sellerId = req.user.id;
    const role = req.user.role;

    const query = role === "admin" ? { _id: id } : { _id: id, sellerId };
    const product = await Product.findOneAndDelete(query);

    if (!product) {
      return handleResponse(res, 404, "Product not found or unauthorized");
    }

    // Deleting an admin master product orphans every seller's clone of it
    // (Product.adminProductId -> this id): the clone keeps selling with no
    // master behind it, which is exactly what "Delete" was meant to stop.
    // Only admin deletes can have clones at all, but the query is harmless
    // for a seller's own product since nothing ever references it that way.
    const clones = await Product.find({ adminProductId: id }).select("_id").lean();
    if (clones.length) {
      const cloneIds = clones.map((c) => c._id);
      await Product.deleteMany({ _id: { $in: cloneIds } });
      await Promise.all(cloneIds.map((cloneId) => enqueueProductRemoval(cloneId)));
      await Promise.all(
        cloneIds.map((cloneId) => invalidate(`cache:catalog:product:${cloneId}`)),
      );
    }

    // Enqueue search index removal asynchronously
    await enqueueProductRemoval(id);
    await invalidate(`cache:catalog:product:${id}`);

    try {
      await invalidate(buildKey("catalog", "productList", "*"));
      await invalidate("cache:offersections:public:*");
    } catch (cacheErr) {
      logger.error("Cache invalidation error", {
        scope: "deleteProduct",
        error: cacheErr,
      });
    }

    return handleResponse(
      res,
      200,
      clones.length
        ? `Product deleted successfully (${clones.length} seller clone${clones.length === 1 ? "" : "s"} removed with it)`
        : "Product deleted successfully",
    );
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   GET SINGLE PRODUCT
================================ */
export const getProductById = async (req, res) => {
  try {
    const { id } = req.params;
    const enforceRadius = isCustomerVisibilityRequest(req);

    let nearbySellerSet = null;
    const coords = parseCustomerCoordinates(req.query || {});
    if (coords.valid) {
      const nearbySellerIds = await getNearbySellerIdsForCustomer(
        coords.lat,
        coords.lng,
      );
      nearbySellerSet = new Set(nearbySellerIds.map(String));
    }

    const cacheKey = buildKey("catalog", "product", id);
    const product = await getOrSet(
      cacheKey,
      async () =>
        Product.findById(id)
          .select(
            "name slug description sku price salePrice stock lowStockAlert brand weight offerText marketedBy manufacturedBy bestBefore licenseNo ingredients mainImage galleryImages resultImages tabbedSections headerId categoryId subcategoryId sellerId status approvalStatus approvalRequestedAt approvalReviewedAt approvalReviewedBy approvalNote lastSubmittedByRole isFeatured variants createdAt zoneOutDeliveryEnabled shippingPartner zoneOutPrice",
          )
          .populate("headerId", "name")
          .populate("categoryId", "name")
          .populate("subcategoryId", "name")
          .populate("sellerId", "shopName")
          .lean(),
      getTTL("product"),
    );

    if (!product) {
      return handleResponse(res, 404, "Product not found");
    }

    if (enforceRadius) {
      const approvalState = resolveProductApprovalStatus(product);
      if (product.status !== "active" && product.status !== "coming_soon") {
        return handleResponse(res, 404, "Product not found");
      }
      if (approvalState !== PRODUCT_APPROVAL_STATUS.APPROVED) {
        return handleResponse(res, 404, "Product not found");
      }
    }

    let isInZone = true;
    let deliveryMethod = "SELLER_DIRECT";
    let estimatedDeliveryTime = "2-3 hours";
    let deliveryBadge = "Fast Local Delivery";
    let shippingCost = 0;

    const sellerIdForProduct = String(product?.sellerId?._id || product?.sellerId || "");

    if (!sellerIdForProduct) {
      // Admin master product: availability comes from local sellers + warehouse.
      const [annotated] = await annotateMasterAvailability(
        [product],
        nearbySellerSet ? [...nearbySellerSet] : [],
      );
      const masterPayload = enforceRadius
        ? withCustomerDeliveryEstimate(annotated, await getFulfillmentWarehouse())
        : annotated;
      return handleResponse(
        res,
        200,
        "Product details fetched",
        normalizeProductDocumentModeration({ ...masterPayload, shippingCost: 0 }),
      );
    }

    if (coords.valid && sellerIdForProduct) {
      isInZone = nearbySellerSet ? nearbySellerSet.has(sellerIdForProduct) : false;
      if (!isInZone) {
        if (product.zoneOutDeliveryEnabled) {
          deliveryMethod = "WAREHOUSE_SHIPPING";
          estimatedDeliveryTime = "2-3 days";
          deliveryBadge = "Delivered by Veenolex";
          shippingCost = product.zoneOutPrice || 0;
        } else if (enforceRadius) {
          return handleResponse(res, 404, "Product not available in your area");
        }
      }
    } else if (product.zoneOutDeliveryEnabled) {
      deliveryMethod = "WAREHOUSE_SHIPPING";
      estimatedDeliveryTime = "2-3 days";
      deliveryBadge = "Delivered by Veenolex";
      shippingCost = product.zoneOutPrice || 0;
    }

    const enrichedProduct = {
      ...product,
      isInZone,
      deliveryMethod,
      estimatedDeliveryTime,
      deliveryBadge,
      shippingCost,
    };

    return handleResponse(
      res,
      200,
      "Product details fetched",
      normalizeProductDocumentModeration(
        enforceRadius
          ? withCustomerDeliveryEstimate(enrichedProduct, await getFulfillmentWarehouse())
          : enrichedProduct,
      ),
    );
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   ADMIN MODERATION LIST
================================ */
export const getModerationProducts = async (req, res) => {
  try {
    const {
      approvalStatus = "all",
      status = "all",
      search = "",
      sellerId,
      category,
      categoryId,
      subcategory,
      subcategoryId,
      header,
      headerId,
      sort = "newest",
      masterOnly,
    } = req.query;
    const { page, limit, skip } = getPagination(req, {
      defaultLimit: 25,
      maxLimit: 1000,
    });

    const baseQuery = {};
    if (status && status !== "all") {
      baseQuery.status = status;
    }
    if (sellerId && sellerId !== "all") {
      baseQuery.sellerId = sellerId;
    }

    const isMasterOnly = masterOnly === "true" || masterOnly === true;
    if (isMasterOnly) {
      baseQuery.$and = [
        ...(baseQuery.$and || []),
        { $or: [{ sellerId: null }, { sellerId: { $exists: false } }] },
        { $or: [{ adminProductId: null }, { adminProductId: { $exists: false } }] },
      ];
    }

    const finalHeaderId = header || headerId;
    const finalCategoryId = category || categoryId;
    const finalSubcategoryId = subcategory || subcategoryId;
    if (finalHeaderId && finalHeaderId !== "all") {
      baseQuery.headerId = finalHeaderId;
    }
    if (finalCategoryId && finalCategoryId !== "all") {
      baseQuery.categoryId = finalCategoryId;
    }
    if (finalSubcategoryId && finalSubcategoryId !== "all") {
      baseQuery.subcategoryId = finalSubcategoryId;
    }

    if (search && String(search).trim()) {
      const term = String(search).trim();
      if (isProductTextSearchEnabled() && term.length >= 3) {
        baseQuery.$text = { $search: term };
      } else {
        // P3-5: same substring semantics, now safely escaped.
        const safe = buildSearchRegex(term, { anchored: false });
        baseQuery.$or = [
          { name: safe },
          { slug: safe },
          { sku: safe },
        ];
      }
    }

    let moderatedQuery = { ...baseQuery };
    const approvalFilter = buildApprovalStatusFilter(approvalStatus);
    if (Object.keys(approvalFilter).length > 0) {
      moderatedQuery = { $and: [moderatedQuery, approvalFilter] };
    }

    const sortMap = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      "name-asc": { name: 1, createdAt: -1 },
      "name-desc": { name: -1, createdAt: -1 },
      "price-asc": { price: 1, createdAt: -1 },
      "price-desc": { price: -1, createdAt: -1 },
    };
    const sortQuery = sortMap[String(sort || "newest").toLowerCase()] || sortMap.newest;

    const [items, total, allCount, pendingCount, approvedCount, rejectedCount] =
      await Promise.all([
        Product.find(moderatedQuery)
          .select(
            "name slug description sku price salePrice stock lowStockAlert brand weight offerText marketedBy manufacturedBy bestBefore licenseNo ingredients mainImage galleryImages resultImages tabbedSections headerId categoryId subcategoryId sellerId status approvalStatus approvalRequestedAt approvalReviewedAt approvalReviewedBy approvalNote lastSubmittedByRole isFeatured variants createdAt",
          )
          .populate("headerId", "name")
          .populate("categoryId", "name")
          .populate("subcategoryId", "name")
          .populate("sellerId", "shopName name")
          .populate("approvalReviewedBy", "name email")
          .sort(sortQuery)
          .skip(skip)
          .limit(limit)
          .lean(),
        Product.countDocuments(moderatedQuery),
        Product.countDocuments(baseQuery),
        Product.countDocuments({
          ...baseQuery,
          approvalStatus: PRODUCT_APPROVAL_STATUS.PENDING,
        }),
        Product.countDocuments({
          $and: [
            { ...baseQuery },
            buildApprovalStatusFilter(PRODUCT_APPROVAL_STATUS.APPROVED),
          ],
        }),
        Product.countDocuments({
          ...baseQuery,
          approvalStatus: PRODUCT_APPROVAL_STATUS.REJECTED,
        }),
      ]);

    let finalItems = items;
    if (isMasterOnly && items.length > 0) {
      const itemIds = items.map((i) => i._id);
      const sellerCounts = await Product.aggregate([
        { $match: { adminProductId: { $in: itemIds } } },
        {
          $group: {
            _id: "$adminProductId",
            sellerCount: { $sum: 1 },
            totalSellerStock: { $sum: "$stock" },
          },
        },
      ]);
      const countMap = new Map();
      const stockMap = new Map();
      sellerCounts.forEach((s) => {
        countMap.set(String(s._id), s.sellerCount);
        stockMap.set(String(s._id), s.totalSellerStock);
      });
      finalItems = items.map((item) => ({
        ...item,
        sellerCount: countMap.get(String(item._id)) || 0,
        totalSellerStock: stockMap.get(String(item._id)) || 0,
      }));
    }

    return handleResponse(res, 200, "Moderation products fetched", {
      items: normalizeProductListModeration(finalItems),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
      counts: {
        all: allCount,
        pending: pendingCount,
        approved: approvedCount,
        rejected: rejectedCount,
      },
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   ADMIN PRODUCT SELLERS LIST
================================ */
export const getProductSellers = async (req, res) => {
  try {
    const { id } = req.params;
    const masterProduct = await Product.findById(id)
      .select("name slug sku price salePrice stock mainImage headerId categoryId subcategoryId variants")
      .populate("categoryId", "name")
      .populate("subcategoryId", "name")
      .lean();

    if (!masterProduct) {
      return handleResponse(res, 404, "Master product not found");
    }

    const sellerProducts = await Product.find({ adminProductId: id })
      .populate("sellerId", "shopName name email phone city locality address status state pincode")
      .select("sellerId stock price salePrice status approvalStatus variants updatedAt createdAt")
      .lean();

    const formattedSellers = sellerProducts
      .filter((sp) => sp.sellerId)
      .map((sp) => ({
        _id: sp._id,
        stock: Number(sp.stock || 0),
        price: Number(sp.price || 0),
        salePrice: Number(sp.salePrice || 0),
        status: sp.status || "active",
        approvalStatus: sp.approvalStatus || "approved",
        variants: sp.variants || [],
        updatedAt: sp.updatedAt,
        seller: {
          _id: sp.sellerId._id,
          shopName: sp.sellerId.shopName,
          name: sp.sellerId.name,
          email: sp.sellerId.email,
          phone: sp.sellerId.phone,
          city: sp.sellerId.city || "",
          locality: sp.sellerId.locality || "",
          address: sp.sellerId.address || "",
          status: sp.sellerId.status || "active",
        },
      }));

    const totalSellerStock = formattedSellers.reduce((sum, s) => sum + s.stock, 0);
    const activeSellersCount = formattedSellers.filter((s) => s.status === "active").length;
    const inStockSellersCount = formattedSellers.filter((s) => s.stock > 0).length;

    return handleResponse(res, 200, "Product sellers fetched successfully", {
      masterProduct,
      summary: {
        totalSellers: formattedSellers.length,
        totalSellerStock,
        totalCombinedStock: Number(masterProduct.stock || 0) + totalSellerStock,
        activeSellersCount,
        inStockSellersCount,
      },
      sellers: formattedSellers,
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   ADMIN MODERATION ACTIONS
================================ */
export const approveProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const note = req.body?.approvalNote ?? req.body?.note ?? "";
    const moderationUpdate = buildAdminApprovedModerationUpdate(
      req.user?.id || null,
      note,
    );

    const updated = await Product.findByIdAndUpdate(
      id,
      { $set: moderationUpdate },
      { new: true, runValidators: true },
    )
      .populate("headerId", "name")
      .populate("categoryId", "name")
      .populate("subcategoryId", "name")
      .populate("sellerId", "shopName name")
      .populate("approvalReviewedBy", "name email");

    if (!updated) {
      return handleResponse(res, 404, "Product not found");
    }

    await enqueueProductIndex(id);
    await invalidate(`cache:catalog:product:${id}`);
    await invalidate(buildKey("catalog", "productList", "*"));
    await invalidate("cache:offersections:public:*");

    return handleResponse(
      res,
      200,
      "Product approved successfully",
      normalizeProductDocumentModeration(updated?.toObject?.() || updated),
    );
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const rejectProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const note = req.body?.approvalNote ?? req.body?.note ?? "";
    const moderationUpdate = buildAdminRejectedModerationUpdate(
      req.user?.id || null,
      note,
    );

    const updated = await Product.findByIdAndUpdate(
      id,
      { $set: moderationUpdate },
      { new: true, runValidators: true },
    )
      .populate("headerId", "name")
      .populate("categoryId", "name")
      .populate("subcategoryId", "name")
      .populate("sellerId", "shopName name")
      .populate("approvalReviewedBy", "name email");

    if (!updated) {
      return handleResponse(res, 404, "Product not found");
    }

    await enqueueProductIndex(id);
    await invalidate(`cache:catalog:product:${id}`);
    await invalidate(buildKey("catalog", "productList", "*"));
    await invalidate("cache:offersections:public:*");

    return handleResponse(
      res,
      200,
      "Product rejected successfully",
      normalizeProductDocumentModeration(updated?.toObject?.() || updated),
    );
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const checkBarcodeUnique = async (req, res) => {
  try {
    const { code } = req.query;
    if (!code) {
      return handleResponse(res, 400, "Barcode code is required");
    }
    const cleanCode = String(code).trim();
    const product = await Product.findOne({
      $or: [
        { barcode: cleanCode },
        { "variants.barcode": cleanCode }
      ]
    }).select("name").lean();

    if (product) {
      return handleResponse(res, 200, "Barcode matches an existing product", {
        exists: true,
        productName: product.name
      });
    }
    return handleResponse(res, 200, "Barcode is unique", {
      exists: false
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const generateUniqueBarcode = async (req, res) => {
  try {
    let unique = false;
    let barcode = "";
    let attempts = 0;
    while (!unique && attempts < 10) {
      attempts++;
      // Generate standard 12-digit numeric barcode
      barcode = Math.floor(100000000000 + Math.random() * 900000000000).toString();
      const exists = await Product.findOne({
        $or: [
          { barcode },
          { "variants.barcode": barcode }
        ]
      }).lean();
      if (!exists) {
        unique = true;
      }
    }
    if (!unique) {
      return handleResponse(res, 500, "Failed to generate unique barcode after multiple attempts");
    }
    return handleResponse(res, 200, "Unique barcode generated successfully", { barcode });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const getComingSoonSection = async (req, res) => {
  try {
    const setting = await Setting.findOne().select("comingSoonSection").lean();
    const config = setting?.comingSoonSection || {
      enabled: true,
      title: "Coming Soon",
      subtitle: "Exclusive preview of upcoming arrivals",
      backgroundColor: "#C084FC",
      sideImageKey: "beauty",
    };

    if (config.enabled === false) {
      return handleResponse(res, 200, "Coming soon section fetched", {
        config,
        products: [],
      });
    }

    const products = await Product.find({
      status: "coming_soon",
      ...getApprovedOrLegacyFilter(),
    })
      .sort({ createdAt: -1 })
      .limit(30)
      .select("name slug price salePrice mainImage stock unit sellerId status approvalStatus")
      .lean();

    return handleResponse(res, 200, "Coming soon section fetched", {
      config,
      products,
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

