import { AppError } from "./app";

export function shipOrder(status: string): void {
  // Same ORDER_409 code as orders.ts, different message — A003 duplicate drift.
  if (status === "shipped") {
    throw new AppError("ORDER_409", "Order already shipped");
  }
}
