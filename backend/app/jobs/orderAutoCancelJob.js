import dotenv from "dotenv";
import Order from "../models/order.js";
import Payment from "../models/payment.js";
import { WORKFLOW_STATUS } from "../constants/orderWorkflow.js";
import {
  COD_ADVANCE_STATUS,
  ORDER_PAYMENT_STATUS,
  PAYMENT_ATTEMPT_EVENT,
} from "../constants/finance.js";
import {
  PAYMENT_EVENT_SOURCE,
  PAYMENT_GATEWAY,
  PAYMENT_STATUS,
} from "../constants/payment.js";
import { reconcilePaymentStatus } from "../services/paymentService.js";
import { getActivePaymentProvider } from "../services/payment/providerRegistry.js";
import {
  processSellerTimeoutJob,
  processDeliveryTimeoutJob,
  processReturnPickupTimeoutJob,
} from "../services/orderWorkflowService.js";
import { compensateOrderCancellation } from "../services/orderCompensation.js";
import {
  autoRefundExpiredCodAdvanceDecisions,
  syncPendingCodAdvanceRefunds,
} from "../services/codAdvanceService.js";
import { emitNotificationEvent } from "../modules/notifications/notification.emitter.js";
import { NOTIFICATION_EVENTS } from "../modules/notifications/notification.constants.js";
import logger from "../services/logger.js";

dotenv.config();

const DEFAULT_INTERVAL_MS = 10000;
const AUTO_CANCEL_INTERVAL_MS = parseInt(
  process.env.AUTO_CANCEL_INTERVAL_MS || `${DEFAULT_INTERVAL_MS}`,
  10,
);

// Accept windows that ended longer ago than this are left alone instead of
// being handed on: after a long outage (or on a dev DB with old test orders)
// that would flood the next seller / the admin with week-old orders.
const SELLER_TIMEOUT_STALE_AFTER_MS = parseInt(
  process.env.SELLER_TIMEOUT_STALE_AFTER_MS || `${6 * 60 * 60 * 1000}`,
  10,
);

// Gateway refund status is polled far less often than the job runs.
const COD_ADVANCE_REFUND_SYNC_INTERVAL_MS = parseInt(
  process.env.COD_ADVANCE_REFUND_SYNC_INTERVAL_MS || `${5 * 60 * 1000}`,
  10,
);
let lastCodAdvanceRefundSyncAt = 0;

// When the gateway cannot be asked about an order's payment (outage, bad
// credentials), the order is checked again after this long, not every tick.
const PAYMENT_CHECK_RETRY_MS = 5 * 60 * 1000;
const paymentCheckRetryAt = new Map();

const UNPAID_PAYMENT_STATUSES = [
  ORDER_PAYMENT_STATUS.CREATED,
  ORDER_PAYMENT_STATUS.ADVANCE_PENDING,
];

/**
 * Decides whether an unpaid order may be cancelled for payment timeout and
 * how its payment ended:
 *   - FAILED:    the customer tried to pay and no attempt went through
 *   - CANCELLED: nothing was attempted (window closed or never opened)
 *
 * Razorpay has no webhook here, so a customer can finish paying while the
 * browser's verify call never reaches us. Each open Razorpay attempt is
 * checked with the gateway first: a paid one is recorded by
 * `reconcilePaymentStatus` (which moves the order on to the seller) and the
 * order is kept. If the gateway cannot be reached the order is kept too and
 * checked again later.
 */
