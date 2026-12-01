// Ultimate Order Intelligence Dossier
import React, { useState, useEffect } from 'react';
import { generateDeliveryInvoice } from '@/utils/generateDeliveryInvoice';
import { useSettings } from '@core/context/SettingsContext';
import { useParams, useNavigate } from 'react-router-dom';
import Card from '@shared/components/ui/Card';
import Badge from '@shared/components/ui/Badge';
import { adminApi, adminOrdersApi } from '../services/adminApi';
import {
    ChevronLeft,
    Box,
    Truck,
    User,
    Building2,
    Calendar,
    Clock,
    ShoppingBag,
    Printer,
    Download,
    Mail,
    Phone,
    Copy,
    CreditCard,
    AlertCircle,
    Package,
    Navigation,
    Store,
    Info,
    MapPin,
    Trash2,
    Edit2
} from 'lucide-react';
import Modal from '@shared/components/ui/Modal';
import { cn } from '@/lib/utils';
import { useToast } from '@shared/components/ui/Toast';
import { formatArrivalText } from '@shared/utils/deliveryTime';
import { formatOrderAddress, getOrderAddressCoords } from '@shared/utils/orderAddress';
import { getOrderPaymentStatus, PAYMENT_STATUS_TONE_CLASSES } from '@shared/utils/paymentStatus';

