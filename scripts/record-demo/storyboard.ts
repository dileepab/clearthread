export interface BeatSpec {
  id: string;
  scene: 1 | 2 | 3 | 4 | 5;
  text: string;
  caption: string;
  pauseAfterSec: number;
}

export const VOICE = "en-US-AndrewNeural";
export const SPEECH_RATE = "+2%";

export const BEATS: BeatSpec[] = [
  {
    id: "1a",
    scene: 1,
    text: "Under U-F-L-P-A, U.S. Customs can detain garments linked to Xinjiang cotton, and importers must know every tier of their supply chain—so they ask exporters to trace it.",
    caption: "UFLPA: CBP can detain Xinjiang-linked garments; importers must know every cotton tier.",
    pauseAfterSec: 0.35,
  },
  {
    id: "1b",
    scene: 1,
    text: "ClearThread screens purchase orders offline in your browser on Relate by Neo4j, keeping unconfirmed fuzzy matches in review.",
    caption: "ClearThread screens BOMs 100% offline in Relate WASM and never auto-accuses.",
    pauseAfterSec: 0.4,
  },
  {
    id: "2a",
    scene: 2,
    text: "Confirming Jinan Chuangjin Cotton in Shandong joins the private purchase order, yarn lot, and lint lot directly into five corporate equity hops and one derived XPCC bridge—tracing twenty-six percent stake to XPCC.",
    caption: "One Relate QPP traversal joins Private BOM (PO -> Lots -> Supplier) to 5 equity hops + XPCC bridge (26.01%).",
    pauseAfterSec: 0.4,
  },
  {
    id: "2b",
    scene: 2,
    text: "Simulate Supplier Swap tests clean sourcing and rolls back. Or click Quick Screen to inspect any entity without a CSV—like Aksu Yongheng, showing two parallel routes and an upper-bound stake of at most fifty-one point two six percent.",
    caption: "What-If Swap + CSV-free Quick Screen: Aksu Yongheng shows 2 paths & <= 51.26% upper-bound stake.",
    pauseAfterSec: 0.45,
  },
  {
    id: "3a",
    scene: 3,
    text: "On PO twenty-forty-two, fictional demo mills pass ownership checks, but quantity reconciliation catches forty-one point two tons of carded yarn needing forty-eight point five tons of lint versus twenty-eight tons declared.",
    caption: "PO-CT-2042: 41.2 t carded yarn @ 0.85 yield needs 48.5 t lint vs. 28.0 t declared -> 20.5 t gap.",
    pauseAfterSec: 0.35,
  },
  {
    id: "3b",
    scene: 3,
    text: "Adjusting spinning yield recalculates live, while PO twenty-forty-three clears both checks.",
    caption: "Live spinning yield updates immediately; PO-CT-2043 clears both checks.",
    pauseAfterSec: 0.4,
  },
  {
    id: "4a",
    scene: 4,
    text: "Open Show the Cypher to execute the exact quantified path pattern live inside Relate's in-memory WebAssembly worker.",
    caption: "Show the Cypher executes Check A QPP queries live inside :memory: Relate WASM.",
    pauseAfterSec: 0.35,
  },
  {
    id: "4b",
    scene: 4,
    text: "Querying all twenty-two XPCC division bridges returns in under fifteen milliseconds with zero network uploads.",
    caption: "22 XPCC division bridges queried in < 15 ms — zero server uploads.",
    pauseAfterSec: 0.4,
  },
  {
    id: "5a",
    scene: 5,
    text: "The identical Cypher powers the committed single-file store via Relate C-L-I, exports native Relate Markdown vaults, and serves read-only MCP tools.",
    caption: "Same graph in store/clearthread.rl via Relate CLI, Markdown Vaults, and read-only MCP.",
    pauseAfterSec: 0.4,
  },
  {
    id: "5b",
    scene: 5,
    text: "ClearThread—zero-cloud U-F-L-P-A supply-chain triage built on Relate by Neo4j.",
    caption: "ClearThread — Zero-Cloud UFLPA Triage Built on Relate by Neo4j.",
    pauseAfterSec: 2.2,
  },
];