async function checkUnpaidOrderBeforeExpiry(row) {
  let failed = row.paymentAttempt?.lastEvent === PAYMENT_ATTEMPT_EVENT.FAILED;
  const outcome = () =>
    failed ? ORDER_PAYMENT_STATUS.FAILED : ORDER_PAYMENT_STATUS.CANCELLED;

  // Only Razorpay attempts can be looked up this way (as in the
  // reconciliation job); PhonePe reports outcomes through its webhook.
  if (getActivePaymentProvider().providerName !== PAYMENT_GATEWAY.RAZORPAY) {
    return { canCancel: true, outcome: outcome(), openPayments: [] };
  }

  const key = String(row._id);
  if ((paymentCheckRetryAt.get(key) || 0) > Date.now()) return { canCancel: false };

  const payments = await Payment.find({
    gatewayName: PAYMENT_GATEWAY.RAZORPAY,
    $or: [{ orderIds: row._id }, { order: row._id }],
  });
  // A checkout split into several orders shares one payment; a sibling
  // that expired first may already have closed it as failed.
  if (payments.some((payment) => payment.status === PAYMENT_STATUS.FAILED)) failed = true;
  const openPayments = payments.filter((payment) =>
    [PAYMENT_STATUS.CREATED, PAYMENT_STATUS.PENDING].includes(payment.status),
  );

  try {
    for (const payment of openPayments) {
      const { status, gatewayState } = await reconcilePaymentStatus(payment);
      if (status === PAYMENT_STATUS.CAPTURED) {
        logger.warn("payment timeout skipped: gateway reports the payment as paid", {
          jobName: "orderAutoCancelJob",
          orderId: row.orderId,
          gatewayOrderId: payment.gatewayOrderId,
        });
        paymentCheckRetryAt.delete(key);
        return { canCancel: false };
      }
      if (String(gatewayState || "").toLowerCase() === "attempted") failed = true;
    }
  } catch (err) {
    paymentCheckRetryAt.set(key, Date.now() + PAYMENT_CHECK_RETRY_MS);
    logger.warn("payment timeout deferred: could not confirm payment with the gateway", {
      jobName: "orderAutoCancelJob",
      orderId: row.orderId,
      error: err.message,
    });
    return { canCancel: false };
  }

  paymentCheckRetryAt.delete(key);
  return { canCancel: true, outcome: outcome(), openPayments };
}

/**
 * Closes the payment attempts of an order that expired unpaid, so the
 * reconciliation job stops polling them and they read as failed/cancelled.
 */
async function closeExpiredPayments(openPayments, outcome, failureReason) {
  const status =
    outcome === ORDER_PAYMENT_STATUS.FAILED ? PAYMENT_STATUS.FAILED : PAYMENT_STATUS.CANCELLED;
  const now = new Date();
  for (const payment of openPayments) {
    await Payment.updateOne(
      { _id: payment._id, status: { $in: [PAYMENT_STATUS.CREATED, PAYMENT_STATUS.PENDING] } },
      {
        $set: {
          status,
          failureReason,
          ...(status === PAYMENT_STATUS.FAILED ? { failedAt: now } : {}),
        },
        $push: {
          statusHistory: {
            fromStatus: payment.status,
            toStatus: status,
            source: PAYMENT_EVENT_SOURCE.SYSTEM,
            reason: `Order expired unpaid: ${failureReason}`,
            changedAt: now,
          },
        },
      },
    );
  }
}

/**
 * Fallback when Bull/Redis is unavailable: reconciles expired seller-pending orders (v2)
 * by delegating to the same handler as the queue worker.
 * Legacy v1 orders use status + expiresAt only.
 */
