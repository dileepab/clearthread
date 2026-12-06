export interface BeatSpec {
  id: string;
  scene: 1 | 2 | 3 | 4 | 5;
  text: string;
  caption: string;
  pauseAfterSec: number;
}

export const VOICE = "en-US-AndrewNeural";
export const SPEECH_RATE = "+0%";

export const BEATS: BeatSpec[] = [
  {
    id: "1a",
    scene: 1,
    text: "A Sri Lankan exporter's US-bound garment shipment risks U. F. L. P. A. detention, while enterprise screening costs fifty thousand dollars a year.",
    caption: "A Sri Lankan exporter's shipment risks UFLPA detention — without $50k/yr SaaS.",
    pauseAfterSec: 0.35,
  },
  {
    id: "1b",
    scene: 1,
    text: "ClearThread screens purchase orders offline in your browser, and never auto-accuses unconfirmed fuzzy matches.",
    caption: "ClearThread screens BOMs 100% offline and never auto-accuses unconfirmed matches.",
    pauseAfterSec: 0.45,
  },
  {
    id: "2a",
    scene: 2,
    text: "Confirming Jinan Chuangjin Cotton—registered twenty-six hundred kilometers outside Xinjiang in Shandong—triggers a single Relate quantified path query.",
    caption: "Confirming Jinan Chuangjin Cotton (Shandong FTZ) triggers one Relate QPP query.",
    pauseAfterSec: 0.4,
  },
  {
    id: "2b",
    scene: 2,
    text: "Five real ownership hops plus one documented X. P. C. C. division bridge trace straight to X. P. C. C. on the U. F. L. P. A. Entity List, computing a twenty-six percent effective stake. Every edge links directly to its source.",
    caption: "5 real ownership hops + 1 derived XPCC bridge -> 26.01% effective stake with source links.",
    pauseAfterSec: 0.45,
  },
  {
    id: "2c",
    scene: 2,
    text: "Clicking Simulate Supplier Swap tests an alternative cotton source and rolls back cleanly.",
    caption: "Simulate Supplier Swap tests clean sourcing and rolls back deterministically.",
    pauseAfterSec: 0.45,
  },
  {
    id: "3a",
    scene: 3,
    text: "On PO twenty-forty-two, supplier names look clean—but quantity reconciliation catches the hidden gap. Forty-one point two tons of carded yarn at eighty-five percent yield needs forty-eight point five tons of lint against twenty-eight tons declared.",
    caption: "PO-CT-2042: 41.2 t carded yarn @ 0.85 yield = 48.5 t lint vs. 28.0 t declared -> 20.5 t gap.",
    pauseAfterSec: 0.4,
  },
  {
    id: "3b",
    scene: 3,
    text: "Adjusting yield recalculates live, while PO twenty-forty-three clears both checks.",
    caption: "Live yield adjustment updates immediately; PO-CT-2043 clears both checks.",
    pauseAfterSec: 0.45,
  },
  {
    id: "4a",
    scene: 4,
    text: "Click Show the Cypher to run the exact quantified path pattern live inside Relate's in-memory WebAssembly worker.",
    caption: "Show the Cypher runs Check A QPP queries inside :memory: Relate WASM.",
    pauseAfterSec: 0.35,
  },
  {
    id: "4b",
    scene: 4,
    text: "Inspecting all twenty-two XPCC organ bridges returns results in under fifteen milliseconds with zero server uploads.",
    caption: "22 XPCC organ bridges verified in under 15 ms — zero server uploads.",
    pauseAfterSec: 0.45,
  },
  {
    id: "5a",
    scene: 5,
    text: "The exact same graph powers the committed single-file store via Relate C. L. I., exports Relate Markdown vaults, and serves read-only M. C. P. tools to AI agents.",
    caption: "Same graph in store/clearthread.rl via Relate CLI, Markdown Vaults, and read-only MCP.",
    pauseAfterSec: 0.45,
  },
  {
    id: "5b",
    scene: 5,
    text: "ClearThread—zero-cloud U. F. L. P. A. triage on Relate by Neo4j.",
    caption: "ClearThread — Zero-Cloud UFLPA Triage on Relate by Neo4j.",
    pauseAfterSec: 2.5,
  },
];
