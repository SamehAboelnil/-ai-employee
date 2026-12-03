/**
 * Backward-compatible alias for the in-memory mock PMS.
 * Prefer {@link MockPmsConnector} / {@link createMockPmsConnector}.
 */
export {
  MockPmsConnector as StubPmsConnector,
  createMockPmsConnector as createStubPmsConnector,
} from "./mock.js";
