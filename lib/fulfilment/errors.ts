export class FulfilmentError extends Error {
  constructor(message: string, readonly status = 400, readonly code = "ERROR") {
    super(message);
  }
}
