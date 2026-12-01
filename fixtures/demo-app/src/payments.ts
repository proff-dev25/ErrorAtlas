import { AppError } from "./app";

export function charge(amountCents: number): void {
  // PAY_402 is registered but its registry entry has NO httpStatus (A004).
  if (amountCents <= 0) {
    throw new AppError("PAY_402", "Payment required");
  }
}
