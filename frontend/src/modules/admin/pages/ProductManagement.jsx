import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useLiveProductStock, patchProductStock } from '@shared/hooks/useLiveProductStock';
import { useNavigate } from "react-router-dom";
import Card from '@shared/components/ui/Card';
import Badge from '@shared/components/ui/Badge';
import { adminApi } from '../services/adminApi';
import { toast } from 'sonner';
import axiosInstance from '@core/api/axios';
import QRScannerModal from '../../../components/QRScannerModal';
import {
    HiOutlinePlus,
    HiOutlineCube,
    HiOutlineMagnifyingGlass,
    HiOutlineFunnel,
    HiOutlineTrash,
    HiOutlinePencilSquare,
    HiOutlinePhoto,
    HiOutlineArchiveBox,
    HiOutlineTag,
    HiOutlineArrowPath,
    HiOutlineXMark,
    HiOutlineChevronRight,
    HiOutlineCheckCircle,
    HiOutlineExclamationCircle,
    HiOutlineFolderOpen,
    HiOutlineSwatch,
    HiOutlineSquaresPlus,
    HiOutlineArrowDownTray,
    HiOutlineBuildingStorefront,
    HiOutlineUsers,
} from 'react-icons/hi2';
import Modal from '@shared/components/ui/Modal';
import Pagination from '@shared/components/ui/Pagination';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence } from 'framer-motion';
import ProductSellersDrawer from '../components/ProductSellersDrawer';