const OrderDetail = () => {
    const { orderId } = useParams();
    const navigate = useNavigate();
    const { showToast } = useToast();
    const { settings } = useSettings();
    const [order, setOrder] = useState(null);
    const [isLoading, setIsLoading] = useState(true);
    const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
    const [isDeleting, setIsDeleting] = useState(false);
    const [isEditCustomerModalOpen, setIsEditCustomerModalOpen] = useState(false);
    const [isSavingCustomer, setIsSavingCustomer] = useState(false);
    const [editCustomerForm, setEditCustomerForm] = useState({
        name: '',
        phone: '',
        address: ''
    });

    const openEditCustomerModal = () => {
        setEditCustomerForm({
            name: order.customerName || order.address?.name || order.customer?.name || '',
            phone: order.customerPhone || order.address?.phone || order.customer?.phone || '',
            address: order.customerAddress || (typeof order.address === 'string' ? order.address : (order.address?.address || order.address?.text || ''))
        });
        setIsEditCustomerModalOpen(true);
    };

    const handleSaveCustomerDetails = async (e) => {
        e.preventDefault();
        try {
            setIsSavingCustomer(true);
            const res = await adminOrdersApi.updateOrderCustomerDetails(order.orderId || order._id, {
                name: editCustomerForm.name.trim(),
                phone: editCustomerForm.phone.trim(),
                address: editCustomerForm.address.trim()
            });
            showToast("Customer details updated successfully", "success");
            setIsEditCustomerModalOpen(false);
            if (res.data?.data || res.data?.order) {
                const updatedOrder = res.data.data || res.data.order;
                setOrder(prev => ({ ...prev, ...updatedOrder }));
            } else {
                fetchDetail();
            }
        } catch (err) {
            showToast(err.response?.data?.message || "Failed to update customer details", "error");
        } finally {
            setIsSavingCustomer(false);
        }
    };

    const handleDeleteOrder = async () => {
        if (!order) return;
        setIsDeleting(true);
        try {
            await adminOrdersApi.deleteOrder(order.orderId || order._id);
            showToast(`Order #${order.orderId} deleted successfully`, "success");
            navigate("/admin/orders/all");
        } catch (err) {
            showToast(err.response?.data?.message || "Failed to delete order", "error");
        } finally {
            setIsDeleting(false);
        }
    };

    const fetchDetail = async () => {
        setIsLoading(true);
        try {
            const response = await adminApi.getOrderDetails(orderId);
            if (response.data.success) {
                setOrder(response.data.result);
            }
        } catch (error) {
            showToast("Failed to load order details", "error");
        } finally {
            setIsLoading(false);
        }
    };

    const handleStatusUpdate = async (newStatus) => {
        try {
            await adminApi.updateOrderStatus(orderId, { status: newStatus });
            showToast(`Order status updated to ${newStatus}`, "success");
            fetchDetail(); // Refresh data
        } catch (error) {
            console.error("Failed to update status:", error);
            showToast("Failed to update status", "error");
        }
    };

    useEffect(() => {
        if (orderId) {
            fetchDetail();
        }
    }, [orderId]);

    const getStatusStyles = (status) => {
        switch (status.toLowerCase()) {
            case 'pending': return 'bg-amber-100 text-amber-600 border-amber-200';
            case 'confirmed': return 'bg-brand-100 text-brand-600 border-brand-200';
            case 'packed': return 'bg-brand-100 text-brand-600 border-brand-200';
            case 'out_for_delivery': return 'bg-purple-100 text-purple-600 border-purple-200';
            case 'delivered': return 'bg-brand-100 text-brand-600 border-brand-200';
            case 'cancelled': return 'bg-rose-100 text-rose-600 border-rose-200';
            default: return 'bg-slate-100 text-slate-600 border-slate-200';
        }
    };

    const copyToClipboard = (text, label) => {
        if (!text) return;
        navigator.clipboard.writeText(text);
        showToast(`${label} copied to internal clipboard`, 'success');
    };

    const handlePrintInvoice = async () => {
        if (!order) return;
        showToast("Generating PDF Invoice...", "info");
        try {
            const resolvedAddress = order.customerAddress || deliveryAddress || (typeof order.address === 'string' ? order.address : (order.address?.text || ''));
            await generateDeliveryInvoice({
                ...order,
                customerName: order.customerName || order.address?.name,
                customerPhone: order.customerPhone || order.address?.phone,
                deliveryAddress: resolvedAddress,
                address: resolvedAddress,
            }, settings);
            showToast("Invoice downloaded successfully", "success");
        } catch (error) {
            console.error("PDF generation failed:", error);
            showToast("Failed to generate PDF", "error");
        }
    };

    if (isLoading) {
        return (
            <div className="min-h-[400px] flex flex-col items-center justify-center gap-4">
                <div className="h-12 w-12 border-4 border-fuchsia-600 border-t-transparent rounded-full animate-spin"></div>
                <p className="text-xs font-black text-slate-400 uppercase tracking-[4px]">Accessing Intelligence...</p>
            </div>
        );
    }

    if (!order) {
        return (
            <div className="min-h-[400px] flex flex-col items-center justify-center gap-4 text-center p-8">
                <AlertCircle className="h-16 w-16 text-rose-200" />
                <h2 className="text-xl font-black text-slate-900 uppercase">Order Node Not Found</h2>
                <button onClick={() => navigate(-1)} className="ds-btn ds-btn-md bg-slate-900 text-white mt-4">Return to List</button>
            </div>
        );
    }

    // The address the customer ordered to, as stored on the order. Empty when
    // the order carries no real address (older orders kept a placeholder).
    const deliveryAddress = formatOrderAddress(order.address);
    const deliveryCoords = getOrderAddressCoords(order.address);

    return (
        <div className="ds-section-spacing animate-in fade-in slide-in-from-bottom-4 duration-700 pb-12">
            {/* Control Bar */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 px-1">
                <div className="flex items-center gap-4">
                    <button
                        onClick={() => navigate(-1)}
                        className="p-3 bg-white ring-1 ring-slate-200 rounded-2xl hover:bg-slate-50 transition-all text-slate-400 group"
                    >
                        <ChevronLeft className="h-5 w-5 group-hover:-translate-x-1 transition-transform" />
                    </button>
                    <div>
                        <div className="flex items-center gap-3">
                            <h1 className="text-2xl font-black text-slate-900 uppercase tracking-tight">Order #{order.orderId}</h1>
                            <div className="relative inline-block w-44">
                                <select
                                    value={order.status}
                                    onChange={(e) => handleStatusUpdate(e.target.value)}
                                    className={cn(
                                        "w-full text-[10px] pl-3 pr-8 py-1.5 rounded-xl font-black uppercase tracking-widest border appearance-none cursor-pointer focus:ring-2 focus:ring-offset-1 transition-all outline-none shadow-sm",
                                        getStatusStyles(order.status)
                                    )}
                                >
                                    <option value="pending">Pending</option>
                                    <option value="confirmed">Confirmed</option>
                                    <option value="packed">Packed</option>
                                    <option value="out_for_delivery">Out for Delivery</option>
                                    <option value="delivered">Delivered</option>
                                    <option value="cancelled">Cancelled</option>
                                </select>
                                <Info className="absolute right-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 pointer-events-none opacity-60" />
                            </div>
                        </div>
                        <p className="text-[11px] font-bold text-slate-400 mt-1 uppercase tracking-widest flex items-center gap-2">
                            <Calendar className="h-3.5 w-3.5" />
                            {new Date(order.createdAt).toLocaleDateString()} • <Clock className="h-3.5 w-3.5 ml-1" /> {new Date(order.createdAt).toLocaleTimeString()}
                        </p>
                        {formatArrivalText(order.deliveryEta) && !['DELIVERED', 'CANCELLED'].includes(order.workflowStatus) && (
                            <p className="text-xs font-bold text-slate-600 mt-1">
                                Customer sees: {formatArrivalText(order.deliveryEta)}
                                {order.deliveryEta?.confidence === 'estimate' ? ' (estimate)' : ''}
                            </p>
                        )}
                    </div>
                </div>
                <div className="flex items-center gap-3">
                    <button 
                        onClick={handlePrintInvoice}
                        className="flex items-center gap-2 px-5 py-3 bg-white ring-1 ring-slate-200 text-slate-700 rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-slate-50 transition-all shadow-sm"
                    >
                        <Printer className="h-4 w-4 text-slate-400" />
                        Print Invoice
                    </button>
                    <button 
                        onClick={() => setIsDeleteModalOpen(true)}
                        className="flex items-center gap-2 px-5 py-3 bg-white ring-1 ring-rose-200 text-rose-600 rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-rose-50 transition-all shadow-sm"
                    >
                        <Trash2 className="h-4 w-4 text-rose-500" />
                        Delete Order
                    </button>
                </div>

            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Left Column */}
                <div className="lg:col-span-2 space-y-6 min-w-0">
                    {/* Items Section */}
                    <Card className="border-none shadow-xl ring-1 ring-slate-100 bg-white rounded-xl overflow-hidden">
                        <div className="p-6 border-b border-slate-50 bg-slate-50/30 flex items-center justify-between">
                            <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest flex items-center gap-3">
                                <Box className="h-4 w-4 text-brand-500" />
                                Items in Order
                            </h3>
                            <Badge className="bg-brand-50 text-brand-700 border-none text-[9px] font-black">{order.items.length} ITEMS</Badge>
                        </div>
                        <div className="p-0 overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="bg-slate-50/50">
                                        <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">Product Node</th>
                                        <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest text-center">Unit Price</th>
                                        <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest text-center">Qty</th>
                                        <th className="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest text-right">Aggregate</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-50">
                                    {order.items.map((item) => (
                                        <tr key={item._id} className="group hover:bg-slate-50/30 transition-all">
                                            <td className="px-6 py-5">
                                                <div className="flex items-center gap-4">
                                                    <div className="h-14 w-14 bg-slate-50 rounded-2xl flex items-center justify-center ds-h1 shadow-inner border border-slate-100 group-hover:scale-110 transition-transform overflow-hidden">
                                                        {item.image ? (
                                                            <img src={item.image} alt="" className="w-full h-full object-cover" />
                                                        ) : (
                                                            <Package className="h-6 w-6 text-slate-200" />
                                                        )}
                                                    </div>
                                                    <div>
                                                        <h4 className="text-sm font-black text-slate-900">{item.name}</h4>
                                                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">ID: {item.product?._id || item.product}</p>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-6 py-5 text-center text-sm font-bold text-slate-600">₹{item.price}</td>
                                            <td className="px-6 py-5 text-center">
                                                <span className="bg-slate-100 px-3 py-1 rounded-lg text-xs font-black text-slate-700">x{item.quantity}</span>
                                            </td>
                                            <td className="px-6 py-5 text-right text-sm font-black text-slate-900">₹{item.price * item.quantity}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        <div className="p-4 bg-slate-50/50 flex flex-col items-end gap-3 text-right">
                            <div className="flex items-center justify-between w-full max-w-[240px]">
                                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Subtotal</span>
                                <span className="text-sm font-black text-slate-700">₹{order.pricing?.subtotal || 0}</span>
                            </div>
                            <div className="flex items-center justify-between w-full max-w-[240px]">
                                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Delivery Fee</span>
                                <span className="text-sm font-bold text-brand-600">₹{order.pricing?.deliveryFee || 0}</span>
                            </div>
                            <div className="h-px w-full max-w-[240px] bg-slate-200 my-2" />
                            <div className="flex items-center justify-between w-full max-w-[240px]">
                                <span className="text-xs font-black text-slate-900 uppercase tracking-tight">Total Payable</span>
                                <span className="text-2xl font-black text-fuchsia-600">₹{order.pricing?.total || 0}</span>
                            </div>
                        </div>
                    </Card>

                    {/* Shop Details */}
                    <Card className="border-none shadow-xl ring-1 ring-slate-100 bg-white rounded-2xl p-6">
                        <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-6 flex items-center gap-2">
                            <Store className="h-4 w-4" />
                            Shop Node Information
                        </h4>
                        <div className="flex items-center gap-4">
                            <div className="h-16 w-16 bg-orange-50 rounded-2xl flex items-center justify-center ds-h2 font-black text-orange-600 uppercase">
                                {order.seller?.shopName?.[0] || 'S'}
                            </div>
                            <div className="text-left">
                                <h3 className="text-lg font-black text-slate-900 leading-tight">{order.seller?.shopName || 'Unknown Shop'}</h3>
                                <p className="text-xs font-bold text-brand-600 uppercase tracking-tighter">Verified Anchor Partner</p>
                                <p className="text-[10px] font-bold text-slate-400 mt-1 uppercase tracking-widest">OWNER: {order.seller?.name}</p>
                            </div>
                        </div>
                    </Card>

                    {/* Logistical Nodes */}
                    <Card className="border-none shadow-xl ring-1 ring-slate-100 bg-white rounded-xl p-6">
                        <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest mb-8 flex items-center gap-3">
                            <Navigation className="h-4 w-4 text-brand-500" />
                            Logistical Real-time State
                        </h3>
                        <div className="space-y-6 relative ml-4">
                            <div className="absolute top-0 bottom-0 left-[7.5px] w-0.5 bg-slate-100" />
                            <div className="flex gap-6 relative">
                                <div className="h-4 w-4 rounded-full ring-4 ring-white z-10 mt-1 bg-brand-500 shadow-lg shadow-brand-200" />
                                <div className="flex-1 pb-4">
                                    <div className="flex items-center justify-between mb-1">
                                        <h4 className="text-xs font-black uppercase tracking-tight text-slate-900">
                                            Status: {order.status.replace(/_/g, ' ')}
                                        </h4>
                                        <span className="text-[10px] font-bold text-slate-400 uppercase">{new Date(order.updatedAt).toLocaleTimeString()}</span>
                                    </div>
                                    <p className="text-[11px] font-bold text-slate-400 leading-relaxed italic">"System verified current logistical state as {order.status}."</p>
                                </div>
                            </div>
                        </div>
                    </Card>
                </div>

                {/* Right Column */}
                <div className="space-y-6 min-w-0">
                    {/* Customer Node */}
                    <Card className="border-none shadow-xl ring-1 ring-slate-100 bg-white rounded-2xl p-6">
                        <div className="flex items-center justify-between mb-6">
                            <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                                <User className="h-4 w-4" />
                                Customer Node Information
                            </h4>
                            <button
                                type="button"
                                onClick={openEditCustomerModal}
                                className="px-2.5 py-1 text-[11px] font-bold text-brand-600 bg-brand-50 hover:bg-brand-100 rounded-lg transition-all flex items-center gap-1"
                            >
                                <Edit2 className="h-3 w-3" />
                                Edit Details
                            </button>
                        </div>
                        <div className="flex items-center gap-4">
                            <img
                                src="https://cdn-icons-png.flaticon.com/512/149/149071.png"
                                alt=""
                                className="h-14 w-14 sm:h-16 sm:w-16 shrink-0 rounded-2xl bg-slate-50 ring-2 ring-white shadow-sm object-cover"
                            />
                            <div className="text-left min-w-0">
                                <h3 className="text-lg font-black text-slate-900 leading-tight break-words">
                                    {order.customerName || order.address?.name || order.customer?.name}
                                </h3>
                                <p
                                    className="text-xs font-bold text-slate-400 truncate"
                                    title={order.customer?._id}
                                >
                                    Node ID: {order.customer?._id}
                                </p>
                            </div>
                        </div>
                        <div className="space-y-6 text-left mt-6">
                            <div className="flex flex-col gap-2 min-w-0">
                                <span className="text-[10px] font-bold text-slate-400 flex items-center gap-3 min-w-0">
                                    <Mail className="h-3.5 w-3.5 shrink-0" />
                                    <span className="truncate" title={order.customer?.email}>
                                        {order.customer?.email || "—"}
                                    </span>
                                </span>
                                <span className="text-[10px] font-bold text-slate-400 flex items-center gap-3 min-w-0">
                                    <Phone className="h-3.5 w-3.5 shrink-0" />
                                    <span className="truncate">{order.customerPhone || order.address?.phone || order.customer?.phone || "—"}</span>
                                </span>
                            </div>
                            <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100">
                                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-1">
                                    <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                                        Delivery Address
                                    </span>
                                    {deliveryCoords && (
                                        <button
                                            type="button"
                                            onClick={() =>
                                                window.open(
                                                    `https://www.google.com/maps/dir/?api=1&destination=${deliveryCoords.lat},${deliveryCoords.lng}`,
                                                    "_blank",
                                                )
                                            }
                                            className="inline-flex shrink-0 items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold text-primary hover:bg-primary/5 transition-colors"
                                        >
                                            <MapPin className="h-3 w-3" />
                                            Open in Maps
                                        </button>
                                    )}
                                </div>
                                {order.customerAddress || deliveryAddress ? (
                                    <p className="text-xs font-bold text-slate-600 leading-relaxed break-words">
                                        {order.customerAddress || deliveryAddress}
                                    </p>
                                ) : (
                                    <p className="text-xs font-bold text-slate-400 leading-relaxed italic">
                                        No delivery address was captured for this order.
                                    </p>
                                )}
                            </div>
                            {order.address?.type === "Other" &&
                                (order.address?.name || order.address?.phone) && (
                                    <div className="p-4 bg-brand-50 rounded-2xl border border-brand-100 space-y-2">
                                        <div className="flex items-center justify-between gap-2 mb-1">
                                            <span className="text-[10px] font-black text-brand-700 uppercase tracking-widest">
                                                Recipient (Order For Someone Else)
                                            </span>
                                        </div>
                                        <p className="text-xs font-black text-slate-800">
                                            {order.address?.name}
                                        </p>
                                        {order.address?.phone && (
                                            <p className="text-[11px] font-bold text-brand-700 flex items-center gap-2">
                                                <Phone className="h-3.5 w-3.5" />
                                                {order.address.phone}
                                            </p>
                                        )}
                                    </div>
                                )}
                        </div>
                    </Card>

                    {/* Rider Section */}
                    <Card className="border-none shadow-xl ring-1 ring-slate-100 bg-white rounded-xl p-6 text-left">
                        <div className="flex flex-col gap-4">
                            <div className="flex items-center justify-between">
                                <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                                    <Truck className="h-3.5 w-3.5" /> Logistical Agent
                                </h4>
                                <Badge variant={order.deliveryBoy ? "success" : "secondary"} className="text-[8px] font-black uppercase tracking-widest">
                                    {order.deliveryBoy ? "ASSIGNED" : "UNASSIGNED"}
                                </Badge>
                            </div>
                            <div className="flex items-center gap-3 mt-2">
                                <div className="h-10 w-10 bg-slate-50 border border-slate-100 rounded-xl flex items-center justify-center text-slate-300 overflow-hidden">
                                    {order.deliveryBoy ? (
                                        <div className="h-full w-full flex items-center justify-center font-black text-slate-400 bg-brand-50 ds-h3">{order.deliveryBoy.name.charAt(0)}</div>
                                    ) : (
                                        <User className="h-5 w-5" />
                                    )}
                                </div>
                                <div>
                                    <h5 className="text-sm font-black text-slate-900">{order.deliveryBoy?.name || "Pending Rider Assignment"}</h5>
                                    <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">CONTACT: {order.deliveryBoy?.phone || "N/A"}</p>
                                </div>
                            </div>
                        </div>
                    </Card>

                    {/* Payment Vector */}
                    <Card className="border-none shadow-xl ring-1 ring-slate-100 bg-white rounded-2xl overflow-hidden text-left">
                        <div className="p-6 bg-slate-900 text-white">
                            <h4 className="text-[10px] font-black uppercase tracking-widest flex items-center gap-2 text-white">
                                <CreditCard className="h-4 w-4 text-brand-400" />
                                Payment Vector
                            </h4>
                        </div>
                        <div className="p-4 space-y-6">
                            {(() => {
                                const paymentStatus = getOrderPaymentStatus(order);
                                return (
                                    <div className="bg-slate-50 p-4 rounded-2xl space-y-2">
                                        <div className="flex justify-between items-center">
                                            <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Payment Status</span>
                                            <span
                                                className={cn(
                                                    "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[9px] font-black uppercase tracking-wider whitespace-nowrap",
                                                    PAYMENT_STATUS_TONE_CLASSES[paymentStatus.tone] || PAYMENT_STATUS_TONE_CLASSES.neutral
                                                )}
                                            >
                                                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                                                {paymentStatus.label}
                                            </span>
                                        </div>
                                        {paymentStatus.detail && (
                                            <p className="text-[11px] font-bold text-slate-500 leading-snug">{paymentStatus.detail}</p>
                                        )}
                                    </div>
                                );
                            })()}
                            <div className="flex items-center justify-between px-2">
                                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">TXN Hash</span>
                                <div className="flex items-center gap-2">
                                    <span className="text-[10px] font-black text-slate-700 truncate max-w-[100px]">{order.payment?.transactionId || 'N/A'}</span>
                                    <button onClick={() => copyToClipboard(order.payment?.transactionId, 'Transaction ID')} className="p-1.5 hover:bg-slate-50 rounded-md text-slate-300"><Copy className="h-3 w-3" /></button>
                                </div>
                            </div>
                            <div className="flex items-center justify-between px-2">
                                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Gateway Method</span>
                                <span className="text-[10px] font-black uppercase tracking-widest text-slate-900">
                                    {(() => {
                                        const raw = (order.paymentMode || order.posPaymentMethod || order.payment?.method || '').toString().toUpperCase();
                                        if (raw.includes('COD') || raw.includes('CASH')) return 'COD';
                                        if (raw.includes('ONLINE') || raw.includes('UPI') || raw.includes('CARD') || raw.includes('RAZORPAY') || raw.includes('PHONEPE')) return 'ONLINE';
                                        if (raw.includes('WALLET')) return 'WALLET';
                                        if (raw.includes('CREDIT')) return 'CREDIT';
                                        return order.payment?.method ? order.payment.method.toUpperCase() : 'ONLINE';
                                    })()}
                                </span>
                            </div>
                            {Number(order.codAdvance?.amount || 0) > 0 && order.codAdvance?.status !== 'NONE' && (
                                <div className="flex items-center justify-between px-2">
                                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">COD Advance</span>
                                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-900">
                                        ₹{order.codAdvance.amount} · {String(order.codAdvance.status).replace(/_/g, ' ')}
                                    </span>
                                </div>
                            )}
                        </div>
                    </Card>

                    {/* Intelligence Notes */}
                    <Card className="border-none shadow-xl ring-1 ring-amber-100 bg-amber-50/30 rounded-xl p-6 text-left">
                        <h4 className="text-[10px] font-black text-amber-900 uppercase tracking-widest mb-4 flex items-center gap-2">
                            <Info className="h-4 w-4" />
                            Intelligence Notes
                        </h4>
                        <p className="text-xs font-bold text-amber-800 leading-relaxed italic">
                            "{order.cancelReason ? `Cancellation Payload: ${order.cancelReason}` : `Delivery window scheduled for ${order.timeSlot}. Instructions: Follow local logistical protocols.`}"
                        </p>
                    </Card>
                </div>
            </div>

            {/* Delete Order Confirmation Modal */}
            <Modal
                isOpen={isDeleteModalOpen}
                onClose={() => setIsDeleteModalOpen(false)}
                title="Delete Order"
            >
                <div className="space-y-4">
                    <div className="flex items-center gap-3 p-4 bg-rose-50 rounded-2xl border border-rose-100">
                        <div className="p-2.5 bg-rose-100 text-rose-600 rounded-xl flex-shrink-0">
                            <Trash2 className="h-5 w-5" />
                        </div>
                        <div>
                            <h4 className="text-sm font-black text-rose-950">
                                Permanently delete order #{order.orderId}?
                            </h4>
                            <p className="text-xs font-semibold text-rose-700/80 mt-0.5">
                                Customer: {order.customer?.name || order.customerName || 'Customer'} • Amount: ₹{order.pricing?.total?.toLocaleString() || 0}
                            </p>
                        </div>
                    </div>

                    <p className="text-xs font-medium text-slate-600 leading-relaxed">
                        Are you sure you want to remove this order from the system? This action permanently deletes the order record and cannot be undone.
                    </p>

                    <div className="flex gap-3 pt-2">
                        <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => setIsDeleteModalOpen(false)}
                            className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl text-xs font-bold transition-all"
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            disabled={isDeleting}
                            onClick={handleDeleteOrder}
                            className="flex-1 py-3 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all disabled:opacity-50 shadow-md shadow-rose-200"
                        >
                            {isDeleting ? "Deleting..." : "Delete Order"}
                        </button>
                    </div>
                </div>
            </Modal>

            {/* Edit Customer Details Modal */}
            <Modal
                isOpen={isEditCustomerModalOpen}
                onClose={() => setIsEditCustomerModalOpen(false)}
                title="Edit Customer Details"
            >
                <form onSubmit={handleSaveCustomerDetails} className="space-y-4">
                    <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">Customer / Recipient Name</label>
                        <input
                            type="text"
                            value={editCustomerForm.name}
                            onChange={(e) => setEditCustomerForm(prev => ({ ...prev, name: e.target.value }))}
                            className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none focus:border-brand-500"
                            placeholder="Customer Name"
                            required
                        />
                    </div>
                    <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">Phone Number</label>
                        <input
                            type="text"
                            value={editCustomerForm.phone}
                            onChange={(e) => setEditCustomerForm(prev => ({ ...prev, phone: e.target.value }))}
                            className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none focus:border-brand-500"
                            placeholder="Phone Number"
                        />
                    </div>
                    <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">Delivery Address</label>
                        <textarea
                            rows={3}
                            value={editCustomerForm.address}
                            onChange={(e) => setEditCustomerForm(prev => ({ ...prev, address: e.target.value }))}
                            className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none focus:border-brand-500 resize-none"
                            placeholder="Delivery Address"
                        />
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                        <button
                            type="button"
                            onClick={() => setIsEditCustomerModalOpen(false)}
                            className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition-colors"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={isSavingCustomer}
                            className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-black hover:bg-slate-800 transition-colors shadow-md disabled:opacity-50"
                        >
                            {isSavingCustomer ? "Saving..." : "Save Details"}
                        </button>
                    </div>
                </form>
            </Modal>
        </div>
    );
};

export default OrderDetail;
