import crypto from "crypto";
import mongoose from "mongoose";

import Order from "../models/order.js";
import CheckoutGroup from "../models/checkoutGroup.js";
import Payment from "../models/payment.js";
import PaymentWebhookEvent from "../models/paymentWebhookEvent.js";
import {
  COD_ADVANCE_STATUS,
  ORDER_PAYMENT_STATUS,
  PAYMENT_ATTEMPT_EVENT,
  PAYMENT_PURPOSE,
} from "../constants/finance.js";
import {
  PAYMENT_EVENT_SOURCE,
  PAYMENT_STATUS,
  canTransitionPaymentStatus,
} from "../constants/payment.js";
import {
  handleCodAdvanceFinance,
  handleOnlineOrderFinance,
} from "./finance/orderFinanceService.js";
import { DEFAULT_SELLER_TIMEOUT_MS, WORKFLOW_STATUS } from "../constants/orderWorkflow.js";
import { afterPlaceOrderV2 } from "./orderWorkflowService.js";
import {
  ADMIN_FULFILLER,
  getFulfillmentWarehouse,
} from "./fulfillmentRoutingService.js";
import { releaseReservedStockForOrder } from "./stockService.js";
import { emitNotificationEvent } from "../modules/notifications/notification.emitter.js";
import { NOTIFICATION_EVENTS } from "../modules/notifications/notification.constants.js";
import logger from "./logger.js";
import { getActivePaymentProvider } from "./payment/providerRegistry.js";

const MAX_MERCHANT_ORDER_ID_LENGTH = 63;

function sanitizeGatewayPayload(payload = {}) {
  return {
    merchantOrderId: payload.merchantOrderId,
    transactionId: payload.transactionId,
    amount: payload.amount,
    state: payload.state,
    responseCode: payload.responseCode,
    paymentMode: payload.paymentMode,
    meta: payload.meta || {},
  };
}

