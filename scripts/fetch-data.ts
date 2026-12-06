import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const RAW_DIR = path.join(ROOT, "data", "raw");

const DHS_UFLPA_URL = "https://www.dhs.gov/uflpa-entity-list";
const CBP_PORTAL_URL =
  "https://www.cbp.gov/document/stats/withhold-release-orders-findings";
const CBP_FALLBACK_CSV_URL =
  "https://www.cbp.gov/sites/default/files/2026-11/withhold-release-orders-findings-fy27-2026-11-10.csv";
const C4ADS_BASE_URL =
  "https://data.opensanctions.org/datasets/latest/c4ads_xinjiang";

interface OpenSanctionsIndex {
  version: string;
  updated_at: string;
  resources?: Array<{
    name: string;
    checksum?: string;
    size?: number;
  }>;
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": "ClearThread-DataFetch/0.1 (hackathon)" },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return res.text();
}

async function fetchBuffer(url: string): Promise<Buffer> {
  const res = await fetch(url, {
    headers: { "User-Agent": "ClearThread-DataFetch/0.1 (hackathon)" },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

function discoverCbpCsvUrl(portalHtml: string): string {
  const match = portalHtml.match(/href="([^"]*withhold-release-orders-findings[^"]*\.csv)"/i);
  if (!match) {
    return CBP_FALLBACK_CSV_URL;
  }
  const href = match[1];
  return href.startsWith("http") ? href : `https://www.cbp.gov${href}`;
}

async function main(): Promise<void> {
  fs.mkdirSync(RAW_DIR, { recursive: true });
  const fetchedAt = new Date().toISOString().slice(0, 10);

  // 1. DHS UFLPA Entity List HTML
  console.log(`Fetching DHS UFLPA Entity List from ${DHS_UFLPA_URL}...`);
  const dhsHtml = await fetchText(DHS_UFLPA_URL);
  fs.writeFileSync(path.join(RAW_DIR, "dhs_uflpa_entity_list.html"), dhsHtml, "utf8");

  // 2. CBP WRO & Findings CSV (discovered from portal page)
  console.log(`Discovering CBP WRO CSV from ${CBP_PORTAL_URL}...`);
  const portalHtml = await fetchText(CBP_PORTAL_URL);
  const cbpCsvUrl = discoverCbpCsvUrl(portalHtml);
  console.log(`Fetching CBP WRO CSV from ${cbpCsvUrl}...`);
  const cbpBuf = await fetchBuffer(cbpCsvUrl);
  fs.writeFileSync(path.join(RAW_DIR, "cbp_wro_findings.csv"), cbpBuf);

  const dateMatch = cbpCsvUrl.match(/(\d{4}-\d{2}-\d{2})\.csv$/);
  const wroDatasetUpdatedAt = dateMatch ? dateMatch[1] : fetchedAt;

  // 3. OpenSanctions C4ADS Xinjiang (index.json + entities.ftm.json with SHA-1 check)
  const indexUrl = `${C4ADS_BASE_URL}/index.json`;
  const ftmUrl = `${C4ADS_BASE_URL}/entities.ftm.json`;
  console.log(`Fetching OpenSanctions index from ${indexUrl}...`);
  const indexRaw = await fetchText(indexUrl);
  const indexObj = JSON.parse(indexRaw) as OpenSanctionsIndex;
  fs.writeFileSync(path.join(RAW_DIR, "c4ads_xinjiang.index.json"), indexRaw, "utf8");

  console.log(`Fetching OpenSanctions entities from ${ftmUrl}...`);
  const ftmBuf = await fetchBuffer(ftmUrl);
  const expectedSha1 = indexObj.resources?.find((r) => r.name === "entities.ftm.json")?.checksum;
  if (expectedSha1) {
    const actualSha1 = crypto.createHash("sha1").update(ftmBuf).digest("hex");
    if (actualSha1 !== expectedSha1) {
      throw new Error(
        `SHA-1 mismatch for entities.ftm.json: expected ${expectedSha1}, got ${actualSha1}`
      );
    }
  }
  fs.writeFileSync(path.join(RAW_DIR, "c4ads_xinjiang.entities.ftm.json"), ftmBuf);

  // 4. Write sources.meta.json
  const sourcesMeta = {
    dhs_uflpa: {
      url: DHS_UFLPA_URL,
      fetched_at: fetchedAt,
      license: "US Government Public Domain",
    },
    cbp_wro: {
      url: cbpCsvUrl,
      portal_url: CBP_PORTAL_URL,
      dataset_updated_at: wroDatasetUpdatedAt,
      fetched_at: fetchedAt,
      license: "US Government Public Domain",
    },
    c4ads_xinjiang: {
      url: ftmUrl,
      index_url: indexUrl,
      version: indexObj.version,
      updated_at: indexObj.updated_at.slice(0, 19),
      fetched_at: fetchedAt,
      license: "CC BY-NC 4.0",
    },
  };
  fs.writeFileSync(
    path.join(RAW_DIR, "sources.meta.json"),
    JSON.stringify(sourcesMeta, null, 2) + "\n",
    "utf8"
  );

  console.log("Raw data download complete:");
  console.log(JSON.stringify(sourcesMeta, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
