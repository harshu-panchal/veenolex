import React, { useState, useMemo, useEffect } from "react";
import Button from "@shared/components/ui/Button";
import Badge from "@shared/components/ui/Badge";
import {
  HiOutlineArrowLeft,
  HiOutlineCube,
  HiOutlineTag,
  HiOutlineCurrencyDollar,
  HiOutlineSwatch,
  HiOutlineFolderOpen,
  HiOutlinePhoto,
  HiOutlineScale,
  HiOutlineArrowPath,
  HiOutlineTrash,
  HiOutlinePlus,
  HiOutlineSquaresPlus,
  HiOutlineCheckCircle,
  HiOutlineArrowDownTray,
} from "react-icons/hi2";
import { useNavigate } from "react-router-dom";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { sellerApi } from "../services/sellerApi";
import axiosInstance from "@core/api/axios";
import QRScannerModal from "../../../components/QRScannerModal";
import { useAuth } from "@core/context/AuthContext";


const AddProduct = () => {
  const navigate = useNavigate();
  const { role } = useAuth();
  const [modalTab, setModalTab] = useState("general");
  const [isSaving, setIsSaving] = useState(false);

  const makeSku = (name, index = 1) => {
    const prefix =
      String(name || "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "")
        .slice(0, 5) || "item";
    return `${prefix}-${String(index).padStart(3, "0")}`;
  };

  const isAutoSku = (sku, name, index = 1) =>
    String(sku || "").toLowerCase() === makeSku(name, index);

  const [formData, setFormData] = useState({
    name: "",
    slug: "",
    sku: "",
    description: "",
    price: "",
    salePrice: "",
    stock: "",
    lowStockAlert: 5,
    category: "",
    subcategory: "",
    header: "",
    status: "active",
    tags: "",
    weight: "",
    brand: "",
    offerText: "",
    marketedBy: "",
    manufacturedBy: "",
    bestBefore: "",
    licenseNo: "",
    ingredients: "",
    mainImage: null,
    galleryImages: [],
    resultImages: [],
    resultFiles: [],
    tabbedSections: [],
    variants: [
      {
        id: Date.now(),
        name: "",
        sellerPrice: "",
        price: "",
        salePrice: "",
        stock: "",
        sku: "",
        barcode: "",
      },
    ],
  });

  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [activeScanIndex, setActiveScanIndex] = useState(null);

  const handleBarcodeScan = async (code) => {
    if (activeScanIndex === null) return;
    try {
      const res = await axiosInstance.get(`/products/barcode/check?code=${code}`);
      if (res.data?.success && res.data.result?.exists) {
        toast.error(`Barcode already exists! Product: ${res.data.result.productName}`);
      } else {
        const newVariants = [...formData.variants];
        newVariants[activeScanIndex].barcode = code;
        setFormData({ ...formData, variants: newVariants });
        toast.success("Barcode scanned successfully");
      }
    } catch {
      toast.error("Failed to verify barcode");
    } finally {
      setIsScannerOpen(false);
      setActiveScanIndex(null);
    }
  };

  const handleGenerateBarcode = async (index) => {
    try {
      const res = await axiosInstance.get("/products/barcode/generate");
      if (res.data?.success && res.data.result?.barcode) {
        const generatedCode = res.data.result.barcode;
        const newVariants = [...formData.variants];
        newVariants[index].barcode = generatedCode;
        setFormData({ ...formData, variants: newVariants });
        toast.success(`Unique Barcode Generated: ${generatedCode}`);
      } else {
        toast.error("Failed to generate unique barcode");
      }
    } catch {
      toast.error("Failed to generate unique barcode");
    }
  };

  const handleDownloadBarcode = async (index) => {
    const barcodeValue = formData.variants[index]?.barcode;
    if (!barcodeValue) {
      toast.error("No barcode to download. Generate one first.");
      return;
    }
    try {
      if (!window.JsBarcode) {
        await new Promise((resolve, reject) => {
          const script = document.createElement("script");
          script.src = "https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js";
          script.onload = resolve;
          script.onerror = reject;
          document.head.appendChild(script);
        });
      }
      const canvas = document.createElement("canvas");
      window.JsBarcode(canvas, String(barcodeValue), {
        format: "CODE128",
        width: 2,
        height: 80,
        displayValue: true,
        fontSize: 16,
        margin: 10,
      });
      const link = document.createElement("a");
      link.download = `barcode-${barcodeValue}.png`;
      link.href = canvas.toDataURL("image/png");
      link.click();
      toast.success("Barcode downloaded!");
    } catch (err) {
      console.error("Barcode download error:", err);
      toast.error("Failed to generate barcode image for download");
    }
  };

  const [dbCategories, setDbCategories] = useState([]);
  const [isLoadingCats, setIsLoadingCats] = useState(true);

  useEffect(() => {
    setFormData((prev) => {
      if (!prev.name) return prev;

      const nextSku =
        !prev.sku || isAutoSku(prev.sku, prev.name, 1)
          ? makeSku(prev.name, 1)
          : prev.sku;

      const nextVariants = prev.variants.map((variant, idx) => {
        const variantIndex = idx + 1;
        const shouldAuto =
          !variant.sku || isAutoSku(variant.sku, prev.name, variantIndex);
        return shouldAuto
          ? { ...variant, sku: makeSku(prev.name, variantIndex) }
          : variant;
      });

      const changed =
        nextSku !== prev.sku ||
        nextVariants.some((variant, idx) => variant !== prev.variants[idx]);

      return changed ? { ...prev, sku: nextSku, variants: nextVariants } : prev;
    });
  }, [formData.name]);

  React.useEffect(() => {
    const fetchCats = async () => {
      try {
        const res = await sellerApi.getCategoryTree();
        if (res.data.success) {
          setDbCategories(res.data.results || res.data.result || []);
        }
      } catch (error) {
        toast.error("Failed to load categories");
      } finally {
        setIsLoadingCats(false);
      }
    };
    fetchCats();
  }, []);

  const categories = dbCategories;

  const handleSave = async () => {
    // Validate required fields
    if (!formData.name) {
      toast.error("Please fill in the Product Title");
      return;
    }

    // Validate all three category levels are selected
    if (!formData.header || !formData.category || !formData.subcategory) {
      toast.error("Please select all three category levels: Main Group, Specific Category, and Sub-Category");
      return;
    }

    const firstVariant = formData.variants[0] || {};
    if (!firstVariant.price || !firstVariant.stock) {
      toast.error("Main variant must have price and stock");
      return;
    }

    setIsSaving(true);
    try {
      const data = new FormData();

      // Basic fields
      data.append("name", formData.name);
      data.append("slug", formData.slug);
      data.append("sku", formData.sku);
      data.append("description", formData.description);
      data.append("brand", formData.brand);
      data.append("weight", formData.weight);
      data.append("offerText", formData.offerText);
      data.append("marketedBy", formData.marketedBy);
      data.append("manufacturedBy", formData.manufacturedBy);
      data.append("bestBefore", formData.bestBefore);
      data.append("licenseNo", formData.licenseNo);
      data.append("ingredients", formData.ingredients);
      data.append("status", formData.status);

      // Map top-level price/stock from first variant for indexing/listing
      data.append("price", firstVariant.price);
      data.append("salePrice", firstVariant.salePrice || 0);
      data.append("stock", firstVariant.stock);

      // Category IDs
      data.append("headerId", formData.header);
      data.append("categoryId", formData.category);
      data.append("subcategoryId", formData.subcategory);

      // Tags
      data.append("tags", formData.tags);

      // Images
      if (formData.mainImageFile) {
        data.append("mainImage", formData.mainImageFile);
      }

      if (formData.galleryFiles && formData.galleryFiles.length > 0) {
        formData.galleryFiles.forEach(file => {
          data.append("galleryImages", file);
        });
      }

      if (formData.resultFiles && formData.resultFiles.length > 0) {
        formData.resultFiles.forEach(file => {
          data.append("resultImages", file);
        });
      }

      if (formData.tabbedSections && formData.tabbedSections.length > 0) {
        data.append("tabbedSections", JSON.stringify(formData.tabbedSections));
      }

      // Variants
      data.append("variants", JSON.stringify(formData.variants));

      const response = await sellerApi.createProduct(data);
      const approvalStatus = response?.data?.result?.approvalStatus;
      if (approvalStatus === "pending") {
        toast.success("Product submitted for admin approval");
      } else {
        toast.success(response?.data?.message || "Product saved successfully!");
      }
      if (role === "admin") {
        navigate("/admin/products");
      } else {
        navigate("/seller/products");
      }
    } catch (error) {
      toast.error(error.response?.data?.message || "Failed to save product");
    } finally {
      setIsSaving(false);
    }
  };

  const handleImageUpload = (e, type) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      const reader = new FileReader();
      reader.onloadend = () => {
        if (type === "main") {
          setFormData({
            ...formData,
            mainImage: reader.result,
            mainImageFile: file
          });
        } else if (type === "gallery") {
          setFormData({
            ...formData,
            galleryImages: [...formData.galleryImages, reader.result],
            galleryFiles: [...(formData.galleryFiles || []), file]
          });
        } else if (type === "results") {
          setFormData({
            ...formData,
            resultImages: [...(formData.resultImages || []), reader.result],
            resultFiles: [...(formData.resultFiles || []), file]
          });
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const deleteResultImage = (index) => {
    setFormData({
      ...formData,
      resultImages: (formData.resultImages || []).filter((_, i) => i !== index),
      resultFiles: (formData.resultFiles || []).filter((_, i) => i !== index)
    });
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <Button
          variant="ghost"
          className="pl-0 hover:bg-transparent hover:text-primary-600"
          onClick={() => navigate(-1)}>
          <HiOutlineArrowLeft className="mr-2 h-5 w-5" />
          Back to Products
        </Button>
        <div className="flex gap-3">
          <Button variant="outline" onClick={() => navigate(-1)}>
            Cancel
          </Button>
          <Button
            onClick={handleSave}
            disabled={isSaving}
            className="min-w-[140px]">
            {isSaving ? (
              <>
                <HiOutlineArrowPath className="mr-2 h-5 w-5 animate-spin" />
                Publishing...
              </>
            ) : (
              "Save & Publish"
            )}
          </Button>
        </div>
      </div>

      <div className="bg-white rounded-lg shadow-xl overflow-hidden flex flex-col md:flex-row min-h-[600px] border border-slate-100">
        {/* Sidebar Tabs */}
        <div className="md:w-64 shrink-0 bg-slate-50/50 border-r border-slate-100 p-4 space-y-1 overflow-y-auto">
          {[
            { id: "general", label: "General Info", icon: HiOutlineTag },
            { id: "variants", label: "Item Variants", icon: HiOutlineSwatch },
            { id: "category", label: "Groups", icon: HiOutlineFolderOpen },
            { id: "media", label: "Photos", icon: HiOutlinePhoto },
            { id: "results", label: "Results", icon: HiOutlineCheckCircle },
            { id: "customTabs", label: "Tab Sections", icon: HiOutlineSquaresPlus },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setModalTab(tab.id)}
              className={cn(
                "w-full flex items-center space-x-3 px-4 py-3 rounded-md text-xs font-bold transition-all text-left",
                modalTab === tab.id
                  ? "bg-white text-primary shadow-sm ring-1 ring-slate-100"
                  : "text-slate-600 hover:bg-slate-100",
              )}>
              <tab.icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          ))}

          <div className="pt-8 px-4">
            <div className="p-4 bg-brand-50 rounded-md border border-brand-100">
              <p className="text-[9px] font-bold text-brand-600 uppercase tracking-widest mb-1">
                Status
              </p>
              <select
                value={formData.status}
                onChange={(e) =>
                  setFormData({ ...formData, status: e.target.value })
                }
                className="w-full bg-transparent border-none text-xs font-bold text-brand-700 outline-none p-0 cursor-pointer focus:ring-0">
                <option value="active">PUBLISHED</option>
                <option value="inactive">DRAFT</option>
                <option value="coming_soon">COMING SOON</option>
              </select>
            </div>
          </div>
        </div>

        {/* Content Area */}
        <div className="flex-1 min-w-0 p-6 md:p-8 overflow-y-auto">
          {modalTab === "general" && (
            <div className="space-y-6 animate-in fade-in slide-in-from-right-2 duration-300">
              <div className="space-y-1.5 flex flex-col">
                <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                  Product Title
                </label>
                <input
                  value={formData.name}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setFormData((prev) => ({
                      ...prev,
                      name: nextName,
                      sku:
                        !prev.sku || isAutoSku(prev.sku, prev.name, 1)
                          ? makeSku(nextName, 1)
                          : prev.sku,
                      variants: prev.variants.map((variant, idx) => {
                        const variantIndex = idx + 1;
                        const shouldAuto =
                          !variant.sku ||
                          isAutoSku(variant.sku, prev.name, variantIndex);
                        return shouldAuto
                          ? { ...variant, sku: makeSku(nextName, variantIndex) }
                          : variant;
                      }),
                    }));
                  }}
                  className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-md text-sm font-semibold outline-none ring-primary/5 focus:ring-2 transition-all"
                  placeholder="e.g. Premium Basmati Rice"
                />
              </div>
              <div className="space-y-1.5 flex flex-col">
                <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                  About this item
                </label>
                <textarea
                  value={formData.description}
                  onChange={(e) =>
                    setFormData({ ...formData, description: e.target.value })
                  }
                  onWheel={(e) => e.stopPropagation()}
                  onTouchMove={(e) => e.stopPropagation()}
                  className="w-full px-4 py-3 bg-slate-100 border-none rounded-2xl text-sm font-semibold min-h-[160px] max-h-[260px] outline-none transition-all focus:ring-2 focus:ring-primary/5 resize-none overflow-y-auto custom-scrollbar"
                  placeholder="Describe the item here..."
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-1.5 flex flex-col">
                  <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                    Brand Name
                  </label>
                  <input
                    value={formData.brand}
                    onChange={(e) =>
                      setFormData({ ...formData, brand: e.target.value })
                    }
                    className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-md text-sm font-semibold outline-none ring-primary/5 focus:ring-2 transition-all"
                    placeholder="e.g. Amul"
                  />
                </div>
                <div className="space-y-1.5 flex flex-col">
                  <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                    Product Code
                  </label>
                  <input
                    value={formData.sku}
                    onChange={(e) =>
                      setFormData({ ...formData, sku: e.target.value })
                    }
                    className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-md text-sm font-mono font-bold outline-none ring-primary/5 focus:ring-2 transition-all"
                    placeholder="AUTO-GENERATED"
                  />
                </div>
              </div>
              <div className="space-y-1.5 flex flex-col">
                <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                  Offer Text
                </label>
                <input
                  value={formData.offerText}
                  onChange={(e) =>
                    setFormData({ ...formData, offerText: e.target.value })
                  }
                  className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-md text-sm font-semibold outline-none ring-primary/5 focus:ring-2 transition-all"
                  placeholder="e.g. Buy 1 Get 1 Free, 10% Off"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-1.5 flex flex-col">
                  <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                    Marketed By
                  </label>
                  <input
                    value={formData.marketedBy}
                    onChange={(e) =>
                      setFormData({ ...formData, marketedBy: e.target.value })
                    }
                    className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-md text-sm font-semibold outline-none ring-primary/5 focus:ring-2 transition-all"
                    placeholder="e.g. Veenolex Consumer Private Limited..."
                  />
                </div>
                <div className="space-y-1.5 flex flex-col">
                  <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                    Manufactured By
                  </label>
                  <input
                    value={formData.manufacturedBy}
                    onChange={(e) =>
                      setFormData({ ...formData, manufacturedBy: e.target.value })
                    }
                    className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-md text-sm font-semibold outline-none ring-primary/5 focus:ring-2 transition-all"
                    placeholder="e.g. Indo Herbal Products..."
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-1.5 flex flex-col">
                  <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                    Best Before
                  </label>
                  <input
                    value={formData.bestBefore}
                    onChange={(e) =>
                      setFormData({ ...formData, bestBefore: e.target.value })
                    }
                    className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-md text-sm font-semibold outline-none ring-primary/5 focus:ring-2 transition-all"
                    placeholder="e.g. 18 Months, 2 Years"
                  />
                </div>
                <div className="space-y-1.5 flex flex-col">
                  <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                    License No
                  </label>
                  <input
                    value={formData.licenseNo}
                    onChange={(e) =>
                      setFormData({ ...formData, licenseNo: e.target.value })
                    }
                    className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-md text-sm font-semibold outline-none ring-primary/5 focus:ring-2 transition-all"
                    placeholder="e.g. HIM/COS/20/305"
                  />
                </div>
              </div>

              <div className="space-y-1.5 flex flex-col">
                <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                  Key Ingredients
                </label>
                <input
                  value={formData.ingredients}
                  onChange={(e) =>
                    setFormData({ ...formData, ingredients: e.target.value })
                  }
                  className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-md text-sm font-semibold outline-none ring-primary/5 focus:ring-2 transition-all"
                  placeholder="e.g. Shea Butter, Cocoa Butter, Glycerin (comma separated)"
                />
              </div>
            </div>
          )}

          {modalTab === "variants" && (
            <div className="space-y-6 animate-in fade-in slide-in-from-right-2 duration-300">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">
                    Product Variants
                  </h4>
                  <p className="text-xs text-slate-600 font-medium">
                    Add different sizes, colors or weights.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setFormData((prev) => ({
                      ...prev,
                      variants: [
                        ...prev.variants,
                        {
                          id: Date.now(),
                          name: "",
                          sellerPrice: "",
                          price: "",
                          salePrice: "",
                          stock: "",
                          sku: makeSku(prev.name, prev.variants.length + 1),
                          barcode: "",
                        },
                      ],
                    }))
                  }
                  className="flex items-center space-x-2 px-3 py-1.5 bg-primary/10 text-primary rounded-lg text-[10px] font-bold hover:bg-primary/20 transition-all cursor-pointer">
                  <HiOutlineSquaresPlus className="h-4 w-4" />
                  <span>ADD VARIANT</span>
                </button>
              </div>

              <div className="space-y-4">
                {(formData.variants || []).map((variant, index) => (
                  <div
                    key={variant.id}
                    className="p-4 sm:p-5 bg-slate-50/90 rounded-2xl border border-slate-200/80 shadow-xs space-y-4 relative transition-all hover:border-slate-300">
                    {/* Top Bar: Variant Badge & Remove Action */}
                    <div className="flex items-center justify-between pb-2 border-b border-slate-200/60">
                      <div className="flex items-center gap-2">
                        <span className="px-2.5 py-1 bg-white border border-slate-200 text-slate-700 font-bold text-xs rounded-lg shadow-2xs flex items-center gap-1.5">
                          <HiOutlineSwatch className="h-3.5 w-3.5 text-primary" />
                          <span>Variant #{index + 1}</span>
                        </span>
                        {variant.name && (
                          <span className="text-xs font-bold text-slate-500 truncate max-w-[200px]">
                            — {variant.name}
                          </span>
                        )}
                      </div>

                      {formData.variants.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            setFormData((prev) => {
                              const remaining = prev.variants
                                .map((item, idx) => ({ variant: item, oldIndex: idx + 1 }))
                                .filter((item) => item.oldIndex !== index + 1)
                                .map((item, newIdx) => {
                                  const shouldAuto =
                                    !item.variant.sku ||
                                    isAutoSku(item.variant.sku, prev.name, item.oldIndex);
                                  return shouldAuto
                                    ? { ...item.variant, sku: makeSku(prev.name, newIdx + 1) }
                                    : item.variant;
                                });
                              return { ...prev, variants: remaining };
                            });
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                          title="Remove variant">
                          <HiOutlineTrash className="h-4 w-4" />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>

                    {/* Row 1: Variant Name & Product Code (SKU) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider ml-1">
                          Variant Name <span className="text-rose-500">*</span>
                        </label>
                        <input
                          value={variant.name}
                          onChange={(e) => {
                            const nextValue = e.target.value;
                            setFormData((prev) => {
                              const newVariants = prev.variants.map((item, idx) => {
                                if (idx !== index) return item;
                                return { ...item, name: nextValue };
                              });
                              return {
                                ...prev,
                                variants: newVariants,
                              };
                            });
                          }}
                          placeholder="e.g. 1kg, 500g, Pack of 2..."
                          className="w-full px-3.5 py-2.5 bg-white ring-1 ring-slate-200 border-none rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-primary/20 transition-all"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider ml-1">
                          Product Code (SKU)
                        </label>
                        <input
                          value={variant.sku}
                          onChange={(e) => {
                            const newVariants = [...formData.variants];
                            newVariants[index].sku = e.target.value;
                            setFormData({ ...formData, variants: newVariants });
                          }}
                          placeholder={makeSku(formData.name, index + 1)}
                          className="w-full px-3.5 py-2.5 bg-white ring-1 ring-slate-200 border-none rounded-xl text-xs font-mono font-bold outline-none focus:ring-2 focus:ring-primary/20 transition-all"
                        />
                      </div>
                    </div>

                    {/* Row 2: Pricing & Stock (4 responsive columns) */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider ml-1">
                          Seller Price
                        </label>
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">₹</span>
                          <input
                            type="number"
                            value={variant.sellerPrice ?? ""}
                            onChange={(e) => {
                              const newVariants = [...formData.variants];
                              newVariants[index].sellerPrice = e.target.value;
                              setFormData({ ...formData, variants: newVariants });
                            }}
                            placeholder="400"
                            className="w-full pl-7 pr-3 py-2.5 bg-white ring-1 ring-slate-200 border-none rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-primary/20 transition-all"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider ml-1">
                          Regular Price <span className="text-rose-500">*</span>
                        </label>
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">₹</span>
                          <input
                            type="number"
                            value={variant.price}
                            onChange={(e) => {
                              const newVariants = [...formData.variants];
                              newVariants[index].price = e.target.value;
                              setFormData({ ...formData, variants: newVariants });
                            }}
                            placeholder="500"
                            className="w-full pl-7 pr-3 py-2.5 bg-white ring-1 ring-slate-200 border-none rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-primary/20 transition-all"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-brand-600 uppercase tracking-wider ml-1">
                          Sale Price
                        </label>
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-brand-500">₹</span>
                          <input
                            type="number"
                            value={variant.salePrice}
                            onChange={(e) => {
                              const newVariants = [...formData.variants];
                              newVariants[index].salePrice = e.target.value;
                              setFormData({ ...formData, variants: newVariants });
                            }}
                            placeholder="450"
                            className="w-full pl-7 pr-3 py-2.5 bg-brand-50/70 ring-1 ring-brand-200 border-none rounded-xl text-xs font-bold text-brand-700 outline-none focus:ring-2 focus:ring-brand-300 transition-all"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider ml-1">
                          Stock Qty <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="number"
                          value={variant.stock}
                          onChange={(e) => {
                            const newVariants = [...formData.variants];
                            newVariants[index].stock = e.target.value;
                            setFormData({ ...formData, variants: newVariants });
                          }}
                          placeholder="10"
                          className="w-full px-3.5 py-2.5 bg-white ring-1 ring-slate-200 border-none rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-primary/20 transition-all"
                        />
                      </div>
                    </div>

                    {/* Row 3: Barcode Number, Scan, Generate & Download */}
                    <div className="pt-3 border-t border-slate-200/60 flex flex-col md:flex-row items-stretch md:items-end gap-3">
                      <div className="flex-1 min-w-[180px] space-y-1">
                        <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider ml-1">
                          Barcode Number
                        </label>
                        <input
                          value={variant.barcode || ""}
                          onChange={(e) => {
                            const newVariants = [...formData.variants];
                            newVariants[index].barcode = e.target.value;
                            setFormData({ ...formData, variants: newVariants });
                          }}
                          placeholder="Scan or type barcode number..."
                          className="w-full px-3.5 py-2 bg-white ring-1 ring-slate-200 border-none rounded-xl text-xs font-mono font-bold outline-none focus:ring-2 focus:ring-primary/20 transition-all"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveScanIndex(index);
                            setIsScannerOpen(true);
                          }}
                          className="px-3.5 py-2 bg-emerald-600 text-white rounded-xl text-xs font-bold hover:bg-emerald-700 transition-all flex items-center justify-center gap-1.5 shadow-sm active:scale-95 cursor-pointer"
                        >
                          Scan Barcode
                        </button>
                        <button
                          type="button"
                          onClick={() => handleGenerateBarcode(index)}
                          className="px-3.5 py-2 bg-slate-200 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-300 transition-all flex items-center justify-center gap-1.5 active:scale-95 cursor-pointer"
                        >
                          Generate
                        </button>
                        {variant.barcode && (
                          <button
                            type="button"
                            onClick={() => handleDownloadBarcode(index)}
                            className="px-3.5 py-2 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700 transition-all flex items-center justify-center gap-1.5 shadow-sm active:scale-95 cursor-pointer"
                          >
                            <HiOutlineArrowDownTray className="h-4 w-4" />
                            Download Barcode
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {modalTab === "category" && (
            <div className="space-y-6 animate-in fade-in slide-in-from-right-2 duration-300">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-1.5 flex flex-col">
                  <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                    Main Group <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={formData.header}
                    onChange={(e) =>
                      setFormData({ ...formData, header: e.target.value, category: "", subcategory: "" })
                    }
                    className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-md text-sm font-bold outline-none cursor-pointer focus:ring-2 focus:ring-primary/5 transition-all">
                    <option value="">Select Main Group</option>
                    {categories.map((h) => (
                      <option key={h._id || h.id} value={h._id || h.id}>
                        {h.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5 flex flex-col">
                  <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                    Specific Category <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={formData.category}
                    onChange={(e) =>
                      setFormData({ ...formData, category: e.target.value, subcategory: "" })
                    }
                    disabled={!formData.header}
                    className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-md text-sm font-bold outline-none cursor-pointer focus:ring-2 focus:ring-primary/5 transition-all disabled:opacity-50 disabled:cursor-not-allowed">
                    <option value="">Select Category</option>
                    {categories
                      .find((h) => (h._id || h.id) === formData.header)
                      ?.children?.map((c) => (
                        <option key={c._id || c.id} value={c._id || c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-6">
                <div className="space-y-1.5 flex flex-col">
                  <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                    Sub-Category <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={formData.subcategory}
                    onChange={(e) =>
                      setFormData({ ...formData, subcategory: e.target.value })
                    }
                    disabled={!formData.category}
                    className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-md text-sm font-bold outline-none cursor-pointer focus:ring-2 focus:ring-primary/5 transition-all disabled:opacity-50 disabled:cursor-not-allowed">
                    <option value="">Select Sub-Category</option>
                    {categories
                      .find((h) => (h._id || h.id) === formData.header)
                      ?.children?.find((c) => (c._id || c.id) === formData.category)
                      ?.children?.map((sc) => (
                        <option key={sc._id || sc.id} value={sc._id || sc.id}>
                          {sc.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>
            </div>
          )}

          {modalTab === "media" && (
            <div className="space-y-8 animate-in fade-in slide-in-from-right-2 duration-300">
              {/* Main Image Section */}
              <div className="space-y-3">
                <label className="text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                  Main Cover Photo
                </label>
                <div className="flex flex-col md:flex-row items-start gap-6">
                  <div className="w-48 aspect-square rounded-lg border-2 border-dashed border-slate-200 bg-slate-50 flex flex-col items-center justify-center group hover:border-primary hover:bg-primary/5 transition-all cursor-pointer overflow-hidden relative">
                    <input
                      type="file"
                      className="absolute inset-0 opacity-0 cursor-pointer z-10"
                      onChange={(e) => handleImageUpload(e, "main")}
                    />
                    {formData.mainImage ? (
                      <img
                        src={formData.mainImage}
                        className="w-full h-full object-contain p-2"
                      />
                    ) : (
                      <>
                        <HiOutlinePhoto className="h-10 w-10 text-slate-200 group-hover:text-primary transition-colors" />
                        <p className="text-[9px] font-bold text-slate-600 mt-2 uppercase tracking-widest group-hover:text-primary">
                          Upload Cover
                        </p>
                      </>
                    )}
                  </div>
                  <div className="flex-1 space-y-2 pt-2">
                    <p className="text-xs font-bold text-slate-900">
                      Choose a primary image
                    </p>
                    <p className="text-xs text-slate-600 font-medium leading-relaxed">
                      We show this image on the search page and the main
                      store listing. Make sure it is clear and bright.
                    </p>
                    <button className="text-[10px] font-black text-primary uppercase tracking-wider hover:underline">
                      Pick from Library
                    </button>
                  </div>
                </div>
              </div>

              {/* Gallery Section */}
              <div className="space-y-3">
                <label className="text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                  Gallery Photos (Max 5)
                </label>
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <div
                      key={i}
                      className="aspect-square rounded-md border-2 border-dashed border-slate-200 bg-slate-50 flex flex-col items-center justify-center group hover:border-primary hover:bg-primary/5 transition-all cursor-pointer relative overflow-hidden">
                      {formData.galleryImages[i - 1] ? (
                        <img
                          src={formData.galleryImages[i - 1]}
                          className="w-full h-full object-contain p-2"
                        />
                      ) : (
                        <>
                          <input
                            type="file"
                            className="absolute inset-0 opacity-0 cursor-pointer z-10"
                            onChange={(e) => handleImageUpload(e, "gallery")}
                          />
                          <HiOutlinePlus className="h-5 w-5 text-slate-200 group-hover:text-primary transition-colors" />
                          <p className="text-[8px] font-bold text-slate-600 mt-1 uppercase tracking-widest group-hover:text-primary">
                            Add
                          </p>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <p className="text-xs text-slate-600 font-medium italic text-center pt-4 border-t border-slate-50">
                Quick Tip: Using WebP format at 800x800px makes your store load
                3x faster.
              </p>
            </div>
          )}

          {modalTab === "results" && (
            <div className="space-y-8 animate-in fade-in slide-in-from-right-2 duration-300">
              <div className="space-y-3">
                <label className="text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                  Results Section Images (Max 4)
                </label>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {[1, 2, 3, 4].map((i) => (
                    <div
                      key={i}
                      className="aspect-square rounded-md border-2 border-dashed border-slate-200 bg-slate-50 flex flex-col items-center justify-center group hover:border-primary hover:bg-primary/5 transition-all cursor-pointer relative overflow-hidden">
                      {formData.resultImages && formData.resultImages[i - 1] ? (
                        <div className="relative w-full h-full group">
                          <img
                            src={formData.resultImages[i - 1]}
                            className="w-full h-full object-contain p-2"
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteResultImage(i - 1);
                            }}
                            className="absolute top-2 right-2 p-1.5 rounded-full bg-white/95 text-rose-500 shadow-md opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all z-20 cursor-pointer"
                          >
                            <HiOutlineTrash className="h-4 w-4" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <input
                            type="file"
                            className="absolute inset-0 opacity-0 cursor-pointer z-10"
                            onChange={(e) => handleImageUpload(e, "results")}
                          />
                          <HiOutlinePlus className="h-5 w-5 text-slate-200 group-hover:text-primary transition-colors" />
                          <p className="text-[8px] font-bold text-slate-600 mt-1 uppercase tracking-widest group-hover:text-primary">
                            Add
                          </p>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              <p className="text-xs text-slate-600 font-medium italic text-center pt-4 border-t border-slate-50">
                Tip: These images are displayed in the customer-facing "Results" section, showcasing the product benefits.
              </p>
            </div>
          )}

          {modalTab === "customTabs" && (
            <div className="space-y-8 animate-in fade-in slide-in-from-right-2 duration-300">
              <div className="flex justify-between items-center pb-4 border-b border-slate-100">
                <div>
                  <h3 className="text-sm font-black text-slate-800 uppercase tracking-wider">Tab Sections</h3>
                  <p className="text-[10px] text-slate-400 font-bold mt-1 uppercase tracking-wider">
                    Add custom tabs and content that will be displayed in the product details page (e.g., Key Ingredients, How to use).
                  </p>
                </div>
                <Button
                  type="button"
                  onClick={() => {
                    setFormData({
                      ...formData,
                      tabbedSections: [
                        ...(formData.tabbedSections || []),
                        { title: "", content: "" }
                      ]
                    });
                  }}
                  variant="outline"
                  size="sm"
                  className="flex items-center gap-1.5 h-9"
                >
                  <HiOutlinePlus className="h-4 w-4" /> Add Section
                </Button>
              </div>

              {(formData.tabbedSections || []).length === 0 ? (
                <div className="text-center py-12 border-2 border-dashed border-slate-200 rounded-lg bg-slate-50/50">
                  <HiOutlineFolderOpen className="h-10 w-10 text-slate-300 mx-auto mb-3" />
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">No custom tab sections yet</p>
                  <p className="text-[10px] text-slate-400 mt-1 mb-4">Click "Add Section" to create custom tabs for this product.</p>
                  <Button
                    type="button"
                    onClick={() => {
                      setFormData({
                        ...formData,
                        tabbedSections: [{ title: "", content: "" }]
                      });
                    }}
                    variant="outline"
                    size="sm"
                    className="h-9"
                  >
                    Create First Section
                  </Button>
                </div>
              ) : (
                <div className="space-y-6">
                  {(formData.tabbedSections || []).map((section, idx) => (
                    <div key={idx} className="p-5 border border-slate-200 rounded-2xl bg-slate-50/30 relative group space-y-4 shadow-sm">
                      <div className="absolute top-4 right-4 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all">
                        <Button
                          type="button"
                          onClick={() => {
                            setFormData({
                              ...formData,
                              tabbedSections: formData.tabbedSections.filter((_, i) => i !== idx)
                            });
                          }}
                          variant="ghost"
                          className="p-1 h-auto text-rose-500 hover:bg-rose-50"
                        >
                          <HiOutlineTrash className="h-4 w-4" />
                        </Button>
                      </div>

                      <div className="grid grid-cols-1 gap-4">
                        <div className="space-y-1.5">
                          <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                            Tab Heading / Title
                          </label>
                          <input
                            type="text"
                            value={section.title}
                            onChange={(e) => {
                              const newSections = [...formData.tabbedSections];
                              newSections[idx] = { ...newSections[idx], title: e.target.value };
                              setFormData({ ...formData, tabbedSections: newSections });
                            }}
                            placeholder="e.g. Key Ingredients, How to use, Suitability"
                            className="w-full px-3 py-2 border border-slate-200 rounded-md text-xs font-semibold focus:outline-none focus:border-primary/50"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center justify-between">
                            <span>Tab Content</span>
                            <span className="text-[9px] text-slate-400 lowercase font-medium normal-case font-normal italic">
                              Tip: Type 'Header: Description' on a new line to bold the header in green.
                            </span>
                          </label>
                          <textarea
                            value={section.content}
                            onChange={(e) => {
                              const newSections = [...formData.tabbedSections];
                              newSections[idx] = { ...newSections[idx], content: e.target.value };
                              setFormData({ ...formData, tabbedSections: newSections });
                            }}
                            placeholder="e.g.&#10;Natural Extracts: Packed with active plant nutrients...&#10;Vitamin E & C: Powerful antioxidants..."
                            rows={4}
                            className="w-full px-3 py-2 border border-slate-200 rounded-md text-xs font-semibold focus:outline-none focus:border-primary/50"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          
        </div>
      </div>
      <QRScannerModal
        isOpen={isScannerOpen}
        onClose={() => {
          setIsScannerOpen(false);
          setActiveScanIndex(null);
        }}
        onScan={handleBarcodeScan}
      />
    </div>
  );
};

export default AddProduct;
