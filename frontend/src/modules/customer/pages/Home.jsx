import React, { useState, useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useInViewAnimation } from "@/core/hooks/useInViewAnimation";
import { Sparkles, Heart, Snowflake, ChevronLeft, ChevronRight, Search, X } from "lucide-react";

// MUI Icons (shared with admin & icon selector)
import HomeIcon from "@mui/icons-material/Home";
import DevicesIcon from "@mui/icons-material/Devices";
import LocalGroceryStoreIcon from "@mui/icons-material/LocalGroceryStore";
import KitchenIcon from "@mui/icons-material/Kitchen";
import ChildCareIcon from "@mui/icons-material/ChildCare";
import PetsIcon from "@mui/icons-material/Pets";
import SportsSoccerIcon from "@mui/icons-material/SportsSoccer";
import CardGiftcardIcon from "@mui/icons-material/CardGiftcard";
import VerifiedIcon from "@mui/icons-material/Verified";

import { motion, useScroll, useTransform, AnimatePresence } from "framer-motion";
import { isMobileOrWebView } from "@/core/utils/deviceUtils";
import { customerApi } from "../services/customerApi";
import { toast } from "sonner";
import ProductCard from "../components/shared/ProductCard";
import MainLocationHeader from "../components/shared/MainLocationHeader";
import { useProductDetail } from "../context/ProductDetailContext";
import { cn } from "@/lib/utils";
import CardBanner from "@/assets/CardBanner.jpg";
import SectionRenderer from "../components/experience/SectionRenderer";
import ExperienceBannerCarousel from "../components/experience/ExperienceBannerCarousel";
import { useLocation } from "../context/LocationContext";
import { useSettings } from "@core/context/SettingsContext";
import { getCategoryFallbackImage } from "../constants/homeConstants";

import Lottie from "lottie-react";
import { applyCloudinaryTransform } from "@/core/utils/imageUtils";
import { getJSON, remove as removeStorage, STORAGE_KEYS } from "@core/utils/storage";

import {
  MARQUEE_MESSAGES,
  ICON_COMPONENTS,
  resolveCategoryIcon,
} from "../constants/homeConstants";
import QuickCategorySlider from "../components/home/QuickCategorySlider";
import LowestPriceSection from "../components/home/LowestPriceSection";
import OfferSections from "../components/home/OfferSections";
import ComingSoonSection from "../components/home/ComingSoonSection";
import PromoMarquee from "../components/home/PromoMarquee";

/**
 * Popup artwork is admin-uploaded at full resolution. Serve a sized,
 * auto-format variant instead of the original — the raw Cloudinary URL was
 * the single largest download on the homepage.
 */
const popupImageSrc = (url) =>
  applyCloudinaryTransform(url, "f_auto,q_auto,w_800,dpr_auto") || url;

/**
 * Resolves once the popup artwork is decoded, reporting its intrinsic size.
 * Resolves `null` on error or timeout so a broken or slow image degrades to
 * the old behaviour (popup still opens) rather than being lost entirely.
 */
