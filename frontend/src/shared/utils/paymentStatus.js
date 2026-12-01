/**
 * Where an order's money stands, for admin and seller screens: one label
 * built from the canonical payment fields (paymentStatus, codAdvance,
 * paymentAttempt) instead of the legacy `payment.status` mirror, which reads
 * "pending" for anything unsettled.
 */
import { getLegacyStatusFromOrder } from "./orderStatus.js";

export const PAYMENT_STATUS_TONE_CLASSES = {
  success: "bg-emerald-50 text-emerald-700 border-emerald-200",
  warning: "bg-amber-50 text-amber-700 border-amber-200",
  danger: "bg-rose-50 text-rose-700 border-rose-200",
  info: "bg-sky-50 text-sky-700 border-sky-200",
  neutral: "bg-slate-100 text-slate-600 border-slate-200",
};

const upper = (value) => String(value || "").trim().toUpperCase();
const rupees = (value) => `₹${Number(value || 0).toLocaleString("en-IN")}`;

function result(key, label, tone, detail = "") {
  return { key, label, tone, detail };
}

function isCodOrder(order) {
  const mode = upper(order.paymentMode);
  if (mode) return mode === "COD";
  const legacyMethod = String(order.payment?.method || "").toLowerCase();
  return legacyMethod === "cash" || legacyMethod === "cod";
}

function advanceDescription(order) {
  const amount = Number(order.codAdvance?.amount || 0);
  if (amount <= 0) return "COD advance";
  return Number(order.checkoutGroupSize || 1) > 1
    ? `${rupees(amount)} advance (this order's share of the checkout advance)`
    : `${rupees(amount)} advance`;
}

/**
 * @returns {{ key: string, label: string, tone: keyof PAYMENT_STATUS_TONE_CLASSES, detail: string }}
 */
export function getOrderPaymentStatus(order) {
  if (!order) return result("pending", "Pending", "warning");

  const paymentStatus = upper(order.paymentStatus);
  const advanceStatus = upper(order.codAdvance?.status);
  const advanceAmount = Number(order.codAdvance?.amount || 0);
  const lastEvent = upper(order.paymentAttempt?.lastEvent);
  const failureReason = String(order.paymentAttempt?.failureReason || "").trim();
  const orderCancelled = getLegacyStatusFromOrder(order) === "cancelled";
  const isCod = isCodOrder(order);

  // A paid COD advance on a cancelled order: refund or keep.
  switch (advanceStatus) {
    case "DECISION_PENDING":
      return result("refund_decision", "Refund decision", "warning",
        `Order cancelled: refund or keep the ${rupees(advanceAmount)} advance`);
    case "REFUND_PENDING":
      return result("refund_pending", "Refund pending", "warning",
        `${rupees(advanceAmount)} advance refund is on its way to the customer`);
    case "REFUNDED":
      return result("refunded", "Refunded", "info", `${rupees(advanceAmount)} advance refunded`);
    case "REFUND_FAILED":
      return result("refund_failed", "Refund failed", "danger",
        `${rupees(advanceAmount)} advance refund failed at the gateway`);
    case "RETAINED":
      return result("advance_kept", "Advance kept", "neutral",
        `${rupees(advanceAmount)} advance kept after cancellation`);
    default:
      break;
  }

  switch (paymentStatus) {
    case "REFUNDED":
      return result("refunded", "Refunded", "info", "Payment refunded to the customer");
    case "FAILED":
      return result("failed", "Failed", "danger",
        failureReason || "The customer's payment did not go through; order cancelled");
    case "CANCELLED":
      return result("cancelled", "Cancelled", "danger",
        "The customer did not complete the payment; order cancelled");
    case "PAID":
      return result("paid", "Paid", "success", "Paid online");
    case "CASH_COLLECTED":
    case "PARTIALLY_REMITTED":
    case "COD_RECONCILED":
      return result("cash_collected", "Cash collected", "success", "Cash collected on delivery");
    default:
      break;
  }

  if (advanceStatus === "PAID") {
    return result("advance_paid", "Advance paid", "success",
      `${advanceDescription(order)} paid online; the rest is cash on delivery`);
  }

  // Counter (POS) sales are paid at the counter, or sold on credit.
  if (order.posPaymentMethod && paymentStatus === "CREATED") {
    return order.posPaymentMethod === "Credit"
      ? result("credit_due", "Credit due", "warning", "Sold on credit; payment not received yet")
      : result("pending", "Pending", "warning", "Counter sale; payment not received yet");
  }

  // Waiting for an online payment: the full amount, or a COD advance.
  const awaitingOnlinePayment =
    advanceStatus === "PENDING" ||
    paymentStatus === "ADVANCE_PENDING" ||
    (!isCod && paymentStatus === "CREATED");
  if (awaitingOnlinePayment) {
    const what = advanceStatus === "PENDING" || paymentStatus === "ADVANCE_PENDING"
      ? advanceDescription(order)
      : "Payment";
    if (orderCancelled) {
      // Cancelled unpaid before the outcome was recorded on the order.
      return /fail/i.test(String(order.cancelReason || ""))
        ? result("failed", "Failed", "danger", `${what} failed; order cancelled`)
        : result("cancelled", "Cancelled", "danger", `${what} not completed; order cancelled`);
    }
    if (lastEvent === "FAILED") {
      return result("failed", "Failed", "danger",
        `${failureReason || `${what} failed`}. The customer can still retry.`);
    }
    if (lastEvent === "CANCELLED") {
      return result("cancelled", "Cancelled", "danger",
        `The customer closed the payment window. They can still retry the ${what.toLowerCase()}.`);
    }
    return result("pending", "Pending", "warning", `Waiting for the customer to pay: ${what}`);
  }

  if (isCod) {
    return orderCancelled
      ? result("not_collected", "Not collected", "neutral", "Order cancelled before cash was collected")
      : result("cash_due", "Cash due", "info", "To be collected in cash on delivery");
  }

  // Orders without canonical payment fields (older and POS orders).
  switch (String(order.payment?.status || "").toLowerCase()) {
    case "completed":
      return result("paid", "Paid", "success");
    case "failed":
      return result("failed", "Failed", "danger");
    case "refunded":
      return result("refunded", "Refunded", "info");
    default:
      return result("pending", "Pending", "warning");
  }
}
