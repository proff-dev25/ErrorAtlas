import { AppError, createError } from "./app";

export function placeOrder(cartItems: number): void {
  // ORDER_409 is thrown here AND in shipping.ts with a DIFFERENT message (A003).
  if (cartItems === 0) {
    throw new AppError("ORDER_409", "Cart is empty");
  }
}

export function loadOrder(orderId: string | null): void {
  // order-missing breaks the dominant naming convention (A005).
  if (!orderId) {
    throw createError("order-missing", "Order record is missing");
  }
}
