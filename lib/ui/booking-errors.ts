import type { ActionError } from "@/lib/action-result";

const ERROR_MESSAGES: Record<ActionError, string> = {
  CLASS_FULL: "This class is already full.",
  MEMBERSHIP_REQUIRED: "You need an active membership covering this class date to book.",
  CONFLICT: "You already have a booking for this class.",
  INVALID_STATE: "This class is no longer open for booking.",
  CANCELLATION_CLOSED: "Free cancellation closes 2 hours before the class starts.",
  NOT_FOUND: "That class or booking could not be found.",
  FORBIDDEN: "Only member accounts can perform this action.",
  UNAUTHENTICATED: "Your session has expired. Please sign in again.",
  INVALID_CREDENTIALS: "Invalid email or password.",
  EMAIL_TAKEN: "An account with this email already exists.",
  INVALID_INPUT: "Please check your details and try again.",
  INTERNAL: "Something went wrong on our side. Please try again.",
};

export const NETWORK_RETRY_MESSAGE = "Connection interrupted. Click again to retry safely.";

export function formatActionError(code: ActionError): string {
  return ERROR_MESSAGES[code] ?? ERROR_MESSAGES.INTERNAL;
}