function preloadPopupImage(src, timeoutMs = 5000) {
  return new Promise((resolve) => {
    if (!src || typeof Image === "undefined") return resolve(null);

    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);
    const img = new Image();
    img.onload = () =>
      finish({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => finish(null);
    img.src = src;
  });
}

const DEFAULT_CATEGORY_THEME = {
  gradient: "linear-gradient(to bottom, var(--primary), var(--brand-400))",
  shadow: "shadow-brand-500/20",
  accent: "text-[#1A1A1A]",
};

const CATEGORY_METADATA = {
  All: {
    icon: HomeIcon,
    theme: DEFAULT_CATEGORY_THEME,
    banner: {
      title: "HOUSEFULL",
      subtitle: "SALE",
      floatingElements: "sparkles",
    },
  },
  Grocery: {
    icon: LocalGroceryStoreIcon,
    theme: {
      gradient: "linear-gradient(to bottom, #FF9F1C, #FFBF69)",
      shadow: "shadow-orange-500/20",
      accent: "text-orange-900",
    },
    banner: {
      title: "SUPERSAVER",
      subtitle: "FRESH & FAST",
      floatingElements: "leaves",
    },
  },
  Wedding: {
    icon: CardGiftcardIcon,
    theme: {
      gradient: "linear-gradient(to bottom, #FF4D6D, #FF8FA3)",
      shadow: "shadow-rose-500/20",
      accent: "text-rose-900",
    },
    banner: { title: "WEDDING", subtitle: "BLISS", floatingElements: "hearts" },
  },
  "Home & Kitchen": {
    icon: KitchenIcon,
    theme: {
      gradient: "linear-gradient(to bottom, #BC6C25, #DDA15E)",
      shadow: "shadow-amber-500/20",
      accent: "text-amber-900",
    },
    banner: { title: "HOME", subtitle: "KITCHEN", floatingElements: "smoke" },
  },
  Electronics: {
    icon: DevicesIcon,
    theme: {
      gradient: "linear-gradient(to bottom, #7209B7, #B5179E)",
      shadow: "shadow-purple-500/20",
      accent: "text-purple-900",
    },
    banner: {
      title: "TECH FEST",
      subtitle: "GADGETS",
      floatingElements: "tech",
    },
  },
  Kids: {
    icon: ChildCareIcon,
    theme: {
      gradient: "linear-gradient(to bottom, #4CC9F0, #A0E7E5)",
      shadow: "shadow-brand-500/20",
      accent: "text-brand-900",
    },
    banner: {
      title: "LITTLE ONE",
      subtitle: "CARE",
      floatingElements: "bubbles",
    },
  },
  "Pet Supplies": {
    icon: PetsIcon,
    theme: {
      gradient: "linear-gradient(to bottom, #FB8500, #FFB703)",
      shadow: "shadow-yellow-500/20",
      accent: "text-yellow-900",
    },
    banner: { title: "PAWSOME", subtitle: "DEALS", floatingElements: "bones" },
  },
  Sports: {
    icon: SportsSoccerIcon,
    theme: {
      gradient: "linear-gradient(to bottom, #4361EE, #4895EF)",
      shadow: "shadow-brand-500/20",
      accent: "text-brand-900",
    },
    banner: { title: "SPORTS", subtitle: "GEAR", floatingElements: "confetti" },
  },
};

const ALL_CATEGORY = {
  id: "all",
  _id: "all",
  name: "All",
  icon: HomeIcon,
  theme: DEFAULT_CATEGORY_THEME,
  headerColor: "#1F2937",
  headerFontColor: "#ffffff",
  headerIconColor: "#ffffff",
  banner: {
    title: "HOUSEFULL",
    subtitle: "SALE",
    floatingElements: "sparkles",
    textColor: "text-white",
  },
};

const EMPTY_HERO_CONFIG = {
  banners: { items: [] },
  categoryIds: [],
};

const homePageDataCache = new Map();
const headerSectionsMemoryCache = {};
const heroConfigMemoryCache = {};

const getHomePageDataCacheKey = (location) => {
  const lat = Number(location?.latitude);
  const lng = Number(location?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return "home:no-location";
  return `home:${lat.toFixed(5)}:${lng.toFixed(5)}`;
};

const getCachedHomePageData = (location) =>
  homePageDataCache.get(getHomePageDataCacheKey(location)) || null;

const Home = () => {
  const { scrollY } = useScroll();
  const { isOpen: isProductDetailOpen } = useProductDetail();
  const { currentLocation } = useLocation();
  const { settings } = useSettings();
  const navigate = useNavigate();
  const quickCatsRef = useRef(null);
  const cachedHomePageData = getCachedHomePageData(currentLocation);

  const { ref: particleContainerRef, isVisible: particlesVisible } = useInViewAnimation();
  const heroRef = useRef(null);
  const [heroVisible, setHeroVisible] = useState(true);

  // Search placeholder animation
  const [searchPlaceholder, setSearchPlaceholder] = useState("Search ");
  const [typingState, setTypingState] = useState({
    textIndex: 0,
    charIndex: 0,
    isDeleting: false,
    isPaused: false,
  });

  const staticText = "Search ";
  const typingPhrases = [
    '"bread"',
    '"milk"',
    '"chocolate"',
    '"eggs"',
    '"chips"',
  ];

  useEffect(() => {
    const { textIndex, charIndex, isDeleting, isPaused } = typingState;
    const currentPhrase = typingPhrases[textIndex];

    if (isPaused) {
      const timeout = setTimeout(() => {
        setTypingState((prev) => ({
          ...prev,
          isPaused: false,
          isDeleting: true,
        }));
      }, 2000);
      return () => clearTimeout(timeout);
    }

    const timeout = setTimeout(
      () => {
        if (!isDeleting) {
          if (charIndex < currentPhrase.length) {
            setSearchPlaceholder(
              staticText + currentPhrase.substring(0, charIndex + 1),
            );
            setTypingState((prev) => ({
              ...prev,
              charIndex: prev.charIndex + 1,
            }));
          } else {
            setTypingState((prev) => ({ ...prev, isPaused: true }));
          }
        } else {
          if (charIndex > 0) {
            setSearchPlaceholder(
              staticText + currentPhrase.substring(0, charIndex - 1),
            );
            setTypingState((prev) => ({
              ...prev,
              charIndex: prev.charIndex - 1,
            }));
          } else {
            setTypingState((prev) => ({
              ...prev,
              isDeleting: false,
              textIndex: (prev.textIndex + 1) % typingPhrases.length,
            }));
          }
        }
      },
      isDeleting ? 50 : 100,
    );

    return () => clearTimeout(timeout);
  }, [typingState]);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") {
      setHeroVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setHeroVisible(entry.isIntersecting), { rootMargin: "0px" });
    const el = heroRef.current;
    if (el) observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const [categories, setCategories] = useState(() => cachedHomePageData?.categories || [ALL_CATEGORY]);
  const [activeCategory, setActiveCategory] = useState(() => cachedHomePageData?.activeCategory || ALL_CATEGORY);
  const [products, setProducts] = useState(() => cachedHomePageData?.products || []);
  const productsRef = useRef(cachedHomePageData?.products || []);
  const [todayBestPrices, setTodayBestPrices] = useState(() => cachedHomePageData?.todayBestPrices || []);
  const [quickCategories, setQuickCategories] = useState(() => cachedHomePageData?.quickCategories || []);
  const [isLoading, setIsLoading] = useState(() => !cachedHomePageData);
  const [experienceSections, setExperienceSections] = useState(() => cachedHomePageData?.experienceSections || []);
  const [headerSections, setHeaderSections] = useState([]);
  const [heroConfig, setHeroConfig] = useState(() => cachedHomePageData?.heroConfig || heroConfigMemoryCache.__home__ || EMPTY_HERO_CONFIG);
  const [mobileBannerIndex, setMobileBannerIndex] = useState(0);
  const [isInstantBannerJump, setIsInstantBannerJump] = useState(false);
  const [categoryMap, setCategoryMap] = useState(() => cachedHomePageData?.categoryMap || {});
  const [subcategoryMap, setSubcategoryMap] = useState(() => cachedHomePageData?.subcategoryMap || {});
  const [pendingReturn, setPendingReturn] = useState(null);
  const [activePopup, setActivePopup] = useState(null);
  const [isPopupOpen, setIsPopupOpen] = useState(false);
  // Intrinsic size of the popup artwork, learned during preload so the
  // modal can reserve the exact box before the image paints.
  const [popupImageSize, setPopupImageSize] = useState(null);

  useEffect(() => {
    let cancelled = false;

    const fetchPopup = async () => {
      try {
        const res = await customerApi.getActivePopup();
        const popup = res.data?.result || res.data;
        if (!popup || !popup._id) return;

        const isDismissed =
          popup.showOnce &&
          localStorage.getItem("dismissed_popup_" + popup._id);
        if (isDismissed || cancelled) return;

        // Decode the artwork *before* mounting the modal. Opening first
        // meant the browser only started fetching a full-resolution
        // original once the modal existed: it became the LCP element at
        // ~16s, and the box grew from nothing to 72vh when the bytes
        // landed (CLS 0.64). Preloading takes that off the critical path
        // and hands us the dimensions to reserve space with.
        const size = await preloadPopupImage(popupImageSrc(popup.imageUrl));
        if (cancelled) return;

        setPopupImageSize(size);
        setActivePopup(popup);
        setIsPopupOpen(true);
      } catch (error) {
        console.error("Failed to load active popup:", error);
      }
    };

    fetchPopup();
    return () => {
      cancelled = true;
    };
  }, []);

  const handlePopupClick = (popup) => {
    if (!popup) return;
    setIsPopupOpen(false);
    if (popup.showOnce) {
      localStorage.setItem("dismissed_popup_" + popup._id, "true");
    }
    const { linkType, linkValue } = popup;
    if (linkType === "none" || !linkValue) return;

    if (linkType === "header") {
      const match = categories.find((cat) => cat._id === linkValue);
      if (match) {
        setActiveCategory(match);
      } else {
        navigate("/");
      }
    } else if (linkType === "category" || linkType === "subcategory") {
      navigate(`/category/${linkValue}`);
    } else if (linkType === "product") {
      navigate(`/product/${linkValue}`);
    } else if (linkType === "url") {
      if (/^https?:\/\//i.test(linkValue)) {
        window.open(linkValue, "_blank", "noopener,noreferrer");
      } else {
        navigate(linkValue);
      }
    }
  };

  const [offerSections, setOfferSections] = useState(() => cachedHomePageData?.offerSections || []);
  const [comingSoonData, setComingSoonData] = useState(() => cachedHomePageData?.comingSoonData || { config: { enabled: true }, products: [] });
  const [noServiceData, setNoServiceData] = useState(null);

  useEffect(() => {
    productsRef.current = products || [];
  }, [products]);

  useEffect(() => {
    if (products.length === 0 && !isLoading) {
      import("@/assets/lottie/animation.json").then((m) => setNoServiceData(m.default)).catch(() => { });
    }
  }, [products.length, isLoading]);

  const applyHomePageData = (data, { cacheKey, persist = true } = {}) => {
    if (!data) return;
    setCategoryMap(data.categoryMap || {});
    setSubcategoryMap(data.subcategoryMap || {});
    setCategories(data.categories || [ALL_CATEGORY]);
    setQuickCategories(data.quickCategories || []);
    setProducts(data.products || []);
    setTodayBestPrices(data.todayBestPrices || []);
    setExperienceSections(data.experienceSections || []);
    setOfferSections(data.offerSections || []);
    setComingSoonData(data.comingSoonData || { config: { enabled: true }, products: [] });
    if (data.heroConfig) setHeroConfig(data.heroConfig);
    setActiveCategory((prev) => {
      const parsed = getJSON(STORAGE_KEYS.EXPERIENCE_RETURN, null, { storage: "session" });
      if (parsed?.headerId) {
        const match = (data.formattedHeaders || []).find((h) => h._id === parsed.headerId);
        if (match) return match;
      }
      if (!prev || prev._id === "all") return data.activeCategory || data.categories?.[0] || ALL_CATEGORY;
      return (data.categories || []).find((cat) => cat._id === prev._id) || data.activeCategory || prev;
    });
    if (persist && cacheKey) homePageDataCache.set(cacheKey, data);
  };

  const fetchData = async ({ forceRefresh = false } = {}) => {
    const cacheKey = getHomePageDataCacheKey(currentLocation);
    if (!forceRefresh) {
      const cached = homePageDataCache.get(cacheKey);
      if (cached) {
        applyHomePageData(cached, { cacheKey, persist: false });
        setIsLoading(false);
        await hydrateSelectedSectionProducts(cached.experienceSections, cached.products);
        return;
      }
    }
    setIsLoading(true);
    try {
      const hasValidLocation = Number.isFinite(currentLocation?.latitude) && Number.isFinite(currentLocation?.longitude);
      const productParams = { limit: 20 };
      if (hasValidLocation) {
        productParams.lat = currentLocation.latitude;
        productParams.lng = currentLocation.longitude;
      }
      // Browsing without a location is supported: fetch the catalogue either
      // way and let the backend decide whether to apply zone filtering. Short
      // circuiting to an empty list here was what made the storefront show
      // "Service Unavailable" to anyone who had not granted location.
      let [catRes, prodRes, expRes, sectionsRes, tbpRes, csRes] = await Promise.all([
        customerApi.getCategories(),
        customerApi.getProducts(productParams).catch(() => ({ data: { success: true, result: { items: [] } } })),
        customerApi.getExperienceSections({ pageType: "home" }).catch(() => null),
        customerApi.getOfferSections(hasValidLocation ? { lat: currentLocation.latitude, lng: currentLocation.longitude } : {}).catch(() => ({ data: {} })),
        customerApi.getTodayBestPrices().catch(() => null),
        customerApi.getComingSoonSection().catch(() => ({ data: {} })),
      ]);
      const nextHomeData = {
        categories: [ALL_CATEGORY],
        activeCategory: ALL_CATEGORY,
        products: [],
        todayBestPrices: [],
        quickCategories: [],
        experienceSections: [],
        offerSections: [],
        comingSoonData: { config: { enabled: true }, products: [] },
        categoryMap: {},
        subcategoryMap: {},
        formattedHeaders: [],
        heroConfig: heroConfigMemoryCache.__home__ || EMPTY_HERO_CONFIG,
      };
      if (catRes.data.success) {
        const dbCats = catRes.data.results || catRes.data.result || [];
        const catMap = {};
        const subMap = {};
        dbCats.forEach((c) => { if (c.type === "category") catMap[c._id] = c; else if (c.type === "subcategory") subMap[c._id] = c; });
        nextHomeData.categoryMap = catMap;
        nextHomeData.subcategoryMap = subMap;
        const formattedHeaders = dbCats.filter((cat) => cat.type === "header").map((cat) => {
          const catName = cat.name;
          const meta = CATEGORY_METADATA[catName] || CATEGORY_METADATA[catName.toUpperCase()] || { icon: Sparkles, theme: DEFAULT_CATEGORY_THEME, banner: { title: catName.toUpperCase(), subtitle: "TOP PICKS", floatingElements: "sparkles" } };
          const IconComp = (cat.iconId && ICON_COMPONENTS[cat.iconId]) || resolveCategoryIcon(catName, cat.iconId) || (typeof cat.icon === "function" || (typeof cat.icon === "object" && cat.icon?.$$typeof) ? cat.icon : null) || meta.icon || Sparkles;
          return { ...cat, id: cat._id, icon: IconComp, theme: meta.theme, banner: { ...meta.banner, textColor: "text-white" } };
        });
        nextHomeData.formattedHeaders = formattedHeaders;
        const allHeaderFromAdmin = formattedHeaders.find((h) => (h.slug?.toLowerCase() === "all") || (h.name?.toLowerCase() === "all"));
        const mergedAllCategory = allHeaderFromAdmin ? { ...ALL_CATEGORY, headerColor: allHeaderFromAdmin.headerColor || ALL_CATEGORY.headerColor, headerFontColor: allHeaderFromAdmin.headerFontColor || ALL_CATEGORY.headerFontColor, headerIconColor: allHeaderFromAdmin.headerIconColor || ALL_CATEGORY.headerIconColor, icon: allHeaderFromAdmin.icon || ALL_CATEGORY.icon } : ALL_CATEGORY;
        nextHomeData.categories = [mergedAllCategory, ...formattedHeaders.filter((h) => !((h.slug?.toLowerCase() === "all") || (h.name?.toLowerCase() === "all")))];
        nextHomeData.activeCategory = mergedAllCategory;
        nextHomeData.quickCategories = dbCats.filter((cat) => cat.type === "category").map((cat) => {
          const fallback = getCategoryFallbackImage(cat.name);
          return {
            id: cat._id,
            name: cat.name,
            image: fallback || cat.image || "https://cdn-icons-png.flaticon.com/128/3514/3514491.png",
            icon: cat.icon
          };
        });
      }
      // Nothing in the customer's zone is not a reason to show them an empty
      // store: fall back to the full catalogue and let checkout — the one
      // place location matters — tell them if we cannot deliver there.
      const zoneItems = prodRes?.data?.results || prodRes?.data?.result?.items || prodRes?.data?.result || [];
      if (hasValidLocation && Array.isArray(zoneItems) && zoneItems.length === 0) {
        const { lat, lng, ...unzoned } = productParams;
        prodRes = await customerApi
          .getProducts(unzoned)
          .catch(() => prodRes);
      }

      if (prodRes.data.success) {
        const rawResult = prodRes.data.result;
        const dbProds = Array.isArray(prodRes.data.results) ? prodRes.data.results : Array.isArray(rawResult?.items) ? rawResult.items : Array.isArray(rawResult) ? rawResult : [];
        nextHomeData.products = dbProds.map((p) => ({ ...p, id: p._id, image: p.mainImage || p.image || "https://images.unsplash.com/photo-1550989460-0adf9ea622e2?auto=format&fit=crop&q=80&w=400&h=400", price: p.salePrice || p.price, originalPrice: p.price, weight: p.weight || "1 unit", deliveryTime: "8-15 mins" }));
      }
      if (tbpRes && tbpRes.data?.success) {
        const rawTbp = tbpRes.data?.result || tbpRes.data?.results || tbpRes.data;
        nextHomeData.todayBestPrices = (Array.isArray(rawTbp) ? rawTbp : []).map((p) => ({
          ...p,
          id: p._id || p.id,
          // The API already sets price to the sale price and originalPrice to the MRP.
          originalPrice: p.originalPrice || p.price,
          price: p.salePrice || p.price,
          weight: p.weight || "1 unit",
          deliveryTime: "8-15 mins",
        }));
      }
      if (expRes?.data?.success) nextHomeData.experienceSections = Array.isArray(expRes.data.result || expRes.data.results) ? (expRes.data.result || expRes.data.results) : [];
      const sectionsList = sectionsRes?.data?.results || sectionsRes?.data?.result || sectionsRes?.data;
      nextHomeData.offerSections = Array.isArray(sectionsList) ? sectionsList : [];
      const csResult = csRes?.data?.result || csRes?.data?.results || csRes?.data;
      nextHomeData.comingSoonData = {
        config: csResult?.config || { enabled: true, title: "Coming Soon" },
        products: Array.isArray(csResult?.products) ? csResult.products : [],
      };
      applyHomePageData(nextHomeData, { cacheKey });
      await hydrateSelectedSectionProducts(nextHomeData.experienceSections, nextHomeData.products);
    } catch (error) { console.error("Error:", error); } finally { setIsLoading(false); }
  };

  const hydrateSelectedSectionProducts = async (sections = [], existingProducts = null) => {
    const selectedProductIds = Array.from(new Set(sections.flatMap((s) => s?.displayType === "products" ? (s?.config?.products?.productIds || []) : []).map((id) => String(id || "").trim()).filter(Boolean)));
    if (!selectedProductIds.length) return;
    const currentProducts = existingProducts || productsRef.current || [];
    const existingIds = new Set(currentProducts.map((p) => String(p?._id || p?.id || "").trim()));
    const missingIds = selectedProductIds.filter((id) => !existingIds.has(id));
    if (!missingIds.length) return;
    try {
      const locationParams = Number.isFinite(currentLocation?.latitude) ? { lat: currentLocation.latitude, lng: currentLocation.longitude } : undefined;
      const missingResults = await Promise.allSettled(missingIds.map((id) => customerApi.getProductById(id, locationParams).catch(() => null)));
      const fetchedMissing = missingResults.filter((r) => r.status === "fulfilled").flatMap((r) => { const p = r.value?.data?.result || r.value?.data?.results; return Array.isArray(p) ? p : (p ? [p] : []); }).map((p) => ({ ...p, id: p._id, image: p.mainImage || p.image || "https://images.unsplash.com/photo-1550989460-0adf9ea622e2?auto=format&fit=crop&q=80&w=400&h=400", price: p.salePrice || p.price, originalPrice: p.price, weight: p.weight || "1 unit", deliveryTime: "8-15 mins" }));
      if (fetchedMissing.length) setProducts((prev) => { const merged = [...prev]; const mergedIds = new Set(merged.map((p) => String(p?._id || p?.id || "").trim())); fetchedMissing.forEach((p) => { const key = String(p?._id || p?.id || "").trim(); if (!mergedIds.has(key)) { merged.push(p); mergedIds.add(key); } }); return merged; });
    } catch (e) { }
  };

  useEffect(() => { fetchData(); }, [currentLocation?.latitude, currentLocation?.longitude]);
  const headerSectionsCache = useRef(headerSectionsMemoryCache);
  const heroConfigCache = useRef(heroConfigMemoryCache);

  useEffect(() => {
    const fetchHeaderSections = async () => {
      if (!activeCategory || activeCategory._id === "all") { setHeaderSections([]); return; }
      const cacheKey = activeCategory._id;
      if (headerSectionsCache.current[cacheKey]) { setHeaderSections(headerSectionsCache.current[cacheKey]); return; }
      try {
        const res = await customerApi.getExperienceSections({ pageType: "header", headerId: activeCategory._id });
        if (res.data.success) { const sections = Array.isArray(res.data.result || res.data.results) ? (res.data.result || res.data.results) : []; headerSectionsCache.current[cacheKey] = sections; setHeaderSections(sections); await hydrateSelectedSectionProducts(sections); }
        else setHeaderSections([]);
      } catch (e) { setHeaderSections([]); }
    };
    fetchHeaderSections();
  }, [activeCategory]);

  useEffect(() => {
    const fetchHeroConfig = async () => {
      try {
        const isHeader = activeCategory && activeCategory._id !== "all";
        const cacheKey = isHeader ? activeCategory._id : "__home__";
        if (heroConfigCache.current[cacheKey]) { setHeroConfig(heroConfigCache.current[cacheKey]); return; }
        let payload = null;
        if (isHeader) { const res = await customerApi.getHeroConfig({ pageType: "header", headerId: activeCategory._id }); if (res.data?.success && res.data?.result) payload = res.data.result; }
        if (!payload || (payload.banners?.items?.length === 0 && !payload.categoryIds?.length)) { const homeRes = await customerApi.getHeroConfig({ pageType: "home" }); if (homeRes.data?.success && homeRes.data?.result) payload = homeRes.data.result; }
        const resolved = payload && (payload.banners?.items?.length > 0 || payload.categoryIds?.length > 0) ? { banners: payload.banners || { items: [] }, categoryIds: payload.categoryIds || [] } : { banners: { items: [] }, categoryIds: [] };
        heroConfigCache.current[cacheKey] = resolved;
        if (cacheKey === "__home__") { const homeCacheKey = getHomePageDataCacheKey(currentLocation); const cachedHomeData = homePageDataCache.get(homeCacheKey); if (cachedHomeData) homePageDataCache.set(homeCacheKey, { ...cachedHomeData, heroConfig: resolved }); }
        setHeroConfig(resolved);
      } catch (e) { setHeroConfig(EMPTY_HERO_CONFIG); }
    };
    fetchHeroConfig();
  }, [activeCategory, currentLocation?.latitude, currentLocation?.longitude]);



  useEffect(() => {
    const totalSlides = 3;
    const intervalId = setInterval(() => { setMobileBannerIndex((prev) => prev >= totalSlides - 1 ? prev : prev + 1); }, 3500);
    return () => clearInterval(intervalId);
  }, []);

  const handleBannerTransitionEnd = () => { if (mobileBannerIndex === 2) { setIsInstantBannerJump(true); setMobileBannerIndex(0); } };
  useEffect(() => { if (!isInstantBannerJump) return; const id = requestAnimationFrame(() => setIsInstantBannerJump(false)); return () => cancelAnimationFrame(id); }, [isInstantBannerJump]);

  const productsById = useMemo(() => { const map = {}; products.forEach((p) => { map[p._id || p.id] = p; }); return map; }, [products]);
  const effectiveQuickCategories = useMemo(() => {
    const ids = heroConfig.categoryIds || [];
    if (ids.length > 0) { const resolved = ids.map((id) => categoryMap[id]).filter(Boolean).map((c) => ({ id: c._id, name: c.name, image: c.image || "https://cdn-icons-png.flaticon.com/128/3514/3514491.png", icon: c.icon })); if (resolved.length > 0) return resolved; }
    return quickCategories;
  }, [heroConfig.categoryIds, categoryMap, quickCategories]);

  const filteredProducts = useMemo(() => {
    if (!activeCategory || activeCategory._id === "all") return products;
    return products.filter((p) => {
      const activeId = String(activeCategory._id).toLowerCase();
      return (
        String(p.headerId?._id || p.headerId).toLowerCase() === activeId || 
        String(p.categoryId?._id || p.categoryId).toLowerCase() === activeId || 
        String(p.subcategoryId?._id || p.subcategoryId).toLowerCase() === activeId
      );
    });
  }, [products, activeCategory]);

  const sectionsForRenderer = headerSections.length ? headerSections : experienceSections;
  const isMobile = useMemo(() => isMobileOrWebView(), []);
  const opacity = useTransform(scrollY, (heroVisible && !isMobile) ? [0, 300] : [0, 0], [1, 0.6]);
  const scale = useTransform(scrollY, (heroVisible && !isMobile) ? [0, 300] : [0, 0], [1, 0.95]);
  const pointerEvents = useTransform(scrollY, (heroVisible && !isMobile) ? [0, 100] : [0, 0], ["auto", "none"]);

  useEffect(() => {
    if (!pendingReturn?.sectionId) return;
    const allSections = headerSections.length ? headerSections : experienceSections;
    if (!allSections.length) return;
    if (allSections.some((s) => s._id === pendingReturn.sectionId)) { const el = document.getElementById(`section-${pendingReturn.sectionId}`); if (el) { el.scrollIntoView({ behavior: "instant", block: "start" }); removeStorage(STORAGE_KEYS.EXPERIENCE_RETURN, { storage: "session" }); setPendingReturn(null); } }
  }, [headerSections, experienceSections, pendingReturn]);

  const renderFloatingElements = (type, isVisible = true) => {
    if (isMobile) return null;
    return null; // Particles were already simplified out earlier
  };

  return (
    <div className={`min-h-screen pt-[222px] md:pt-[250px] ${products.length === 0 && !isLoading ? "bg-white" : "bg-[#FAF9F4]"}`}>
      <div className={cn("contents", isProductDetailOpen && "hidden md:contents")}>
        <MainLocationHeader categories={categories} activeCategory={activeCategory} onCategorySelect={setActiveCategory} hideSearchBar={true} isLoading={isLoading} />
      </div>

      {products.length === 0 && !isLoading ? (
        <div className="flex flex-col items-center justify-center pt-6 pb-12">
          <div className="w-64 h-64 md:w-96 md:h-96 mb-6">{noServiceData && <Lottie animationData={noServiceData} loop={true} />}</div>
          <h3 className="text-2xl md:text-5xl font-black text-slate-800 text-center uppercase">Coming <span className="text-primary">Soon</span></h3>
          <p className="text-slate-500 font-bold max-w-md text-center px-8 text-xs md:text-lg opacity-80">New products are on their way. Check back shortly.</p>
          <button onClick={() => window.location.reload()} className="mt-8 px-8 py-3 bg-primary text-white font-black rounded-[24px] uppercase text-[11px] tracking-widest transition-all active:scale-95">Check Again</button>
        </div>
      ) : (
        <>
          <PromoMarquee />

          {heroConfig.banners?.items?.length > 0 && (
            <motion.div ref={heroRef} className="block mt-1 md:mt-1.5 will-change-transform" style={isMobile ? { opacity: 1 } : { opacity, scale, pointerEvents }}>
              <div className="relative w-full overflow-hidden">
                <ExperienceBannerCarousel
                  section={{ title: "" }}
                  items={heroConfig.banners.items}
                  fullWidth={true}
                  edgeToEdge={true}
                />
              </div>
            </motion.div>
          )}

          {activeCategory._id === "all" ? (
            <>
              <QuickCategorySlider categories={effectiveQuickCategories} onCategoryClick={(id) => navigate(`/category/${id}`)} />
              <LowestPriceSection products={todayBestPrices.length > 0 ? todayBestPrices : products} onSeeAll={() => navigate("/category/all")} />
              <OfferSections sections={offerSections} noServiceData={noServiceData} />
              <ComingSoonSection config={comingSoonData?.config} products={comingSoonData?.products} />
              {sectionsForRenderer.length > 0 && (
                <div className="container mx-auto px-4 md:px-8 lg:px-[50px] pt-0 pb-10 md:pt-0 md:pb-16">
                  <SectionRenderer sections={sectionsForRenderer} productsById={productsById} categoriesById={categoryMap} subcategoriesById={subcategoryMap} />
                </div>
              )}
            </>
          ) : (
            <div className="container mx-auto px-4 md:px-8 lg:px-[50px] pt-8 pb-10 md:pt-10 md:pb-16">
              <h2 className="text-2xl md:text-3xl font-black text-slate-800 uppercase tracking-wide mb-6">
                {activeCategory.name}
              </h2>
              {filteredProducts.length > 0 ? (
                <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-3 md:gap-5">
                  {filteredProducts.map((p) => (
                    <ProductCard key={p._id || p.id} product={p} />
                  ))}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-20">
                  <div className="w-20 h-20 mb-4 bg-slate-100 rounded-full flex items-center justify-center">
                    <Search className="w-8 h-8 text-slate-400" />
                  </div>
                  <h3 className="text-xl font-bold text-slate-500">No products in this category</h3>
                </div>
              )}
              {sectionsForRenderer.length > 0 && (
                <div className="mt-12">
                  <SectionRenderer sections={sectionsForRenderer} productsById={productsById} categoriesById={categoryMap} subcategoriesById={subcategoryMap} />
                </div>
              )}
            </div>
          )}
        </>
      )}
      <AnimatePresence>
        {isPopupOpen && activePopup && (
          <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
            {/* Background Click Close */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                setIsPopupOpen(false);
                if (activePopup.showOnce) {
                  localStorage.setItem("dismissed_popup_" + activePopup._id, "true");
                }
              }}
              className="absolute inset-0 cursor-pointer"
            />

            {/* Popup Box */}
            <motion.div
              initial={{ opacity: 0, scale: 0.3, rotate: -180, x: -100, filter: "blur(10px)" }}
              animate={{ opacity: 1, scale: 1, rotate: 0, x: 0, filter: "blur(0px)" }}
              exit={{ 
                opacity: 0, 
                y: -150, 
                scale: 0.9, 
                filter: "blur(15px)",
                transition: { duration: 0.5, ease: "easeIn" } 
              }}
              transition={{ duration: 0.5, ease: [0.34, 1.56, 0.64, 1] }}
              className="bg-white rounded-2xl sm:rounded-3xl overflow-hidden shadow-[0_20px_50px_-15px_rgba(0,0,0,0.5)] w-full max-w-[290px] xs:max-w-[320px] sm:max-w-sm relative z-10 border border-white/20 flex flex-col max-h-[85vh]"
            >
              {/* Premium Floating Close button */}
              <button
                onClick={() => {
                  setIsPopupOpen(false);
                  if (activePopup.showOnce) {
                    localStorage.setItem("dismissed_popup_" + activePopup._id, "true");
                  }
                }}
                className="absolute top-2.5 right-2.5 sm:top-3 sm:right-3 z-20 p-1.5 sm:p-2 bg-black/60 hover:bg-black/85 rounded-full text-white transition-all hover:scale-105 active:scale-95 shadow-md backdrop-blur-xs"
              >
                <X size={16} />
              </button>

              {/* Banner Image Container */}
              <div 
                onClick={() => handlePopupClick(activePopup)}
                className="w-full overflow-hidden relative cursor-pointer group"
              >
                <img
                  src={popupImageSrc(activePopup.imageUrl)}
                  alt={activePopup.title}
                  {...(popupImageSize
                    ? { width: popupImageSize.width, height: popupImageSize.height }
                    : {})}
                  decoding="async"
                  className="w-full h-auto max-h-[44vh] sm:max-h-[48vh] object-cover block transition-transform duration-700 group-hover:scale-[1.02]"
                />
                
                {/* Elegant overlay gradient on hover */}
                <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex items-end p-3 sm:p-4">
                  <span className="text-white text-[10px] sm:text-xs font-black uppercase tracking-wider bg-white/20 backdrop-blur-md py-1.5 px-3 sm:py-2 sm:px-4 rounded-full">
                    View Details
                  </span>
                </div>
              </div>

              {/* Text Description and Actions */}
              <div className="p-4 sm:p-5 text-center bg-white">
                <h3 className="text-sm sm:text-base font-black text-slate-800 leading-snug line-clamp-2">
                  {activePopup.title}
                </h3>
                {activePopup.description && (
                  <p className="text-[11px] sm:text-xs text-slate-500 font-semibold mt-1 sm:mt-1.5 leading-relaxed line-clamp-2">
                    {activePopup.description}
                  </p>
                )}
                
                {activePopup.linkType !== "none" ? (
                  <button
                    onClick={() => handlePopupClick(activePopup)}
                    className="w-full mt-3 sm:mt-4 py-2.5 sm:py-3 bg-black hover:bg-slate-800 text-white rounded-xl sm:rounded-2xl text-[11px] sm:text-xs font-black uppercase tracking-wider transition-all active:scale-[0.98] shadow-md shadow-black/10"
                  >
                    Check it out
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      setIsPopupOpen(false);
                      if (activePopup.showOnce) {
                        localStorage.setItem("dismissed_popup_" + activePopup._id, "true");
                      }
                    }}
                    className="w-full mt-3 sm:mt-4 py-2.5 sm:py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl sm:rounded-2xl text-[11px] sm:text-xs font-black uppercase tracking-wider transition-all"
                  >
                    Close
                  </button>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default Home;
