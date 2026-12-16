export class ApiError extends Error {
  readonly status: number;
  readonly body: object;
  constructor(status: number, body: object) {
    super("Provider error " + status);
    this.status = status;
    this.body = body;
  }
}
