import { getOrderPaymentStatus } from "../../shared/utils/paymentStatus.js";

const codAdvanceOrder = (overrides = {}) => ({
  paymentMode: "COD",
  paymentStatus: "ADVANCE_PENDING",
  codAdvance: { amount: 25, status: "PENDING" },
  status: "pending",
  workflowStatus: "CREATED",
  checkoutGroupSize: 2,
  ...overrides,
});

const label = (order) => getOrderPaymentStatus(order).label;

describe("getOrderPaymentStatus", () => {
  describe("COD order waiting for its online advance", () => {
    it("is pending, and names the order's share of a split advance", () => {
      const status = getOrderPaymentStatus(codAdvanceOrder());
      expect(status).toMatchObject({ key: "pending", label: "Pending", tone: "warning" });
      expect(status.detail).toContain("₹25 advance (this order's share of the checkout advance)");
    });

    it("is cancelled once the customer closes the payment window", () => {
      const status = getOrderPaymentStatus(
        codAdvanceOrder({ paymentAttempt: { lastEvent: "CANCELLED" } }),
      );
      expect(status).toMatchObject({ key: "cancelled", label: "Cancelled", tone: "danger" });
      expect(status.detail).toMatch(/can still retry/);
    });

    it("is failed when the gateway declined the payment, with the reason", () => {
      const status = getOrderPaymentStatus(
        codAdvanceOrder({ paymentAttempt: { lastEvent: "FAILED", failureReason: "Card declined" } }),
      );
      expect(status).toMatchObject({ key: "failed", label: "Failed" });
      expect(status.detail).toMatch(/^Card declined/);
    });

    it("is advance paid once the advance is captured", () => {
      expect(
        label(codAdvanceOrder({ paymentStatus: "PENDING_CASH_COLLECTION", codAdvance: { amount: 25, status: "PAID" } })),
      ).toBe("Advance paid");
    });

    it("stays pending on an order marked delivered by hand without the advance", () => {
      expect(label(codAdvanceOrder({ status: "delivered" }))).toBe("Pending");
    });
  });

  describe("an order that expired unpaid", () => {
    it("reads the recorded outcome", () => {
      expect(label(codAdvanceOrder({ status: "cancelled", paymentStatus: "CANCELLED", codAdvance: { amount: 25, status: "FAILED" } }))).toBe("Cancelled");
      expect(label(codAdvanceOrder({ status: "cancelled", paymentStatus: "FAILED", codAdvance: { amount: 25, status: "FAILED" } }))).toBe("Failed");
    });

    it("is cancelled when it expired before outcomes were recorded", () => {
      expect(label(codAdvanceOrder({ status: "cancelled", cancelReason: "Payment timeout" }))).toBe("Cancelled");
      expect(label(codAdvanceOrder({ status: "cancelled", cancelReason: "Payment failed" }))).toBe("Failed");
    });
  });

  describe("a cancelled order whose advance had been paid", () => {
    it("follows the refund", () => {
      const cancelled = { status: "cancelled", paymentStatus: "PENDING_CASH_COLLECTION" };
      expect(label(codAdvanceOrder({ ...cancelled, codAdvance: { amount: 50, status: "DECISION_PENDING" } }))).toBe("Refund decision");
      expect(label(codAdvanceOrder({ ...cancelled, codAdvance: { amount: 50, status: "REFUND_PENDING" } }))).toBe("Refund pending");
      expect(label(codAdvanceOrder({ ...cancelled, codAdvance: { amount: 50, status: "REFUNDED" } }))).toBe("Refunded");
      expect(label(codAdvanceOrder({ ...cancelled, codAdvance: { amount: 50, status: "REFUND_FAILED" } }))).toBe("Refund failed");
      expect(label(codAdvanceOrder({ ...cancelled, codAdvance: { amount: 50, status: "RETAINED" } }))).toBe("Advance kept");
    });
  });

  describe("online orders", () => {
    const online = (overrides = {}) => ({
      paymentMode: "ONLINE",
      paymentStatus: "CREATED",
      codAdvance: { amount: 0, status: "NONE" },
      status: "pending",
      ...overrides,
    });

    it("are pending until paid, then paid", () => {
      expect(label(online())).toBe("Pending");
      expect(label(online({ paymentStatus: "PAID", status: "delivered" }))).toBe("Paid");
    });

    it("show a closed payment window as cancelled", () => {
      expect(label(online({ paymentAttempt: { lastEvent: "CANCELLED" } }))).toBe("Cancelled");
    });

    it("are refunded after a refund", () => {
      expect(label(online({ paymentStatus: "REFUNDED", status: "cancelled" }))).toBe("Refunded");
    });
  });

  describe("COD without an advance", () => {
    const cod = (overrides = {}) => ({
      paymentMode: "COD",
      paymentStatus: "PENDING_CASH_COLLECTION",
      codAdvance: { amount: 0, status: "NONE" },
      status: "confirmed",
      ...overrides,
    });

    it("is cash due until collected", () => {
      expect(label(cod())).toBe("Cash due");
      expect(label(cod({ paymentStatus: "CASH_COLLECTED", status: "delivered" }))).toBe("Cash collected");
    });

    it("is not collected when cancelled", () => {
      expect(label(cod({ status: "cancelled" }))).toBe("Not collected");
    });
  });

  describe("POS counter sales", () => {
    it("are paid, on credit, or pending", () => {
      const pos = { paymentMode: "COD", codAdvance: { status: "NONE" }, status: "delivered" };
      expect(label({ ...pos, posPaymentMethod: "Cash", paymentStatus: "PAID" })).toBe("Paid");
      expect(label({ ...pos, posPaymentMethod: "Credit", paymentStatus: "CREATED" })).toBe("Credit due");
      expect(label({ ...pos, posPaymentMethod: "Cash", paymentStatus: "CREATED" })).toBe("Pending");
    });
  });

  it("falls back to the legacy payment status for older orders", () => {
    expect(label({ payment: { method: "online", status: "completed" } })).toBe("Paid");
    expect(label({ payment: { method: "online", status: "failed" } })).toBe("Failed");
  });
});
