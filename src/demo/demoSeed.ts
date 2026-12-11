export interface DemoSeedFile {
  path: string;
  content: string | Uint8Array;
  mtime?: number;
}

const CHART_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAKAAAABkCAIAAACO1KzYAAADGElEQVR42u3dTU7tMAyG4e6BATOYsQBGzNgC+2JFLA4JJNChIm2aHzuJ7VfqnVpqn5ueNv5ctsenZw7Hx/b97+7+Qe+g/tz6AAMMAMAAAEx9gKkPMPUBpj7AAHOBAAYAYAAApj7A1AeY+gDHBX55/+QCOQdWNQZgCWA9YwDm/warGgMgXv/14638+H3IAnhW/SqthuPvKVrJODKwNl4dsJKxb+ApZu3vwRo/xm6AlbRGPGTtj5tx5LC4IN6KwXfZdWxiBY+5Wy60VekeeIrlWnvRUsaLADdbem42iBhPvEAiq9M/cKfx4Askfr913i7sNx5zgfR+Qf33gzuNVU9gwGNRiIZ/j7HGCYx81o2S6Gg2FjyB8e8wsSI7bcaqGxF0q4QzWQ3GGt0YulWKobtaY8GdJtqRg1KVVca19aNtRCwamy03Lq/f9ugEsFYu+macZy6pH3mnaenge4lxbSKCxMhakw2Xxmf1pd5lAR4xupIxPqwvuE0B8KDZpLOlnO/2AGBp+OzQ+Cy0BoDJ6cLU+LCdB4Dt8dE9M90en/PBqTEA3gbA98ZML84EVg2O7435/rqHL76n/VrVpcwKHnqLTp+n/k0vMvtkGPiyIa+xlAEeAZx5EcrMPlkP1kcBzr/mZmafLAbrwwH3RGpEmAFWBBaJ1HQyA6wFXLj7WBWsH5zaBLhXt+oEUmbZzBfA8roNJ1DLDLAwcG1fqDO12RwJArgFeHzq8VIaYDHgtp6ubObrLFAAcC/wCrHWQ2Y+hywA3JPH0E6MaEv7B142t3zGTLeqAtjENy5UpUMAW7lAGemwe93b5XemLK6AvHSordAtPztk/RZ3KX2J7RPY5WhJG7ZD4AjfmSrB/vF2CxznNaMQ2+ifPNgOp//CvkdWYZvIlG1pYJ2wePr9+4ZjueC70nyYs2ZAD/mUbth/YPZyOzNlsvxiwHoDgGHbeeLwbf8VtttPL+226d0wjQPg5eoLA/M5Xrv1S4EB8LwXDTCRHQAABgBg6gNMfYCpDzD1AQaYCwQwAAADADD1AaY+wNQHGGAuEMAA2Kv/BW6k7t2a7xjYAAAAAElFTkSuQmCC";

function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

const DEMO_PNG_BYTES = decodeBase64Bytes(CHART_PNG_BASE64);

const MINIMAL_PDF =
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/MediaBox[0 0 612 792]/Parent 2 0 R/Resources<<>>>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n";

function buildTrainingLog(): string {
  const lines: string[] = [
    "2026-12-10T08:00:00Z INFO trainer boot: model=vit-small-224 teacher=vit-large-384 world_size=4",
    "2026-12-10T08:00:02Z INFO dataset loaded: train=128000 val=10000 batch_size=128",
  ];
  for (let step = 1; step <= 1850; step++) {
    const loss = Math.max(0.12, 1.85 * Math.exp(-step / 520)).toFixed(4);
    const acc = Math.min(0.9482, 0.42 + 0.53 * (1 - Math.exp(-step / 480))).toFixed(4);
    const lr = (3e-4 * (0.5 * (1 + Math.cos((Math.PI * step) / 1850)))).toExponential(2);
    lines.push(
      `2026-12-10T08:${String(Math.floor(step / 60)).padStart(2, "0")}:${String(step % 60).padStart(2, "0")}Z INFO step=${String(step).padStart(4, "0")} lr=${lr} train_loss=${loss} val_acc=${acc}`,
    );
  }
  lines.push("2026-12-10T08:30:55Z INFO distillation run completed: best_checkpoint=checkpoints/best.safetensors top1=0.9482");
  return lines.join("\n") + "\n";
}

/**
 * Create the synthetic workspace files pre-loaded into the browser demo sandbox.
 */
