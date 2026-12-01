import Joi from "joi";

const objectIdOrPublicOrderSchema = Joi.string().trim().min(8).max(64).required();

export const createPaymentOrderSchema = Joi.object({
  orderRef: objectIdOrPublicOrderSchema.optional(),
  orderId: objectIdOrPublicOrderSchema.optional(),
}).or("orderRef", "orderId");

export const verifyPaymentClientSchema = Joi.object({
  orderRef: objectIdOrPublicOrderSchema.optional(),
  orderId: objectIdOrPublicOrderSchema.optional(),
  merchantOrderId: Joi.string().trim().required(),
  transactionId: Joi.string().trim().optional(),
}).or("orderRef", "orderId");

// The checkout page reporting that a Razorpay attempt failed or was closed.
export const paymentAttemptEventSchema = Joi.object({
  razorpayOrderId: Joi.string().trim().max(64).required(),
  event: Joi.string().trim().uppercase().valid("DISMISSED", "FAILED").required(),
  reason: Joi.string().trim().allow("").max(300).optional(),
});

export const refundSchema = Joi.object({
    merchantOrderId: Joi.string().trim().required(),
    amount: Joi.number().min(0.01).required(),
    reason: Joi.string().trim().optional(),
});

export function validateSchema(schema, payload) {
  const { error, value } = schema.validate(payload, {
    abortEarly: false,
    stripUnknown: true,
  });

  if (error) {
    const err = new Error(error.details.map((item) => item.message).join("; "));
    err.statusCode = 400;
    throw err;
  }
  return value;
}
