import { AppError } from "./app";

export function requireSession(token?: string): void {
  // AUTH_401 is registered and used — healthy.
  if (!token) {
    throw new AppError("AUTH_401", "Authentication required");
  }
}

export function handleUnknownFailure(): void {
  // INTERNAL_ERROR is a generic junk code (A006) — registered and used, so
  // only the generic-code rule fires for it.
  throw new AppError("INTERNAL_ERROR", "Something went wrong");
}
