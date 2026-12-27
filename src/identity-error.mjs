// Only operator-safe diagnostics can cross the local inspection boundary.
export class IdentityError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}
