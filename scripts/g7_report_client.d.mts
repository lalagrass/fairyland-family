export const MAX_BODY_BYTES: number;
export function isLoopbackUrl(url: URL): boolean;
export function buildReportBody(report: unknown, runId: string): string | null;
export function sendG7Report(bridgeUrl: URL, report: unknown, fetchImpl?: typeof fetch): Promise<{ sent: boolean; line: string }>;
