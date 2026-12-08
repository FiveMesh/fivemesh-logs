const SAMPLE_LIMIT = 1024;
const samples = new Map<string, { values: number[]; count: number; max: number }>();

export function recordViewerDiagnostic(name: string, value: number): void {
  let series = samples.get(name);
  if (!series) {
    series = { values: [], count: 0, max: 0 };
    samples.set(name, series);
  }
  series.values[series.count++ % SAMPLE_LIMIT] = value;
  series.max = Math.max(series.max, value);
}

export function enableViewerDiagnostics(): boolean {
  if (GetConvar("fm_logs_diagnostics", "0") !== "1") return false;
  RegisterCommand("fm_logs_viewer_diagnostics", (source: number, args: string[]) => {
    if (source !== 0) return;
    const metrics = Object.fromEntries([...samples].map(([name, series]) => {
      const values = [...series.values].sort((a, b) => a - b);
      const percentile = (fraction: number) => values[Math.ceil(values.length * fraction) - 1];
      return [name, { count: series.count, samples: values.length,
        p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99), max: series.max }];
    }));
    const resource = GetCurrentResourceName();
    const name = "fm-logs-viewer-diagnostics.json";
    const saved = SaveResourceFile(resource, name, JSON.stringify({ at: new Date().toISOString(), metrics }), -1);
    console.log(`[FiveMesh Logs] Viewer diagnostics ${saved ? "saved to " + name : "could not be saved"}.`);
    if (args[0] === "reset" && saved) samples.clear();
  }, true);
  return true;
}