const autoCancelExpiredOrders = async () => {
  const startTime = Date.now();
  
  try {
    const now = new Date();

    const v2Expired = await Order.find({
      workflowVersion: { $gte: 2 },
      workflowStatus: WORKFLOW_STATUS.SELLER_PENDING,
      sellerPendingExpiresAt: {
        $lte: now,
        $gte: new Date(now.getTime() - SELLER_TIMEOUT_STALE_AFTER_MS),
      },
    })
      .select("orderId")
      .lean();

    for (const row of v2Expired) {
      try {
        await processSellerTimeoutJob({ orderId: row.orderId });
      } catch (err) {
        logger.error('v2 seller timeout failed', {
          jobName: 'orderAutoCancelJob',
          orderId: row.orderId,
          error: err.message
        });
      }
    }

    const v2DeliveryExpired = await Order.find({
      workflowVersion: { $gte: 2 },
      workflowStatus: WORKFLOW_STATUS.DELIVERY_SEARCH,
      deliverySearchExpiresAt: { $lte: now },
    })
      .select("orderId deliverySearchMeta")
      .lean();

    for (const row of v2DeliveryExpired) {
      try {
        const attempt = row.deliverySearchMeta?.attempt || 1;
        await processDeliveryTimeoutJob({ orderId: row.orderId, attempt });
      } catch (err) {
        logger.error('v2 delivery timeout failed', {
          jobName: 'orderAutoCancelJob',
          orderId: row.orderId,
          error: err.message
        });
      }
    }

    // Return-pickup broadcast loop — safety net for when Bull/Redis is down
    // or a worker missed a job. Same semantics as the delivery-search
    // fallback above.
    const returnPickupExpired = await Order.find({
      returnStatus: "return_pickup_assigned",
      returnDeliveryBoy: null,
      returnSearchExpiresAt: { $lte: now },
    })
      .select("orderId returnSearchMeta")
      .lean();

    for (const row of returnPickupExpired) {
      try {
        const attempt = row.returnSearchMeta?.attempt || 1;
        await processReturnPickupTimeoutJob({ orderId: row.orderId, attempt });
      } catch (err) {
        logger.error('return-pickup timeout failed', {
          jobName: 'orderAutoCancelJob',
          orderId: row.orderId,
          error: err.message,
        });
      }
    }

    // Unpaid online orders, and COD orders whose advance was never paid.
    // Only orders still in their placement status: one moved on by hand
    // (e.g. marked delivered from the admin status dropdown) is left for a
    // person to sort out, not cancelled, restocked and settlement-reversed.
    const paymentExpiredOrders = await Order.find({
      workflowVersion: { $gte: 2 },
      workflowStatus: WORKFLOW_STATUS.CREATED,
      status: "pending",
      $or: [
        { paymentMode: "ONLINE" },
        { paymentMode: "COD", "codAdvance.status": COD_ADVANCE_STATUS.PENDING },
      ],
      paymentStatus: { $in: UNPAID_PAYMENT_STATUSES },
      "stockReservation.status": { $ne: "RELEASED" },
      "stockReservation.expiresAt": { $lte: now },
    })
      .select("_id orderId paymentMode paymentAttempt")
      .lean();

    for (const row of paymentExpiredOrders) {
      try {
        const check = await checkUnpaidOrderBeforeExpiry(row);
        if (!check.canCancel) continue;

        const paymentFailed = check.outcome === ORDER_PAYMENT_STATUS.FAILED;
        const cancelReason = paymentFailed ? "Payment failed" : "Payment not completed";
        const updated = await Order.findOneAndUpdate(
          {
            _id: row._id,
            workflowStatus: WORKFLOW_STATUS.CREATED,
            status: "pending",
            paymentStatus: { $in: UNPAID_PAYMENT_STATUSES },
          },
          {
            $set: {
              workflowStatus: WORKFLOW_STATUS.CANCELLED,
              status: "cancelled",
              orderStatus: "cancelled",
              cancelledBy: "system",
              cancelReason,
              paymentStatus: check.outcome,
              ...(row.paymentMode === "COD"
                ? { "codAdvance.status": COD_ADVANCE_STATUS.FAILED }
                : {}),
            },
          },
          { new: true },
        );
        if (updated) {
          await closeExpiredPayments(
            check.openPayments,
            check.outcome,
            paymentFailed
              ? row.paymentAttempt?.failureReason || "Payment attempt failed"
              : "Customer did not complete the payment",
          );
          await compensateOrderCancellation(updated, updated.orderId);
          emitNotificationEvent(NOTIFICATION_EVENTS.ORDER_CANCELLED, {
            orderId: updated.orderId,
            customerId: updated.customer,
            userId: updated.customer,
            sellerId: updated.seller,
            customerMessage: paymentFailed
              ? "Order cancelled because the payment failed."
              : "Order cancelled because the payment was not completed.",
            sellerMessage: `Order #${updated.orderId} cancelled: ${cancelReason.toLowerCase()}.`,
          });
        }
      } catch (err) {
        logger.error('payment timeout cancellation failed', {
          jobName: 'orderAutoCancelJob',
          orderId: row.orderId,
          error: err.message
        });
      }
    }

    const legacyExpired = await Order.find({
      $or: [
        { workflowVersion: { $exists: false } },
        { workflowVersion: { $lt: 2 } },
      ],
      status: "pending",
      expiresAt: { $lte: now },
    });

    for (const order of legacyExpired) {
      order.status = "cancelled";
      order.cancelledBy = "system";
      order.cancelReason = "Seller timeout (60s)";
      await order.save();

      try {
        await compensateOrderCancellation(order, order.orderId);
      } catch (e) {
        logger.error('legacy compensation failed', {
          jobName: 'orderAutoCancelJob',
          orderId: order.orderId,
          error: e.message
        });
      }

      emitNotificationEvent(NOTIFICATION_EVENTS.ORDER_CANCELLED, {
        orderId: order.orderId,
        customerId: order.customer,
        userId: order.customer,
        sellerId: order.seller,
        customerMessage:
          "Your order was cancelled because it was not accepted in time.",
        sellerMessage:
          `Order #${order.orderId} was cancelled because it was not accepted in time.`,
      });
    }

    let codAdvanceAutoRefunded = 0;
    try {
      codAdvanceAutoRefunded = await autoRefundExpiredCodAdvanceDecisions();
    } catch (err) {
      logger.error('COD advance auto-refund failed', {
        jobName: 'orderAutoCancelJob',
        error: err.message,
      });
    }

    if (Date.now() - lastCodAdvanceRefundSyncAt >= COD_ADVANCE_REFUND_SYNC_INTERVAL_MS) {
      lastCodAdvanceRefundSyncAt = Date.now();
      try {
        await syncPendingCodAdvanceRefunds();
      } catch (err) {
        logger.error('COD advance refund sync failed', {
          jobName: 'orderAutoCancelJob',
          error: err.message,
        });
      }
    }

    const n =
      codAdvanceAutoRefunded +
      v2Expired.length +
      v2DeliveryExpired.length +
      returnPickupExpired.length +
      paymentExpiredOrders.length +
      legacyExpired.length;

    const duration = Date.now() - startTime;

    if (n > 0) {
      logger.info('Order auto-cancel job completed', {
        jobName: 'orderAutoCancelJob',
        duration,
        v2SellerExpired: v2Expired.length,
        v2DeliveryExpired: v2DeliveryExpired.length,
        returnPickupExpired: returnPickupExpired.length,
        paymentExpired: paymentExpiredOrders.length,
        legacyExpired: legacyExpired.length,
        total: n
      });
    }
  } catch (err) {
    const duration = Date.now() - startTime;
    logger.error('Order auto-cancel job failed', {
      jobName: 'orderAutoCancelJob',
      duration,
      error: err.message,
      stack: err.stack
    });
  }
};

/**
 * Start order auto-cancel job using distributed scheduler
 * This function is called by the scheduler process role
 */
export const startOrderAutoCancelJob = () => {
  // This function is now a no-op - the distributed scheduler handles registration
  // Kept for backward compatibility
  logger.warn('startOrderAutoCancelJob called directly - use distributed scheduler instead');
};

/**
 * Get the job handler function for distributed scheduler registration
 * @returns {Function}
 */
export const getOrderAutoCancelJobHandler = () => autoCancelExpiredOrders;

/**
 * Get the job interval in milliseconds
 * @returns {number}
 */
export const getOrderAutoCancelJobInterval = () => AUTO_CANCEL_INTERVAL_MS;

export default startOrderAutoCancelJob;
