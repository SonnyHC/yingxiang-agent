export class ModelRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: 'MODEL_TEMPORARILY_UNAVAILABLE' | 'MODEL_CONNECTION_ERROR',
  ) {
    super(message);
    this.name = 'ModelRequestError';
  }
}
