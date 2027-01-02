/**
 * Cloudinary orphan scanner - READ ONLY.
 *
 * Why this exists
 * ---------------
 * Until the fix in productController.applyMediaFields, every edit to a
 * product (a price, a stock count, anything) overwrote the stored cover photo
 * with the first gallery photo and removed that photo from the gallery. The
 * images were never deleted from Cloudinary - only the database references to
 * them were lost. This script finds those abandoned assets so they can be
 * reattached by hand.
 *
 * What it reports
 * ---------------
 *   ORPHANS       assets in Cloudinary that no document in the database
 *                 references. These are the recoverable photos.
 *   BROKEN LINKS  the reverse: documents pointing at a Cloudinary asset that
 *                 no longer exists. A different fault, worth knowing about.
 *
 * It DELETES NOTHING and writes nothing to the database or to Cloudinary. It
 * only reads, and optionally writes a JSON report to a local file.
 *
 * To avoid false positives it does not assume only products use the products/
 * folder: it walks EVERY collection in the database and extracts every
 * Cloudinary URL it finds at any depth, so an asset referenced by a category,
 * a banner or anything else is never called an orphan.
 *
 * Usage
 * -----
 *   node scripts/scan-orphaned-cloudinary-images.js
 *   node scripts/scan-orphaned-cloudinary-images.js --folder=products
 *   node scripts/scan-orphaned-cloudinary-images.js --all-folders
 *   node scripts/scan-orphaned-cloudinary-images.js --json=/tmp/orphans.json
 *   node scripts/scan-orphaned-cloudinary-images.js --since=2025-01-01
 *
 * Requires CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET
 * and MONGO_URI, the same variables the server itself uses.
 */

import mongoose from "mongoose";
import dotenv from "dotenv";
import { v2 as cloudinary } from "cloudinary";

dotenv.config();

/* ------------------------------------------------------------------ args */

function parseArgs(argv) {
  const args = { folder: "products", allFolders: false, json: null, since: null };
  for (const raw of argv.slice(2)) {
    if (raw === "--all-folders") args.allFolders = true;
    else if (raw.startsWith("--folder=")) args.folder = raw.slice(9).replace(/\/+$/, "");
    else if (raw.startsWith("--json=")) args.json = raw.slice(7);
    else if (raw.startsWith("--since=")) args.since = new Date(raw.slice(8));
    else if (raw === "--help" || raw === "-h") args.help = true;
    else {
      console.error(`Unknown argument: ${raw}`);
      process.exit(2);
    }
  }
  if (args.since && Number.isNaN(args.since.getTime())) {
    console.error("--since needs an ISO date, e.g. --since=2025-01-01");
    process.exit(2);
  }
  return args;
}

/* ------------------------------------------------------- url -> public_id */