export function createDemoSeedFiles(baseMtimeMs: number = Date.now()): DemoSeedFile[] {
  const hour = 3600_000;
  return [
    {
      path: "/README.md",
      mtime: baseMtimeMs - 1 * hour,
      content: [
        "# dufs-webui Interactive Demo",
        "",
        "You are browsing an **isolated in-memory sandbox** running purely in your browser.",
        "",
        "Try these features:",
        "- **Select any file** (`metrics.json`, `results.csv`, `train-worker-0.log`, `loss-curve.png`) to inspect it on the right.",
        "- **64 KB Range slicing**: Open `experiments/run-04-distill/train-worker-0.log` (~180 KB) and toggle **Head 64 KB**, **Tail 64 KB**, or **Load Earlier 64 KB**.",
        "- **Quick Look & Inline Edit**: Press `Space` on a file, or `E` to edit and `Ctrl+S` to save locally.",
        "- **Full file operations**: Create folders (`Shift+N`), rename (`F2`), copy/cut/paste (`Ctrl+C`/`X`/`V`), upload files, or download folders as `.zip`.",
        "",
        "_All edits stay in browser memory and reset on page reload._",
        "",
      ].join("\n"),
    },
    {
      path: "/datasets/eval-prompts/prompts.jsonl",
      mtime: baseMtimeMs - 6 * hour,
      content: [
        '{"id":1,"split":"val","domain":"code","tokens":312,"score":0.94}',
        '{"id":2,"split":"val","domain":"vision","tokens":489,"score":0.91}',
        '{"id":3,"split":"val","domain":"reasoning","tokens":640,"score":0.89}',
        '{"id":4,"split":"test","domain":"code","tokens":275,"score":0.96}',
        "",
      ].join("\n"),
    },
    {
      path: "/datasets/eval-prompts/schema.json",
      mtime: baseMtimeMs - 8 * hour,
      content:
        JSON.stringify(
          {
            version: 2,
            fields: ["id", "split", "domain", "tokens", "score"],
            nullable: false,
          },
          null,
          2,
        ) + "\n",
    },
    {
      path: "/experiments/run-03-baseline/README.md",
      mtime: baseMtimeMs - 24 * hour,
      content: "# Run 03 — Baseline\n\nBaseline ResNet-50 run (`top1_acc: 0.912`). Superseded by `run-04-distill`.\n",
    },
    {
      path: "/experiments/run-03-baseline/metrics.json",
      mtime: baseMtimeMs - 24 * hour,
      content: JSON.stringify({ run: "run-03-baseline", epoch: 12, top1_acc: 0.912, val_loss: 0.218 }, null, 2) + "\n",
    },
    {
      path: "/experiments/run-04-distill/README.md",
      mtime: baseMtimeMs - 2 * hour,
      content: [
        "# Run 04 — Distillation",
        "",
        "- **Teacher**: `vit-large-384`",
        "- **Student**: `vit-small-224`",
        "- **Best checkpoint**: `checkpoints/best.safetensors` (`94.82%` top-1)",
        "",
      ].join("\n"),
    },
    {
      path: "/experiments/run-04-distill/config.yaml",
      mtime: baseMtimeMs - 3 * hour,
      content: [
        "model: vit-small-224",
        "epochs: 12",
        "batch_size: 128",
        "optimizer:",
        "  name: adamw",
        "  lr: 3.0e-4",
        "  weight_decay: 0.05",
        "distillation:",
        "  teacher: vit-large-384",
        "  temperature: 2.0",
        "",
      ].join("\n"),
    },
    {
      path: "/experiments/run-04-distill/metrics.json",
      mtime: baseMtimeMs - 2 * hour,
      content:
        JSON.stringify(
          {
            run: "run-04-distill",
            epoch: 12,
            status: "completed",
            metrics: {
              top1_acc: 0.9482,
              top5_acc: 0.9914,
              val_loss: 0.1426,
              latency_ms: 8.4,
            },
            artifacts: {
              checkpoint: "checkpoints/best.safetensors",
              plot: "plots/loss-curve.png",
              report: "eval-summary.pdf",
            },
          },
          null,
          2,
        ) + "\n",
    },
    {
      path: "/experiments/run-04-distill/results.csv",
      mtime: baseMtimeMs - 2 * hour,
      content: [
        "epoch,train_loss,val_loss,top1_acc,latency_ms",
        "2,0.684,0.612,0.794,8.5",
        "4,0.412,0.389,0.871,8.5",
        "8,0.231,0.214,0.924,8.4",
        "12,0.128,0.143,0.948,8.4",
        "",
      ].join("\n"),
    },
    {
      path: "/experiments/run-04-distill/evaluate.py",
      mtime: baseMtimeMs - 3 * hour,
      content: [
        "from pathlib import Path",
        "import json",
        "",
        "",
        "def summarize(metrics_path: Path) -> float:",
        '    """Return top-1 accuracy from a run metrics file."""',
        "    data = json.loads(metrics_path.read_text())",
        '    return float(data["metrics"]["top1_acc"])',
        "",
      ].join("\n"),
    },
    {
      path: "/experiments/run-04-distill/train-worker-0.log",
      mtime: baseMtimeMs - 2 * hour,
      content: buildTrainingLog(),
    },
    {
      path: "/experiments/run-04-distill/eval-summary.pdf",
      mtime: baseMtimeMs - 2 * hour,
      content: MINIMAL_PDF,
    },
    {
      path: "/experiments/run-04-distill/plots/loss-curve.png",
      mtime: baseMtimeMs - 2 * hour,
      content: DEMO_PNG_BYTES,
    },
    {
      path: "/experiments/run-04-distill/sample-grid.png",
      mtime: baseMtimeMs - 2 * hour,
      content: DEMO_PNG_BYTES,
    },
    {
      path: "/experiments/run-04-distill/checkpoints/epoch-008.safetensors",
      mtime: baseMtimeMs - 3 * hour,
      content: new Uint8Array(64 * 1024).fill(1),
    },
    {
      path: "/experiments/run-04-distill/checkpoints/best.safetensors",
      mtime: baseMtimeMs - 2 * hour,
      content: new Uint8Array(96 * 1024).fill(2),
    },
    {
      path: "/notes/changelog.md",
      mtime: baseMtimeMs - 5 * hour,
      content: [
        "# Release Notes",
        "",
        "- Switched LR schedule to cosine decay",
        "- Reduced inference latency by 18% on batch=1",
        "- Verified checksums across all exported checkpoints",
        "",
      ].join("\n"),
    },
  ];
}
