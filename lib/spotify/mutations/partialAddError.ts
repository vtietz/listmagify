/** The first `addedCount` tracks of the request are in the playlist, the rest are not. */
export class PartialAddError extends Error {
  constructor(message: string, public readonly addedCount: number) {
    super(message);
    this.name = 'PartialAddError';
  }
}
