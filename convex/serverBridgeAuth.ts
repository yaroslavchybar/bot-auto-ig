export function requireServerBridgeAuth(token: string): void {
  const expected = (globalThis as any)?.process?.env?.INTERNAL_API_KEY;
  if (typeof expected !== "string" || !expected.trim() || token !== expected.trim()) {
    throw new Error("Unauthorized");
  }
}
