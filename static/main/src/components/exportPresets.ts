export type ExportDelivery = "downloaded" | "copied" | "manual";

export async function deliverExport(json: string): Promise<ExportDelivery> {
  try {
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "you-ranker-presets.json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return "downloaded";
  } catch {
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(json);
        return "copied";
      }
    } catch {
      // fall through to manual
    }
    return "manual";
  }
}
