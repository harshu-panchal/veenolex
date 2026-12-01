import { jest } from "@jest/globals";
import { mockExportsOf } from "./setup/mockExports.js";

const mockOrderFind = jest.fn();
const mockOrderFindOneAndUpdate = jest.fn();
const mockPaymentFind = jest.fn();
const mockPaymentUpdateOne = jest.fn();
const mockReconcilePaymentStatus = jest.fn();
const mockCompensateOrderCancellation = jest.fn();

jest.unstable_mockModule("../app/models/order.js", () => ({
  default: { find: mockOrderFind, findOneAndUpdate: mockOrderFindOneAndUpdate },
}));

jest.unstable_mockModule("../app/models/payment.js", () => ({
  default: { find: mockPaymentFind, updateOne: mockPaymentUpdateOne },
}));

jest.unstable_mockModule("../app/services/paymentService.js", () =>
  mockExportsOf("app/services/paymentService.js", {
    reconcilePaymentStatus: mockReconcilePaymentStatus,
  }));

jest.unstable_mockModule("../app/services/payment/providerRegistry.js", () =>
  mockExportsOf("app/services/payment/providerRegistry.js", {
    getActivePaymentProvider: () => ({ providerName: "RAZORPAY" }),
  }));

jest.unstable_mockModule("../app/services/orderWorkflowService.js", () =>
  mockExportsOf("app/services/orderWorkflowService.js"));

jest.unstable_mockModule("../app/services/orderCompensation.js", () =>
  mockExportsOf("app/services/orderCompensation.js", {
    compensateOrderCancellation: mockCompensateOrderCancellation,
  }));

jest.unstable_mockModule("../app/services/codAdvanceService.js", () =>
  mockExportsOf("app/services/codAdvanceService.js", {
    autoRefundExpiredCodAdvanceDecisions: jest.fn(async () => 0),
    syncPendingCodAdvanceRefunds: jest.fn(async () => 0),
  }));

jest.unstable_mockModule("../app/modules/notifications/notification.emitter.js", () => ({
  emitNotificationEvent: jest.fn(),
}));

const { getOrderAutoCancelJobHandler } = await import("../app/jobs/orderAutoCancelJob.js");
const runJob = getOrderAutoCancelJobHandler();

/** `Order.find` result usable both as `.select().lean()` and as a bare await. */
function findResult(rows) {
  const chain = {
    select: () => chain,
    lean: async () => rows,
    then: (resolve, reject) => Promise.resolve(rows).then(resolve, reject),
  };
  return chain;
}

let paymentTimeoutQuery;

/** Only the payment-timeout query (workflowStatus CREATED) returns rows. */
function givenExpiredUnpaidOrders(rows) {
  mockOrderFind.mockImplementation((query = {}) => {
    if (query.workflowStatus === "CREATED") {
      paymentTimeoutQuery = query;
      return findResult(rows);
    }
    return findResult([]);
  });
}

function expiredCodOrder(orderId, extra = {}) {
  return { _id: `oid-${orderId}`, orderId, paymentMode: "COD", ...extra };
}

function openPayment(gatewayOrderId) {
  return { _id: `pay-${gatewayOrderId}`, gatewayOrderId, status: "PENDING" };
}

/** The `$set` the job cancelled the order with. */
function cancellationSet() {
  return mockOrderFindOneAndUpdate.mock.calls[0][1].$set;
}

