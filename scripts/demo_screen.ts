import fs from "node:fs";
import path from "node:path";
import { DIST_DIR, REPO_ROOT, launchChromeSession, startDufsServer } from "../tests/e2e/harness";

const OUTPUT_PATH = path.resolve(REPO_ROOT, process.argv[2] ?? "docs/assets/workbench-demo.png");
const DEMO_SCRATCH_DIR = path.join(REPO_ROOT, ".scratch/demo-screen");

// 1x1 dark-slate PNG placeholder (valid binary image for icon/size realism)
const SAMPLE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAADElEQVR42mNgwAn+AwAAZAAB/6o3OQAAAABJRU5ErkJggg==",
  "base64",
);

const MINIMAL_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 0/Kids[]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);

function seedFakeWorkspace(rootDir: string): void {
  const dirs = [
    "datasets/imagenet-subset",
    "datasets/eval-prompts",
    "experiments/run-03-baseline",
    "experiments/run-04-distill/checkpoints",
    "experiments/run-04-distill/plots",
    "notes",
  ];
  for (const rel of dirs) {
    fs.mkdirSync(path.join(rootDir, rel), { recursive: true });
  }

  fs.writeFileSync(
    path.join(rootDir, "README.md"),
    "# Workspace\n\nDemo directory tree for `dufs-webui`.\n",
  );
  fs.writeFileSync(
    path.join(rootDir, "datasets/eval-prompts/prompts.jsonl"),
    '{"id":1,"split":"val","tokens":312}\n{"id":2,"split":"val","tokens":489}\n',
  );
  fs.writeFileSync(
    path.join(rootDir, "notes/changelog.md"),
    "# Release Notes\n\n- Switched scheduler to cosine decay\n- Reduced batch latency by 18%\n",
  );

  const runDir = path.join(rootDir, "experiments/run-04-distill");
  fs.writeFileSync(
    path.join(runDir, "checkpoints/epoch-008.safetensors"),
    Buffer.alloc(64 * 1024, 1),
  );
  fs.writeFileSync(
    path.join(runDir, "checkpoints/best.safetensors"),
    Buffer.alloc(96 * 1024, 2),
  );
  fs.writeFileSync(path.join(runDir, "plots/loss-curve.png"), SAMPLE_PNG);

  fs.writeFileSync(
    path.join(runDir, "README.md"),
    "# Run 04 — Distillation\n\n- Teacher: `vit-large-384`\n- Student: `vit-small-224`\n- Status: converged at epoch 12\n",
  );
  fs.writeFileSync(
    path.join(runDir, "config.yaml"),
    [
      "model: vit-small-224",
      "epochs: 12",
      "batch_size: 128",
      "optimizer:",
      "  name: adamw",
      "  lr: 3.0e-4",
      "  weight_decay: 0.05",
      "",
    ].join("\n"),
  );
  fs.writeFileSync(
    path.join(runDir, "metrics.json"),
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
          report: "eval-summary.pdf",
        },
      },
      null,
      2,
    ) + "\n",
  );
  fs.writeFileSync(
    path.join(runDir, "results.csv"),
    [
      "epoch,train_loss,val_loss,top1_acc",
      "4,0.412,0.389,0.871",
      "8,0.231,0.214,0.924",
      "12,0.128,0.143,0.948",
      "",
    ].join("\n"),
  );
  fs.writeFileSync(
    path.join(runDir, "evaluate.py"),
    [
      "from pathlib import Path",
      "import json",
      "",
      "def summarize(metrics_path: Path) -> float:",
      '    data = json.loads(metrics_path.read_text())',
      '    return float(data["metrics"]["top1_acc"])',
      "",
    ].join("\n"),
  );
  fs.writeFileSync(
    path.join(runDir, "train-worker-0.log"),
    Array.from(
      { length: 40 },
      (_, i) => `2026-12-10T18:${String(i).padStart(2, "0")}:12Z INFO step=${(i + 1) * 250} loss=${(0.5 - i * 0.009).toFixed(4)}`,
    ).join("\n") + "\n",
  );
  fs.writeFileSync(path.join(runDir, "sample-grid.png"), SAMPLE_PNG);
  fs.writeFileSync(path.join(runDir, "eval-summary.pdf"), MINIMAL_PDF);
}

async function main() {
  if (!fs.existsSync(path.join(DIST_DIR, "index.html"))) {
    throw new Error("dist/index.html missing — run `bun run build` first.");
  }

  fs.mkdirSync(DEMO_SCRATCH_DIR, { recursive: true });
  const workspaceDir = fs.mkdtempSync(path.join(DEMO_SCRATCH_DIR, "workspace-"));

  let dufs: Awaited<ReturnType<typeof startDufsServer>> | undefined;
  let chrome: Awaited<ReturnType<typeof launchChromeSession>> | undefined;

  try {
    seedFakeWorkspace(workspaceDir);
    dufs = await startDufsServer({
      serveDir: workspaceDir,
      allowAll: true,
    });
    chrome = await launchChromeSession("demo-screen");

    // Seed clean UI state before entering the target directory
    await chrome.navigate(dufs.baseUrl);
    await chrome.evalJs(`(() => {
      localStorage.setItem("dufs_theme", "dark");
      localStorage.setItem("dufs_sidebar_open", "true");
      localStorage.setItem("dufs_sidebar_width", "220");
      localStorage.setItem("dufs_inspector_open", "true");
      localStorage.setItem("dufs_inspector_width", "400");
      localStorage.setItem("dufs_view_mode", "details");
      localStorage.setItem("dufs_pinned_dirs", JSON.stringify(["/", "/experiments/run-04-distill"]));
    })()`);

    await chrome.navigate(`${dufs.baseUrl}experiments/run-04-distill/`);
    await chrome.waitForSelector('[data-entry-name="metrics.json"]');

    // Expand Sidebar tree branches so hierarchy is visible
    await chrome.evalJs(`(() => {
      const rootToggle = document.querySelector('[data-tree-toggle="/"]');
      if (rootToggle && rootToggle.getAttribute("aria-label")?.startsWith("Expand")) {
        rootToggle.click();
      }
    })()`);
    await chrome.waitForSelector('[data-tree-dir="/experiments"]');
    await chrome.evalJs(`(() => {
      const expToggle = document.querySelector('[data-tree-toggle="/experiments"]');
      if (expToggle && expToggle.getAttribute("aria-label")?.startsWith("Expand")) {
        expToggle.click();
      }
    })()`);
    await chrome.waitForSelector('[data-tree-dir="/experiments/run-04-distill"]');

    // Select metrics.json so the Inspector renders metadata + formatted JSON preview
    await chrome.clickSelector('[data-entry-name="metrics.json"]');
    await chrome.waitForSelector('[data-testid="code-preview"]');
    await chrome.waitFor(() =>
      chrome.evalJs<boolean>(
        `Boolean(document.querySelector('[data-testid="code-preview"]')?.innerText.includes("top1_acc"))`,
      ),
    );

    // Clear focus ring on buttons/rows if needed and settle layout
    await new Promise((r) => setTimeout(r, 150));

    const shot = await chrome.cdp.send<{ data: string }>("Page.captureScreenshot", {
      format: "png",
    });
    fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
    fs.writeFileSync(OUTPUT_PATH, Buffer.from(shot.data, "base64"));
    console.log(`Saved demo screenshot to ${OUTPUT_PATH}`);
  } finally {
    await chrome?.close();
    await dufs?.stop();
    fs.rmSync(workspaceDir, { recursive: true, force: true });
  }
}

await main();
