import { AppError } from "./app";

export function findUser(id: string): { id: string } {
  // USER_404 is registered and used — healthy.
  if (!id) {
    throw new AppError("USER_404", "User not found", 404);
  }
  return { id };
}

export function loadUserProfile(userId: string): { id: string } {
  // userNotFound breaks the dominant SCREAMING_SNAKE convention (A005).
  if (userId.length < 3) {
    throw new AppError("userNotFound", "No user with that id");
  }
  return { id: userId };
}
