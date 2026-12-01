import { AppError } from "./app";

export function withdraw(cents: number): void {
  // WALLET_418 is thrown but never registered — A001 unregistered code.
  if (cents < 0) {
    throw new AppError("WALLET_418", "Insufficient wallet balance");
  }
}
