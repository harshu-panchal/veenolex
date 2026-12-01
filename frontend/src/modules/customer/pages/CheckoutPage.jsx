import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { Link, useNavigate } from "react-router-dom";
import Lottie from "lottie-react";
import { useInViewAnimation } from "@/core/hooks/useInViewAnimation";
import { useCart } from "../context/CartContext";
import { useAuth } from "../../../core/context/AuthContext";
import { useWishlist } from "../context/WishlistContext";
import { customerApi } from "../services/customerApi";
import { invalidateCache } from "@core/api/dedupe";
import { useLocation as useAppLocation } from "../context/LocationContext";
import { applyCloudinaryTransform } from "@/core/utils/imageUtils";
import { loadRazorpayScript } from "../../../shared/utils/razorpay";
import {
  MapPin,
  Clock,
  CreditCard,
  Banknote,
  ChevronRight,
  ChevronLeft,
  Share2,
  Gift,
  ShoppingBag,
  ChevronDown,
  ChevronUp,
  Heart,
  Truck,
  Tag,
  Sparkles,
  Plus,
  Minus,
  Search,
  X,
  Clipboard,
  Check,
  Contact2,
  Wallet,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { motion, AnimatePresence } from "framer-motion";
import { useToast } from "@shared/components/ui/Toast";
import { useSettings } from "@core/context/SettingsContext";
import SlideToPay from "../components/shared/SlideToPay";
import { getCachedGeocode, setCachedGeocode } from "@/core/utils/geocodeCache";
import { getJSON, setJSON, STORAGE_KEYS } from "@core/utils/storage";
import { createSocketTokenReader } from "@core/utils/authStorage";
import {
  getOrderSocket,
  joinOrderRoom,
  leaveOrderRoom,
  onOrderStatusUpdate,
} from "@/core/services/orderSocket";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import AddressFormModal from "../components/shared/AddressFormModal";
import ReschedulePicker from "@/components/ReschedulePicker";


// Sub-components
import CheckoutAddressSection from "./checkout/components/CheckoutAddressSection";

import CheckoutCartSummary from "./checkout/components/CheckoutCartSummary";
import CheckoutPricingBreakdown from "./checkout/components/CheckoutPricingBreakdown";
import CheckoutTipSection from "./checkout/components/CheckoutTipSection";
import CheckoutPaymentSelector from "./checkout/components/CheckoutPaymentSelector";
import CheckoutCouponSection from "./checkout/components/CheckoutCouponSection";
import CheckoutRecommendedProducts from "./checkout/components/CheckoutRecommendedProducts";
import CheckoutWishlistSection from "./checkout/components/CheckoutWishlistSection";
import CheckoutOrderSuccess from "./checkout/components/CheckoutOrderSuccess";
import { formatDeliveryText } from "@shared/utils/deliveryTime";

// Static, so it lives at module scope: rebuilding it each render handed every
// memoised child a new prop identity and defeated their React.memo.
const TIP_AMOUNTS = [
  { value: 0, label: "No Tip" },
  { value: 10, label: "Rs.10" },
  { value: 20, label: "Rs.20" },
  { value: 30, label: "Rs.30" },
];

const CheckoutPage = () => {
  const {
    cart,
    addToCart,
    cartTotal,
    cartCount,
    updateQuantity,
    removeFromCart,
    clearCart,
    loading: isCartLoading,
  } = useCart();
  const hasOutOfStockItems = cart.some((item) => item.stock !== undefined && item.stock !== null && Number(item.stock) <= 0);
  const { wishlist, addToWishlist, fetchFullWishlist, isFullDataFetched } =
    useWishlist();
  const { showToast } = useToast();
  const { user, isAuthenticated } = useAuth();
  const { settings, refetch: refetchSettings } = useSettings();

  // Payment methods can be switched off by the admin at any time, so read
  // them fresh when checkout opens rather than from the app-start copy.
  useEffect(() => {
    refetchSettings?.({ forceRefresh: true });
  }, [refetchSettings]);

  const wishlistSectionRef = useRef(null);
  const wishlistFetchedRef = useRef(false);

  // useInViewAnimation for floating/particle animation containers
  const { ref: emptyCartAnimRef, isVisible: emptyCartVisible } = useInViewAnimation();

  // Lazy-load wishlist via IntersectionObserver
  useEffect(() => {
    if (!isAuthenticated) return;
    if (!("IntersectionObserver" in window)) {
      if (!wishlistFetchedRef.current) {
        wishlistFetchedRef.current = true;
        fetchFullWishlist();
      }
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !wishlistFetchedRef.current) {
          wishlistFetchedRef.current = true;
          fetchFullWishlist();
          observer.disconnect();
        }
      },
      { rootMargin: "200px" }
    );

    if (wishlistSectionRef.current) observer.observe(wishlistSectionRef.current);
    return () => observer.disconnect();
  }, [isAuthenticated]);

  const appName = settings?.appName || "App";
  const {
    savedAddresses: locationSavedAddresses,
    currentLocation,
    hasRealLocation,
    refreshLocation,
    refreshAddresses,
    isFetchingLocation,
    locationError,
    updateLocation,
  } = useAppLocation();
  // Only a location the customer picked or we detected may become the
  // delivery address; the app's placeholder never does.
  const orderLocation = hasRealLocation ? currentLocation : null;
  const navigate = useNavigate();

  // State management
  const [deliveryType, setDeliveryType] = useState("now"); // "now" or "later"
  const [scheduledDate, setScheduledDate] = useState(null);
  const [isReschedulePickerOpen, setIsReschedulePickerOpen] = useState(false);
  
  const [selectedTimeSlot, setSelectedTimeSlot] = useState("now");
  const [selectedPayment, setSelectedPayment] = useState("cash");
  const [selectedTip, setSelectedTip] = useState(0);
  const [showAllCartItems, setShowAllCartItems] = useState(false);
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);
  const [selectedCoupon, setSelectedCoupon] = useState(null);
  const [isAddressModalOpen, setIsAddressModalOpen] = useState(false);
  const [isResolvingAddressCoords, setIsResolvingAddressCoords] = useState(false);
  const [isDeletingAddress, setIsDeletingAddress] = useState(null);
  const [isCouponModalOpen, setIsCouponModalOpen] = useState(false);
  const [useWallet, setUseWallet] = useState(false);
  const [walletAmountToUse, setWalletAmountToUse] = useState(0);
  const [showSuccess, setShowSuccess] = useState(false);
  const [orderId, setOrderId] = useState(null);
  const [pricingPreview, setPricingPreview] = useState(null);
  const [deliveryEstimate, setDeliveryEstimate] = useState(null);
  // COD advance for this cart (from the preview): { enabled, amount, scope, orderCount }
  const [codAdvancePreview, setCodAdvancePreview] = useState(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [step, setStep] = useState(1); // 1 = delivery & cart, 2 = payment
  const [showOutOfZoneConfirm, setShowOutOfZoneConfirm] = useState(false);
  const [outOfZoneShippingCost, setOutOfZoneShippingCost] = useState(0);
  const postOrderNavigateRef = useRef(null);
  const previewDebounceRef = useRef(null);
  const hasUserSelectedAddressRef = useRef(false);

  const [currentAddress, setCurrentAddress] = useState({
    type: "Home",
    name: user?.name || "",
    address: orderLocation?.name || "",
    landmark: "",
    city: orderLocation?.city || "",
    state: orderLocation?.state || "",
    pincode: orderLocation?.pincode || "",
    phone: user?.phone || "",
    location: orderLocation?.latitude && orderLocation?.longitude
      ? { lat: orderLocation.latitude, lng: orderLocation.longitude }
      : null,
  });
  const [isEditAddressOpen, setIsEditAddressOpen] = useState(false);
  const [isAddAddressModalOpen, setIsAddAddressModalOpen] = useState(false);
  
  // Sync currentAddress when the customer's real location changes AND they
  // haven't custom-selected an address. The placeholder is skipped, so an
  // order never carries an address the customer did not provide.
  useEffect(() => {
    if (orderLocation && !hasUserSelectedAddressRef.current) {
      setCurrentAddress(prev => ({
        ...prev,
        name: user?.name || prev.name,
        address: orderLocation.name || prev.address,
        city: orderLocation.city || prev.city,
        state: orderLocation.state || prev.state,
        pincode: orderLocation.pincode || prev.pincode,
        location: orderLocation.latitude && orderLocation.longitude
          ? { lat: orderLocation.latitude, lng: orderLocation.longitude }
          : prev.location
      }));
    }
  }, [orderLocation, user?.name]);

  const [showRecipientForm, setShowRecipientForm] = useState(false);
  const [recipientData, setRecipientData] = useState({
    completeAddress: "",
    landmark: "",
    pincode: "",
    name: "",
    phone: "",
  });
  const [savedRecipient, setSavedRecipient] = useState(null);
  const [recommendedProducts, setRecommendedProducts] = useState([]);
  const [coupons, setCoupons] = useState([]);
  const [manualCode, setManualCode] = useState("");
  const [emptyBoxData, setEmptyBoxData] = useState(null);

  // Dynamically load empty-box Lottie only when cart is empty
  useEffect(() => {
    if (cart.length === 0) {
      import("../../../assets/lottie/Empty box.json")
        .then((m) => setEmptyBoxData(m.default))
        .catch(() => { });
    }
  }, [cart.length === 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const codAdvanceAmount = codAdvancePreview?.enabled ? Number(codAdvancePreview.amount || 0) : 0;

  // Memoised: this array is a dependency of the effect that keeps
  // `selectedPayment` valid, so a fresh identity each render made that effect
  // run on every render.
  const paymentMethods = useMemo(() => [
    ...(settings?.onlineEnabled === false
      ? []
      : [
        {
          id: "online",
          label: "Pay Online",
          icon: CreditCard,
          sublabel: "UPI / Cards / NetBanking",
        },
      ]),
    ...(settings?.codEnabled === false
      ? []
      : [
        {
          id: "cash",
          label: "Cash on Delivery",
          icon: Banknote,
          sublabel: codAdvanceAmount > 0
            ? `Pay ₹${codAdvanceAmount} advance now, rest on delivery`
            : "Pay after delivery",
        },
      ]),
  ], [settings?.onlineEnabled, settings?.codEnabled, codAdvanceAmount]);

  // Display only. The authoritative discount is whatever the server returns
  // in the preview breakdown; this is the optimistic figure from the
  // validate-coupon response, shown until the next preview lands.
  const discountAmount = selectedCoupon
    ? selectedCoupon.discountAmount || selectedCoupon.discount || 0
    : 0;
  // `validateCoupon` returns `couponId`; a coupon picked from the list may
  // only carry `_id`.
  const appliedCouponId = selectedCoupon?.couponId || selectedCoupon?._id || null;

  const RECIPIENT_STORAGE_KEY = STORAGE_KEYS.RECIPIENT_ADDRESS;

  // Derived display values for primary delivery card
  const displayName = savedRecipient?.name || currentAddress.name || user?.name || "Delivery Address";
  const displayPhone =
    savedRecipient?.phone || currentAddress.phone || user?.phone || "";
  const displayAddress = useMemo(() => {
    if (savedRecipient) {
      return [
        savedRecipient.completeAddress,
        savedRecipient.landmark,
        savedRecipient.pincode
      ].filter(Boolean).join(", ");
    }
    const addr = currentAddress?.address || "";
    const landmark = currentAddress?.landmark || "";
    const city = currentAddress?.city || "";
    const state = currentAddress?.state || "";
    const pincode = currentAddress?.pincode || "";

    const extraParts = [];
    if (landmark && !addr.toLowerCase().includes(landmark.toLowerCase())) {
      extraParts.push(landmark);
    }
    if (city && !addr.toLowerCase().includes(city.toLowerCase())) {
      extraParts.push(city);
    }
    if (state && !addr.toLowerCase().includes(state.toLowerCase())) {
      extraParts.push(state);
    }
    if (pincode && !addr.includes(pincode)) {
      extraParts.push(pincode);
    }

    if (extraParts.length === 0) {
      return addr || "No address selected";
    }
    return [addr, ...extraParts].filter(Boolean).join(", ");
  }, [savedRecipient, currentAddress]);

  useEffect(() => {
    if (!paymentMethods.length) return;
    const exists = paymentMethods.some((method) => method.id === selectedPayment);
    if (!exists) {
      setSelectedPayment(paymentMethods[0].id);
    }
  }, [paymentMethods, selectedPayment]);

  // `grossTotal` is the pre-wallet total, so capping the redemption against
  // it stays stable as the preview updates. Capping against `grandTotal` —
  // which is now net of the wallet — would feed back into itself.
  const previewGrossTotal = Number(
    pricingPreview?.grossTotal ?? pricingPreview?.grandTotal ?? 0,
  );

  useEffect(() => {
    if (useWallet && Number(user?.walletBalance || 0) > 0 && previewGrossTotal > 0) {
      setWalletAmountToUse(
        Math.min(Number(user.walletBalance || 0), previewGrossTotal),
      );
    } else {
      setWalletAmountToUse(0);
    }
  }, [useWallet, user?.walletBalance, previewGrossTotal]);

  const estimatedGrandTotal =
    previewGrossTotal || Math.max(0, cartTotal + selectedTip - discountAmount);
  // The server deducts the wallet redemption itself and reports the result as
  // `payableAmount`. Subtracting `walletAmountToUse` from the total again here
  // is what used to show a discounted figure while the gateway charged (and
  // the rider collected) the full amount on top of the wallet debit.
  const finalAmountToPay = pricingPreview
    ? Math.max(0, Number(pricingPreview.payableAmount ?? pricingPreview.grandTotal ?? 0))
    : Math.max(0, estimatedGrandTotal - walletAmountToUse);
  // COD with an advance: pay the advance online now, the rest in cash.
  const codAdvanceNow =
    selectedPayment === "cash" && codAdvanceAmount > 0
      ? Math.min(codAdvanceAmount, finalAmountToPay)
      : 0;
  const slideAmount = codAdvanceNow > 0 ? codAdvanceNow : finalAmountToPay;
  // Without a server preview the only total available is a local estimate
  // that omits delivery and handling fees, so the slider would advertise less
  // than the order actually costs. Wait for the authoritative figure.
  const isAwaitingPricing = !pricingPreview || isPreviewLoading;
  const slideText =
    codAdvanceNow > 0
      ? "SLIDE TO PAY ADVANCE"
      : finalAmountToPay === 0
        ? "SLIDE TO PLACE FREE ORDER"
        : "SLIDE TO PAY";

  const buildAddressForOrder = () => {
    if (savedRecipient) {
      return {
        type: "Other",
        name: savedRecipient.name,
        address: savedRecipient.completeAddress,
        landmark: savedRecipient.landmark || "",
        city: savedRecipient.city || (savedRecipient.pincode ? `${savedRecipient.pincode}` : ""),
        state: savedRecipient.state || "",
        pincode: savedRecipient.pincode ? `${savedRecipient.pincode}` : "",
        phone: savedRecipient.phone,
        location:
          orderLocation?.latitude && orderLocation?.longitude
            ? { lat: orderLocation.latitude, lng: orderLocation.longitude }
            : undefined,
      };
    }

    const addrLoc = currentAddress?.location;
    const hasAddrLoc =
      addrLoc &&
      typeof addrLoc.lat === "number" &&
      typeof addrLoc.lng === "number" &&
      Number.isFinite(addrLoc.lat) &&
      Number.isFinite(addrLoc.lng);

    return {
      ...currentAddress,
      location: hasAddrLoc ? { lat: addrLoc.lat, lng: addrLoc.lng } : undefined,
    };
  };

  const handleSaveRecipient = () => {
    if (
      !recipientData.completeAddress ||
      !recipientData.name ||
      recipientData.phone.length !== 10
    ) {
      showToast("Please fill all required fields", "error");
      return;
    }
    setSavedRecipient(recipientData);
    setShowRecipientForm(false);
    setJSON(RECIPIENT_STORAGE_KEY, recipientData);
    showToast("Recipient details saved!", "success");
  };

  const handleMoveToWishlist = useCallback((item) => {
    addToWishlist(item);
    removeFromCart(item.id, item.variantSku);
    showToast(`${item.name} moved to wishlist`, "success");
  }, [addToWishlist, removeFromCart, showToast]);

  const handleOpenEditAddress = useCallback(() => {
    setIsEditAddressOpen(true);
  }, []);

  // Stable identities for props handed to React.memo children; inline arrows
  // here re-rendered the cart list and product grid on every keystroke.
  const handleOpenAddressModal = useCallback(() => setIsAddressModalOpen(true), []);
  const handleToggleRecipientForm = useCallback(() => setShowRecipientForm((v) => !v), []);
  const handleRemoveRecipient = useCallback(() => setSavedRecipient(null), []);
  const handleToggleShowAllCartItems = useCallback(() => setShowAllCartItems((v) => !v), []);
  const handleRemoveCoupon = useCallback(() => setSelectedCoupon(null), []);
  const handleToggleWallet = useCallback(() => setUseWallet((v) => !v), []);

  const isValidLatLng = (loc) =>
    loc &&
    typeof loc.lat === "number" &&
    typeof loc.lng === "number" &&
    Number.isFinite(loc.lat) &&
    Number.isFinite(loc.lng);

  const resolveAddressCoords = async (addressText) => {
    const q = String(addressText || "").trim();
    if (!q) return null;

    const cacheKey = `addr:${q}`;
    const cached = getCachedGeocode(cacheKey);
    if (cached?.location?.lat && cached?.location?.lng) {
      return cached.location;
    }

    try {
      const resp = await customerApi.geocodeAddress(q);
      const loc = resp.data?.result?.location;
      if (isValidLatLng(loc)) {
        setCachedGeocode(cacheKey, { location: { lat: loc.lat, lng: loc.lng } });
        return { lat: loc.lat, lng: loc.lng };
      }
    } catch (e) {
      const serverMsg =
        e?.response?.data?.message ||
        e?.response?.data?.error?.message ||
        e?.message ||
        null;
      const err = new Error(serverMsg || "Could not geocode address");
      err.__serverMsg = serverMsg;
      throw err;
    }

    return null;
  };

  const handleSelectSavedAddress = async (addr) => {
    const rawText = addr?.address || "";
    const addrLoc = addr?.location;
    const hasLoc = isValidLatLng(addrLoc);
    const pid = typeof addr?.placeId === "string" ? addr.placeId.trim() : "";

    setIsResolvingAddressCoords(true);
    try {
      let resolvedLoc = null;
      try {
        if (hasLoc) {
          resolvedLoc = addrLoc;
        } else if (pid) {
          const cacheKey = `pid:${pid}`;
          const cached = getCachedGeocode(cacheKey);
          if (cached?.location?.lat && cached?.location?.lng) {
            resolvedLoc = cached.location;
          } else {
            const resp = await customerApi.geocodePlaceId(pid);
            const loc = resp.data?.result?.location;
            if (isValidLatLng(loc)) {
              resolvedLoc = { lat: loc.lat, lng: loc.lng };
              setCachedGeocode(cacheKey, { location: resolvedLoc });
            }
          }
        } else {
          resolvedLoc = await resolveAddressCoords(rawText);
        }
      } catch (e) {
        showToast(
          e?.__serverMsg ||
          e?.message ||
          "Could not fetch coordinates for this address. Delivery charges may not update.",
          "error",
        );
      }

      if (!resolvedLoc) {
        showToast(
          "Could not fetch coordinates for this address. Please edit the address or choose a different one.",
          "error",
        );
        return;
      }

      hasUserSelectedAddressRef.current = true;
      setCurrentAddress({
        id: addr.id,
        type: addr.label || "Home",
        name: user?.name || currentAddress.name,
        address: rawText,
        city: addr.city || "",
        state: addr.state || "",
        pincode: addr.pincode || "",
        phone: addr.phone || currentAddress.phone,
        landmark: addr.landmark || "",
        ...(pid ? { placeId: pid } : {}),
        ...(resolvedLoc ? { location: resolvedLoc } : {}),
      });

      if (resolvedLoc) {
        updateLocation(
          {
            name: rawText,
            time: currentLocation?.time || "12-15 mins",
            city: addr.city || currentLocation?.city,
            state: addr.state || currentLocation?.state,
            pincode: addr.pincode || currentLocation?.pincode,
            latitude: resolvedLoc.lat,
            longitude: resolvedLoc.lng,
          },
          { persist: true, updateSavedHome: false },
        );
      }

      setIsAddressModalOpen(false);
    } finally {
      setIsResolvingAddressCoords(false);
    }
  };

  const handleSaveEditedAddress = async (formData) => {
    const address = formData.address?.trim();
    const city = formData.city?.trim();
    const landmark = formData.landmark?.trim();
    const state = formData.state?.trim();
    const pincode = formData.pincode?.trim();
    const name = formData.name?.trim();
    const phone = formData.phone?.trim();

    hasUserSelectedAddressRef.current = true;
    setCurrentAddress({
      type: (formData.type || "Home").charAt(0).toUpperCase() + (formData.type || "home").slice(1),
      name: name || user?.name || "",
      address: address,
      city: city || "",
      state: state || "",
      pincode: pincode || "",
      phone: phone || user?.phone || "",
      landmark: landmark || "",
      location: formData.location || null,
      placeId: formData.placeId || "",
    });

    if (formData.location) {
      updateLocation(
        {
          name: address,
          time: currentLocation?.time || "12-15 mins",
          city: city || currentLocation?.city,
          state: state || currentLocation?.state,
          pincode: pincode || currentLocation?.pincode,
          latitude: formData.location.lat,
          longitude: formData.location.lng,
        },
        { persist: true, updateSavedHome: false },
      );
    }

    setIsEditAddressOpen(false);
    showToast("Delivery address updated", "success");
  };

  const handleAddNewAddressFromCheckout = async (formData) => {
    const address = formData.address?.trim();
    const city = formData.city?.trim();
    const landmark = formData.landmark?.trim();
    const state = formData.state?.trim();
    const pincode = formData.pincode?.trim();
    const name = formData.name?.trim();
    const phone = formData.phone?.trim();

    const newAddr = {
      label: (formData.type || "home").toLowerCase(),
      fullAddress: address,
      ...(landmark && { landmark }),
      ...(city && { city }),
      ...(state && { state }),
      ...(pincode && { pincode }),
      ...(formData.location && { location: formData.location }),
      ...(formData.placeId && { placeId: formData.placeId }),
    };

    try {
      const { data } = await customerApi.getProfile();
      const profile = data?.result ?? data?.data ?? data;
      const raw = Array.isArray(profile?.addresses) ? profile.addresses : [];

      await customerApi.updateProfile({
        ...(name && { name }),
        ...(phone && { phone }),
        addresses: [...raw, newAddr],
      });

      if (typeof refreshAddresses === "function") {
        await refreshAddresses();
      }

      hasUserSelectedAddressRef.current = true;
      setCurrentAddress({
        type: (formData.type || "Home").charAt(0).toUpperCase() + (formData.type || "home").slice(1),
        name: name || user?.name || "",
        address: address,
        city: city || "",
        state: state || "",
        pincode: pincode || "",
        phone: phone || user?.phone || "",
        landmark: landmark || "",
        location: formData.location || null,
        placeId: formData.placeId || "",
      });

      if (formData.location) {
        updateLocation(
          {
            name: address,
            time: currentLocation?.time || "12-15 mins",
            city: city || currentLocation?.city,
            state: state || currentLocation?.state,
            pincode: pincode || currentLocation?.pincode,
            latitude: formData.location.lat,
            longitude: formData.location.lng,
          },
          { persist: true, updateSavedHome: false },
        );
      }

      showToast("New delivery address added and selected", "success");
      setIsAddAddressModalOpen(false);
    } catch (err) {
      showToast(err.response?.data?.message || err.message || "Failed to save address", "error");
      throw err;
    }
  };

  const handleDeleteSavedAddress = useCallback(async (addr, e) => {
    e.stopPropagation();
    const addrId = addr.id;
    setIsDeletingAddress(addrId);
    try {
      // Invalidate cached profile so we get fresh data
      invalidateCache("/customer/profile");
      const { data } = await customerApi.getProfile();
      const profile = data?.result ?? data?.data ?? data;
      const raw = Array.isArray(profile?.addresses) ? profile.addresses : [];

      // Find matching index — match by _id first, then by index (id is String(idx) when no _id)
      const idx = raw.findIndex((r, i) => {
        if (r._id && String(r._id) === String(addrId)) return true;
        // When there's no _id, LocationContext sets id = String(idx)
        return String(i) === String(addrId);
      });

      if (idx < 0) {
        showToast("Could not find address to delete", "error");
        return;
      }

      const updatedAddresses = raw.filter((_, i) => i !== idx);
      await customerApi.updateProfile({ addresses: updatedAddresses });

      // Invalidate cache again so refreshAddresses gets fresh data
      invalidateCache("/customer/profile");
      if (typeof refreshAddresses === "function") {
        await refreshAddresses();
      }

      showToast("Address deleted successfully", "success");
    } catch (err) {
      showToast(err.response?.data?.message || "Failed to delete address", "error");
    } finally {
      setIsDeletingAddress(null);
    }
  }, [refreshAddresses, showToast]);


  const handleUseCurrentLiveLocation = async () => {
    const result = await refreshLocation();

    if (result?.ok && result.location) {
      const liveLocation = result.location;
      setCurrentAddress((prev) => ({
        ...prev,
        address: liveLocation.name,
        landmark: "",
        city: [liveLocation.city, liveLocation.state, liveLocation.pincode]
          .filter(Boolean)
          .join(", "),
        ...(typeof liveLocation.latitude === "number" &&
          typeof liveLocation.longitude === "number"
          ? { location: { lat: liveLocation.latitude, lng: liveLocation.longitude } }
          : {}),
      }));
      showToast("Using your current live location", "success");
      return;
    }

    if (currentLocation?.name) {
      setCurrentAddress((prev) => ({
        ...prev,
        address: currentLocation.name,
        landmark: "",
        city: [currentLocation.city, currentLocation.state, currentLocation.pincode]
          .filter(Boolean)
          .join(", "),
        ...(typeof currentLocation.latitude === "number" &&
          typeof currentLocation.longitude === "number"
          ? { location: { lat: currentLocation.latitude, lng: currentLocation.longitude } }
          : {}),
      }));
      showToast("Using your last detected location", "success");
      return;
    }

    showToast(result?.error || "Unable to detect current location", "error");
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: `${appName} Checkout`,
          text: `Hey! I am ordering some goodies from ${appName}.`,
          url: window.location.href,
        });
      } catch (err) {
        console.log("Error sharing:", err);
      }
    } else {
      navigator.clipboard.writeText(window.location.href);
      showToast("Link copied to clipboard!", "success");
    }
  };

  const handleApplyCoupon = async (coupon) => {
    try {
      const payload = {
        code: coupon.code,
        cartTotal,
        items: cart,
        customerId: user?._id,
      };
      const res = await customerApi.validateCoupon(payload);
      if (res.data.success) {
        const data = res.data.result;
        setSelectedCoupon({
          ...coupon,
          ...data,
        });
        setIsCouponModalOpen(false);
        showToast(`Coupon ${coupon.code} applied!`, "success");
      } else {
        showToast(res.data.message || "Unable to apply coupon", "error");
      }
    } catch (error) {
      showToast(
        error.response?.data?.message || "Unable to apply coupon",
        "error",
      );
    }
  };

  const handleApplyManualCode = async () => {
    if (!manualCode.trim()) {
      showToast("Please enter a coupon code", "error");
      return;
    }
    try {
      const res = await customerApi.validateCoupon({
        code: manualCode.trim(),
        cartTotal,
        items: cart,
        customerId: user?._id,
      });
      if (res.data.success) {
        const data = res.data.result;
        setSelectedCoupon({
          code: manualCode.trim(),
          description: "Applied manually",
          ...data,
        });
        showToast(`Coupon ${manualCode.trim()} applied!`, "success");
      } else {
        showToast(res.data.message || "Invalid coupon", "error");
      }
    } catch (error) {
      showToast(
        error.response?.data?.message || "Invalid coupon",
        "error",
      );
    }
  };

  const handleAddToCart = useCallback((product) => {
    addToCart(product);
    showToast(`${product.name} added to cart!`, "success");
  }, [addToCart, showToast]);

  const getCartItem = useCallback(
    (productId) => cart.find((item) => item.id === productId),
    [cart]
  );

  // Stable key for recommended products effect — only changes when product IDs change
  const cartProductIdKey = useMemo(
    () =>
      cart
        .map((i) => i.id || i._id)
        .sort()
        .join(","),
    [cart]
  );

  // Stable key for the pricing preview: the preview only depends on what is in
  // the cart, not on the array's identity. Keying on the array itself restarted
  // the debounce (and refired the request) on every unrelated cart re-create.
  const cartPricingKey = useMemo(
    () =>
      cart
        .map((i) => `${i.id || i._id}:${i.variantSku || ""}:${i.quantity}:${i.price}:${i.stock ?? ""}`)
        .sort()
        .join("|"),
    [cart]
  );

  // Primitive address fields the preview and the recommendation fetch care
  // about, so a re-created address object with identical values is a no-op.
  const addressLat = savedRecipient
    ? (currentLocation?.latitude ?? null)
    : (currentAddress?.location?.lat ?? currentLocation?.latitude ?? null);
  const addressLng = savedRecipient
    ? (currentLocation?.longitude ?? null)
    : (currentAddress?.location?.lng ?? currentLocation?.longitude ?? null);
  const addressTextKey = savedRecipient
    ? `${savedRecipient.completeAddress || ""}|${savedRecipient.pincode || ""}`
    : `${currentAddress?.address || ""}|${currentAddress?.pincode || ""}`;

  // Load recipient from localStorage + fetch coupons on mount
  useEffect(() => {
    // Preload Razorpay SDK script in the background for instant payment modal launch
    loadRazorpayScript().catch(() => {});

    const parsed = getJSON(RECIPIENT_STORAGE_KEY, null);
    if (parsed && parsed.completeAddress && parsed.name && parsed.phone) {
      setRecipientData(parsed);
      setSavedRecipient(parsed);
    }

    const fetchCoupons = async () => {
      try {
        const res = await customerApi.getActiveCoupons();
        if (res.data.success) {
          const list = res.data.result || res.data.results || [];
          setCoupons(list);
        }
      } catch {
        // silently ignore
      }
    };
    fetchCoupons();
  }, []);

  // Debounced checkoutPreview — fires 400 ms after last dependency change
  useEffect(() => {
    if (!isAuthenticated || cart.length === 0) {
      setPricingPreview(null);
      return;
    }

    const buildPreviewPayload = () => ({
      items: cart
        .filter((item) => item.stock === undefined || item.stock === null || Number(item.stock) > 0)
        .map((item) => ({
          product: item.id || item._id,
          name: item.name,
          variantSku: String(item.variantSku || "").trim(),
          quantity: item.quantity,
          price: item.price,
          image: item.image,
        })),
      address: buildAddressForOrder(),
      // The coupon identity is what earns a discount: the server recomputes
      // the amount from the cart it holds and ignores any client-sent total.
      ...(appliedCouponId ? { couponId: appliedCouponId } : {}),
      ...(selectedCoupon?.code ? { couponCode: selectedCoupon.code } : {}),
      // Sent so the preview can report `payableAmount` net of the wallet.
      walletAmount: walletAmountToUse,
      tipAmount: selectedTip,
      paymentMode: selectedPayment === "online" ? "ONLINE" : "COD",
      timeSlot: selectedTimeSlot,
      deliveryType,
      ...(deliveryType === "later" && scheduledDate ? { scheduledFor: scheduledDate } : {})
    });

    const fetchPreview = async () => {
      try {
        const payload = buildPreviewPayload();
        if (!payload.items || payload.items.length === 0) {
          setPricingPreview(null);
          return;
        }
        setIsPreviewLoading(true);
        const res = await customerApi.checkoutPreview(payload);
        if (res.data?.success) {
          setPricingPreview(res.data.result?.breakdown ?? null);
          setDeliveryEstimate(res.data.result?.deliveryEstimate ?? null);
          setCodAdvancePreview(res.data.result?.codAdvance ?? null);
        }
      } catch (error) {
        console.error("Checkout preview failed", error);
        // The server owns coupon validation now, so it can legitimately
        // refuse one the user has already exhausted. Drop the coupon and let
        // the effect re-run, rather than leaving a stale total on screen.
        if (error?.response?.status === 400 && selectedCoupon) {
          showToast(
            error.response?.data?.message || "This coupon is no longer valid",
            "error",
          );
          setSelectedCoupon(null);
        }
      } finally {
        setIsPreviewLoading(false);
      }
    };

    clearTimeout(previewDebounceRef.current);
    previewDebounceRef.current = setTimeout(fetchPreview, 400);

    return () => clearTimeout(previewDebounceRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isAuthenticated,
    // Value-based keys, not array/object identities — see cartPricingKey.
    cartPricingKey,
    addressTextKey,
    addressLat,
    addressLng,
    selectedPayment,
    selectedTip,
    selectedTimeSlot,
    appliedCouponId,
    walletAmountToUse,
    deliveryType,
    scheduledDate,
  ]);

  // Recommended products — only re-fetches when the set of product IDs changes
  useEffect(() => {
    if (cart.length === 0) {
      setRecommendedProducts([]);
      return;
    }

    const cartIds = new Set(cart.map((i) => i.id || i._id));

    // Check for admin-configured checkout recommendations first
    customerApi
      .getCheckoutRecommendations()
      .then((res) => {
        const configured = res.data?.result || res.data?.results || res.data || [];
        const filteredConfigured = (Array.isArray(configured) ? configured : [])
          .map((p) => ({ ...p, id: p._id || p.id }))
          .filter((p) => !cartIds.has(p.id));

        if (filteredConfigured.length > 0) {
          setRecommendedProducts(filteredConfigured.slice(0, 8));
          return;
        }

        // Fallback to category-based products if no admin recommendations are configured
        const rawCat = cart[0]?.categoryId?._id || cart[0]?.categoryId || cart[0]?.category?._id || cart[0]?.category;
        const categoryId = typeof rawCat === 'string' && /^[0-9a-fA-F]{24}$/.test(rawCat)
          ? rawCat
          : (typeof rawCat === 'object' && rawCat?._id && /^[0-9a-fA-F]{24}$/.test(String(rawCat._id)) ? String(rawCat._id) : null);

        if (!categoryId) return;

        const lat = addressLat;
        const lng = addressLng;
        if (!lat || !lng) return;

        customerApi
          .getProducts({ categoryId, limit: 10, lat, lng })
          .then((pRes) => {
            if (pRes.data?.success) {
              const items = (pRes.data.result?.items || [])
                .map((p) => ({ ...p, id: p._id }))
                .filter((p) => !cartIds.has(p.id));
              setRecommendedProducts(items.slice(0, 8));
            }
          })
          .catch(() => { });
      })
      .catch(() => {
        // Fallback to category-based products on error
        const rawCat = cart[0]?.categoryId?._id || cart[0]?.categoryId || cart[0]?.category?._id || cart[0]?.category;
        const categoryId = typeof rawCat === 'string' && /^[0-9a-fA-F]{24}$/.test(rawCat)
          ? rawCat
          : (typeof rawCat === 'object' && rawCat?._id && /^[0-9a-fA-F]{24}$/.test(String(rawCat._id)) ? String(rawCat._id) : null);

        if (!categoryId) return;

        const lat = addressLat;
        const lng = addressLng;
        if (!lat || !lng) return;

        customerApi
          .getProducts({ categoryId, limit: 10, lat, lng })
          .then((pRes) => {
            if (pRes.data?.success) {
              const items = (pRes.data.result?.items || [])
                .map((p) => ({ ...p, id: p._id }))
                .filter((p) => !cartIds.has(p.id));
              setRecommendedProducts(items.slice(0, 8));
            }
          })
          .catch(() => { });
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartProductIdKey, addressLat, addressLng]);

  // The order is only ready when we have the customer's own delivery address.
  const hasDeliveryAddress = Boolean(
    savedRecipient?.completeAddress?.trim() || currentAddress?.address?.trim(),
  );

  // ── Two-step checkout ────────────────────────────────────────────────
  // Step 1 collects the delivery details and the cart; step 2 collects how
  // the customer pays. Both steps stay mounted (the inactive one is hidden)
  // so going back never remounts the cart or refires the preview.

  // Everything step 2 needs must be valid before the customer can reach it,
  // so an address problem surfaces on the step that can fix it.
  const canAdvanceToPayment = useCallback(() => {
    if (!hasDeliveryAddress) {
      showToast(
        "Please enable location access or enter your delivery address manually to continue.",
        "error",
      );
      setIsAddressModalOpen(true);
      return false;
    }
    if (hasOutOfStockItems) {
      showToast("Please remove out of stock items to continue.", "error");
      return false;
    }
    return true;
  }, [hasDeliveryAddress, hasOutOfStockItems, showToast]);

  const goToPayment = useCallback(() => {
    if (!canAdvanceToPayment()) return;
    setStep(2);
  }, [canAdvanceToPayment]);

  const goToDelivery = useCallback(() => setStep(1), []);

  // Opening step 2 part-way down the page reads as a broken jump.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [step]);

  // If the cart empties or the address is cleared while the customer is on
  // the payment step, that step can no longer be completed — send them back
  // to the one that can fix it.
  useEffect(() => {
    if (step === 2 && (cart.length === 0 || !hasDeliveryAddress)) {
      setStep(1);
    }
  }, [step, cart.length, hasDeliveryAddress]);

  const handlePrePlaceOrderCheck = () => {
    if (!hasDeliveryAddress) {
      showToast(
        "Please enable location access or enter your delivery address manually to continue.",
        "error",
      );
      setIsAddressModalOpen(true);
      return;
    }
    if (hasOutOfStockItems) {
      showToast("Please remove out of stock items to place your order.", "error");
      return;
    }
    const hasOutOfZone = !!pricingPreview?.isOutOfZone || cart.some(item => item.isInZone === false);
    if (hasOutOfZone) {
      // `??`, not `||`: a server ₹0 (e.g. Free Delivery Minimum reached) is
      // the real fee, not a missing value to estimate client-side.
      const cost = pricingPreview?.deliveryFeeCharged ?? cart.reduce((acc, item) => item.isInZone === false ? acc + (item.shippingCost || item.zoneOutPrice || 0) : acc, 0);
      setOutOfZoneShippingCost(cost);
      setShowOutOfZoneConfirm(true);
    } else {
      handlePlaceOrder();
    }
  };

  const confirmOutOfZoneOrder = () => {
    setShowOutOfZoneConfirm(false);
    handlePlaceOrder();
  };

  const handlePlaceOrder = async () => {
    // No serviceability gate here on purpose: an address with no local seller
    // is still orderable. The backend re-routes those lines to the admin
    // warehouse and admin chooses how to dispatch, so refusing here would
    // reject business we can actually fulfil.
    setIsPlacingOrder(true);
    try {
      const orderData = {
        address: buildAddressForOrder(),
        paymentMode: selectedPayment === "online" ? "ONLINE" : "COD",
        // Coupon identity only — the server recomputes the discount from its
        // own copy of the cart. A client-sent `discountTotal` is ignored.
        ...(appliedCouponId ? { couponId: appliedCouponId } : {}),
        ...(selectedCoupon?.code ? { couponCode: selectedCoupon.code } : {}),
        tipAmount: selectedTip,
        timeSlot: selectedTimeSlot,
        deliveryType,
        ...(deliveryType === "later" && scheduledDate ? { scheduledFor: scheduledDate } : {}),
        walletAmount: walletAmountToUse,
        items: cart.map((item) => ({
          product: item.id || item._id,
          name: item.name,
          variantSku: String(item.variantSku || "").trim(),
          quantity: item.quantity,
          price: item.price,
          image: item.image,
        })),
      };

      const response = await customerApi.createOrder(orderData);

      if (response.data.success) {
        const result = response.data.result;
        const mainOrder =
          result.order ||
          (Array.isArray(result.orders) ? result.orders[0] : null);
        const mainOrderId = mainOrder?.orderId || result.orderId;
        const paymentRef =
          result.paymentRef || result.checkoutGroupId || mainOrderId;

        if (!mainOrderId) {
          setIsPlacingOrder(false);
          showToast(
            "Order placed but ID not received. Checking order history...",
            "warning"
          );
          navigate("/orders");
          return;
        }

        const placedOrders = Array.isArray(result.orders) && result.orders.length
          ? result.orders
          : [mainOrder].filter(Boolean);
        const isAdvancePayment =
          selectedPayment !== "online" &&
          placedOrders.some((order) => order?.codAdvance?.status === "PENDING");

        if (selectedPayment === "online" || isAdvancePayment) {
          try {
            const isScriptLoaded = await loadRazorpayScript();
            if (!isScriptLoaded) {
              throw new Error("Razorpay SDK failed to load. Please try again.");
            }

            const paymentRes = await customerApi.createPaymentOrder({
              orderRef: paymentRef,
              orderId: mainOrderId,
            });

            if (paymentRes.data.success) {
              const payment = paymentRes.data.result?.payment;
              const gatewayDetails = paymentRes.data.result?.gatewayResponse || payment?.rawGatewayResponse;
              if (!gatewayDetails || !gatewayDetails.id) {
                throw new Error("Failed to receive payment details from Razorpay");
              }

              const options = {
                key: gatewayDetails.keyId || import.meta.env.VITE_RAZORPAY_KEY_ID,
                amount: gatewayDetails.amount,
                currency: gatewayDetails.currency || "INR",
                name: "Veenolex",
                description: isAdvancePayment
                  ? `COD advance: ${mainOrderId}`
                  : `Order Payment: ${mainOrderId}`,
                order_id: gatewayDetails.id,
                handler: async function (response) {
                  try {
                    setIsPlacingOrder(true);
                    const verifyRes = await customerApi.verifyRazorpayPayment({
                      razorpay_order_id: response.razorpay_order_id,
                      razorpay_payment_id: response.razorpay_payment_id,
                      razorpay_signature: response.razorpay_signature,
                    });
                    if (verifyRes.data.success) {
                      clearCart();
                      showToast(
                        isAdvancePayment
                          ? "Advance paid — pay the rest in cash on delivery."
                          : "Payment verified successfully!",
                        "success"
                      );
                      setOrderId(mainOrderId);
                      setShowSuccess(true);

                      if (postOrderNavigateRef.current) {
                        clearTimeout(postOrderNavigateRef.current);
                      }
                      postOrderNavigateRef.current = setTimeout(() => {
                        postOrderNavigateRef.current = null;
                        setShowSuccess(false);
                        navigate(`/orders/${mainOrderId}`, { replace: true });
                      }, 5000);
                    } else {
                      showToast("Payment verification failed. Check Order Details.", "error");
                      navigate(`/orders/${mainOrderId}`);
                    }
                  } catch (err) {
                    showToast("Payment verification failed. Checking details...", "warning");
                    navigate(`/orders/${mainOrderId}`);
                  } finally {
                    setIsPlacingOrder(false);
                  }
                },
                modal: {
                  ondismiss: function () {
                    customerApi
                      .reportPaymentAttemptEvent({
                        razorpayOrderId: gatewayDetails.id,
                        event: "DISMISSED",
                      })
                      .catch(() => {});
                    setIsPlacingOrder(false);
                    showToast(
                      isAdvancePayment
                        ? "Advance not paid. Pay it from order details soon, or the order is cancelled."
                        : "Payment cancelled. You can retry from order details.",
                      "warning"
                    );
                    navigate(`/orders/${mainOrderId}`);
                  }
                },
                prefill: {
                  name: user?.name || "",
                  email: user?.email || "",
                  contact: user?.phone || "",
                },
                theme: {
                  color: "#27AE60",
                },
                config: {
                  display: {
                    blocks: {
                      upi: {
                        name: "Pay via UPI / QR",
                        instruments: [
                          {
                            method: "upi",
                          },
                        ],
                      },
                      other: {
                        name: "Cards, NetBanking & Wallets",
                        instruments: [
                          {
                            method: "card",
                          },
                          {
                            method: "netbanking",
                          },
                          {
                            method: "wallet",
                          },
                        ],
                      },
                    },
                    sequence: ["block.upi", "block.other"],
                    preferences: {
                      show_default_blocks: true,
                    },
                  },
                },
              };

              const rzp = new window.Razorpay(options);
              // Razorpay keeps the window open after a declined payment so
              // the customer can try again; record it for the admin.
              rzp.on("payment.failed", (response) => {
                customerApi
                  .reportPaymentAttemptEvent({
                    razorpayOrderId: gatewayDetails.id,
                    event: "FAILED",
                    reason: String(response?.error?.description || "").slice(0, 300),
                  })
                  .catch(() => {});
              });
              rzp.open();
              return;
            } else {
              throw new Error(
                paymentRes.data.message || "Failed to initiate payment gateway"
              );
            }
          } catch (payError) {
            setIsPlacingOrder(false);
            showToast(
              payError.message ||
              "Order created but payment gateway failed. Please pay from order details.",
              "error"
            );
            navigate(`/orders/${mainOrderId}`);
            return;
          }
        }

        // COD flow
        clearCart();
        showToast("Order placed — waiting for seller to accept.", "success");
        setOrderId(mainOrderId);
        setShowSuccess(true);

        if (postOrderNavigateRef.current) {
          clearTimeout(postOrderNavigateRef.current);
        }
        postOrderNavigateRef.current = setTimeout(() => {
          postOrderNavigateRef.current = null;
          setIsPlacingOrder(false);
          navigate(`/orders/${mainOrderId}`);
        }, 3000);
      } else {
        setIsPlacingOrder(false);
        showToast(response.data.message || "Could not place order.", "error");
      }
    } catch (error) {
      setIsPlacingOrder(false);
      const message = error.response?.data?.message || "";
      // The chosen payment method was switched off since checkout opened:
      // reload the options so the page falls back to the one still available.
      if (/(cash on delivery|online payment) is currently unavailable/i.test(message)) {
        refetchSettings?.({ forceRefresh: true });
      }
      showToast(message || "Failed to place order. Please try again.", "error");
    }
  };

  // After order placement: WebSocket listener + single fallback fetch
  useEffect(() => {
    if (!orderId || !showSuccess) return undefined;

    const getToken = createSocketTokenReader(STORAGE_KEYS.AUTH_CUSTOMER);
    getOrderSocket(getToken);
    joinOrderRoom(orderId, getToken);

    const applyCancelled = (order) => {
      if (order.workflowStatus === "CANCELLED" || order.status === "cancelled") {
        if (postOrderNavigateRef.current) {
          clearTimeout(postOrderNavigateRef.current);
          postOrderNavigateRef.current = null;
        }
        setShowSuccess(false);
        showToast("Order cancelled — seller did not accept in time.", "error");
        navigate(`/orders/${orderId}`, { replace: true });
        return true;
      }
      return false;
    };

    // Single immediate check (covers WebSocket-unavailable case)
    customerApi
      .getOrderDetails(orderId)
      .then((r) => {
        if (r.data?.result) applyCancelled(r.data.result);
      })
      .catch(() => { });

    const off = onOrderStatusUpdate(getToken, (order) => applyCancelled(order));

    return () => {
      off();
      leaveOrderRoom(orderId, getToken);
    };
  }, [orderId, showSuccess]);

  // ─── Loading / merging cart state ──────────────────────────────────────────
  if (isCartLoading && cart.length === 0 && !showSuccess) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center p-6 font-['Inter']">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary border-t-transparent mb-4" />
        <p className="text-sm font-semibold text-slate-500">Loading your cart...</p>
      </div>
    );
  }

  // ─── Empty cart state ────────────────────────────────────────────────────────
  if (cart.length === 0 && !showSuccess) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center p-6 relative overflow-hidden font-['Inter']">
        <div className="absolute top-0 left-0 w-full h-full bg-[radial-gradient(circle_at_top_right,_var(--tw-gradient-stops))] from-brand-50/50 via-transparent to-transparent pointer-events-none" />
        <div className="absolute -top-20 -right-20 w-80 h-80 bg-brand-100/30 rounded-full blur-3xl pointer-events-none animate-pulse" />
        <div className="absolute top-40 -left-20 w-60 h-60 bg-yellow-100/40 rounded-full blur-3xl pointer-events-none animate-pulse" />
        <div className="relative z-10 flex flex-col items-center text-center max-w-sm mx-auto">
          <div ref={emptyCartAnimRef} className="relative w-56 h-56 md:w-64 md:h-64 mb-8 flex items-center justify-center">
            <motion.div
              animate={emptyCartVisible ? { y: [-8, 8, -8] } : { y: 0 }}
              transition={emptyCartVisible ? { duration: 4, repeat: Infinity, ease: "easeInOut" } : { duration: 0 }}
              className="relative z-10 rounded-[2rem] bg-white/90 p-6 shadow-[0_20px_50px_rgba(0,0,0,0.1)] border border-brand-100">
              {emptyBoxData ? (
                <Lottie animationData={emptyBoxData} loop className="h-36 w-36 md:h-44 md:w-44" />
              ) : (
                <div className="w-56 h-56" />
              )}
            </motion.div>
            <motion.div
              animate={emptyCartVisible ? { rotate: 360 } : { rotate: 0 }}
              transition={emptyCartVisible ? { duration: 20, repeat: Infinity, ease: "linear" } : { duration: 0 }}
              className="absolute inset-0 border-2 border-dashed border-slate-200 rounded-full"
            />
          </div>
          <h2 className="text-3xl font-black text-slate-800 mb-3 tracking-tight">Your Cart is Empty</h2>
          <p className="text-slate-500 mb-8 leading-relaxed font-medium">
            It feels lighter than air! <br />
            Explore our aisles and fill it with goodies.
          </p>
          <Link
            to="/"
            className="group relative inline-flex items-center justify-center px-8 py-4 bg-gradient-to-r from-primary to-[var(--brand-400)] text-white font-bold rounded-2xl overflow-hidden shadow-xl shadow-brand-600/20 transition-all hover:scale-[1.02] active:scale-95 w-full sm:w-auto">
            <div className="absolute inset-0 bg-white/20 translate-y-full group-hover:translate-y-0 transition-transform duration-300" />
            <span className="relative flex items-center gap-2 text-lg">
              Start Shopping <ChevronRight size={20} />
            </span>
          </Link>
          <div className="mt-8 flex gap-6 text-slate-400">
            <div className="flex flex-col items-center gap-2">
              <div className="p-3 bg-slate-50 rounded-2xl"><Clock size={20} /></div>
              <span className="text-[10px] font-bold uppercase tracking-wider">Fast Delivery</span>
            </div>
            <div className="flex flex-col items-center gap-2">
              <div className="p-3 bg-slate-50 rounded-2xl"><Tag size={20} /></div>
              <span className="text-[10px] font-bold uppercase tracking-wider">Daily Deals</span>
            </div>
            <div className="flex flex-col items-center gap-2">
              <div className="p-3 bg-slate-50 rounded-2xl"><Sparkles size={20} /></div>
              <span className="text-[10px] font-bold uppercase tracking-wider">Fresh Items</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ─── Main checkout return ────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-[#f5f1e8] pb-32 font-['Inter']">
      {/* Order Success Overlay */}
      <CheckoutOrderSuccess orderId={orderId} show={showSuccess} />

      {/* Premium Header */}
      <div className="bg-gradient-to-br from-[var(--brand-700)] via-[var(--brand-600)] to-[var(--brand-400)] pt-6 pb-12 md:pb-24 relative z-10 shadow-lg md:rounded-b-[4rem] rounded-b-[2rem] overflow-hidden">
        <div className="absolute top-0 right-0 w-[500px] h-[500px] bg-white/5 rounded-full blur-[100px] -mr-32 -mt-64 pointer-events-none" />
        <div className="absolute bottom-0 left-1/4 w-64 h-64 bg-brand-400/10 rounded-full blur-[80px] pointer-events-none" />
        <div className="max-w-7xl mx-auto px-4 md:px-8 relative z-10">
          <div className="flex items-center justify-between">
            <button
              onClick={() => (step === 2 ? goToDelivery() : navigate(-1))}
              aria-label={step === 2 ? "Back to delivery details" : "Go back"}
              className="w-12 h-12 flex items-center justify-center bg-white/10 hover:bg-white/20 backdrop-blur-md rounded-2xl transition-all active:scale-95">
              <ChevronLeft size={28} className="text-white" />
            </button>
            <div className="flex flex-col items-center">
              <h1 className="text-xl md:text-3xl font-[1000] text-white tracking-tight ">Checkout</h1>
              <div className="flex items-center gap-2 mt-2">
                {[
                  { n: 1, label: "Delivery" },
                  { n: 2, label: "Payment" },
                ].map(({ n, label }) => {
                  const isActive = step === n;
                  const isDone = step > n;
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={() => (n === 1 ? goToDelivery() : goToPayment())}
                      aria-current={isActive ? "step" : undefined}
                      className="flex items-center gap-1.5 group"
                    >
                      <span
                        className={`h-5 w-5 rounded-full flex items-center justify-center text-[10px] font-black transition-all ${
                          isActive
                            ? "bg-white text-brand-700 scale-110"
                            : isDone
                              ? "bg-white/70 text-brand-700"
                              : "bg-white/20 text-white/70"
                        }`}
                      >
                        {isDone ? "✓" : n}
                      </span>
                      <span
                        className={`text-[10px] md:text-xs font-black tracking-[0.15em] uppercase transition-colors ${
                          isActive ? "text-white" : "text-brand-100/70"
                        }`}
                      >
                        {label}
                      </span>
                      {n === 1 && <span className="w-4 h-px bg-white/30 ml-1" />}
                    </button>
                  );
                })}
              </div>
            </div>
            <button
              onClick={handleShare}
              className="h-12 px-4 flex items-center gap-2 bg-white/10 hover:bg-white/20 backdrop-blur-md rounded-2xl transition-all active:scale-95">
              <Share2 size={20} className="text-white" />
              <span className="text-xs font-black text-white uppercase tracking-widest hidden sm:block">Share</span>
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-3xl mx-auto px-4 md:px-8 -mt-12 md:-mt-16 lg:-mt-20 relative z-20">
        <div>

          {/* ── STEP 1 — delivery, cart, recommendations ────────────── */}
          {/* Hidden rather than unmounted: keeps scroll, DOM and fetched
              data intact when the customer steps back from payment. */}
          <div className={`space-y-6 pb-8 ${step === 1 ? "" : "hidden"}`}>
            {/* Delivery Time Banner */}
            <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-100 mt-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="h-12 w-12 rounded-full bg-brand-50 flex items-center justify-center flex-shrink-0">
                    <Clock size={24} className="text-primary" />
                  </div>
                  <div>
                    <h3 className="font-black text-slate-800 text-lg">
                      {deliveryType === "now" ? "Delivery in 12-15 mins" : "Scheduled Delivery"}
                    </h3>
                    <p className="text-sm text-slate-500">
                      {deliveryType === "now" 
                        ? `Shipment of ${cartCount} items`
                        : (scheduledDate ? scheduledDate.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }) : "Select a time slot")
                      }
                    </p>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-2">
                  <div className="flex bg-gray-100 rounded-lg p-1">
                    <button
                      onClick={() => setDeliveryType("now")}
                      className={`px-3 py-1.5 text-xs font-bold rounded-md transition-all ${
                        deliveryType === "now" ? "bg-white text-brand-600 shadow-sm" : "text-gray-500"
                      }`}
                    >
                      Now
                    </button>
                    <button
                      onClick={() => { setDeliveryType("later"); setIsReschedulePickerOpen(true); }}
                      className={`px-3 py-1.5 text-xs font-bold rounded-md transition-all ${
                        deliveryType === "later" ? "bg-white text-brand-600 shadow-sm" : "text-gray-500"
                      }`}
                    >
                      Later
                    </button>
                  </div>
                  {deliveryType === "later" && (
                    <button 
                      onClick={() => setIsReschedulePickerOpen(true)}
                      className="text-xs text-brand-600 underline font-medium"
                    >
                      {scheduledDate ? "Change Time" : "Pick Time"}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Address Section */}
            <CheckoutAddressSection
              currentAddress={currentAddress}
              savedRecipient={savedRecipient}
              savedAddresses={locationSavedAddresses}
              onSelectAddress={handleOpenAddressModal}
              onEditAddress={handleOpenEditAddress}
              onUseCurrentLocation={handleUseCurrentLiveLocation}
              isFetchingLocation={isFetchingLocation}
              showRecipientForm={showRecipientForm}
              onToggleRecipientForm={handleToggleRecipientForm}
              recipientData={recipientData}
              onRecipientDataChange={setRecipientData}
              onSaveRecipient={handleSaveRecipient}
              onRemoveRecipient={handleRemoveRecipient}
              displayName={displayName}
              displayPhone={displayPhone}
              displayAddress={displayAddress}
              hasDeliveryAddress={hasDeliveryAddress}
              locationError={locationError}
            />

            {/* Cart Summary */}
            <CheckoutCartSummary
              cart={cart}
              onUpdateQuantity={updateQuantity}
              onRemoveFromCart={removeFromCart}
              onMoveToWishlist={handleMoveToWishlist}
              showAll={showAllCartItems}
              onToggleShowAll={handleToggleShowAllCartItems}
            />

            {/* Wishlist Section */}
            <CheckoutWishlistSection
              wishlist={wishlist}
              sectionRef={wishlistSectionRef}
            />

            {/* Recommended Products */}
            <CheckoutRecommendedProducts
              products={recommendedProducts}
              cart={cart}
              onAddToCart={handleAddToCart}
              onGetCartItem={getCartItem}
            />

            <div className="hidden lg:block pt-2">
              <button
                type="button"
                onClick={goToPayment}
                disabled={cart.length === 0 || hasOutOfStockItems}
                className="w-full flex items-center justify-between gap-3 bg-primary disabled:bg-slate-300 text-white rounded-2xl px-6 py-4 font-black transition-all active:scale-[0.99] shadow-lg shadow-primary/20"
              >
                <span className="flex flex-col items-start leading-tight">
                  <span className="text-[10px] uppercase tracking-[0.2em] opacity-80">
                    {cartCount} {cartCount === 1 ? "item" : "items"}
                  </span>
                  <span className="text-lg">₹{Number(cartTotal || 0).toLocaleString("en-IN")}</span>
                </span>
                <span className="flex items-center gap-2 text-sm uppercase tracking-widest">
                  Continue to Payment
                  <ChevronLeft size={18} className="rotate-180" />
                </span>
              </button>
            </div>
          </div>

          {/* ── STEP 2 — coupon, tip, payment, order summary ────────── */}
          <div className={`space-y-6 pb-32 lg:pb-8 ${step === 2 ? "" : "hidden"}`}>
            {/* Coupon Section */}
            <CheckoutCouponSection
              coupons={coupons}
              selectedCoupon={selectedCoupon}
              manualCode={manualCode}
              onApplyCoupon={handleApplyCoupon}
              onRemoveCoupon={handleRemoveCoupon}
              onManualCodeChange={setManualCode}
              isOpen={isCouponModalOpen}
              onOpenChange={setIsCouponModalOpen}
              onApplyManualCode={handleApplyManualCode}
            />

            {/* Tip for the delivery partner */}
            <CheckoutTipSection
              selectedTip={selectedTip}
              onSelectTip={setSelectedTip}
              tipAmounts={TIP_AMOUNTS}
            />

            {/* Payment Selector */}
            <CheckoutPaymentSelector
              paymentMethods={paymentMethods}
              selectedPayment={selectedPayment}
              onSelectPayment={setSelectedPayment}
              useWallet={useWallet}
              onToggleWallet={handleToggleWallet}
              walletBalance={user?.walletBalance || 0}
              walletAmountToUse={walletAmountToUse}
            />

            {/* Order Summary — last, so the customer confirms the final bill */}
            <CheckoutPricingBreakdown
              pricingPreview={pricingPreview}
              isPreviewLoading={isPreviewLoading}
              selectedTip={selectedTip}
              walletAmountToUse={walletAmountToUse}
              finalAmountToPay={finalAmountToPay}
              codAdvanceNow={codAdvanceNow}
              cartTotal={cartTotal}
              selectedCoupon={selectedCoupon}
              discountAmount={discountAmount}
              deliveryText={formatDeliveryText(deliveryEstimate)}
            />

            <div className="hidden lg:block mt-6">
              <SlideToPay 
                onSuccess={handlePrePlaceOrderCheck}
                amount={slideAmount}
                isLoading={isPlacingOrder}
                disabled={isPlacingOrder || hasOutOfStockItems || isAwaitingPricing}
                text={isAwaitingPricing ? "CALCULATING TOTAL…" : slideText}
              />
              <p className="text-center text-[10px] text-slate-400 font-bold mt-4 uppercase tracking-[0.1em]">
                🔒 SSL encrypted secure checkout
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Sticky Footer — step 1 continues, step 2 pays (mobile only; the
          desktop pay control sits inside step 2). */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 px-4 py-4 shadow-[0_-10px_40px_rgba(0,0,0,0.1)] z-50 rounded-t-3xl">
        <div className="max-w-4xl mx-auto">
          {step === 1 ? (
            <button
              type="button"
              onClick={goToPayment}
              disabled={cart.length === 0 || hasOutOfStockItems}
              className="w-full flex items-center justify-between gap-3 bg-primary disabled:bg-slate-300 text-white rounded-2xl px-5 py-4 font-black transition-all active:scale-[0.99] shadow-lg shadow-primary/20"
            >
              <span className="flex flex-col items-start leading-tight">
                <span className="text-[10px] uppercase tracking-[0.2em] opacity-80">
                  {cartCount} {cartCount === 1 ? "item" : "items"}
                </span>
                <span className="text-lg">₹{Number(cartTotal || 0).toLocaleString("en-IN")}</span>
              </span>
              <span className="flex items-center gap-2 text-sm uppercase tracking-widest">
                Continue
                <ChevronLeft size={18} className="rotate-180" />
              </span>
            </button>
          ) : (
            <SlideToPay 
              onSuccess={handlePrePlaceOrderCheck}
              amount={slideAmount}
              isLoading={isPlacingOrder}
              disabled={isPlacingOrder || hasOutOfStockItems || isAwaitingPricing}
              text={isAwaitingPricing ? "CALCULATING TOTAL…" : slideText}
            />
          )}
        </div>
      </div>

      {/* Address Selection Modal */}
      <Dialog open={isAddressModalOpen} onOpenChange={setIsAddressModalOpen}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>Select Delivery Address</DialogTitle>
            <DialogDescription>Choose where you want your order delivered.</DialogDescription>
          </DialogHeader>
          <div className="max-h-[50vh] overflow-y-auto pr-1 -mr-1 space-y-3 py-4" style={{ WebkitOverflowScrolling: 'touch', overscrollBehaviorY: 'contain' }}>
            {locationSavedAddresses.map((addr) => (
              <div
                key={addr.id}
                className={`relative w-full p-4 rounded-2xl border-2 text-left transition-all ${
                  currentAddress.id === addr.id
                    ? "border-primary bg-brand-50 shadow-sm"
                    : "border-slate-100 bg-white hover:border-slate-200"
                }`}
              >
                <button
                  onClick={() => handleSelectSavedAddress(addr)}
                  disabled={isResolvingAddressCoords}
                  className="w-full text-left"
                >
                  <div className="flex items-center gap-3 mb-2">
                    <div className={`p-2 rounded-full ${currentAddress.id === addr.id ? "bg-primary text-primary-foreground" : "bg-slate-100 text-slate-500"}`}>
                      <MapPin size={16} />
                    </div>
                    <span className="font-black text-slate-800 tracking-widest text-[10px]">{addr.label}</span>
                  </div>
                  <p className="text-sm font-bold text-slate-800">{user?.name || currentAddress.name}</p>
                  <p className="text-xs text-slate-500 leading-relaxed mb-1">{addr.address}</p>
                  {addr.phone && (
                    <p className="text-[11px] text-slate-400 font-medium">Phone: {addr.phone}</p>
                  )}
                </button>
                <button
                  onClick={(e) => handleDeleteSavedAddress(addr, e)}
                  disabled={isDeletingAddress === addr.id}
                  className="absolute top-3 right-3 p-2 rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-50 transition-all disabled:opacity-50"
                  title="Delete address"
                >
                  {isDeletingAddress === addr.id ? (
                    <span className="block h-4 w-4 border-2 border-red-400 border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <Trash2 size={16} />
                  )}
                </button>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              className="w-full border-brand-600 text-brand-600 hover:bg-brand-50 font-bold rounded-xl"
              onClick={() => {
                setIsAddressModalOpen(false);
                setIsAddAddressModalOpen(true);
              }}>
              <Plus size={16} className="mr-2" /> Add New Address
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Out of Zone Delivery Confirmation Modal */}
      <Dialog open={showOutOfZoneConfirm} onOpenChange={setShowOutOfZoneConfirm}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-orange-600">
              <span className="text-xl">🕒</span> Delivery time
            </DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <p className="text-sm text-slate-600 font-medium leading-relaxed">
              {formatDeliveryText(deliveryEstimate)
                ? `${formatDeliveryText(deliveryEstimate)} for this address.`
                : "Delivery to this address takes a little longer."}
            </p>
            <div className="mt-4 p-3 bg-orange-50 rounded-lg border border-orange-100 flex justify-between items-center">
              <span className="font-bold text-slate-700 text-sm">Delivery charge:</span>
              {Number(outOfZoneShippingCost) > 0 ? (
                <span className="font-black text-orange-600">₹{outOfZoneShippingCost}</span>
              ) : (
                <span className="font-black text-emerald-600">FREE</span>
              )}
            </div>
            {Number(outOfZoneShippingCost) <= 0 &&
              pricingPreview?.freeDeliveryReason === "threshold" &&
              Number(pricingPreview?.freeDeliveryThreshold) > 0 && (
                <p className="mt-2 text-xs font-semibold text-emerald-600">
                  Free shipping on orders of ₹{pricingPreview.freeDeliveryThreshold} and above.
                </p>
              )}
          </div>
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setShowOutOfZoneConfirm(false)}
              className="w-full text-slate-600 border-slate-200">
              Cancel
            </Button>
            <Button
              onClick={confirmOutOfZoneOrder}
              className="w-full bg-primary hover:bg-[#0b721b] text-white font-bold">
              Confirm & Place Order
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Current Address Modal with Google Places Autocomplete */}
      <AddressFormModal
        isOpen={isEditAddressOpen}
        onClose={() => setIsEditAddressOpen(false)}
        initialData={{
          type: currentAddress.type,
          name: currentAddress.name,
          phone: currentAddress.phone,
          address: currentAddress.address,
          landmark: currentAddress.landmark,
          city: currentAddress.city,
          location: currentAddress.location,
          placeId: currentAddress.placeId,
        }}
        title="Edit Delivery Address"
        description="Update the details of your current delivery address with Google Maps."
        onSave={handleSaveEditedAddress}
        defaultName={user?.name || ""}
        defaultPhone={user?.phone || ""}
      />

      {/* Add New Address directly from Checkout with Google Places Autocomplete */}
      <AddressFormModal
        isOpen={isAddAddressModalOpen}
        onClose={() => setIsAddAddressModalOpen(false)}
        title="Add New Delivery Address"
        description="Type your address or city to auto-fill state and pincode for this order."
        onSave={handleAddNewAddressFromCheckout}
        defaultName={user?.name || ""}
        defaultPhone={user?.phone || ""}
      />

      <style
        dangerouslySetInnerHTML={{
          __html: `
            .no-scrollbar::-webkit-scrollbar { display: none; }
            .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
          `,
        }}
      />
      <ReschedulePicker
        isOpen={isReschedulePickerOpen}
        onClose={() => {
          if (!scheduledDate) setDeliveryType("now");
          setIsReschedulePickerOpen(false);
        }}
        onSchedule={(date) => {
          setScheduledDate(date);
          setDeliveryType("later");
          setIsReschedulePickerOpen(false);
        }}
        title="Schedule Delivery"
      />
    </div>
  );
};

export default CheckoutPage;