// Cloudinary delivery URLs look like:
//   https://res.cloudinary.com/<cloud>/image/upload/v1712345678/products/ab12cd.jpg
//   https://res.cloudinary.com/<cloud>/image/upload/f_auto,q_auto,w_500/v1712/products/ab12cd.webp
// The public_id is everything after the version (or after the transformation
// segments when there is no version), minus the file extension.
const CLOUDINARY_URL = /https?:\/\/res\.cloudinary\.com\/[^/\s"']+\/(?:image|raw|video)\/upload\/[^\s"')]+/gi;

// A transformation segment is a comma-separated list of short `key_value`
// pairs (f_auto, q_auto:good, w_500, c_fill). A folder name is not.
function isTransformationSegment(segment) {
  if (!segment.includes("_")) return false;
  return segment
    .split(",")
    .every((part) => /^[a-z]{1,3}_[a-z0-9:.\-]+$/i.test(part));
}

export function publicIdFromUrl(url) {
  const afterUpload = String(url).split(/\/upload\//)[1];
  if (!afterUpload) return null;

  let segments = afterUpload.split("/").filter(Boolean);
  while (segments.length > 1 && isTransformationSegment(segments[0])) segments.shift();
  if (segments.length > 1 && /^v\d+$/.test(segments[0])) segments.shift();
  if (segments.length === 0) return null;

  const joined = segments.join("/");
  // Strip a trailing file extension, but only a real one.
  return joined.replace(/\.[a-z0-9]{2,5}$/i, "");
}

/* --------------------------------------------- collect references from db */

function collectCloudinaryUrls(value, sink, depth = 0) {
  if (depth > 12 || value == null) return;
  if (typeof value === "string") {
    const found = value.match(CLOUDINARY_URL);
    if (found) for (const url of found) sink.add(url);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectCloudinaryUrls(item, sink, depth + 1);
    return;
  }
  if (typeof value === "object") {
    if (value instanceof Date || value instanceof mongoose.Types.ObjectId) return;
    for (const key of Object.keys(value)) {
      collectCloudinaryUrls(value[key], sink, depth + 1);
    }
  }
}

async function collectDatabaseReferences(db) {
  const collections = await db.listCollections().toArray();
  const urls = new Set();
  /** @type {Map<string, {collection: string, _id: string, field: string}[]>} */
  const byPublicId = new Map();

  for (const { name } of collections) {
    const cursor = db.collection(name).find({}, { projection: {} });
    let scanned = 0;
    for await (const doc of cursor) {
      scanned++;
      const docUrls = new Set();
      collectCloudinaryUrls(doc, docUrls);
      for (const url of docUrls) {
        urls.add(url);
        const publicId = publicIdFromUrl(url);
        if (!publicId) continue;
        if (!byPublicId.has(publicId)) byPublicId.set(publicId, []);
        byPublicId.get(publicId).push({ collection: name, _id: String(doc._id) });
      }
    }
    process.stderr.write(`  scanned ${name} (${scanned} docs)\n`);
  }

  return { urls, byPublicId };
}

/* ----------------------------------------------------- cloudinary listing */

async function listCloudinaryAssets({ folder, allFolders }) {
  const assets = [];
  for (const resourceType of ["image", "raw"]) {
    let nextCursor;
    do {
      const query = {
        type: "upload",
        resource_type: resourceType,
        max_results: 500,
        ...(nextCursor ? { next_cursor: nextCursor } : {}),
        ...(allFolders ? {} : { prefix: `${folder}/` }),
      };
      let page;
      try {
        page = await cloudinary.api.resources(query);
      } catch (err) {
        const message = err?.error?.message || err?.message || String(err);
        if (/resource.*not found|not found/i.test(message) && !allFolders) {
          process.stderr.write(`  no ${resourceType} assets under ${folder}/\n`);
          break;
        }
        throw new Error(`Cloudinary list failed (${resourceType}): ${message}`);
      }
      for (const r of page.resources || []) {
        assets.push({
          publicId: r.public_id,
          resourceType: r.resource_type,
          format: r.format,
          bytes: r.bytes,
          width: r.width,
          height: r.height,
          createdAt: r.created_at,
          url: r.secure_url,
        });
      }
      nextCursor = page.next_cursor;
      process.stderr.write(`  listed ${assets.length} assets...\r`);
    } while (nextCursor);
  }
  process.stderr.write("\n");
  return assets;
}

/* --------------------------------------------------------------- reporting */

function humanBytes(n) {
  if (!Number.isFinite(n)) return "?";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log(
      [
        "Cloudinary orphan scanner (read only - deletes nothing).",
        "",
        "  --folder=<name>    folder to scan (default: products)",
        "  --all-folders      scan the whole Cloudinary account",
        "  --json=<path>      write the full report as JSON",
        "  --since=<date>     only report orphans created on or after this date",
      ].join("\n"),
    );
    return;
  }

  for (const key of ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]) {
    if (!process.env[key]) {
      console.error(`Missing ${key} in the environment.`);
      process.exit(1);
    }
  }
  if (!process.env.MONGO_URI) {
    console.error("Missing MONGO_URI in the environment.");
    process.exit(1);
  }

  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });

  console.error(
    `Scanning ${args.allFolders ? "every folder" : `${args.folder}/`} in cloud "${process.env.CLOUDINARY_CLOUD_NAME}"...`,
  );

  const assets = await listCloudinaryAssets(args);
  console.error(`Cloudinary: ${assets.length} assets.\nReading database references...`);

  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;
  const { byPublicId } = await collectDatabaseReferences(db);
  console.error(`Database: ${byPublicId.size} distinct Cloudinary assets referenced.\n`);

  const referenced = new Set(byPublicId.keys());
  const cloudinaryIds = new Set(assets.map((a) => a.publicId));

  let orphans = assets.filter((a) => !referenced.has(a.publicId));
  if (args.since) {
    orphans = orphans.filter((a) => new Date(a.createdAt) >= args.since);
  }
  orphans.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  const brokenLinks = [];
  for (const [publicId, refs] of byPublicId) {
    const inScope = args.allFolders || publicId.startsWith(`${args.folder}/`);
    if (inScope && !cloudinaryIds.has(publicId)) brokenLinks.push({ publicId, refs });
  }

  /* ---- orphans ---- */
  console.log("=".repeat(78));
  console.log(`ORPHANED ASSETS - in Cloudinary, referenced by nothing: ${orphans.length}`);
  console.log("=".repeat(78));
  if (orphans.length === 0) {
    console.log("None. Every asset in scope is referenced by a document.\n");
  } else {
    const wasted = orphans.reduce((sum, a) => sum + (a.bytes || 0), 0);
    console.log(`Total size: ${humanBytes(wasted)}\n`);
    for (const a of orphans) {
      const dims = a.width && a.height ? `${a.width}x${a.height}` : "";
      console.log(`  ${a.createdAt}  ${humanBytes(a.bytes).padStart(8)}  ${dims.padStart(10)}`);
      console.log(`  ${a.url}\n`);
    }
    console.log("Open the URLs to see which product each photo belongs to, then");
    console.log("re-attach it through the admin product editor.\n");
  }

  /* ---- broken links ---- */
  console.log("=".repeat(78));
  console.log(`BROKEN REFERENCES - documents pointing at a missing asset: ${brokenLinks.length}`);
  console.log("=".repeat(78));
  if (brokenLinks.length === 0) {
    console.log("None.\n");
  } else {
    for (const { publicId, refs } of brokenLinks) {
      console.log(`  ${publicId}`);
      for (const r of refs) console.log(`      <- ${r.collection} ${r._id}`);
    }
    console.log("");
  }

  if (args.json) {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(
      args.json,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          scope: args.allFolders ? "all-folders" : `${args.folder}/`,
          cloudinaryAssetCount: assets.length,
          referencedAssetCount: referenced.size,
          orphans,
          brokenLinks,
        },
        null,
        2,
      ),
      "utf8",
    );
    console.log(`Report written to ${args.json}`);
  }

  console.log("This scan changed nothing. No asset or document was modified.");
  await mongoose.disconnect();
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith("scan-orphaned-cloudinary-images.js");
if (isDirectRun) {
  main().catch((err) => {
    console.error("\nScan failed:", err.message);
    process.exit(1);
  });
}