const ProductManagement = () => {
    const navigate = useNavigate();
    const [products, setProducts] = useState([]);
    const [categories, setCategories] = useState([]); // All categories for dropdowns
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(25);
    const [total, setTotal] = useState(0);
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);

    const [isScannerOpen, setIsScannerOpen] = useState(false);
    const [activeScanIndex, setActiveScanIndex] = useState(null);

    const [selectedProductForSellers, setSelectedProductForSellers] = useState(null);
    const [isSellersDrawerOpen, setIsSellersDrawerOpen] = useState(false);

    const handleOpenSellersDrawer = (product) => {
        setSelectedProductForSellers(product);
        setIsSellersDrawerOpen(true);
    };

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
            // Dynamically import JsBarcode from CDN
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

    const [searchTerm, setSearchTerm] = useState('');
    const [filterCategory, setFilterCategory] = useState('all');
    const [filterStatus, setFilterStatus] = useState('all'); // Added filterStatus
    const [filterApprovalStatus, setFilterApprovalStatus] = useState('all');
    const [sortBy, setSortBy] = useState('newest');
    const [moderationCounts, setModerationCounts] = useState({
        all: 0,
        pending: 0,
        approved: 0,
        rejected: 0,
    });
    const [moderatingActionId, setModeratingActionId] = useState('');

    const [isProductModalOpen, setIsProductModalOpen] = useState(false);
    const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
    const [isBulkDeleteModalOpen, setIsBulkDeleteModalOpen] = useState(false);
    const [selectedItems, setSelectedItems] = useState([]);
    const [isRejectModalOpen, setIsRejectModalOpen] = useState(false);
    const [itemToDelete, setItemToDelete] = useState(null);
    const [itemToReject, setItemToReject] = useState(null);
    const [rejectionNote, setRejectionNote] = useState('');
    const [editingItem, setEditingItem] = useState(null);
    const [modalTab, setModalTab] = useState('general');

    const [formData, setFormData] = useState({
        name: '',
        slug: '',
        sku: '',
        description: '',
        price: '',
        salePrice: '',
        stock: '',
        lowStockAlert: 5,
        unit: 'packet',
        header: '',
        categoryId: '',
        subcategoryId: '',
        status: 'active',
        isFeatured: false,
        tags: '',
        weight: '',
        brand: '',
        offerText: '',
        marketedBy: '',
        manufacturedBy: '',
        bestBefore: '',
        licenseNo: '',
        ingredients: '',
        mainImage: null,
        galleryImages: [],
        resultImages: [],
        resultFiles: [],
        tabbedSections: [],
        variants: [
            { id: Date.now(), name: 'Default', price: '', salePrice: '', stock: '', sku: '', barcode: '' }
        ]
    });

    const [viewingVariants, setViewingVariants] = useState(null);
    const [isVariantsViewModalOpen, setIsVariantsViewModalOpen] = useState(false);

    const fetchCategories = async () => {
        try {
            const response = await adminApi.getCategoryTree();
            if (response.data.success) {
                setCategories(response.data.results || response.data.result || []);
            }
        } catch (error) {
            console.error('Failed to fetch categories');
        }
    };

    const fetchProducts = async (requestedPage = 1, { quiet = false } = {}) => {
        if (!quiet) setIsLoading(true);
        try {
            const params = { page: requestedPage, limit: pageSize, masterOnly: true };
            if (searchTerm) params.search = searchTerm;
            if (filterCategory !== 'all') params.category = filterCategory;
            if (filterStatus !== 'all') params.status = filterStatus;
            if (filterApprovalStatus !== 'all') params.approvalStatus = filterApprovalStatus;
            if (sortBy) params.sort = sortBy;

            const response = await adminApi.getProductModerationList(params);
            if (response.data.success) {
                const payload = response.data.result || {};
                const list = Array.isArray(payload.items) ? payload.items : (response.data.results || []);
                setProducts(list);
                setTotal(typeof payload.total === 'number' ? payload.total : list.length);
                setPage(typeof payload.page === 'number' ? payload.page : requestedPage);
                setModerationCounts({
                    all: Number(payload?.counts?.all || 0),
                    pending: Number(payload?.counts?.pending || 0),
                    approved: Number(payload?.counts?.approved || 0),
                    rejected: Number(payload?.counts?.rejected || 0),
                });
            }
        } catch (error) {
            if (!quiet) toast.error('Failed to fetch products');
        } finally {
            if (!quiet) setIsLoading(false);
        }
    };

    // Live stock: patch master rows in place; a seller copy changing moves
    // the per-row seller totals, so reload those quietly (debounced).
    const sellerStockReload = useRef(null);
    useLiveProductStock(
        (updates) => {
            setProducts((prev) => prev.map((product) => patchProductStock(product, updates)));
            if (updates.some((u) => u.sellerId)) {
                clearTimeout(sellerStockReload.current);
                sellerStockReload.current = setTimeout(() => fetchProducts(page, { quiet: true }), 1500);
            }
        },
        () => fetchProducts(page, { quiet: true })
    );
    useEffect(() => () => clearTimeout(sellerStockReload.current), []);

    useEffect(() => {
        fetchCategories();
    }, []);

    useEffect(() => {
        const timer = setTimeout(() => {
            fetchProducts(1);
        }, 500); // Debounce search
        return () => clearTimeout(timer);
    }, [searchTerm, filterCategory, filterStatus, filterApprovalStatus, sortBy, pageSize]);

    const handleSave = async () => {
        if (!editingItem) {
            return toast.error('Only product editing is allowed for admins');
        }

        const activeVariants = formData.variants || [];
        const topPrice = activeVariants.length > 0 ? Number(activeVariants[0].price) : Number(formData.price);
        const topSalePrice = activeVariants.length > 0 ? Number(activeVariants[0].salePrice) : Number(formData.salePrice);
        // Product stock is the total across variants (the server enforces the same).
        const topStock = activeVariants.length > 0
            ? activeVariants.reduce((sum, v) => sum + (Number(v.stock) || 0), 0)
            : Number(formData.stock);

        if (!formData.name || !topPrice || topStock === undefined || topStock === null || !formData.header || !formData.categoryId || !formData.subcategoryId) {
            return toast.error('Please fill all required fields, including categories');
        }

        setIsSaving(true);
        try {
            const data = new FormData();
            data.append('name', formData.name);
            data.append('slug', formData.slug);
            data.append('sku', formData.sku);
            data.append('description', formData.description);
            data.append('price', topPrice);
            data.append('salePrice', topSalePrice || 0);
            data.append('stock', topStock);
            data.append('lowStockAlert', Number(formData.lowStockAlert) || 5);
            data.append('unit', formData.unit);
            data.append('headerId', formData.header);
            data.append('categoryId', formData.categoryId);
            data.append('subcategoryId', formData.subcategoryId);
            data.append('status', formData.status);
            data.append('isFeatured', formData.isFeatured);
            data.append('brand', formData.brand);
            data.append('weight', formData.weight);
            data.append('offerText', formData.offerText);
            data.append('marketedBy', formData.marketedBy);
            data.append('manufacturedBy', formData.manufacturedBy);
            data.append('bestBefore', formData.bestBefore);
            data.append('licenseNo', formData.licenseNo);
            data.append('ingredients', formData.ingredients);
            data.append('tags', formData.tags);
            data.append('variants', JSON.stringify(formData.variants));

            // Media contract: new uploads go under the plain keys, the URLs that
            // survived editing go under the `*Keep` keys. Both are always sent,
            // so the server can tell "unchanged" from "cleared" - without this
            // an edit to price or stock used to wipe the photos.
            const keptUrls = (list) =>
                (list || []).filter((url) => typeof url === 'string' && url.startsWith('http'));

            if (formData.mainImageFile) {
                data.append('mainImage', formData.mainImageFile);
            }
            data.append(
                'mainImageUrl',
                typeof formData.mainImage === 'string' && formData.mainImage.startsWith('http')
                    ? formData.mainImage
                    : ''
            );

            data.append('galleryImagesKeep', JSON.stringify(keptUrls(formData.galleryImages)));
            (formData.galleryFiles || []).forEach((file) => data.append('galleryImages', file));

            data.append('resultImagesKeep', JSON.stringify(keptUrls(formData.resultImages)));
            (formData.resultFiles || []).forEach((file) => data.append('resultImages', file));

            data.append('tabbedSections', JSON.stringify(formData.tabbedSections || []));

            await adminApi.updateProduct(editingItem._id, data);
            toast.success('Product updated successfully');
            setIsProductModalOpen(false);
            fetchProducts(page);
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to save product');
        } finally {
            setIsSaving(false);
        }
    };

    const confirmDelete = async () => {
        try {
            await adminApi.deleteProduct(itemToDelete._id);
            toast.success('Product deleted');
            setIsDeleteModalOpen(false);
            fetchProducts(page);
        } catch (error) {
            toast.error('Failed to delete product');
        }
    };

    const handleSelectAll = (e) => {
        if (e.target.checked) {
            setSelectedItems(productsList.map(p => p._id));
        } else {
            setSelectedItems([]);
        }
    };

    const handleSelectItem = (id) => {
        setSelectedItems(prev =>
            prev.includes(id) ? prev.filter(itemId => itemId !== id) : [...prev, id]
        );
    };

    const confirmBulkDelete = async () => {
        try {
            await Promise.all(selectedItems.map(id => adminApi.deleteProduct(id)));
            toast.success(`${selectedItems.length} product(s) deleted successfully`);
            setIsBulkDeleteModalOpen(false);
            setSelectedItems([]);
            fetchProducts(page);
        } catch (error) {
            toast.error('Failed to delete selected products');
        }
    };

    const submitModerationAction = async (product, action, approvalNote = '') => {
        if (!product?._id) return;

        const actionKey = `${action}:${product._id}`;
        setModeratingActionId(actionKey);
        try {
            if (action === 'approve') {
                const res = await adminApi.approveProductModeration(product._id, { approvalNote });
                toast.success(res?.data?.message || 'Product approved successfully');
            } else {
                const res = await adminApi.rejectProductModeration(product._id, { approvalNote });
                toast.success(res?.data?.message || 'Product rejected successfully');
            }
            fetchProducts(page);
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to update product approval status');
        } finally {
            setModeratingActionId('');
        }
    };

    const handleModerationAction = async (product, action) => {
        if (!product?._id) return;

        if (action === 'reject') {
            setItemToReject(product);
            setRejectionNote(product.approvalNote || '');
            setIsRejectModalOpen(true);
            return;
        }

        submitModerationAction(product, action);
    };

    const confirmReject = async () => {
        const note = rejectionNote.trim();
        if (!note) {
            toast.error('Please enter a rejection reason');
            return;
        }

        await submitModerationAction(itemToReject, 'reject', note);
        setIsRejectModalOpen(false);
        setItemToReject(null);
        setRejectionNote('');
    };

    const handleImageUpload = (e, type) => {
        const files = Array.from(e.target.files || []);
        if (files.length === 0) {
            return;
        }

        if (type === 'main') {
            const file = files[0];
            const reader = new FileReader();
            reader.onloadend = () => {
                setFormData({ ...formData, mainImage: reader.result, mainImageFile: file });
            };
            reader.readAsDataURL(file);
            return;
        }

        if (type === 'gallery') {
            const remainingSlots = Math.max(0, 5 - (formData.galleryImages?.length || 0));
            const galleryFiles = files.slice(0, remainingSlots);
            if (galleryFiles.length === 0) {
                toast.error('Max 5 gallery images allowed');
                return;
            }

            Promise.all(
                galleryFiles.map((file) => new Promise((resolve) => {
                    const reader = new FileReader();
                    reader.onloadend = () => resolve({ file, url: reader.result });
                    reader.readAsDataURL(file);
                }))
            ).then((results) => {
                setFormData({
                    ...formData,
                    galleryImages: [...(formData.galleryImages || []), ...results.map((item) => item.url)],
                    galleryFiles: [...(formData.galleryFiles || []), ...results.map((item) => item.file)]
                });
            });
            return;
        }

        if (type === 'results') {
            const remainingSlots = Math.max(0, 4 - (formData.resultImages?.length || 0));
            const resultFiles = files.slice(0, remainingSlots);
            if (resultFiles.length === 0) {
                toast.error('Max 4 results images allowed');
                return;
            }

            Promise.all(
                resultFiles.map((file) => new Promise((resolve) => {
                    const reader = new FileReader();
                    reader.onloadend = () => resolve({ file, url: reader.result });
                    reader.readAsDataURL(file);
                }))
            ).then((results) => {
                setFormData({
                    ...formData,
                    resultImages: [...(formData.resultImages || []), ...results.map((item) => item.url)],
                    resultFiles: [...(formData.resultFiles || []), ...results.map((item) => item.file)]
                });
            });
            return;
        }
    };

    const openModal = (item = null) => {
        if (item) {
            setFormData({
                name: item.name || '',
                slug: item.slug || '',
                sku: item.sku || '',
                description: item.description || '',
                price: item.price || '',
                salePrice: item.salePrice || item.discountPrice || '',
                stock: item.stock || '',
                lowStockAlert: item.lowStockAlert || 5,
                unit: item.unit || 'packet',
                header: item.headerId?._id || item.headerId || '',
                categoryId: item.categoryId?._id || item.categoryId || '',
                subcategoryId: item.subcategoryId?._id || item.subcategoryId || '',
                status: item.status || 'active',
                isFeatured: item.isFeatured || false,
                tags: Array.isArray(item.tags) ? item.tags.join(', ') : item.tags || '',
                weight: item.weight || '',
                brand: item.brand || '',
                offerText: item.offerText || '',
                marketedBy: item.marketedBy || '',
                manufacturedBy: item.manufacturedBy || '',
                bestBefore: item.bestBefore || '',
                licenseNo: item.licenseNo || '',
                ingredients: item.ingredients || '',
                mainImage: item.mainImage || null,
                galleryImages: item.galleryImages || item.images || [],
                resultImages: item.resultImages || [],
                tabbedSections: item.tabbedSections || [],
                variants: (item.variants && item.variants.length > 0) ? item.variants.map(v => ({
                    ...v,
                    id: v._id || Date.now(),
                    barcode: Array.isArray(v.barcode) ? v.barcode[0] || "" : (v.barcode || "")
                })) : [
                    {
                        id: Date.now(),
                        name: 'Default',
                        price: item.price || '',
                        salePrice: item.salePrice || item.discountPrice || '',
                        stock: item.stock || '',
                        sku: item.sku || '',
                        barcode: ''
                    }
                ]
            });
            setEditingItem(item);
        } else {
            setFormData({
                name: '', slug: '', sku: '', description: '', price: '',
                salePrice: '', stock: '', lowStockAlert: 5, unit: 'packet',
                header: '', categoryId: '', subcategoryId: '', status: 'active',
                isFeatured: false, tags: '', weight: '', brand: '',
                offerText: '', marketedBy: '', manufacturedBy: '', bestBefore: '', licenseNo: '', ingredients: '',
                mainImage: null, galleryImages: [], resultImages: [],
                tabbedSections: [],
                variants: [
                    { id: Date.now(), name: 'Default', price: '', salePrice: '', stock: '', sku: '', barcode: '' }
                ]
            });
            setEditingItem(null);
        }
        setModalTab('general');
        setIsProductModalOpen(true);
    };

    const productsList = Array.isArray(products) ? products : [];
    const stats = useMemo(() => ({
        total: total,
        lowStock: productsList.filter(p => p.stock > 0 && p.stock <= 10).length,
        outOfStock: productsList.filter(p => p.stock === 0).length,
        active: productsList.filter(p => p.status === 'active').length
    }), [productsList, total]);

    const StatusBadge = ({ status, stock }) => {
        if (status === 'coming_soon') return <Badge variant="purple" className="text-[10px] px-1.5 py-0 bg-purple-100 text-purple-700 border-purple-200">Coming Soon</Badge>;
        if (stock === 0) return <Badge variant="error" className="text-[10px] px-1.5 py-0">Out of Stock</Badge>;
        if (stock <= 10) return <Badge variant="warning" className="text-[10px] px-1.5 py-0">Low Stock</Badge>;
        if (status === 'active') return <Badge variant="success" className="text-[10px] px-1.5 py-0">Active</Badge>;
        return <Badge variant="gray" className="text-[10px] px-1.5 py-0">Draft</Badge>;
    };

    const ApprovalBadge = ({ approvalStatus }) => {
        const normalized = String(approvalStatus || 'approved').toLowerCase();
        if (normalized === 'pending') {
            return <Badge variant="warning" className="text-[10px] px-1.5 py-0">Pending</Badge>;
        }
        if (normalized === 'rejected') {
            return <Badge variant="error" className="text-[10px] px-1.5 py-0">Rejected</Badge>;
        }
        return <Badge variant="success" className="text-[10px] px-1.5 py-0">Approved</Badge>;
    };

    return (
        <div className="ds-section-spacing animate-in fade-in slide-in-from-bottom-2 duration-700 pb-16">
            {/* Page Header */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div>
                    <h1 className="ds-h1 flex items-center gap-2">
                        Product List
                        <Badge variant="primary" className="text-[9px] px-1.5 py-0 font-bold tracking-wider uppercase">Live</Badge>
                    </h1>
                    <p className="ds-description mt-0.5">Track your items, prices, and how many are left in stock.</p>
                </div>
                <button
                    onClick={() => navigate("/admin/products/add")}
                    className="ds-h1 flex items-center gap-2 hover:opacity-80 transition-opacity cursor-pointer"
                >
                    <HiOutlinePlus className="h-5 w-5" />
                    Add New Product
                </button>
            </div>

            {/* Quick Stats */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                    { label: 'All Items', val: stats.total, icon: HiOutlineCube, color: 'text-brand-600', bg: 'bg-brand-50' },
                    { label: 'Active Items', val: stats.active, icon: HiOutlineCheckCircle, color: 'text-brand-600', bg: 'bg-brand-50' },
                    { label: 'Low Stock', val: stats.lowStock, icon: HiOutlineExclamationCircle, color: 'text-amber-600', bg: 'bg-amber-50' },
                    { label: 'Out of Stock', val: stats.outOfStock, icon: HiOutlineArchiveBox, color: 'text-rose-600', bg: 'bg-rose-50' }
                ].map((stat, i) => (
                    <Card key={i} className="border-none shadow-sm ring-1 ring-slate-100 p-4 relative overflow-hidden group">
                        <div className="flex items-center gap-3">
                            <div className={cn("h-10 w-10 rounded-xl flex items-center justify-center transition-transform group-hover:scale-110 duration-300", stat.bg, stat.color)}>
                                <stat.icon className="h-5 w-5" />
                            </div>
                            <div>
                                <p className="ds-label">{stat.label}</p>
                                <h4 className="ds-stat-medium">{stat.val}</h4>
                            </div>
                        </div>
                    </Card>
                ))}
            </div>

            <Card className="border-none shadow-sm ring-1 ring-slate-100 p-3 bg-white/60 backdrop-blur-xl">
                <div className="flex flex-wrap gap-2">
                    {[
                        { key: 'all', label: 'All', count: moderationCounts.all },
                        { key: 'approved', label: 'Approved', count: moderationCounts.approved },
                        { key: 'pending', label: 'Pending Approval', count: moderationCounts.pending },
                        { key: 'rejected', label: 'Rejected', count: moderationCounts.rejected },
                    ].map((item) => (
                        <button
                            key={item.key}
                            type="button"
                            onClick={() => setFilterApprovalStatus(item.key)}
                            className={cn(
                                "rounded-xl px-4 py-2 text-xs font-bold transition-all",
                                filterApprovalStatus === item.key
                                    ? "bg-slate-900 text-white"
                                    : "bg-white ring-1 ring-slate-200 text-slate-600 hover:bg-slate-50"
                            )}
                        >
                            {item.label} ({item.count})
                        </button>
                    ))}
                </div>
            </Card>

            {/* Toolbox */}
            <Card className="border-none shadow-sm ring-1 ring-slate-100 p-3 bg-white/60 backdrop-blur-xl">
                <div className="flex flex-col lg:flex-row gap-3 items-center">
                    <div className="relative flex-1 group w-full">
                        <HiOutlineMagnifyingGlass className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 group-focus-within:text-primary transition-all" />
                        <input
                            type="text"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            placeholder="Search by name, SKU or slug..."
                            className="w-full pl-10 pr-4 py-2.5 bg-slate-100/50 border-none rounded-xl text-xs font-semibold text-slate-700 placeholder:text-slate-400 focus:ring-2 focus:ring-primary/5 transition-all outline-none"
                        />
                    </div>
                    <div className="flex gap-2 shrink-0 w-full lg:w-auto">
                        <select
                            value={filterCategory}
                            onChange={(e) => setFilterCategory(e.target.value)}
                            className="flex-1 lg:flex-none px-4 py-2.5 bg-white ring-1 ring-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:ring-2 focus:ring-primary/5 outline-none appearance-none cursor-pointer"
                        >
                            <option value="all">All Categories</option>
                            {categories.map(h => (
                                <optgroup key={h._id} label={h.name}>
                                    <option value={h._id}>All {h.name}</option>
                                    {(h.children || []).map(c => (
                                        <option key={c._id} value={c._id}>{c.name}</option>
                                    ))}
                                </optgroup>
                            ))}
                        </select>
                        <button
                            onClick={() => {
                                const nextStatus = filterStatus === 'all' ? 'active' : filterStatus === 'active' ? 'coming_soon' : filterStatus === 'coming_soon' ? 'inactive' : 'all';
                                setFilterStatus(nextStatus);
                            }}
                            className={cn(
                                "flex items-center space-x-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap",
                                filterStatus === 'active' ? "bg-brand-500 text-primary-foreground shadow-md shadow-brand-100" :
                                    filterStatus === 'coming_soon' ? "bg-purple-600 text-white shadow-md shadow-purple-100" :
                                        filterStatus === 'inactive' ? "bg-amber-500 text-white shadow-md shadow-amber-100" :
                                            "bg-white ring-1 ring-slate-200 text-slate-600 hover:bg-slate-50"
                            )}
                            >
                            <HiOutlineFunnel className="h-4 w-4" />
                            <span>
                                {filterStatus === 'active' ? 'ONLY LIVE' :
                                    filterStatus === 'coming_soon' ? 'COMING SOON' :
                                        filterStatus === 'inactive' ? 'ONLY DRAFT' :
                                            'SHOW ALL'}
                            </span>
                        </button>
                        <select
                            value={sortBy}
                            onChange={(e) => setSortBy(e.target.value)}
                            className="flex-1 lg:flex-none px-4 py-2.5 bg-white ring-1 ring-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:ring-2 focus:ring-primary/5 outline-none appearance-none cursor-pointer"
                        >
                            <option value="newest">Newest first</option>
                            <option value="oldest">Oldest first</option>
                            <option value="name-asc">Name A-Z</option>
                            <option value="name-desc">Name Z-A</option>
                            <option value="price-asc">Price Low-High</option>
                            <option value="price-desc">Price High-Low</option>
                            <option value="stock-asc">Stock Low-High</option>
                            <option value="stock-desc">Stock High-Low</option>
                        </select>
                        <button
                            type="button"
                            onClick={() => {
                                if (selectedItems.length === 0) {
                                    toast.error('Please select at least one product to delete');
                                    return;
                                }
                                setIsBulkDeleteModalOpen(true);
                            }}
                            className={cn(
                                "flex items-center space-x-1.5 px-4 py-2.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer",
                                selectedItems.length > 0
                                    ? "bg-rose-600 text-white shadow-md shadow-rose-100 hover:bg-rose-700"
                                    : "bg-white ring-1 ring-slate-200 text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                            )}
                            title={selectedItems.length > 0 ? `Delete ${selectedItems.length} selected items` : "Select items to delete"}
                        >
                            <HiOutlineTrash className="h-4 w-4" />
                            <span>Delete{selectedItems.length > 0 ? ` (${selectedItems.length})` : ''}</span>
                        </button>
                    </div>
                </div>
            </Card>

            {/* Product Table */}
            <Card className="border-none shadow-xl ring-1 ring-slate-100 overflow-hidden rounded-xl">
                <div className="overflow-x-auto">
                    <table className="w-full min-w-[1180px] table-fixed text-left border-collapse">
                        <colgroup>
                            <col className="w-[5%]" />
                            <col className="w-[23%]" />
                            <col className="w-[12%]" />
                            <col className="w-[10%]" />
                            <col className="w-[12%]" />
                            <col className="w-[13%]" />
                            <col className="w-[10%]" />
                            <col className="w-[15%]" />
                        </colgroup>
                        <thead>
                            <tr className="bg-slate-50/50 border-b border-slate-100">
                                <th className="px-3 py-3 text-center">
                                    <input
                                        type="checkbox"
                                        checked={productsList.length > 0 && selectedItems.length === productsList.length}
                                        onChange={handleSelectAll}
                                        className="h-4 w-4 rounded border-slate-300 text-primary focus:ring-primary/20 cursor-pointer accent-primary"
                                    />
                                </th>
                                <th className="px-6 py-3 text-left text-[10px] font-medium text-slate-500 uppercase tracking-[0.18em]">Product</th>
                                <th className="px-6 py-3 text-left text-[10px] font-medium text-slate-500 uppercase tracking-[0.18em]">Sellers / Stock</th>
                                <th className="px-6 py-3 text-left text-[10px] font-medium text-slate-500 uppercase tracking-[0.18em]">Variant</th>
                                <th className="px-6 py-3 text-left text-[10px] font-medium text-slate-500 uppercase tracking-[0.18em]">Category</th>
                                <th className="px-6 py-3 text-left text-[10px] font-medium text-slate-500 uppercase tracking-[0.18em]">Subcategory</th>
                                <th className="px-4 py-3 text-center text-[10px] font-medium text-slate-500 uppercase tracking-[0.18em] whitespace-nowrap">Status</th>
                                <th className="px-4 py-3 text-center text-[10px] font-medium text-slate-500 uppercase tracking-[0.18em] whitespace-nowrap">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-50">
                            {isLoading ? (
                                <tr>
                                    <td colSpan="8" className="px-6 py-20 text-center">
                                        <div className="flex flex-col items-center gap-3">
                                            <HiOutlineArrowPath className="h-8 w-8 text-primary animate-spin" />
                                            <p className="text-xs font-bold text-slate-400 uppercase tracking-widest">Loading Products...</p>
                                        </div>
                                    </td>
                                </tr>
                            ) : productsList.length === 0 ? (
                                <tr>
                                    <td colSpan="8" className="px-6 py-20 text-center text-slate-400 font-bold text-xs uppercase tracking-widest">No products found</td>
                                </tr>
                            ) : productsList.map((p) => (
                                <tr
                                    key={p._id}
                                    className={cn(
                                        "group transition-colors hover:bg-slate-50/60",
                                        String(p.approvalStatus || '').toLowerCase() === 'pending' && "bg-amber-50/40",
                                        selectedItems.includes(p._id) && "bg-purple-50/30"
                                    )}
                                >
                                    {/* Select Checkbox Column */}
                                    <td className="px-3 py-5 text-center align-middle" onClick={(e) => e.stopPropagation()}>
                                        <input
                                            type="checkbox"
                                            checked={selectedItems.includes(p._id)}
                                            onChange={() => handleSelectItem(p._id)}
                                            className="h-4 w-4 rounded border-slate-300 text-primary focus:ring-primary/20 cursor-pointer accent-primary"
                                        />
                                    </td>
                                    {/* Product Column */}
                                    <td
                                        className="px-6 py-5 align-middle cursor-pointer group/item"
                                        onClick={() => handleOpenSellersDrawer(p)}
                                        title="Click to view seller distribution"
                                    >
                                        <div className="flex items-center gap-3 min-w-0">
                                            <div className="h-11 w-11 shrink-0 rounded-xl overflow-hidden bg-slate-100 ring-1 ring-slate-200 shadow-sm">
                                                <img src={p.mainImage || p.images?.[0]} alt={p.name} className="h-full w-full object-contain p-1 group-hover/item:scale-110 transition-transform duration-500" />
                                            </div>
                                            <div className="min-w-0">
                                                <p className="truncate text-[13px] font-semibold leading-5 text-slate-900 group-hover/item:text-primary transition-colors" title={p.name}>{p.name}</p>
                                                <p className="truncate text-[10px] font-medium uppercase tracking-widest text-slate-400" title={p.unit}>{p.unit}</p>
                                                {p.approvalStatus === 'rejected' && p.approvalNote ? (
                                                    <p className="truncate text-[10px] font-medium text-rose-500" title={p.approvalNote}>
                                                        Note: {p.approvalNote}
                                                    </p>
                                                ) : null}
                                            </div>
                                        </div>
                                    </td>

                                    {/* Sellers Column */}
                                    <td className="px-6 py-5 align-middle">
                                        {p.sellerCount > 0 ? (
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    handleOpenSellersDrawer(p);
                                                }}
                                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-50 hover:bg-blue-100 text-blue-700 ring-1 ring-blue-200/80 hover:ring-blue-300 transition-all cursor-pointer group/seller shadow-2xs"
                                                title={`Click to view all ${p.sellerCount} sellers carrying this product`}
                                            >
                                                <HiOutlineBuildingStorefront className="h-3.5 w-3.5 text-blue-600 group-hover/seller:scale-110 transition-transform" />
                                                <span className="text-xs font-bold whitespace-nowrap">
                                                    {p.sellerCount} {p.sellerCount === 1 ? 'Seller' : 'Sellers'}
                                                </span>
                                                {p.totalSellerStock > 0 && (
                                                    <span className="text-[10px] font-semibold text-blue-600 bg-white/80 px-1.5 py-0.5 rounded-full shadow-2xs">
                                                        {p.totalSellerStock} pcs
                                                    </span>
                                                )}
                                            </button>
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    handleOpenSellersDrawer(p);
                                                }}
                                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-50 hover:bg-slate-100 text-slate-500 ring-1 ring-slate-200/60 transition-all cursor-pointer text-xs"
                                                title="No sellers have added this product yet (Click to inspect)"
                                            >
                                                <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
                                                <span className="text-[11px] font-medium">Admin Only</span>
                                            </button>
                                        )}
                                    </td>

                                    {/* Variant Column */}
                                    <td
                                        className="px-6 py-5 cursor-pointer align-middle transition-colors group/variant hover:bg-purple-50/60"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setViewingVariants(p);
                                            setIsVariantsViewModalOpen(true);
                                        }}
                                    >
                                        {p.variants && p.variants.length > 0 ? (
                                            <div className="inline-flex items-center gap-1.5 rounded-full bg-purple-50 px-2.5 py-1 text-purple-700 ring-1 ring-purple-100 transition-transform group-hover/variant:-translate-y-0.5">
                                                <HiOutlineSwatch className="h-3.5 w-3.5 shrink-0 text-purple-500" />
                                                <span className="text-[12px] font-medium whitespace-nowrap">
                                                    {p.variants.length} Variant{p.variants.length > 1 ? 's' : ''}
                                                </span>
                                            </div>
                                        ) : (
                                            <span className="text-[12px] font-medium text-slate-400">No variants</span>
                                        )}
                                    </td>

                                    {/* Category Column */}
                                    <td className="px-6 py-5 align-middle">
                                        <span
                                            className="inline-block max-w-full rounded-full bg-slate-100 px-3 py-1 text-[12px] font-medium text-slate-700 ring-1 ring-slate-200 truncate"
                                            title={p.categoryId?.name || 'N/A'}
                                        >
                                            {p.categoryId?.name || 'N/A'}
                                        </span>
                                    </td>

                                    {/* Subcategory Column */}
                                    <td className="px-6 py-5 align-middle">
                                        <span
                                            className="inline-block max-w-full rounded-full bg-slate-50 px-3 py-1 text-[12px] font-medium text-slate-600 ring-1 ring-slate-100 truncate"
                                            title={p.subcategoryId?.name || 'N/A'}
                                        >
                                            {p.subcategoryId?.name || 'N/A'}
                                        </span>
                                    </td>


                                    {/* Status Column */}
                                    <td className="px-4 py-5 text-center align-middle whitespace-nowrap">
                                        <div className="flex flex-col items-center gap-1">
                                            <StatusBadge status={p.status} stock={p.stock} />
                                            <ApprovalBadge approvalStatus={p.approvalStatus} />
                                        </div>
                                    </td>

                                    {/* Actions Column */}
                                    <td className="px-4 py-5 text-center align-middle">
                                        <div className="flex items-center justify-center gap-2">
                                            <button
                                                onClick={() => handleModerationAction(p, 'approve')}
                                                disabled={moderatingActionId === `approve:${p._id}`}
                                                className="flex h-9 w-9 shrink-0 items-center justify-center hover:bg-emerald-50 hover:text-emerald-600 rounded-xl transition-all text-slate-400 shadow-sm ring-1 ring-slate-100 disabled:opacity-60"
                                                title="Approve product"
                                            >
                                                <HiOutlineCheckCircle className="h-4 w-4" />
                                            </button>
                                            <button
                                                onClick={() => handleModerationAction(p, 'reject')}
                                                disabled={moderatingActionId === `reject:${p._id}`}
                                                className="flex h-9 w-9 shrink-0 items-center justify-center hover:bg-amber-50 hover:text-amber-600 rounded-xl transition-all text-slate-400 shadow-sm ring-1 ring-slate-100 disabled:opacity-60"
                                                title="Reject product"
                                            >
                                                <HiOutlineXMark className="h-4 w-4" />
                                            </button>
                                            <button
                                                onClick={() => openModal(p)}
                                                className="flex h-9 w-9 shrink-0 items-center justify-center hover:bg-white hover:text-primary rounded-xl transition-all text-slate-400 shadow-sm ring-1 ring-slate-100"
                                            >
                                                <HiOutlinePencilSquare className="h-4 w-4" />
                                            </button>
                                            <button
                                                onClick={() => (setItemToDelete(p), setIsDeleteModalOpen(true))}
                                                className="flex h-9 w-9 shrink-0 items-center justify-center hover:bg-rose-50 hover:text-rose-600 rounded-xl transition-all text-slate-400 shadow-sm ring-1 ring-slate-100"
                                            >
                                                <HiOutlineTrash className="h-4 w-4" />
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <div className="px-6 py-3 border-t border-slate-100">
                    <Pagination
                        page={page}
                        totalPages={Math.ceil(total / pageSize) || 1}
                        total={total}
                        pageSize={pageSize}
                        onPageChange={(p) => fetchProducts(p)}
                        onPageSizeChange={(newSize) => {
                            setPageSize(newSize);
                            setPage(1);
                        }}
                        loading={isLoading}
                    />
                </div>
            </Card>

            {/* Super Detailed Modal */}
            <AnimatePresence>
                {isProductModalOpen && (
                    <div
                        className="fixed inset-0 z-[100] flex items-center justify-center p-4 lg:p-12 overflow-hidden overscroll-contain touch-pan-y"
                        onWheelCapture={(e) => e.stopPropagation()}
                    >
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            className="fixed inset-0 bg-slate-900/40 backdrop-blur-md"
                            onClick={() => setIsProductModalOpen(false)}
                        />
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95, y: 10 }}
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.95, y: 10 }}
                            className="w-full max-w-5xl relative z-10 bg-white rounded-xl shadow-2xl overflow-hidden flex flex-col"
                        >
                            {/* Modal Header */}
                            <div className="flex items-center justify-between p-6 border-b border-slate-100">
                                <div className="flex items-center space-x-3">
                                    <div className="h-10 w-10 bg-slate-900 text-white rounded-xl flex items-center justify-center">
                                        <HiOutlineCube className="h-5 w-5" />
                                    </div>
                                    <div>
                                        <h3 className="admin-h3">
                                            Edit Product
                                        </h3>
                                        <div className="flex items-center space-x-2 mt-0.5">
                                            <Badge variant="primary" className="text-[7px] font-bold uppercase tracking-widest px-1">SYSTEM</Badge>
                                            <HiOutlineChevronRight className="h-2.5 w-2.5 text-slate-300" />
                                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{formData.sku || 'PENDING SKU'}</span>
                                        </div>
                                    </div>
                                </div>
                                <button onClick={() => setIsProductModalOpen(false)} className="p-2 hover:bg-slate-100 rounded-full transition-colors text-slate-400">
                                    <HiOutlineXMark className="h-5 w-5" />
                                </button>
                            </div>

                            <div className="flex flex-col lg:flex-row flex-1 min-h-0 min-h-[400px] max-h-[calc(100vh-200px)] overflow-hidden">
                                {/* Modal Sidebar Tabs */}
                                <div className="lg:w-1/4 bg-slate-50/50 border-r border-slate-100 p-4 space-y-1 overflow-y-auto overscroll-contain scrollbar-hide min-h-0">
                                    {[
                                        { id: 'general', label: 'General Info', icon: HiOutlineTag },
                                        { id: 'variants', label: 'Item Variants', icon: HiOutlineSwatch },
                                        { id: 'category', label: 'Groups', icon: HiOutlineFolderOpen },
                                        { id: 'media', label: 'Photos', icon: HiOutlinePhoto },
                                        { id: 'results', label: 'Results', icon: HiOutlineCheckCircle },
                                        { id: 'customTabs', label: 'Tab Sections', icon: HiOutlineSquaresPlus }
                                    ].map((tab) => (
                                        <button
                                            key={tab.id}
                                            onClick={() => setModalTab(tab.id)}
                                            className={cn(
                                                "w-full flex items-center space-x-3 px-4 py-3 rounded-xl text-xs font-bold transition-all",
                                                modalTab === tab.id
                                                    ? "bg-white text-primary shadow-sm ring-1 ring-slate-100"
                                                    : "text-slate-500 hover:bg-slate-100"
                                            )}
                                        >
                                            <tab.icon className="h-4 w-4" />
                                            <span>{tab.label}</span>
                                        </button>
                                    ))}

                                    <div className="pt-8 px-4">
                                        <div className="p-4 bg-brand-50 rounded-2xl border border-brand-100">
                                            <p className="text-[9px] font-bold text-brand-600 uppercase tracking-widest mb-1">Status</p>
                                            <select
                                                value={formData.status}
                                                onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                                                className="w-full bg-transparent border-none text-xs font-bold text-brand-700 outline-none p-0 cursor-pointer"
                                            >
                                                <option value="active">PUBLISHED</option>
                                                <option value="inactive">DRAFT</option>
                                                <option value="coming_soon">COMING SOON</option>
                                            </select>
                                        </div>
                                        <div className="mt-3 p-4 bg-brand-50 rounded-2xl border border-brand-100 flex items-center justify-between">
                                            <p className="text-[9px] font-bold text-brand-600 uppercase tracking-widest">Featured</p>
                                            <input
                                                type="checkbox"
                                                checked={formData.isFeatured}
                                                onChange={(e) => setFormData({ ...formData, isFeatured: e.target.checked })}
                                                className="h-4 w-4 rounded border-brand-300 text-primary focus:ring-primary"
                                            />
                                        </div>
                                    </div>
                                </div>

                                {/* Modal Content Area */}
                                <div className="flex-1 p-4 overflow-y-auto overscroll-contain touch-pan-y min-h-0">
                                    {modalTab === 'general' && (
                                        <div className="ds-section-spacing animate-in fade-in slide-in-from-right-2 duration-300">
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                                <div className="space-y-1.5 flex flex-col">
                                                    <label className="text-[9px] font-bold text-slate-400 uppercase tracking-widest ml-1">Product Title</label>
                                                    <input
                                                        value={formData.name}
                                                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                                        className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2"
                                                        placeholder="e.g. Premium Basmati Rice"
                                                    />
                                                </div>
                                                <div className="space-y-1.5 flex flex-col">
                                                    <label className="text-[9px] font-bold text-slate-400 uppercase tracking-widest ml-1">Web Address</label>
                                                    <div className="flex items-center bg-slate-50 rounded-xl px-4 py-2.5">
                                                        <span className="text-[10px] text-slate-400 font-bold mr-1">/product/</span>
                                                        <input
                                                            value={formData.slug}
                                                            onChange={(e) => setFormData({ ...formData, slug: e.target.value })}
                                                            className="flex-1 bg-transparent border-none text-sm text-slate-500 font-semibold outline-none"
                                                            placeholder="premium-basmati-rice"
                                                        />
                                                    </div>
                                                </div>
                                            </div>
                                            <div className="space-y-1.5 flex flex-col">
                                                <label className="text-[9px] font-bold text-slate-400 uppercase tracking-widest ml-1">About this item</label>
                                                <textarea
                                                    value={formData.description}
                                                    onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                                                    onWheel={(e) => e.stopPropagation()}
                                                    onTouchMove={(e) => e.stopPropagation()}
                                                    className="w-full px-4 py-3 bg-slate-100 border-none rounded-2xl text-sm font-semibold min-h-[160px] max-h-[260px] outline-none resize-none overflow-y-auto custom-scrollbar"
                                                    placeholder="Describe the item here..."
                                                />
                                            </div>
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                                <div className="space-y-1.5 flex flex-col">
                                                    <label className="text-[9px] font-bold text-slate-400 uppercase tracking-widest ml-1">Brand Name</label>
                                                    <input
                                                        value={formData.brand}
                                                        onChange={(e) => setFormData({ ...formData, brand: e.target.value })}
                                                        className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2"
                                                        placeholder="e.g. Amul"
                                                    />
                                                </div>
                                                <div className="space-y-1.5 flex flex-col">
                                                    <label className="text-[9px] font-bold text-slate-400 uppercase tracking-widest ml-1">Product Code</label>
                                                    <input
                                                        value={formData.sku}
                                                        onChange={(e) => setFormData({ ...formData, sku: e.target.value })}
                                                        className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-mono font-bold outline-none ring-primary/5 focus:ring-2"
                                                        placeholder="AUTO-GENERATED"
                                                    />
                                                </div>
                                            </div>
                                            <div className="space-y-1.5 flex flex-col">
                                                <label className="text-[9px] font-bold text-slate-400 uppercase tracking-widest ml-1">Offer Text</label>
                                                <input
                                                    value={formData.offerText}
                                                    onChange={(e) => setFormData({ ...formData, offerText: e.target.value })}
                                                    className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2"
                                                    placeholder="e.g. Buy 1 Get 1 Free, 10% Off"
                                                />
                                            </div>
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                                <div className="space-y-1.5 flex flex-col">
                                                    <label className="text-[9px] font-bold text-slate-400 uppercase tracking-widest ml-1">Marketed By</label>
                                                    <input
                                                        value={formData.marketedBy}
                                                        onChange={(e) => setFormData({ ...formData, marketedBy: e.target.value })}
                                                        className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2"
                                                        placeholder="e.g. Veenolex Consumer Private Limited..."
                                                    />
                                                </div>
                                                <div className="space-y-1.5 flex flex-col">
                                                    <label className="text-[9px] font-bold text-slate-400 uppercase tracking-widest ml-1">Manufactured By</label>
                                                    <input
                                                        value={formData.manufacturedBy}
                                                        onChange={(e) => setFormData({ ...formData, manufacturedBy: e.target.value })}
                                                        className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2"
                                                        placeholder="e.g. Indo Herbal Products..."
                                                    />
                                                </div>
                                            </div>
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                                <div className="space-y-1.5 flex flex-col">
                                                    <label className="text-[9px] font-bold text-slate-400 uppercase tracking-widest ml-1">Best Before</label>
                                                    <input
                                                        value={formData.bestBefore}
                                                        onChange={(e) => setFormData({ ...formData, bestBefore: e.target.value })}
                                                        className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2"
                                                        placeholder="e.g. 18 Months, 2 Years"
                                                    />
                                                </div>
                                                <div className="space-y-1.5 flex flex-col">
                                                    <label className="text-[9px] font-bold text-slate-400 uppercase tracking-widest ml-1">License No</label>
                                                    <input
                                                        value={formData.licenseNo}
                                                        onChange={(e) => setFormData({ ...formData, licenseNo: e.target.value })}
                                                        className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2"
                                                        placeholder="e.g. HIM/COS/20/305"
                                                    />
                                                </div>
                                            </div>
                                            <div className="space-y-1.5 flex flex-col">
                                                <label className="text-[9px] font-bold text-slate-400 uppercase tracking-widest ml-1">Key Ingredients</label>
                                                <input
                                                    value={formData.ingredients}
                                                    onChange={(e) => setFormData({ ...formData, ingredients: e.target.value })}
                                                    className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2"
                                                    placeholder="e.g. Shea Butter, Cocoa Butter, Glycerin (comma separated)"
                                                />
                                            </div>
                                        </div>
                                    )}

                                    {modalTab === 'category' && (
                                        <div className="ds-section-spacing animate-in fade-in slide-in-from-right-2 duration-300">
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                                <div className="space-y-1.5 flex flex-col">
                                                    <label className="text-[9px] font-bold text-slate-400 uppercase tracking-widest ml-1">Main Group (Header) <span className="text-rose-500">*</span></label>
                                                    <select
                                                        value={formData.header}
                                                        onChange={(e) => setFormData({ ...formData, header: e.target.value, categoryId: '', subcategoryId: '' })}
                                                        className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-bold outline-none cursor-pointer"
                                                    >
                                                        <option value="">Select Main Group</option>
                                                        {categories.map(h => <option key={h._id} value={h._id}>{h.name}</option>)}
                                                    </select>
                                                </div>
                                                <div className="space-y-1.5 flex flex-col">
                                                    <label className="text-[9px] font-bold text-slate-400 uppercase tracking-widest ml-1">Specific Category <span className="text-rose-500">*</span></label>
                                                    <select
                                                        value={formData.categoryId}
                                                        onChange={(e) => setFormData({ ...formData, categoryId: e.target.value, subcategoryId: '' })}
                                                        disabled={!formData.header}
                                                        className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-bold outline-none cursor-pointer disabled:opacity-50"
                                                    >
                                                        <option value="">Select Category</option>
                                                        {categories.find(h => h._id === formData.header)?.children?.map(c => (
                                                            <option key={c._id} value={c._id}>{c.name}</option>
                                                        ))}
                                                    </select>
                                                </div>
                                            </div>
                                            <div className="space-y-1.5 flex flex-col">
                                                <label className="text-[9px] font-bold text-slate-400 uppercase tracking-widest ml-1">Sub-Category <span className="text-rose-500">*</span></label>
                                                <select
                                                    value={formData.subcategoryId}
                                                    onChange={(e) => setFormData({ ...formData, subcategoryId: e.target.value })}
                                                    disabled={!formData.categoryId}
                                                    className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-bold outline-none cursor-pointer disabled:opacity-50"
                                                >
                                                    <option value="">Select Sub-Category</option>
                                                    {categories.find(h => h._id === formData.header)?.children?.find(c => c._id === formData.categoryId)?.children?.map(sc => (
                                                        <option key={sc._id} value={sc._id}>{sc.name}</option>
                                                    ))}
                                                </select>
                                            </div>
                                        </div>
                                    )}

                                    {modalTab === 'variants' && (
                                        <div className="space-y-6 animate-in fade-in slide-in-from-right-2 duration-300">
                                            <div className="flex items-center justify-between">
                                                <h4 className="text-sm font-bold text-slate-900">Product Variants</h4>
                                                <button
                                                    type="button"
                                                    onClick={() => setFormData({ ...formData, variants: [...formData.variants, { id: Date.now(), name: '', sellerPrice: '', price: '', salePrice: '', stock: '', sku: '', barcode: '' }] })}
                                                    className="rounded-xl bg-rose-50 px-4 py-2 text-[10px] font-bold uppercase tracking-widest text-rose-600 transition-colors hover:bg-rose-100"
                                                >
                                                    + ADD
                                                </button>
                                            </div>
                                            <div className="space-y-4">
                                                {formData.variants.map((v, i) => (
                                                    <div key={v.id} className="rounded-2xl border border-slate-200/80 bg-slate-50/90 p-4 sm:p-5 shadow-xs space-y-4 relative transition-all hover:border-slate-300">
                                                        {/* Top Bar: Variant Badge & Remove Action */}
                                                        <div className="flex items-center justify-between pb-2 border-b border-slate-200/60">
                                                            <div className="flex items-center gap-2">
                                                                <span className="px-2.5 py-1 bg-white border border-slate-200 text-slate-700 font-bold text-xs rounded-lg shadow-2xs flex items-center gap-1.5">
                                                                    <span>Variant #{i + 1}</span>
                                                                </span>
                                                                {v.name && (
                                                                    <span className="text-xs font-bold text-slate-500 truncate max-w-[200px]">
                                                                        — {v.name}
                                                                    </span>
                                                                )}
                                                            </div>

                                                            {formData.variants.length > 1 && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setFormData({ ...formData, variants: formData.variants.filter((_, idx) => idx !== i) })}
                                                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                                                                    title="Remove variant"
                                                                >
                                                                    <HiOutlineTrash className="h-4 w-4" />
                                                                    <span>Remove</span>
                                                                </button>
                                                            )}
                                                        </div>

                                                        {/* Row 1: Variant Name & SKU */}
                                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                                                            <div className="space-y-1">
                                                                <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider ml-1">Variant Name <span className="text-rose-500">*</span></label>
                                                                <input
                                                                    value={v.name}
                                                                    onChange={e => {
                                                                        const news = [...formData.variants];
                                                                        news[i].name = e.target.value;
                                                                        setFormData({ ...formData, variants: news });
                                                                    }}
                                                                    placeholder="e.g. 500g, 1kg, Pack of 2..."
                                                                    className="w-full px-3.5 py-2.5 bg-white ring-1 ring-slate-200 border-none rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-primary/20 transition-all"
                                                                />
                                                            </div>

                                                            <div className="space-y-1">
                                                                <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider ml-1">Product Code (SKU)</label>
                                                                <input
                                                                    value={v.sku}
                                                                    onChange={e => {
                                                                        const news = [...formData.variants];
                                                                        news[i].sku = e.target.value;
                                                                        setFormData({ ...formData, variants: news });
                                                                    }}
                                                                    placeholder="mango-001"
                                                                    className="w-full px-3.5 py-2.5 bg-white ring-1 ring-slate-200 border-none rounded-xl text-xs font-mono font-bold outline-none focus:ring-2 focus:ring-primary/20 transition-all"
                                                                />
                                                            </div>
                                                        </div>

                                                        {/* Row 2: Pricing & Stock (4 responsive columns) */}
                                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
                                                            <div className="space-y-1">
                                                                <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider ml-1">Seller Price</label>
                                                                <div className="relative">
                                                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">₹</span>
                                                                    <input
                                                                        type="number"
                                                                        value={v.sellerPrice ?? ''}
                                                                        onChange={e => {
                                                                            const news = [...formData.variants];
                                                                            news[i].sellerPrice = e.target.value;
                                                                            setFormData({ ...formData, variants: news });
                                                                        }}
                                                                        placeholder="400"
                                                                        className="w-full pl-7 pr-3 py-2.5 bg-white ring-1 ring-slate-200 border-none rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-primary/20 transition-all"
                                                                    />
                                                                </div>
                                                            </div>

                                                            <div className="space-y-1">
                                                                <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider ml-1">Regular Price <span className="text-rose-500">*</span></label>
                                                                <div className="relative">
                                                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">₹</span>
                                                                    <input
                                                                        type="number"
                                                                        value={v.price}
                                                                        onChange={e => {
                                                                            const news = [...formData.variants];
                                                                            news[i].price = e.target.value;
                                                                            setFormData({ ...formData, variants: news });
                                                                        }}
                                                                        placeholder="500"
                                                                        className="w-full pl-7 pr-3 py-2.5 bg-white ring-1 ring-slate-200 border-none rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-primary/20 transition-all"
                                                                    />
                                                                </div>
                                                            </div>

                                                            <div className="space-y-1">
                                                                <label className="text-[11px] font-bold text-brand-600 uppercase tracking-wider ml-1">Sale Price</label>
                                                                <div className="relative">
                                                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-brand-500">₹</span>
                                                                    <input
                                                                        type="number"
                                                                        value={v.salePrice}
                                                                        onChange={e => {
                                                                            const news = [...formData.variants];
                                                                            news[i].salePrice = e.target.value;
                                                                            setFormData({ ...formData, variants: news });
                                                                        }}
                                                                        placeholder="450"
                                                                        className="w-full pl-7 pr-3 py-2.5 bg-brand-50/70 ring-1 ring-brand-200 border-none rounded-xl text-xs font-bold text-brand-700 outline-none focus:ring-2 focus:ring-brand-300 transition-all"
                                                                    />
                                                                </div>
                                                            </div>

                                                            <div className="space-y-1">
                                                                <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider ml-1">Stock Qty <span className="text-rose-500">*</span></label>
                                                                <input
                                                                    type="number"
                                                                    value={v.stock}
                                                                    onChange={e => {
                                                                        const news = [...formData.variants];
                                                                        news[i].stock = e.target.value;
                                                                        setFormData({ ...formData, variants: news });
                                                                    }}
                                                                    placeholder="10"
                                                                    className="w-full px-3.5 py-2.5 bg-white ring-1 ring-slate-200 border-none rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-primary/20 transition-all"
                                                                />
                                                            </div>
                                                        </div>

                                                        {/* Row 3: Barcode Scanner & Generator */}
                                                        <div className="pt-3 border-t border-slate-200/60 flex flex-col md:flex-row items-stretch md:items-end gap-3">
                                                            <div className="flex-1 min-w-[180px] space-y-1">
                                                                <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider ml-1">Barcode Number</label>
                                                                <input
                                                                    value={v.barcode || ""}
                                                                    onChange={e => {
                                                                        const news = [...formData.variants];
                                                                        news[i].barcode = e.target.value;
                                                                        setFormData({ ...formData, variants: news });
                                                                    }}
                                                                    placeholder="Scan or type barcode..."
                                                                    className="w-full px-3.5 py-2 bg-white ring-1 ring-slate-200 border-none rounded-xl text-xs font-mono font-bold outline-none focus:ring-2 focus:ring-primary/20 transition-all"
                                                                />
                                                            </div>

                                                            <div className="flex flex-wrap items-center gap-2">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setActiveScanIndex(i);
                                                                        setIsScannerOpen(true);
                                                                    }}
                                                                    className="px-3.5 py-2 bg-emerald-600 text-white rounded-xl text-xs font-bold hover:bg-emerald-700 transition-all flex items-center justify-center gap-1.5 shadow-sm active:scale-95 cursor-pointer"
                                                                >
                                                                    Scan Barcode
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleGenerateBarcode(i)}
                                                                    className="px-3.5 py-2 bg-slate-200 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-300 transition-all flex items-center justify-center gap-1.5 active:scale-95 cursor-pointer"
                                                                >
                                                                    Generate
                                                                </button>
                                                                {v.barcode && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleDownloadBarcode(i)}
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

                                    {modalTab === 'media' && (
                                        <div className="ds-section-spacing animate-in fade-in slide-in-from-right-2 duration-300">
                                            <div className="space-y-3">
                                                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest ml-1">Main Cover Photo</label>
                                                <div className="flex flex-col md:flex-row items-start gap-6">
                                                    <div className="w-48 aspect-square rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 flex flex-col items-center justify-center group hover:border-primary hover:bg-primary/5 transition-all cursor-pointer overflow-hidden relative">
                                                        <input
                                                            type="file"
                                                            className="absolute inset-0 opacity-0 cursor-pointer z-10"
                                                            onChange={(e) => handleImageUpload(e, 'main')}
                                                        />
                                                        {formData.mainImage ? (
                                                            <img src={formData.mainImage} alt="Main Preview" className="w-full h-full object-contain p-2" />
                                                        ) : (
                                                            <div className="flex flex-col items-center">
                                                                <HiOutlinePhoto className="h-10 w-10 text-slate-200" />
                                                                <p className="text-[10px] text-slate-400 font-bold mt-2">UPLOAD</p>
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>

                                            <div className="space-y-3 pt-2">
                                                <div className="flex items-center justify-between gap-4">
                                                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest ml-1">Gallery Photos</label>
                                                    <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-900 text-white text-[10px] font-bold uppercase tracking-widest cursor-pointer hover:-translate-y-0.5 transition-all">
                                                        <HiOutlinePhoto className="h-4 w-4" />
                                                        <span>Add Photos</span>
                                                        <input
                                                            type="file"
                                                            multiple
                                                            accept="image/*"
                                                            className="hidden"
                                                            onChange={(e) => handleImageUpload(e, 'gallery')}
                                                        />
                                                    </label>
                                                </div>

                                                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
                                                    {(formData.galleryImages || []).length > 0 ? (
                                                        formData.galleryImages.map((image, index) => (
                                                            <div key={`${image}-${index}`} className="group relative aspect-square rounded-2xl overflow-hidden border border-slate-200 bg-slate-50 shadow-sm">
                                                                <img src={image} alt={`Gallery ${index + 1}`} className="h-full w-full object-contain p-2" />
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setFormData({
                                                                        ...formData,
                                                                        // Drop the pending file too, or a photo removed
                                                                        // before saving still gets uploaded.
                                                                        galleryImages: formData.galleryImages.filter((_, i) => i !== index),
                                                                        galleryFiles: (formData.galleryFiles || []).filter((_, i) => i !== index)
                                                                    })}
                                                                    className="absolute top-2 right-2 p-2 rounded-full bg-white/90 text-rose-500 shadow-md opacity-0 group-hover:opacity-100 transition-all"
                                                                >
                                                                    <HiOutlineTrash className="h-4 w-4" />
                                                                </button>
                                                            </div>
                                                        ))
                                                    ) : (
                                                        <div className="col-span-full rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-10 text-center">
                                                            <p className="text-xs font-medium text-slate-400">No gallery photos added yet.</p>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>

                                            <p className="text-[10px] text-slate-400 font-medium italic text-center pt-4 border-t border-slate-50 outline-none">
                                                Quick Tip: Multiple photos help users trust your products more!
                                            </p>
                                        </div>
                                    )}

                                    {modalTab === 'results' && (
                                        <div className="ds-section-spacing animate-in fade-in slide-in-from-right-2 duration-300">
                                            <div className="space-y-3">
                                                <div className="flex items-center justify-between gap-4">
                                                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest ml-1">Results Section Photos</label>
                                                    <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-900 text-white text-[10px] font-bold uppercase tracking-widest cursor-pointer hover:-translate-y-0.5 transition-all">
                                                        <HiOutlinePhoto className="h-4 w-4" />
                                                        <span>Add Photos</span>
                                                        <input
                                                            type="file"
                                                            multiple
                                                            accept="image/*"
                                                            className="hidden"
                                                            onChange={(e) => handleImageUpload(e, 'results')}
                                                        />
                                                    </label>
                                                </div>

                                                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
                                                    {(formData.resultImages || []).length > 0 ? (
                                                        formData.resultImages.map((image, index) => (
                                                            <div key={`${image}-${index}`} className="group relative aspect-square rounded-2xl overflow-hidden border border-slate-200 bg-slate-50 shadow-sm">
                                                                <img src={image} alt={`Result ${index + 1}`} className="h-full w-full object-contain p-2" />
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setFormData({
                                                                        ...formData,
                                                                        resultImages: formData.resultImages.filter((_, i) => i !== index),
                                                                        resultFiles: (formData.resultFiles || []).filter((_, i) => i !== index)
                                                                    })}
                                                                    className="absolute top-2 right-2 p-2 rounded-full bg-white/90 text-rose-500 shadow-md opacity-0 group-hover:opacity-100 transition-all"
                                                                >
                                                                    <HiOutlineTrash className="h-4 w-4" />
                                                                </button>
                                                            </div>
                                                        ))
                                                    ) : (
                                                        <div className="col-span-full rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-10 text-center">
                                                            <p className="text-xs font-medium text-slate-400">No results photos added yet.</p>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>

                                            <p className="text-[10px] text-slate-400 font-medium italic text-center pt-4 border-t border-slate-50 outline-none">
                                                Tip: Uploading results images will display them dynamically in the product benefits section.
                                            </p>
                                        </div>
                                    )}

                                    {modalTab === 'customTabs' && (
                                        <div className="ds-section-spacing animate-in fade-in slide-in-from-right-2 duration-300">
                                            <div className="flex justify-between items-center pb-4 border-b border-slate-100">
                                                <div>
                                                    <h3 className="text-sm font-black text-slate-800 uppercase tracking-wider">Tab Sections</h3>
                                                    <p className="text-[10px] text-slate-400 font-bold mt-1 uppercase tracking-wider">
                                                        Add custom tabs and content that will be displayed in the product details page (e.g., Key Ingredients, How to use).
                                                    </p>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setFormData({
                                                            ...formData,
                                                            tabbedSections: [
                                                                ...(formData.tabbedSections || []),
                                                                { title: '', content: '' }
                                                            ]
                                                        });
                                                    }}
                                                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 text-white text-[10px] font-bold uppercase tracking-widest cursor-pointer hover:-translate-y-0.5 transition-all h-9"
                                                >
                                                    <HiOutlinePlus className="h-4 w-4" /> Add Section
                                                </button>
                                            </div>

                                            {(formData.tabbedSections || []).length === 0 ? (
                                                <div className="text-center py-12 border border-dashed border-slate-200 rounded-2xl bg-slate-50/50">
                                                    <HiOutlineFolderOpen className="h-10 w-10 text-slate-300 mx-auto mb-3" />
                                                    <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">No custom tab sections yet</p>
                                                    <p className="text-[10px] text-slate-400 mt-1 mb-4">Click "Add Section" to create custom tabs for this product.</p>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setFormData({
                                                                ...formData,
                                                                tabbedSections: [{ title: '', content: '' }]
                                                            });
                                                        }}
                                                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-[10px] font-bold uppercase tracking-widest h-9"
                                                    >
                                                        Create First Section
                                                    </button>
                                                </div>
                                            ) : (
                                                <div className="space-y-6">
                                                    {(formData.tabbedSections || []).map((section, idx) => (
                                                        <div key={idx} className="p-5 border border-slate-200 rounded-2xl bg-slate-50/30 relative group space-y-4 shadow-sm">
                                                            <div className="absolute top-4 right-4 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setFormData({
                                                                            ...formData,
                                                                            tabbedSections: formData.tabbedSections.filter((_, i) => i !== idx)
                                                                        });
                                                                    }}
                                                                    className="p-1 h-auto text-rose-500 hover:bg-rose-50 rounded-lg"
                                                                >
                                                                    <HiOutlineTrash className="h-4 w-4" />
                                                                </button>
                                                            </div>

                                                            <div className="grid grid-cols-1 gap-4 text-left">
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
                                                                        className="w-full px-3 py-2 border border-slate-200 rounded-md text-xs font-semibold focus:outline-none focus:border-primary/50 bg-white"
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
                                                                        className="w-full px-3 py-2 border border-slate-200 rounded-md text-xs font-semibold focus:outline-none focus:border-primary/50 bg-white"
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

                            {/* Modal Footer */}
                            <div className="p-6 border-t border-slate-100 bg-slate-50/50 flex items-center justify-end gap-3">
                                <button
                                    onClick={() => setIsProductModalOpen(false)}
                                    className="px-6 py-2.5 rounded-xl text-xs font-bold text-slate-400 hover:bg-slate-100"
                                >
                                    CLOSE
                                </button>
                                <button
                                    onClick={handleSave}
                                    disabled={isSaving}
                                    className="bg-slate-900 text-white px-10 py-2.5 rounded-xl text-xs font-bold shadow-xl hover:-translate-y-0.5 transition-all disabled:opacity-50"
                                >
                                    {isSaving ? 'SAVING...' : 'SAVE CHANGES'}
                                </button>
                            </div>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>

            <Modal
                isOpen={isRejectModalOpen}
                onClose={() => {
                    if (moderatingActionId === `reject:${itemToReject?._id}`) return;
                    setIsRejectModalOpen(false);
                    setItemToReject(null);
                    setRejectionNote('');
                }}
                title="Reject Product"
                size="sm"
                footer={
                    <>
                        <button
                            type="button"
                            onClick={() => {
                                setIsRejectModalOpen(false);
                                setItemToReject(null);
                                setRejectionNote('');
                            }}
                            disabled={moderatingActionId === `reject:${itemToReject?._id}`}
                            className="px-4 py-2 text-xs font-bold text-slate-500 hover:text-slate-700 transition-colors disabled:opacity-50"
                        >
                            CANCEL
                        </button>
                        <button
                            type="button"
                            onClick={confirmReject}
                            disabled={moderatingActionId === `reject:${itemToReject?._id}`}
                            className="px-6 py-2 bg-rose-600 text-white rounded-xl text-xs font-bold shadow-lg shadow-rose-100 hover:bg-rose-700 transition-all active:scale-95 disabled:opacity-50"
                        >
                            {moderatingActionId === `reject:${itemToReject?._id}` ? 'REJECTING...' : 'REJECT PRODUCT'}
                        </button>
                    </>
                }
            >
                <div className="space-y-5 py-2">
                    <div className="rounded-2xl bg-rose-50 border border-rose-100 px-4 py-3">
                        <p className="text-xs font-black text-slate-900 line-clamp-2">
                            {itemToReject?.name || 'Selected product'}
                        </p>
                        <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-rose-500">
                            Rejection reason required
                        </p>
                    </div>
                    <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                            Reason for seller
                        </label>
                        <textarea
                            value={rejectionNote}
                            onChange={(e) => setRejectionNote(e.target.value)}
                            rows={5}
                            autoFocus
                            placeholder="Tell the seller what needs to be fixed before resubmitting..."
                            className="w-full resize-none rounded-2xl bg-slate-100 px-4 py-3 text-sm font-semibold text-slate-800 outline-none transition-all focus:ring-2 focus:ring-rose-100"
                        />
                    </div>
                </div>
            </Modal>

            {/* Delete Confirmation Modal */}
            <Modal
                isOpen={isDeleteModalOpen}
                onClose={() => setIsDeleteModalOpen(false)}
                title="Confirm Deletion"
                size="sm"
                footer={
                    <>
                        <button
                            onClick={() => setIsDeleteModalOpen(false)}
                            className="px-4 py-2 text-xs font-bold text-slate-500 hover:text-slate-700 transition-colors"
                        >
                            CANCEL
                        </button>
                        <button
                            onClick={confirmDelete}
                            className="px-6 py-2 bg-rose-600 text-white rounded-xl text-xs font-bold shadow-lg shadow-rose-100 hover:bg-rose-700 transition-all active:scale-95"
                        >
                            DELETE PRODUCT
                        </button>
                    </>
                }
            >
                <div className="flex flex-col items-center text-center py-4">
                    <div className="h-16 w-16 bg-rose-50 rounded-full flex items-center justify-center mb-4">
                        <HiOutlineExclamationCircle className="h-10 w-10 text-rose-500" />
                    </div>
                    <h3 className="text-lg font-black text-slate-900 mb-2 uppercase tracking-tight">Delete Product?</h3>
                    <p className="text-sm text-slate-500 font-medium">
                        Are you sure you want to delete <span className="font-bold text-slate-900">"{itemToDelete?.name}"</span>?
                        This action cannot be undone.
                    </p>
                </div>
            </Modal>

            {/* Bulk Delete Confirmation Modal */}
            <Modal
                isOpen={isBulkDeleteModalOpen}
                onClose={() => setIsBulkDeleteModalOpen(false)}
                title="Confirm Bulk Deletion"
                size="sm"
                footer={
                    <>
                        <button
                            onClick={() => setIsBulkDeleteModalOpen(false)}
                            className="px-4 py-2 text-xs font-bold text-slate-500 hover:text-slate-700 transition-colors"
                        >
                            CANCEL
                        </button>
                        <button
                            onClick={confirmBulkDelete}
                            className="px-6 py-2 bg-rose-600 text-white rounded-xl text-xs font-bold shadow-lg shadow-rose-100 hover:bg-rose-700 transition-all active:scale-95"
                        >
                            DELETE ({selectedItems.length}) PRODUCTS
                        </button>
                    </>
                }
            >
                <div className="flex flex-col items-center text-center py-4">
                    <div className="h-16 w-16 bg-rose-50 rounded-full flex items-center justify-center mb-4">
                        <HiOutlineExclamationCircle className="h-10 w-10 text-rose-500" />
                    </div>
                    <h3 className="text-lg font-black text-slate-900 mb-2 uppercase tracking-tight">Delete Selected Products?</h3>
                    <p className="text-sm text-slate-500 font-medium">
                        Are you sure you want to delete <span className="font-bold text-slate-900">{selectedItems.length} selected product(s)</span>?
                        This action cannot be undone.
                    </p>
                </div>
            </Modal>

            {/* Viewing Variants Modal */}
            <Modal
                isOpen={isVariantsViewModalOpen}
                onClose={() => setIsVariantsViewModalOpen(false)}
                title="Product Variants Details"
                size="lg"
            >
                <div className="py-2">
                    <div className="flex items-center gap-4 mb-6 p-4 bg-slate-50 rounded-2xl border border-slate-100">
                        <div className="h-16 w-16 bg-white rounded-xl shadow-sm overflow-hidden flex items-center justify-center border border-slate-100">
                            {viewingVariants?.mainImage || viewingVariants?.images?.[0] || viewingVariants?.galleryImages?.[0] ? (
                                <img src={viewingVariants.mainImage || viewingVariants.images?.[0] || viewingVariants.galleryImages?.[0]} alt="" className="h-full w-full object-contain p-1" />
                            ) : (
                                <HiOutlineCube className="h-8 w-8 text-slate-200" />
                            )}
                        </div>
                        <div>
                            <h3 className="text-lg font-black text-slate-900 leading-tight">{viewingVariants?.name}</h3>
                            <div className="flex items-center gap-2 mt-1">
                                <Badge variant="primary" className="text-[8px] font-bold uppercase tracking-widest px-1.5 py-0.5">{viewingVariants?.categoryId?.name || 'Category'}</Badge>
                                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Master SKU: {viewingVariants?.sku || viewingVariants?._id?.slice(-6).toUpperCase() || 'N/A'}</span>
                            </div>
                        </div>
                    </div>

                    <div className="overflow-hidden rounded-2xl border border-slate-100 shadow-sm bg-white">
                        <table className="w-full text-left">
                            <thead>
                                <tr className="bg-slate-50/50 border-b border-slate-100">
                                    <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">Variant Specification</th>
                                    <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest text-center">Unit Price</th>
                                    <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest text-center">Available Stock</th>
                                    <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest text-right">Variant SKU</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-50">
                                {viewingVariants?.variants?.map((v, idx) => (
                                    <tr key={idx} className="hover:bg-slate-50/30 transition-all cursor-default">
                                        <td className="px-6 py-4">
                                            <div className="flex flex-col">
                                                <span className="text-xs font-black text-slate-700 group-hover:text-primary transition-colors">{v.name}</span>
                                                <span className="text-[9px] text-slate-400 font-bold uppercase tracking-widest mt-0.5">Variation {idx + 1}</span>
                                            </div>
                                        </td>
                                        <td className="px-6 py-4 text-center">
                                            <div className="flex flex-col items-center">
                                                <span className={cn("text-xs font-bold", v.salePrice > 0 ? "text-slate-400 line-through scale-90" : "text-slate-900")}>₹{v.price}</span>
                                                {v.salePrice > 0 && <span className="text-xs font-bold text-brand-600">₹{v.salePrice}</span>}
                                            </div>
                                        </td>
                                        <td className="px-6 py-4 text-center">
                                            <Badge variant={v.stock === 0 ? "rose" : v.stock <= 10 ? "amber" : "emerald"} className="text-[10px] font-black uppercase tracking-widest px-2 shadow-sm">
                                                {v.stock === 0 ? 'OUT OF STOCK' : `${v.stock} UNITS`}
                                            </Badge>
                                        </td>
                                        <td className="px-6 py-4 text-right">
                                            <span className="text-[10px] font-bold text-slate-400 font-mono tracking-tighter uppercase bg-slate-100 px-2 py-1 rounded-lg">
                                                {v.sku || 'N/A'}
                                            </span>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    <div className="mt-8 flex justify-end">
                        <button
                            onClick={() => setIsVariantsViewModalOpen(false)}
                            className="bg-slate-900 text-white px-8 py-3 rounded-2xl text-[10px] font-black uppercase tracking-widest shadow-xl hover:-translate-y-0.5 transition-all active:scale-95"
                        >
                            CLOSE VIEWER
                        </button>
                    </div>
                </div>
            </Modal>
            <QRScannerModal
                isOpen={isScannerOpen}
                onClose={() => {
                    setIsScannerOpen(false);
                    setActiveScanIndex(null);
                }}
                onScan={handleBarcodeScan}
            />
            <ProductSellersDrawer
                isOpen={isSellersDrawerOpen}
                onClose={() => setIsSellersDrawerOpen(false)}
                product={selectedProductForSellers}
            />
        </div>
    );
};

export default ProductManagement;