describe("orderAutoCancelJob payment timeout", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    paymentTimeoutQuery = null;
    mockOrderFindOneAndUpdate.mockImplementation(async (filter) => ({
      _id: filter._id,
      orderId: "cancelled-order",
      customer: "customer-1",
      seller: null,
    }));
  });

  it("only picks up orders still in their placement status", async () => {
    givenExpiredUnpaidOrders([]);

    await runJob();

    // An unpaid order someone marked delivered by hand must not be
    // cancelled, restocked and have its settlement reversed by the job.
    expect(paymentTimeoutQuery).toMatchObject({ status: "pending" });
  });

  it("records the payment as cancelled when the customer never tried to pay", async () => {
    const order = expiredCodOrder("ORD-CLOSED");
    givenExpiredUnpaidOrders([order]);
    mockPaymentFind.mockResolvedValue([openPayment("order_closed")]);
    mockReconcilePaymentStatus.mockResolvedValue({ status: "PENDING", gatewayState: "created" });

    await runJob();

    expect(mockOrderFindOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ _id: order._id, status: "pending", workflowStatus: "CREATED" }),
      expect.anything(),
      expect.anything(),
    );
    expect(cancellationSet()).toMatchObject({
      status: "cancelled",
      paymentStatus: "CANCELLED",
      "codAdvance.status": "FAILED",
      cancelReason: "Payment not completed",
    });
    expect(mockPaymentUpdateOne).toHaveBeenCalledWith(
      expect.objectContaining({ _id: "pay-order_closed" }),
      expect.objectContaining({ $set: expect.objectContaining({ status: "CANCELLED" }) }),
    );
    expect(mockCompensateOrderCancellation).toHaveBeenCalledTimes(1);
  });

  it("records the payment as failed when Razorpay shows an attempt", async () => {
    givenExpiredUnpaidOrders([expiredCodOrder("ORD-DECLINED")]);
    mockPaymentFind.mockResolvedValue([openPayment("order_declined")]);
    mockReconcilePaymentStatus.mockResolvedValue({ status: "PENDING", gatewayState: "attempted" });

    await runJob();

    expect(cancellationSet()).toMatchObject({
      paymentStatus: "FAILED",
      cancelReason: "Payment failed",
    });
    expect(mockPaymentUpdateOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ $set: expect.objectContaining({ status: "FAILED" }) }),
    );
  });

  it("records the payment as failed when the checkout page reported a decline", async () => {
    givenExpiredUnpaidOrders([
      expiredCodOrder("ORD-REPORTED", {
        paymentAttempt: { lastEvent: "FAILED", failureReason: "Card declined by bank" },
      }),
    ]);
    mockPaymentFind.mockResolvedValue([openPayment("order_reported")]);
    mockReconcilePaymentStatus.mockResolvedValue({ status: "PENDING", gatewayState: "created" });

    await runJob();

    expect(cancellationSet()).toMatchObject({ paymentStatus: "FAILED" });
    expect(mockPaymentUpdateOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        $set: expect.objectContaining({ status: "FAILED", failureReason: "Card declined by bank" }),
      }),
    );
  });

  it("gives a checkout's later orders the same outcome as the first", async () => {
    // The shared payment was already closed as failed by a sibling order.
    givenExpiredUnpaidOrders([expiredCodOrder("ORD-SIBLING")]);
    mockPaymentFind.mockResolvedValue([{ _id: "pay-shared", status: "FAILED" }]);

    await runJob();

    expect(mockReconcilePaymentStatus).not.toHaveBeenCalled();
    expect(cancellationSet()).toMatchObject({ paymentStatus: "FAILED" });
  });

  it("does not touch the COD advance of an online order", async () => {
    givenExpiredUnpaidOrders([{ _id: "oid-online", orderId: "ORD-ONLINE", paymentMode: "ONLINE" }]);
    mockPaymentFind.mockResolvedValue([]);

    await runJob();

    expect(cancellationSet()).toMatchObject({ paymentStatus: "CANCELLED" });
    expect(cancellationSet()).not.toHaveProperty(["codAdvance.status"]);
  });

  it("keeps an order whose payment the gateway reports as paid", async () => {
    givenExpiredUnpaidOrders([expiredCodOrder("ORD-PAID-LATE")]);
    mockPaymentFind.mockResolvedValue([openPayment("order_paid")]);
    mockReconcilePaymentStatus.mockResolvedValue({ status: "CAPTURED", gatewayState: "paid" });

    await runJob();

    expect(mockOrderFindOneAndUpdate).not.toHaveBeenCalled();
    expect(mockPaymentUpdateOne).not.toHaveBeenCalled();
    expect(mockCompensateOrderCancellation).not.toHaveBeenCalled();
  });

  it("keeps the order and waits before asking again when the gateway is unreachable", async () => {
    givenExpiredUnpaidOrders([expiredCodOrder("ORD-GATEWAY-DOWN")]);
    mockPaymentFind.mockResolvedValue([openPayment("order_unknown")]);
    mockReconcilePaymentStatus.mockRejectedValue(new Error("Could not reach the payment gateway"));

    await runJob();
    await runJob();

    expect(mockReconcilePaymentStatus).toHaveBeenCalledTimes(1);
    expect(mockOrderFindOneAndUpdate).not.toHaveBeenCalled();
  });

  it("cancels without a gateway call when the order has no open attempt", async () => {
    givenExpiredUnpaidOrders([expiredCodOrder("ORD-NEVER-OPENED")]);
    mockPaymentFind.mockResolvedValue([]);

    await runJob();

    expect(mockReconcilePaymentStatus).not.toHaveBeenCalled();
    expect(mockOrderFindOneAndUpdate).toHaveBeenCalledTimes(1);
  });
});
