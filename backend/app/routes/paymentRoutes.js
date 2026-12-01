import express from "express";
import {
  createPaymentOrder,
  verifyPaymentStatus,
  verifyRazorpayPayment,
  recordPaymentAttemptEventFromClient,
  handlePhonePeWebhook,
  handlePhonePeSellerWebhook
} from "../controller/paymentController.js";
import { verifyToken } from "../middleware/authMiddleware.js";
import { paymentRouteRateLimiter } from "../middleware/securityMiddlewares.js";

const paymentRoute = express.Router();

/**
 * Initiate a PhonePe payment order for a specific CheckoutGroupId or OrderId.
 * Auth: Required (Customer paying for their own order)
 */
paymentRoute.post(
  "/create-order",
  verifyToken,
  paymentRouteRateLimiter,
  createPaymentOrder,
);

/**
 * Verify payment status from client side (after redirect back from PhonePe).
 * Auth: Required
 */
paymentRoute.get(
  "/status/:id",
  verifyToken,
  paymentRouteRateLimiter,
  verifyPaymentStatus,
);

/**
 * Verify Razorpay payment signature & status after overlay checkout.
 * Auth: Required
 */
paymentRoute.post(
  "/verify",
  verifyToken,
  paymentRouteRateLimiter,
  verifyRazorpayPayment,
);

/**
 * Checkout page reports a failed Razorpay attempt or a closed payment window.
 * Auth: Required (the customer who owns the payment)
 */
paymentRoute.post(
  "/attempt-event",
  verifyToken,
  paymentRouteRateLimiter,
  recordPaymentAttemptEventFromClient,
);

/**
 * PhonePe Server-to-Server Webhook.
 * Auth: None (Internal verification via x-verify / authorization header)
 */
paymentRoute.post(
  "/webhook/phonepe",
  express.raw({ type: "application/json" }), // SDK needs raw body for verification
  handlePhonePeWebhook,
);

paymentRoute.post(
  "/webhook/phonepe/seller",
  express.raw({ type: "application/json" }), 
  handlePhonePeSellerWebhook,
);

export default paymentRoute;
