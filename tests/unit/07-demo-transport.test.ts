import { describe, expect, test } from "bun:test";
import { DufsApiError, DufsClient } from "../../src/api/dufsClient";
import { DemoDufsTransport } from "../../src/demo/demoTransport";
import { TransferQueue } from "../../src/transfers/transferQueue";

describe("DemoDufsTransport in-memory sandbox", () => {
  test("lists seeded directories, computes ?hash, and supports ?q= recursive search", async () => {
    const transport = new DemoDufsTransport();
    const client = new DufsClient({ transport });

    const root = await client.listDirectory("/");
    expect(root.allow_upload).toBe(true);
    expect(root.allow_delete).toBe(true);
    expect(root.allow_search).toBe(true);
    expect(root.allow_archive).toBe(true);
    expect(root.paths.some((p) => p.name === "README.md")).toBe(true);
    expect(root.paths.some((p) => p.name === "experiments" && p.path_type === "Dir")).toBe(true);

    const search = await client.searchDirectory("/", "metrics");
    expect(search.paths.some((p) => p.name === "experiments/run-04-distill/metrics.json")).toBe(true);

    const hash = await client.computeSha256("/experiments/run-04-distill/metrics.json");
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
  });

  test("serves 206 Partial Content Range slices for head and tail on seeded train-worker-0.log", async () => {
    const transport = new DemoDufsTransport();
    const client = new DufsClient({ transport });

    const runDir = await client.listDirectory("/experiments/run-04-distill");
    const logEntry = runDir.paths.find((p) => p.name === "train-worker-0.log");
    expect(logEntry).toBeDefined();
    expect(logEntry!.size).toBeGreaterThan(65_536);

    const head = await client.fetchPreviewSlice("/experiments/run-04-distill/train-worker-0.log", {
      mode: "head",
      length: 65_536,
      totalSize: logEntry!.size,
    });
    expect(head.status).toBe(206);
    expect(head.bytes.length).toBe(65_536);
    expect(head.text).toContain("trainer boot");

    const tail = await client.fetchPreviewSlice("/experiments/run-04-distill/train-worker-0.log", {
      mode: "tail",
      length: 65_536,
      totalSize: logEntry!.size,
    });
    expect(tail.status).toBe(206);
    expect(tail.bytes.length).toBe(65_536);
    expect(tail.text).toContain("distillation run completed");
  });

  test("supports MKCOL, PUT, COPY, MOVE (including Overwrite=F conflict), and DELETE", async () => {
    const transport = new DemoDufsTransport();
    const client = new DufsClient({ transport });

    await client.createDirectory("/sandbox");
    await client.saveText("/sandbox/hello.txt", "hello world");
    expect(await client.fetchFullText("/sandbox/hello.txt")).toBe("hello world");

    await client.copyFile("/sandbox/hello.txt", "/sandbox/copy.txt", false);
    expect(await client.fetchFullText("/sandbox/copy.txt")).toBe("hello world");

    await expect(client.moveEntry("/sandbox/hello.txt", "/sandbox/copy.txt", false, false)).rejects.toBeInstanceOf(
      DufsApiError,
    );

    await client.moveEntry("/sandbox/hello.txt", "/sandbox/renamed.txt", false, false);
    const dir = await client.listDirectory("/sandbox");
    expect(dir.paths.map((p) => p.name).sort()).toEqual(["copy.txt", "renamed.txt"]);

    await client.deleteEntry("/sandbox", true);
    const rootAfter = await client.listDirectory("/");
    expect(rootAfter.paths.some((p) => p.name === "sandbox")).toBe(false);
  });

  test("uploads files via TransferQueue + DemoTransferTransport and resolves media/download URLs", async () => {
    const transport = new DemoDufsTransport();
    const client = new DufsClient({ transport });
    const queue = new TransferQueue(client, { transport: transport.transferTransport });

    const file = new File(["uploaded-content"], "uploaded.txt", { type: "text/plain" });
    queue.enqueue([{ file, destDir: "/notes", relativePath: "uploaded.txt" }]);

    await new Promise<void>((resolve) => {
      const check = () => {
        const snap = queue.getSnapshot();
        if (snap.activeAndQueuedCount === 0 && snap.completedCount === 1) {
          resolve();
          return;
        }
        setTimeout(check, 10);
      };
      check();
    });

    expect(await client.fetchFullText("/notes/uploaded.txt")).toBe("uploaded-content");
    expect(client.mediaUrl("/notes", "uploaded.txt")).toMatch(/^blob:/);
    expect(client.downloadUrl("/notes", "notes", true)).toMatch(/^blob:/);
  });
});