function sanitizeMerchantOrderIdPart(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function buildGatewayMerchantOrderId(publicOrderRef, attemptCount = 1) {
  const normalizedBase = sanitizeMerchantOrderIdPart(publicOrderRef) || "ORDER";
  const suffix = `-A${Math.max(1, Number(attemptCount) || 1)}`;
  const maxBaseLength = MAX_MERCHANT_ORDER_ID_LENGTH - suffix.length;
  const truncatedBase = normalizedBase.slice(0, Math.max(1, maxBaseLength));
  return `${truncatedBase}${suffix}`;
}

function toOrderLookup(orderRef) {
  if (!orderRef) return null;
  const trimmed = String(orderRef).trim();
  if (!trimmed) return null;
  if (mongoose.Types.ObjectId.isValid(trimmed)) {
    return {
      $or: [{ _id: new mongoose.Types.ObjectId(trimmed) }, { orderId: trimmed }],
    };
  }
  return { orderId: trimmed };
}

function extractCheckoutGroupId(orderRef) {
  const trimmed = String(orderRef || "").trim().toUpperCase();
  if (!trimmed) return null;
  if (trimmed.startsWith("CHK-") || trimmed.startsWith("CG-")) {
    return trimmed;
  }
  return null;
}

async function resolvePaymentTarget(orderRef) {
  const checkoutGroupId = extractCheckoutGroupId(orderRef);
  if (checkoutGroupId) {
    const checkoutGroup = await CheckoutGroup.findOne({ checkoutGroupId }).lean();
    if (!checkoutGroup) {
      const err = new Error("Checkout group not found");
      err.statusCode = 404;
      throw err;
    }
    let orders = await Order.find({ checkoutGroupId })
      .sort({ checkoutGroupIndex: 1, createdAt: 1 });

    if (orders.length === 0) {
      const fallbackClauses = [];
      if (Array.isArray(checkoutGroup.orderIds) && checkoutGroup.orderIds.length > 0) {
        fallbackClauses.push({ _id: { $in: checkoutGroup.orderIds } });
      }
      if (Array.isArray(checkoutGroup.publicOrderIds) && checkoutGroup.publicOrderIds.length > 0) {
        fallbackClauses.push({ orderId: { $in: checkoutGroup.publicOrderIds } });
      }

      if (fallbackClauses.length > 0) {
        orders = await Order.find({ $or: fallbackClauses })
          .sort({ checkoutGroupIndex: 1, createdAt: 1 });
      }
    }

    if (orders.length === 0) {
      const err = new Error("Checkout group has no orders");
      err.statusCode = 404;
      throw err;
    }
    return {
      checkoutGroupId,
      checkoutGroup,
      orders,
      primaryOrder: orders[0],
      publicOrderRef: checkoutGroupId,
    };
  }

  const query = toOrderLookup(orderRef);
  if (!query) {
    const err = new Error("orderRef is required");
    err.statusCode = 400;
    throw err;
  }

  const order = await Order.findOne(query);
  if (!order) {
    const err = new Error("Order not found");
    err.statusCode = 404;
    throw err;
  }

  if (order.checkoutGroupId) {
    const orders = await Order.find({ checkoutGroupId: order.checkoutGroupId })
      .sort({ checkoutGroupIndex: 1, createdAt: 1 });
    const checkoutGroup = await CheckoutGroup.findOne({
      checkoutGroupId: order.checkoutGroupId,
    }).lean();
    return {
      checkoutGroupId: order.checkoutGroupId,
      checkoutGroup,
      orders: orders.length > 0 ? orders : [order],
      primaryOrder: order,
      publicOrderRef: order.checkoutGroupId,
    };
  }

  return {
    checkoutGroupId: null,
    checkoutGroup: null,
    orders: [order],
    primaryOrder: order,
    publicOrderRef: order.orderId,
  };
}

function isCodAdvancePending(order) {
  return order?.paymentMode === "COD" && order?.codAdvance?.status === COD_ADVANCE_STATUS.PENDING;
}

function validatePaymentEligibility(target, userId) {
  if (!target?.orders?.length) {
    const err = new Error("Order not found");
    err.statusCode = 404;
    throw err;
  }

  for (const order of target.orders) {
    if (String(order.customer) !== String(userId)) {
      const err = new Error("You are not allowed to pay for this order");
      err.statusCode = 403;
      throw err;
    }
    if (order.paymentMode !== "ONLINE" && !isCodAdvancePending(order)) {
      const err = new Error("Payment is allowed only for ONLINE orders or a pending COD advance");
      err.statusCode = 400;
      throw err;
    }
    if (
      order.status === "cancelled" ||
      order.workflowStatus === WORKFLOW_STATUS.CANCELLED ||
      order.status === "delivered" ||
      order.workflowStatus === WORKFLOW_STATUS.DELIVERED
    ) {
      const err = new Error("Payment is not allowed for this checkout state");
      err.statusCode = 409;
      throw err;
    }
    if (order.paymentStatus === ORDER_PAYMENT_STATUS.PAID) {
      const err = new Error("Order is already paid");
      err.statusCode = 409;
      throw err;
    }
    if (order.paymentStatus === ORDER_PAYMENT_STATUS.REFUNDED) {
      const err = new Error("Order payment has already been refunded");
      err.statusCode = 409;
      throw err;
    }
  }
}

function getPayableAmountPaise(target) {
  // COD orders only pay their advance online; the rest is cash on delivery.
  const amountRupees = target.orders.reduce(
    (sum, order) =>
      sum +
      (order?.paymentMode === "COD"
        ? Number(order?.codAdvance?.amount || 0)
        : Number(order?.paymentBreakdown?.grandTotal ?? order?.pricing?.total ?? 0)),
    0,
  );
  if (!Number.isFinite(amountRupees) || amountRupees <= 0) {
    const err = new Error("Unable to determine payable amount for this checkout");
    err.statusCode = 400;
    throw err;
  }
  return Math.round(amountRupees * 100);
}


async function transitionPaymentState(payment, {
  nextStatus,
  source,
  reason = "",
  gatewayPaymentId = null,
  rawGatewayResponse = null,
}) {
  const currentStatus = payment.status || PAYMENT_STATUS.CREATED;
  if (currentStatus === nextStatus) {
    if (gatewayPaymentId && !payment.gatewayPaymentId) {
      payment.gatewayPaymentId = gatewayPaymentId;
    }
    if (rawGatewayResponse) {
      payment.rawGatewayResponse = {
        ...(payment.rawGatewayResponse || {}),
        ...sanitizeGatewayPayload(rawGatewayResponse),
      };
    }
    await payment.save();
    return payment;
  }

  if (!canTransitionPaymentStatus(currentStatus, nextStatus)) {
    const err = new Error(`Invalid payment transition ${currentStatus} -> ${nextStatus}`);
    err.statusCode = 409;
    throw err;
  }

  payment.status = nextStatus;
  if (gatewayPaymentId) payment.gatewayPaymentId = gatewayPaymentId;
  if (rawGatewayResponse) {
    payment.rawGatewayResponse = {
      ...(payment.rawGatewayResponse || {}),
      ...sanitizeGatewayPayload(rawGatewayResponse),
    };
  }
  payment.statusHistory.push({
    fromStatus: currentStatus,
    toStatus: nextStatus,
    source,
    reason,
    changedAt: new Date(),
  });
  if (nextStatus === PAYMENT_STATUS.CAPTURED) {
    payment.capturedAt = new Date();
  } else if (nextStatus === PAYMENT_STATUS.FAILED) {
    payment.failedAt = new Date();
    payment.failureReason = reason || payment.failureReason;
  } else if (nextStatus === PAYMENT_STATUS.REFUNDED) {
    payment.refundedAt = new Date();
  }
  await payment.save();
  return payment;
}

async function moveOrderToSellerPendingAfterPayment(orderId) {
  const now = new Date();
  // Warehouse orders get the (longer) admin accept window.
  const pendingOrder = await Order.findById(orderId).select("fulfilledBy").lean();
  const windowMs =
    pendingOrder?.fulfilledBy === ADMIN_FULFILLER
      ? (await getFulfillmentWarehouse()).adminAcceptTimeoutMs
      : DEFAULT_SELLER_TIMEOUT_MS();
  const sellerPendingUntil = new Date(now.getTime() + windowMs);
  const updatedOrder = await Order.findOneAndUpdate(
    {
      _id: orderId,
      workflowVersion: { $gte: 2 },
      workflowStatus: WORKFLOW_STATUS.CREATED,
      paymentMode: { $in: ["ONLINE", "COD"] },
    },
    {
      $set: {
        workflowStatus: WORKFLOW_STATUS.SELLER_PENDING,
        sellerPendingExpiresAt: sellerPendingUntil,
        expiresAt: sellerPendingUntil,
        // Paid: the reserved stock is now a sale, not a hold that can lapse.
        "stockReservation.status": "COMMITTED",
        "stockReservation.expiresAt": null,
      },
    },
    { new: true },
  );
  if (updatedOrder) {
    void afterPlaceOrderV2(updatedOrder).catch((error) => {
      logger.warn("afterPlaceOrderV2 failed", {
        scope: "moveOrderToSellerPendingAfterPayment",
        orderId: updatedOrder.orderId,
        orderObjectId: updatedOrder._id?.toString?.(),
        error: error.message,
      });
    });
  }
}

async function getRelatedOrdersForPayment(payment) {
  if (Array.isArray(payment.orderIds) && payment.orderIds.length > 0) {
    return Order.find({ _id: { $in: payment.orderIds } })
      .sort({ checkoutGroupIndex: 1, createdAt: 1 });
  }
  if (payment.checkoutGroupId) {
    return Order.find({ checkoutGroupId: payment.checkoutGroupId })
      .sort({ checkoutGroupIndex: 1, createdAt: 1 });
  }
  if (payment.order) {
    const order = await Order.findById(payment.order);
    return order ? [order] : [];
  }
  return [];
}

async function updateCheckoutGroupPaymentStatus(checkoutGroupId, nextStatus, purpose) {
  if (!checkoutGroupId) return;
  if (nextStatus === PAYMENT_STATUS.CAPTURED && purpose === PAYMENT_PURPOSE.COD_ADVANCE) {
    // Advance paid: the rest is still cash on delivery.
    await CheckoutGroup.updateOne(
      { checkoutGroupId },
      {
        $set: {
          status: "CREATED",
          paymentStatus: ORDER_PAYMENT_STATUS.PENDING_CASH_COLLECTION,
          "stockReservation.status": "COMMITTED",
        },
      },
    );
    return;
  }
  if (nextStatus === PAYMENT_STATUS.CAPTURED) {
    await CheckoutGroup.updateOne(
      { checkoutGroupId },
      {
        $set: {
          status: "PAID",
          paymentStatus: ORDER_PAYMENT_STATUS.PAID,
          "stockReservation.status": "COMMITTED",
        },
      },
    );
    return;
  }
  if (nextStatus === PAYMENT_STATUS.FAILED || nextStatus === PAYMENT_STATUS.CANCELLED) {
    await CheckoutGroup.updateOne(
      { checkoutGroupId },
      {
        $set: {
          status: "CANCELLED",
          paymentStatus: ORDER_PAYMENT_STATUS.FAILED,
          "stockReservation.status": "RELEASED",
          "stockReservation.releasedAt": new Date(),
        },
      },
    );
    return;
  }
  if (nextStatus === PAYMENT_STATUS.REFUNDED) {
    await CheckoutGroup.updateOne(
      { checkoutGroupId },
      {
        $set: {
          paymentStatus: ORDER_PAYMENT_STATUS.REFUNDED,
          status: "CANCELLED",
        },
      },
    );
  }
}

async function handleOrderSideEffectsFromPaymentStatus(payment, nextStatus, reason) {
  const orders = await getRelatedOrdersForPayment(payment);
  if (!orders.length) return;

  if (nextStatus === PAYMENT_STATUS.CAPTURED) {
    const isCodAdvance = payment.purpose === PAYMENT_PURPOSE.COD_ADVANCE;
    for (const order of orders) {
      const financeArgs = {
        actorId: null,
        transactionId: payment.gatewayPaymentId || "",
        metadata: {
          paymentId: payment._id.toString(),
          checkoutGroupId: payment.checkoutGroupId || null,
        },
      };
      if (isCodAdvance) {
        await handleCodAdvanceFinance(order._id, { ...financeArgs, paymentId: payment._id });
      } else {
        await handleOnlineOrderFinance(order._id, financeArgs);
      }
      await moveOrderToSellerPendingAfterPayment(order._id);
      emitNotificationEvent(NOTIFICATION_EVENTS.PAYMENT_SUCCESS, {
        orderId: order.orderId,
        checkoutGroupId: payment.checkoutGroupId,
        customerId: order.customer,
        userId: order.customer,
        sellerId: order.seller,
      });

      emitNotificationEvent(NOTIFICATION_EVENTS.NEW_ORDER, {
        orderId: order.orderId,
        sellerId: order.seller,
      });
    }
    await updateCheckoutGroupPaymentStatus(payment.checkoutGroupId, nextStatus, payment.purpose);
    return;
  }

  if (nextStatus === PAYMENT_STATUS.FAILED || nextStatus === PAYMENT_STATUS.CANCELLED) {
    const session = await mongoose.startSession();
    try {
      session.startTransaction();
      for (const order of orders) {
        const orderForUpdate = await Order.findById(order._id, null, { session });
        if (
          orderForUpdate &&
          orderForUpdate.workflowStatus === WORKFLOW_STATUS.CREATED &&
          orderForUpdate.status !== "cancelled"
        ) {
          await releaseReservedStockForOrder(orderForUpdate, {
            session,
            reason: reason || "Payment failed",
          });
          orderForUpdate.status = "cancelled";
          orderForUpdate.orderStatus = "cancelled";
          orderForUpdate.workflowStatus = WORKFLOW_STATUS.CANCELLED;
          orderForUpdate.cancelledBy = "system";
          orderForUpdate.cancelReason = reason || "Payment failed";
          orderForUpdate.paymentStatus = ORDER_PAYMENT_STATUS.FAILED;
          if (orderForUpdate.codAdvance?.status === COD_ADVANCE_STATUS.PENDING) {
            orderForUpdate.codAdvance.status = COD_ADVANCE_STATUS.FAILED;
          }
          await orderForUpdate.save({ session });
        }
      }
      await session.commitTransaction();
    } catch (error) {
      await session.abortTransaction();
      throw error;
    } finally {
      session.endSession();
    }
    await updateCheckoutGroupPaymentStatus(payment.checkoutGroupId, nextStatus);
    for (const order of orders) {
      emitNotificationEvent(NOTIFICATION_EVENTS.ORDER_CANCELLED, {
        orderId: order.orderId,
        checkoutGroupId: payment.checkoutGroupId,
        customerId: order.customer,
        userId: order.customer,
        sellerId: order.seller,
        customerMessage: "Order was cancelled because payment failed.",
        sellerMessage: `Order #${order.orderId} was cancelled because payment failed.`,
      });
    }
    return;
  }

  if (nextStatus === PAYMENT_STATUS.REFUNDED) {
    await Order.updateMany(
      { _id: { $in: orders.map((order) => order._id) } },
      {
        $set: {
          paymentStatus: ORDER_PAYMENT_STATUS.REFUNDED,
          "payment.status": "refunded",
        },
      },
    );
    await updateCheckoutGroupPaymentStatus(payment.checkoutGroupId, nextStatus);
    for (const order of orders) {
      emitNotificationEvent(NOTIFICATION_EVENTS.REFUND_COMPLETED, {
        orderId: order.orderId,
        checkoutGroupId: payment.checkoutGroupId,
        customerId: order.customer,
        userId: order.customer,
        sellerId: order.seller,
      });
    }
    return;
  }

  // Still unsettled (CREATED / PENDING / AUTHORIZED): nothing to record on
  // the orders, which keep their unpaid status from placement (CREATED
  // online, ADVANCE_PENDING for a COD advance). Writing CREATED here made
  // the reconciliation job overwrite a COD order's ADVANCE_PENDING, and
  // would undo the CANCELLED / FAILED an unpaid order gets when it expires.
}

const PAYMENT_ATTEMPT_EVENT_FROM_CLIENT = {
  DISMISSED: PAYMENT_ATTEMPT_EVENT.CANCELLED,
  FAILED: PAYMENT_ATTEMPT_EVENT.FAILED,
};

/**
 * Records what the checkout page saw happen to an online payment attempt:
 * the gateway declined it (`FAILED`) or the customer closed the payment
 * window (`DISMISSED`). Only orders still waiting for this payment are
 * marked; they stay payable until their reservation expires. A failure is
 * not overwritten by a later close, so the admin still sees that the
 * customer tried to pay.
 */
export async function recordPaymentAttemptEvent({
  gatewayOrderId,
  event,
  reason = "",
  userId,
}) {
  const lastEvent = PAYMENT_ATTEMPT_EVENT_FROM_CLIENT[String(event || "").toUpperCase()];
  if (!lastEvent) {
    const err = new Error("event must be DISMISSED or FAILED");
    err.statusCode = 400;
    throw err;
  }

  const payment = await Payment.findOne({ gatewayOrderId });
  if (!payment) {
    const err = new Error("Payment attempt not found");
    err.statusCode = 404;
    throw err;
  }
  if (String(payment.customer) !== String(userId)) {
    const err = new Error("Not authorized to update this payment");
    err.statusCode = 403;
    throw err;
  }

  const orderIds = payment.orderIds?.length ? payment.orderIds : [payment.order];
  const filter = {
    _id: { $in: orderIds },
    workflowStatus: WORKFLOW_STATUS.CREATED,
    paymentStatus: {
      $in: [ORDER_PAYMENT_STATUS.CREATED, ORDER_PAYMENT_STATUS.ADVANCE_PENDING],
    },
  };
  if (lastEvent === PAYMENT_ATTEMPT_EVENT.CANCELLED) {
    filter["paymentAttempt.lastEvent"] = { $ne: PAYMENT_ATTEMPT_EVENT.FAILED };
  }

  const result = await Order.updateMany(filter, {
    $set: {
      "paymentAttempt.lastEvent": lastEvent,
      "paymentAttempt.lastEventAt": new Date(),
      ...(lastEvent === PAYMENT_ATTEMPT_EVENT.FAILED
        ? { "paymentAttempt.failureReason": String(reason || "").slice(0, 300) || null }
        : {}),
    },
  });

  logger.info("payment_attempt_event_recorded", {
    gatewayOrderId,
    publicOrderId: payment.publicOrderId,
    event: lastEvent,
    ordersUpdated: result?.modifiedCount ?? 0,
  });

  return { event: lastEvent, ordersUpdated: result?.modifiedCount ?? 0 };
}

export async function createPaymentOrderForOrderRef({
  orderRef,
  userId,
  idempotencyKey = null,
  correlationId = null,
}) {
  const target = await resolvePaymentTarget(orderRef);
  validatePaymentEligibility(target, userId);
  const primaryOrder = target.primaryOrder;
  const paymentScopeQuery = target.checkoutGroupId
    ? { checkoutGroupId: target.checkoutGroupId }
    : { order: primaryOrder._id };

  const provider = getActivePaymentProvider();

  if (idempotencyKey) {
    const existingForKey = await Payment.findOne({
      ...paymentScopeQuery,
      idempotencyKey,
    });
    if (existingForKey && existingForKey.gatewayName === provider.providerName) {
      return {
        payment: existingForKey,
        redirectUrl: existingForKey.rawGatewayResponse?.redirectUrl,
        gatewayResponse: existingForKey.rawGatewayResponse,
        duplicate: true,
      };
    }
  }

  const existingOpenPayment = await Payment.findOne({
    ...paymentScopeQuery,
    status: {
      $in: [PAYMENT_STATUS.CREATED, PAYMENT_STATUS.PENDING],
    },
  }).sort({ createdAt: -1 });

  if (
    existingOpenPayment &&
    existingOpenPayment.gatewayName === provider.providerName &&
    existingOpenPayment.rawGatewayResponse?.redirectUrl &&
    (provider.providerName !== "RAZORPAY" || String(existingOpenPayment.gatewayOrderId).startsWith("order_"))
  ) {
    return {
      payment: existingOpenPayment,
      redirectUrl: existingOpenPayment.rawGatewayResponse.redirectUrl,
      gatewayResponse: existingOpenPayment.rawGatewayResponse,
      duplicate: true,
    };
  }

  const amountPaise = getPayableAmountPaise(target);
  const currency = String(primaryOrder?.paymentBreakdown?.currency || "INR").toUpperCase();
  const attemptCount = (await Payment.countDocuments(paymentScopeQuery)) + 1;
  const merchantOrderId = buildGatewayMerchantOrderId(
    target.checkoutGroupId || target.publicOrderRef || crypto.randomUUID(),
    attemptCount,
  );

  const redirectUrl = `${process.env.FRONTEND_URL}/payment-status?merchantOrderId=${merchantOrderId}`;

  const initResult = await provider.initiatePayment({
    merchantOrderId,
    amountPaise,
    redirectUrl,
  });

  const paymentData = {
    order: primaryOrder._id,
    orderIds: target.orders.map((order) => order._id),
    checkoutGroupId: target.checkoutGroupId || null,
    publicOrderId: target.publicOrderRef,
    customer: primaryOrder.customer,
    purpose: target.orders.some(isCodAdvancePending)
      ? PAYMENT_PURPOSE.COD_ADVANCE
      : PAYMENT_PURPOSE.ORDER_FULL,
    gatewayName: provider.providerName,
    gatewayOrderId: provider.providerName === "RAZORPAY" && initResult.gatewayResponse?.id ? initResult.gatewayResponse.id : merchantOrderId,
    amount: amountPaise,
    currency,
    status: PAYMENT_STATUS.PENDING,
    attemptCount,
    idempotencyKey: idempotencyKey || undefined,
    correlationId,
    rawGatewayResponse: {
      redirectUrl: initResult.redirectUrl,
      merchantOrderId: merchantOrderId,
      amount: amountPaise,
      ...(initResult.gatewayResponse || {}),
    },
    statusHistory: [
      {
        fromStatus: PAYMENT_STATUS.CREATED,
        toStatus: PAYMENT_STATUS.PENDING,
        source: PAYMENT_EVENT_SOURCE.SYSTEM,
        reason: `${provider.providerName} checkout initiated`,
      },
    ],
  };

  const payment = await Payment.create(paymentData);

  logger.info("payment_order_created", {
    correlationId,
    publicOrderId: payment.publicOrderId,
    paymentId: payment._id.toString(),
    gatewayOrderId: payment.gatewayOrderId,
    amount: payment.amount,
    redirectUrl: initResult.redirectUrl,
    provider: provider.providerName,
  });

  return { 
    payment, 
    redirectUrl: initResult.redirectUrl, 
    gatewayResponse: initResult.gatewayResponse, 
    duplicate: false 
  };
}

export async function verifyPhonePePaymentStatus({
  merchantOrderId,
  userId,
  correlationId = null,
}) {
  const payment = await Payment.findOne({ gatewayOrderId: merchantOrderId });
  if (!payment) {
    const err = new Error("Payment attempt not found");
    err.statusCode = 404;
    throw err;
  }

  // Security check: only the owner or admin can verify
  if (userId && String(payment.customer) !== String(userId)) {
      const err = new Error("Not authorized to verify this payment");
      err.statusCode = 403;
      throw err;
  }

  const provider = getActivePaymentProvider();
  const statusResp = await provider.getPaymentStatus({ merchantOrderId });
  const nextStatus = provider.mapStatusToInternal(statusResp.state);

  await transitionPaymentState(payment, {
    nextStatus,
    source: PAYMENT_EVENT_SOURCE.CLIENT_VERIFY,
    reason: `${provider.providerName} status check: ${statusResp.state}`,
    gatewayPaymentId: statusResp.transactionId,
    rawGatewayResponse: statusResp.gatewayResponse,
  });

  await handleOrderSideEffectsFromPaymentStatus(
    payment,
    nextStatus,
    statusResp.responseCode || statusResp.state,
  );

  payment.correlationId = correlationId || payment.correlationId;
  await payment.save();

  logger.info("payment_status_verified", {
    correlationId,
    merchantOrderId,
    status: nextStatus,
    provider: provider.providerName,
  });

  return {
    payment,
    status: nextStatus,
  };
}

export async function processPhonePeWebhook({
  rawBody,
  authorization,
  correlationId = null,
}) {
  const provider = getActivePaymentProvider();

  const isValid = await provider.validateWebhook({ rawBody, authorization });
  if (!isValid) {
    const err = new Error("Invalid webhook signature");
    err.statusCode = 401;
    throw err;
  }

  const decoded = await provider.decodeWebhookPayload({ rawBody });

  const eventId = decoded.eventId;
  const payloadHash = crypto
    .createHash("sha256")
    .update(JSON.stringify(decoded.raw))
    .digest("hex");
  const eventType = decoded.state || "unknown";

  try {
    await PaymentWebhookEvent.create({
      eventId,
      gatewayName: provider.providerName,
      eventType,
      payloadHash,
    });
  } catch (error) {
    if (error?.code === 11000) {
      return { duplicate: true, accepted: true };
    }
    throw error;
  }

  const merchantOrderId = decoded.merchantOrderId;
  const payment = await Payment.findOne({ gatewayOrderId: merchantOrderId });
  if (!payment) {
    return { accepted: true, ignored: true, reason: "Payment attempt not found" };
  }

  const nextStatus = provider.mapStatusToInternal(decoded.state);
  await transitionPaymentState(payment, {
    nextStatus,
    source: PAYMENT_EVENT_SOURCE.WEBHOOK,
    reason: `${provider.providerName} webhook: ${decoded.state}`,
    gatewayPaymentId: decoded.transactionId,
    rawGatewayResponse: decoded.raw,
  });

  payment.correlationId = correlationId || payment.correlationId;
  await payment.save();

  await PaymentWebhookEvent.updateOne(
    { eventId },
    {
      $set: {
        payment: payment._id,
        publicOrderId: payment.publicOrderId,
      },
    },
  );

  await handleOrderSideEffectsFromPaymentStatus(
    payment,
    nextStatus,
    decoded.responseCode || decoded.state,
  );

  return {
    accepted: true,
    duplicate: false,
    paymentStatus: nextStatus,
    publicOrderId: payment.publicOrderId,
  };
}

export async function verifyRazorpaySignatureAndStatus({
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
  userId,
  correlationId = null,
}) {
  // Validate signature (if provided, otherwise skip to direct status check on reconciliation/fallback)
  if (razorpaySignature) {
    const secret = process.env.RAZORPAY_KEY_SECRET;
    const shasum = crypto.createHmac("sha256", secret);
    shasum.update(`${razorpayOrderId}|${razorpayPaymentId}`);
    const digest = shasum.digest("hex");
    if (digest !== razorpaySignature) {
      const err = new Error("Invalid Razorpay payment signature");
      err.statusCode = 400;
      throw err;
    }
  }

  // Find the payment record (gatewayOrderId holds the Razorpay Order ID)
  const payment = await Payment.findOne({ gatewayOrderId: razorpayOrderId });
  if (!payment) {
    const err = new Error(`Payment record not found for Razorpay Order ID: ${razorpayOrderId}`);
    err.statusCode = 404;
    throw err;
  }

  // Security check: only the owner can verify
  if (userId && String(payment.customer) !== String(userId)) {
    const err = new Error("Not authorized to verify this payment");
    err.statusCode = 403;
    throw err;
  }

  const provider = getActivePaymentProvider();
  const statusResp = await provider.getPaymentStatus({ gatewayOrderId: razorpayOrderId });
  const nextStatus = provider.mapStatusToInternal(statusResp.state);

  await transitionPaymentState(payment, {
    nextStatus,
    source: PAYMENT_EVENT_SOURCE.CLIENT_VERIFY,
    reason: `Razorpay client verify callback: ${statusResp.state}`,
    gatewayPaymentId: razorpayPaymentId || statusResp.gatewayResponse?.payments?.[0]?.id || null,
    rawGatewayResponse: statusResp.gatewayResponse,
  });

  await handleOrderSideEffectsFromPaymentStatus(
    payment,
    nextStatus,
    statusResp.responseCode || statusResp.state,
  );

  payment.correlationId = correlationId || payment.correlationId;
  await payment.save();

  logger.info("payment_razorpay_verified", {
    correlationId,
    razorpayOrderId,
    status: nextStatus,
  });

  return {
    payment,
    status: nextStatus,
  };
}

export async function reconcilePaymentStatus(payment) {
  const provider = getActivePaymentProvider();
  const gatewayOrderId = payment.gatewayOrderId;

  logger.info(`Reconciling payment ${payment._id} via ${provider.providerName}`);

  const statusResp = await provider.getPaymentStatus({ gatewayOrderId });
  const nextStatus = provider.mapStatusToInternal(statusResp.state);

  await transitionPaymentState(payment, {
    nextStatus,
    source: PAYMENT_EVENT_SOURCE.SYSTEM,
    reason: `${provider.providerName} status reconciliation: ${statusResp.state}`,
    gatewayPaymentId: statusResp.gatewayResponse?.payments?.[0]?.id || null,
    rawGatewayResponse: statusResp.gatewayResponse,
  });

  await handleOrderSideEffectsFromPaymentStatus(
    payment,
    nextStatus,
    statusResp.responseCode || statusResp.state,
  );

  if (payment.reconciliationAttempts >= 20 && (nextStatus === PAYMENT_STATUS.PENDING || nextStatus === PAYMENT_STATUS.CREATED)) {
    logger.warn(`⚠️ Payment ${payment._id} exceeded max reconciliation attempts. Flagging for manual review.`);
    payment.rawGatewayResponse = {
      ...(payment.rawGatewayResponse || {}),
      needsManualReview: true
    };
    await payment.save();
  }

  return {
    payment,
    status: nextStatus,
    // The gateway's own state, e.g. Razorpay "created" (never tried) vs
    // "attempted" (tried and not paid), both of which map to PENDING.
    gatewayState: statusResp.state,
  };
}

// Unified client payment verification callback
export async function verifyClientPaymentCallback(data) {
  const provider = getActivePaymentProvider();
  if (provider.providerName === "RAZORPAY") {
    return verifyRazorpaySignatureAndStatus({
      razorpayOrderId: data.razorpayOrderId || data.gatewayOrderId || data.merchantOrderId,
      razorpayPaymentId: data.razorpayPaymentId || data.gatewayPaymentId,
      razorpaySignature: data.razorpaySignature,
      userId: data.userId,
      correlationId: data.correlationId
    });
  } else {
    return verifyPhonePePaymentStatus({
      merchantOrderId: data.gatewayOrderId || data.merchantOrderId,
      userId: data.userId,
      correlationId: data.correlationId
    });
  }
}

async function findCodAdvancePayment(order) {
  if (order?.codAdvance?.payment) {
    const byId = await Payment.findById(order.codAdvance.payment);
    if (byId) return byId;
  }
  return Payment.findOne({
    purpose: PAYMENT_PURPOSE.COD_ADVANCE,
    status: PAYMENT_STATUS.CAPTURED,
    $or: [{ orderIds: order._id }, { order: order._id }],
  }).sort({ capturedAt: -1 });
}

/**
 * Refunds one order's COD advance to the customer's original payment
 * source through the gateway. In a PER_CHECKOUT split several orders share
 * one gateway payment, so each order refunds only its own share.
 *
 * Returns { refundId, status } where status is the gateway's
 * "pending" | "processed" | "failed".
 */
export async function refundCodAdvanceToSource(order, { reason = "COD advance refund" } = {}) {
  const amountRupees = Number(order?.codAdvance?.amount || 0);
  if (amountRupees <= 0) {
    const err = new Error("This order has no COD advance to refund");
    err.statusCode = 400;
    throw err;
  }

  const payment = await findCodAdvancePayment(order);
  if (!payment) {
    const err = new Error("Captured COD advance payment not found for this order");
    err.statusCode = 404;
    throw err;
  }

  // A refund already issued for this order (e.g. the booking step failed
  // after the gateway call): reuse it instead of refunding twice.
  const existing = payment.refunds.find(
    (row) => String(row.order) === String(order._id) && row.status !== "failed",
  );
  if (existing) {
    return { refundId: existing.refundId, status: existing.status, payment };
  }

  const amountPaise = Math.round(amountRupees * 100);
  const alreadyRefunded = Number(payment.refundedAmount || 0);
  if (alreadyRefunded + amountPaise > Number(payment.amount || 0)) {
    const err = new Error("Refund would exceed the amount captured for this payment");
    err.statusCode = 409;
    throw err;
  }

  const provider = getActivePaymentProvider();
  const result = await provider.refund({
    gatewayPaymentId: payment.gatewayPaymentId || null,
    gatewayOrderId: payment.gatewayOrderId,
    amountPaise,
    reason,
  });

  if (result.gatewayPaymentId && !payment.gatewayPaymentId) {
    payment.gatewayPaymentId = result.gatewayPaymentId;
  }
  payment.refundedAmount = alreadyRefunded + amountPaise;
  payment.refunds.push({
    order: order._id,
    refundId: result.refundId,
    amount: amountPaise,
    status: result.status || "pending",
    reason,
  });
  await payment.save();

  logger.info("cod_advance_refund_initiated", {
    orderId: order.orderId,
    paymentId: payment._id.toString(),
    refundId: result.refundId,
    amountPaise,
    status: result.status,
  });

  return { refundId: result.refundId, status: result.status || "pending", payment };
}

/** Current gateway status of a COD advance refund: "pending" | "processed" | "failed". */
export async function getCodAdvanceRefundStatus(order) {
  const refundId = order?.codAdvance?.refundId;
  if (!refundId) return null;
  const payment = await findCodAdvancePayment(order);
  const provider = getActivePaymentProvider();
  const result = await provider.getRefundStatus({
    refundId,
    gatewayPaymentId: payment?.gatewayPaymentId || null,
  });
  if (payment) {
    const row = payment.refunds.find((item) => item.refundId === refundId);
    if (row && row.status !== result.status) {
      row.status = result.status;
      row.updatedAt = new Date();
      await payment.save();
    }
  }
  return result.status;
}
