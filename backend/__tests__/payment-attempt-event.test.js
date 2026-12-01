import { jest } from "@jest/globals";
import { mockExportsOf } from "./setup/mockExports.js";

const mockPaymentFindOne = jest.fn();
const mockOrderUpdateMany = jest.fn();

jest.unstable_mockModule("../app/models/payment.js", () => ({
  default: { findOne: mockPaymentFindOne },
}));

jest.unstable_mockModule("../app/models/order.js", () => ({
  default: { updateMany: mockOrderUpdateMany },
}));

jest.unstable_mockModule("../app/models/checkoutGroup.js", () => ({
  default: { updateOne: jest.fn() },
}));

jest.unstable_mockModule("../app/modules/notifications/notification.emitter.js", () => ({
  emitNotificationEvent: jest.fn(),
}));

jest.unstable_mockModule("../app/services/finance/orderFinanceService.js", () =>
  mockExportsOf("app/services/finance/orderFinanceService.js"));

const { recordPaymentAttemptEvent } = await import("../app/services/paymentService.js");

const payment = {
  gatewayOrderId: "order_abc",
  publicOrderId: "CHK-1",
  customer: "customer-1",
  order: "order-a",
  orderIds: ["order-a", "order-b"],
};

describe("recordPaymentAttemptEvent", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPaymentFindOne.mockResolvedValue(payment);
    mockOrderUpdateMany.mockResolvedValue({ modifiedCount: 2 });
  });

  it("marks every still-unpaid order of the checkout as cancelled when the window is closed", async () => {
    const result = await recordPaymentAttemptEvent({
      gatewayOrderId: "order_abc",
      event: "DISMISSED",
      userId: "customer-1",
    });

    expect(result).toEqual({ event: "CANCELLED", ordersUpdated: 2 });
    const [filter, update] = mockOrderUpdateMany.mock.calls[0];
    expect(filter).toMatchObject({
      _id: { $in: ["order-a", "order-b"] },
      workflowStatus: "CREATED",
      paymentStatus: { $in: ["CREATED", "ADVANCE_PENDING"] },
      // A declined attempt is not hidden by the customer closing the window.
      "paymentAttempt.lastEvent": { $ne: "FAILED" },
    });
    expect(update.$set).toMatchObject({ "paymentAttempt.lastEvent": "CANCELLED" });
    expect(update.$set).not.toHaveProperty(["paymentAttempt.failureReason"]);
  });

  it("stores the gateway's reason when a payment fails", async () => {
    await recordPaymentAttemptEvent({
      gatewayOrderId: "order_abc",
      event: "FAILED",
      reason: "Payment declined by the bank",
      userId: "customer-1",
    });

    const [filter, update] = mockOrderUpdateMany.mock.calls[0];
    expect(filter).not.toHaveProperty(["paymentAttempt.lastEvent"]);
    expect(update.$set).toMatchObject({
      "paymentAttempt.lastEvent": "FAILED",
      "paymentAttempt.failureReason": "Payment declined by the bank",
    });
  });

  it("refuses another customer's payment", async () => {
    await expect(
      recordPaymentAttemptEvent({ gatewayOrderId: "order_abc", event: "FAILED", userId: "someone-else" }),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(mockOrderUpdateMany).not.toHaveBeenCalled();
  });

  it("rejects an unknown event", async () => {
    await expect(
      recordPaymentAttemptEvent({ gatewayOrderId: "order_abc", event: "PAID", userId: "customer-1" }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("answers 404 for an unknown payment", async () => {
    mockPaymentFindOne.mockResolvedValue(null);
    await expect(
      recordPaymentAttemptEvent({ gatewayOrderId: "order_missing", event: "FAILED", userId: "customer-1" }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
